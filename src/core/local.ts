import fit from '../data/fit.json' with { type: 'json' }
import type { Fields, Model, Source } from './types.ts'
import { clamp, isNum, mean, quantile } from './math.ts'
import { DAY } from './time.ts'

type Axis = 'temp' | 'wind' | 'dir' | 'rh' | 'rain'
type Regression = 'temp' | 'wind'
export type Grid = Record<Axis, (number | undefined)[]>
export type Inputs = Partial<Record<Source, Fields>>
export const trainedNames = fit.models as Model[]
export function grouped(values: (number | undefined)[]) {
  return fit.families.map((f) => mean(f.map((i) => values[i]))).filter(isNum)
}
export function localGrid(data: Inputs, lead: number): Grid {
  // The regional archive has valid 24-hour runs, while ARPEGE extends to 72 h.
  // Align each predictor with the corresponding historical availability.
  const values = (axis: Axis) =>
    trainedNames.map((m) => {
      if ((lead >= 2 && ['dmi', 'knmi', 'nordic'].includes(m)) || (lead >= 4 && m === 'arpege'))
        return undefined
      return data[m]?.[axis]
    })
  return {
    temp: values('temp'),
    wind: values('wind'),
    dir: values('dir'),
    rh: values('rh'),
    rain: values('rain'),
  }
}
const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0)
function yearAngle(t: number) {
  const d = new Date(t)
  const day = Math.floor((t - Date.UTC(d.getUTCFullYear(), 0, 1)) / DAY)
  return (day * 2 * Math.PI) / 365.25
}
export function estimate(g: Grid, t: number, lead: number, field: Regression) {
  const model = fit[field][lead - 1]
  const sources = g[field],
    families = grouped(sources)
  if (sources.filter(isNum).length < 4 || families.length < 3) return
  const center = quantile(families)!
  const spread = quantile(families, 0.9)! - quantile(families, 0.1)!
  const offsets = sources.map((x) => (isNum(x) ? clamp(x - center, -7, 7) : 0))
  const temp = quantile(grouped(g.temp)),
    wind = quantile(grouped(g.wind)),
    rh = quantile(grouped(g.rh))
  const dir = (fn: (v: number) => number) =>
    mean(grouped(g.dir.map((d) => (isNum(d) ? fn((d * Math.PI) / 180) : undefined))))
  const c = dir(Math.cos),
    s = dir(Math.sin)
  if (![temp, wind, rh, c, s].every(isNum)) return
  const cd = c!,
    sd = s!
  const day = (new Date(t).getUTCHours() * Math.PI) / 12,
    year = yearAngle(t)
  const d1 = Math.sin(day),
    d2 = Math.cos(day),
    y1 = Math.sin(year),
    y2 = Math.cos(year)
  const breeze = (wind! - 4) / 3,
    humid = (rh! - 78) / 20,
    warmth = (temp! - 6 + 10 * y2 + 5 * y1) / 8
  const terms = [
    1,
    d1,
    d2,
    y1,
    y2,
    d1 * y1,
    d1 * y2,
    d2 * y1,
    d2 * y2,
    Math.cos(2 * day),
    Math.sin(2 * year),
    cd,
    sd,
    cd * y1,
    cd * y2,
    sd * y1,
    sd * y2,
    cd * breeze,
    sd * breeze,
    cd ** 2,
    cd * sd,
    breeze,
    humid,
    warmth,
    breeze * d2,
    humid * d2,
    breeze * warmth,
    cd * warmth,
    humid * y2,
    humid * y1,
    clamp(spread / 3, 0, 3),
  ]
  const features = [...offsets, ...terms.map((n) => clamp(n, -3, 3))]
  const correction = dot(model.weights, features)
  let value = center + clamp(correction, -5, 5)
  if (model.trees) {
    let delta = model.trees.init
    for (const tree of model.trees.forest) {
      let node = tree[0]
      while (node[0] >= 0) node = tree[Math.fround(features[node[0]]) <= node[1] ? node[2] : node[3]]
      delta += node[1]
    }
    value = (value + center + clamp(delta, -5, 5)) / 2
  }
  const binSpread = Math.round(spread * 1e7) / 1e7
  const bin = model.cut.filter((v) => binSpread >= v).length
  return { value: field === 'wind' ? Math.max(value, 0) : value, width: model.band[bin], spread }
}
export function wetProbability(g: Grid, t: number, lead: number) {
  const family = grouped(g.rain),
    rh = quantile(grouped(g.rh)),
    wind = quantile(grouped(g.wind))
  if (family.length < 4 || !isNum(rh) || !isNum(wind)) return
  const wet = family.filter((a) => a >= 0.1).length / family.length
  const heavy = family.filter((a) => a >= 0.5).length / family.length
  const amount = mean(family.map((v) => Math.min(v, 8)))!
  const year = yearAngle(t)
  const features = [
    1,
    wet,
    Math.sqrt(wet),
    heavy,
    Math.log1p(5 * amount),
    clamp((rh - 80) / 15, -3, 2),
    Math.min(wind / 5, 3),
    Math.sin(year),
    Math.cos(year),
    ...g.rain.map((x) => Math.log1p(5 * clamp(x ?? 0, 0, 8))),
  ]
  return 100 / (1 + Math.exp(-dot(fit.wet[lead - 1], features)))
}
export function localEstimate(data: Inputs, t: number, hours: number, next: Inputs) {
  const d = clamp(hours / 24, 1, 5),
    a = Math.floor(d),
    b = Math.ceil(d)
  const calc = (lead: number) => {
    const g = localGrid(data, lead)
    const temp = estimate(g, t, lead, 'temp'),
      wind = estimate(g, t, lead, 'wind')
    const endpoint = localGrid(next, lead)
    return {
      temp: temp?.value,
      wind: wind?.value,
      width: temp?.width,
      pop: wetProbability({ ...endpoint, rain: g.rain }, t + 3600000, lead),
    }
  }
  const left = calc(a)
  if (a === b) return left
  const right = calc(b)
  const interpolate = (k: keyof typeof left) => {
    const x = left[k],
      y = right[k]
    return isNum(x) && isNum(y) ? x + (d - a) * (y - x) : (x ?? y)
  }
  return {
    temp: interpolate('temp'),
    wind: interpolate('wind'),
    width: interpolate('width'),
    pop: interpolate('pop'),
  }
}
