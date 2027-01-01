// Separate estimates for the Kaisaniemi anemometer. Neither estimate
// changes the general report, peak wind forecast or official warnings.
import { HELSINKI, MODEL_INFO, models, type Members, type Model, type Place } from './types.ts'
import { clamp, clean, isNum, mean, quantile } from './math.ts'
import { DAY, HOUR, atHour } from './time.ts'

type Layer = { names: string[]; weights: number[] | null }
type PointFit = Layer & { constant: number | null }
type ChanceFit = Layer & { frequency: number | null; basic: number[] | null }
type Anchor = { point: PointFit; window: ChanceFit }
export type GustFit = { anchors: Anchor[] }
type Pair = { model: number; basic: number }
type Chance = Pair & { vote: number; frequency: number }

const indices = Array.from(new Set(models.map((m) => MODEL_INFO[m][2]))).map((provider) =>
  models.flatMap((m, i) => (MODEL_INFO[m][2] === provider ? [i] : [])),
)
const screen = (m: Model, lead: number) =>
  !(lead >= 2 && ['dmi', 'knmi', 'nordic'].includes(m)) && !(lead >= 4 && m === 'arpege')
const group = (xs: (number | undefined)[]) => indices.map((ids) => mean(ids.map((i) => xs[i]))).filter(isNum)
const dot = (w: number[], x: number[]) => w.reduce((s, v, i) => s + v * x[i], 0)
const prob = (w: number[], x: number[]) => 1 / (1 + Math.exp(-dot(w, x)))
function angles(t: number) {
  const d = new Date(t)
  const day = Math.floor((t - Date.UTC(d.getUTCFullYear(), 0, 1)) / DAY)
  const a = (day * 2 * Math.PI) / 365.25
  const h = (d.getUTCHours() * Math.PI) / 12
  return { a, h, l: Math.sin(a), m: Math.cos(a), u: Math.sin(h), v: Math.cos(h) }
}

function triple(members: Members, t: number, key: Model) {
  const rows = members[key]
  const x = [0, 1, 2].map((i) => clean(rows?.[t + i * HOUR]?.gust, 0, 120))
  if (x.every(isNum)) return Math.max(...x)
}

export function gustChanceAt(row: ChanceFit, members: Members, t: number): Chance | undefined {
  if (!row.weights || !row.basic || !isNum(row.frequency)) return
  const peaks = models.map((k) => (row.names.includes(k) ? triple(members, t, k) : undefined))
  const values = group(peaks.map((p) => (isNum(p) ? Math.min(p, 30) : undefined)))
  if (values.length < 3) return
  const vote = mean(group(peaks.map((p) => (isNum(p) ? Number(p >= 10) : undefined))))!
  const { l, m, u, v } = angles(t)
  const x = [1, (mean(values)! - 10) / 5, vote, l, m, u, v]
  return {
    model: prob(row.weights, x),
    basic: prob(row.basic, x.slice(0, 2)),
    vote,
    frequency: row.frequency,
  }
}

export function gustPointAt(row: PointFit, members: Members, t: number, lead: number): Pair | undefined {
  if (!row.weights || !isNum(row.constant)) return
  const values = models.map((k) => (row.names.includes(k) ? clean(members[k]?.[t]?.gust, 0, 120) : undefined))
  const family = group(values)
  if (family.length < 3) return
  const center = quantile(family)!
  const spread = quantile(family, 0.9)! - quantile(family, 0.1)!
  const data = models.map((k) => (screen(k, lead) ? members[k]?.[t] : undefined))
  const temp = quantile(group(data.map((x) => clean(x?.temp, -80, 55))))
  const wind = quantile(group(data.map((x) => clean(x?.wind, 0, 100))))
  const rh = quantile(group(data.map((x) => clean(x?.rh, 0, 100))))
  const direction = (fn: (d: number) => number) =>
    mean(
      group(
        data.map((x) => {
          const d = clean(x?.dir, 0, 360)
          if (isNum(d)) return fn((d * Math.PI) / 180)
        }),
      ),
    )
  const c = direction(Math.cos),
    s = direction(Math.sin)
  if (!isNum(temp) || !isNum(wind) || !isNum(rh) || !isNum(c) || !isNum(s)) return
  const { a, h, l, m, u, v } = angles(t)
  const f = (wind - 4) / 3,
    g = (rh - 78) / 20,
    b = (temp - 6 + 10 * m + 5 * l) / 8
  const terms = [
    1,
    u,
    v,
    l,
    m,
    u * l,
    u * m,
    v * l,
    v * m,
    Math.cos(2 * h),
    Math.sin(2 * a),
    c,
    s,
    c * l,
    c * m,
    s * l,
    s * m,
    c * f,
    s * f,
    c * c,
    c * s,
    f,
    g,
    b,
    f * v,
    g * v,
    f * b,
    c * b,
    g * m,
    g * l,
    spread / 3,
    (center - 8) / 4,
  ]
  const x = [
    ...values.map((n) => (isNum(n) ? clamp(n - center, -7, 7) : 0)),
    ...terms.map((n) => clamp(n, -3, 3)),
  ]
  return { model: center + clamp(dot(row.weights, x), -5, 5), basic: center + row.constant }
}

// Interpolate the values, never coefficients. Never extend the sample
// beyond 120 hourly slots or mix anchors across a gap in availability.
function steps(place: Place, at: number, t: number, width: 1 | 3) {
  if (
    place.lat !== HELSINKI.lat ||
    place.lon !== HELSINKI.lon ||
    t <= at ||
    t % HOUR !== 0 ||
    t + (width - 1) * HOUR > atHour(at) + 120 * HOUR
  )
    return
  const d = clamp((t + (width * HOUR) / 2 - at) / DAY, 1, 5) - 1
  const left = Math.floor(d),
    right = Math.ceil(d)
  const mix = (a: number, b: number) => a + (d - left) * (b - a)
  return { left, right, mix }
}
export function gustChance(
  fit: GustFit,
  place: Place,
  members: Members,
  at: number,
  t: number,
): Chance | undefined {
  const c = steps(place, at, t, 3)
  if (!c) return
  const a = gustChanceAt(fit.anchors[c.left].window, members, t)
  const b = c.left === c.right ? a : gustChanceAt(fit.anchors[c.right].window, members, t)
  if (!a || !b) return
  return {
    model: c.mix(a.model, b.model),
    basic: c.mix(a.basic, b.basic),
    vote: c.mix(a.vote, b.vote),
    frequency: c.mix(a.frequency, b.frequency),
  }
}
export function gustPoint(
  fit: GustFit,
  place: Place,
  members: Members,
  at: number,
  t: number,
  wind?: number,
): Pair | undefined {
  const c = steps(place, at, t, 1)
  if (!c) return
  const a = gustPointAt(fit.anchors[c.left].point, members, t, c.left + 1)
  const b = c.left === c.right ? a : gustPointAt(fit.anchors[c.right].point, members, t, c.right + 1)
  if (!a || !b) return
  const floor = Math.max(0, isNum(wind) ? wind : 0)
  return { model: Math.max(floor, c.mix(a.model, b.model)), basic: Math.max(floor, c.mix(a.basic, b.basic)) }
}
