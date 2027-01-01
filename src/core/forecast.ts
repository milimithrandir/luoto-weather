import type {
  Bundle,
  Day,
  EnsembleGroup,
  Fields,
  Hour,
  Nowcast,
  Observation,
  Report,
  Source,
} from './types.ts'
import { HELSINKI, MODEL_INFO, models, groups } from './types.ts'
import { clamp, feels, isNum, last, mean, quantile, vector, weighted } from './math.ts'
import { atHour, distance, hh, HOUR, isDay, localDate, midnight, MIN, solar } from './time.ts'
import { condition, dayCondition, observedCondition } from './conditions.ts'
import { rainOutliers, screenedBundle } from './quality.ts'
import { likelihood } from './scenarios.ts'
import { localEstimate, type Inputs } from './local.ts'

export function inputAt(b: Bundle, t: number): Inputs {
  const result: Inputs = {}
  for (const key of Object.keys(b.members) as Source[]) {
    const r = b.members[key]?.[t]
    if (r) result[key] = r
  }
  return result
}
function byFamily(x: Inputs, field: keyof Fields) {
  const families = new Map<string, number[]>()
  for (const m of models) {
    const value = x[m]?.[field]
    if (!isNum(value)) continue
    const name = MODEL_INFO[m][2]
    const v = families.get(name) ?? []
    v.push(value)
    families.set(name, v)
  }
  return [...families.values()].map((v) => mean(v)!)
}
function direction(x: Inputs, short: boolean) {
  const groups = new Map<string, [number | undefined, number][]>()
  for (const m of models) {
    const a = groups.get(MODEL_INFO[m][2]) ?? []
    a.push([x[m]?.dir, 1])
    groups.set(MODEL_INFO[m][2], a)
  }
  const dirs = [...groups.values()].map((g) => [vector(g), 1] as [number | undefined, number])
  return vector([
    [x.fmi?.dir, short ? 4 : 3],
    [x.met?.dir, short ? 2 : 1],
    [x.meps?.dir, short ? 1 : 0],
    ...dirs,
  ])
}
// MET's late range instantaneous values are six-hourly. Interpolate only
// continuous quantities for blending. Display and score only native MET rows.
function smoothMet(b: Bundle, t: number): Fields | undefined {
  const a = b.members.met
  if (!a || a[t]) return a?.[t]
  const before = Math.floor(t / (6 * HOUR)) * 6 * HOUR
  const p = a[before],
    q = a[before + 6 * HOUR],
    r = (t - before) / (6 * HOUR)
  if (!p || !q) return
  const value: Fields = {}
  for (const k of ['temp', 'rh', 'cloud', 'wind', 'pressure', 'low', 'high'] as const) {
    const lo = p[k],
      hi = q[k]
    if (isNum(lo) && isNum(hi)) value[k] = lo + (hi - lo) * r
  }
  value.dir = vector([
    [p.dir, 1 - r],
    [q.dir, r],
  ])
  return value
}
function predicted(x: Inputs, k: keyof Fields, lead: number) {
  const mid = quantile(byFamily(x, k))
  // Treat MET’s post-processed forecast and MEPS as one regional input.
  const region = weighted([
    [x.met?.[k], 0.72],
    [x.meps?.[k], 0.28],
  ])
  const localWeight = lead <= 12 ? 0.43 : lead <= 54 ? 0.34 : 0.27
  return weighted([
    [x.fmi?.[k], localWeight],
    [region, lead < 54 ? 0.27 : 0.16],
    [mid, lead <= 12 ? 0.3 : lead <= 54 ? 0.39 : 0.57],
  ])
}
export function ensembleWet(groups: EnsembleGroup[] | undefined, times: number[]) {
  return likelihood(groups, times, 'wet')
}
function rawBand(groups: EnsembleGroup[] | undefined, t: number) {
  if (!groups?.length) return
  const widths = groups.map((g) => {
    const v = (g.temp[t] ?? []).filter(isNum)
    if (v.length < 3) return
    return (quantile(v, 0.9)! - quantile(v, 0.1)!) / 2
  })
  return mean(widths)
}
function radarRate(n: Nowcast | undefined, start: number, end: number) {
  if (!n || end <= start) return
  let amount = 0,
    elapsed = 0
  for (const p of n.points) {
    const ms = Math.min(end, p.time + 5 * MIN) - Math.max(start, p.time)
    if (ms > 0) {
      elapsed += ms
      amount += ms * p.rate
    }
  }
  if (elapsed < 0.5 * (end - start)) return
  return amount / elapsed
}
function amounts(
  x: Inputs,
  t: number,
  at: number,
  b: Bundle,
  nowcast: Nowcast | undefined,
  localPop?: number,
) {
  const lead = Math.max((t - at) / HOUR, 0),
    soon = clamp(1 - lead / 18, 0, 1)
  const regional = weighted([
    [x.met?.rain, 0.75],
    [x.meps?.rain, 0.25],
  ])
  const pool = byFamily(x, 'rain')
  const globalAmount = weighted([
    [mean(pool), 0.6],
    [quantile(pool), 0.4],
  ])
  const forecast = weighted([
    [x.fmi?.rain, 0.26 + 0.16 * soon],
    [regional, 0.16 + 0.15 * soon],
    [globalAmount, 0.58 - 0.31 * soon],
  ])
  const e = ensembleWet(b.ensemble, [t])
  const ensembleChance = e.pop ?? mean(byFamily(x, 'pop'))
  const wet = weighted([
    [localPop, 0.48],
    [ensembleChance, 0.52],
    [x.met?.pop, 0.2 + 0.65 * soon],
  ])
  const rate = radarRate(nowcast, Math.max(at, t), t + HOUR)
  let rain = forecast
  if (isNum(rate)) {
    const fraction = lead < 0.25 ? 0.74 : 0.46
    rain = weighted([
      [forecast, 1 - fraction],
      [rate, fraction],
    ])
  }
  // The current bucket covers only the remainder of this hour. Amounts
  // scale to its duration. Probabilities keep the original hourly window.
  if (isNum(rain) && t < at) rain *= clamp((t + HOUR - at) / HOUR, 0, 1)
  return { rain, pop: wet, rate }
}
function blend(b: Bundle, t: number, at: number, local: boolean, n?: Nowcast) {
  const x = inputAt(b, t),
    lead = clamp((t - at) / HOUR, 0, 130)
  const count = Object.values(x).filter((v) => isNum(v.temp)).length
  if (!x.met) x.met = smoothMet(b, t)
  const localFit = local ? localEstimate(x, t, lead, inputAt(b, t + HOUR)) : undefined
  const trusted = clamp(0.24 + (0.76 * lead) / 24, 0, 1)
  const avg = (k: keyof Fields) => predicted(x, k, lead)
  const fitted = (k: 'temp' | 'wind') => {
    const value = localFit?.[k]
    if (!isNum(value)) return avg(k)
    return trusted >= 1
      ? value
      : weighted([
          [value, trusted],
          [avg(k), 1 - trusted],
        ])
  }
  const temp = fitted('temp')
  if (!isNum(temp)) return
  const wind = fitted('wind'),
    gust = avg('gust'),
    rh = avg('rh')
  const { rain, pop, rate } = amounts(x, t, at, b, n, localFit?.pop)
  const field: Fields = {
    temp,
    wind,
    dir: direction(x, lead < 54),
    rain,
    pop,
    rh,
    cloud: avg('cloud'),
    pressure: avg('pressure'),
    gust: isNum(gust) ? Math.max(gust, wind ?? 0) : undefined,
    snow: avg('snow'),
    vis: avg('vis'),
    form: x.fmi?.form,
    thunder: weighted([
      [x.met?.thunder, 0.5],
      [x.fmi?.thunder, 0.5],
    ]),
  }
  const perspectives = byFamily(x, 'temp')
  // Only stations and raw predictions enter the central estimate. The
  // perturbations help describe uncertainty, not extra independent votes.
  const spread =
    perspectives.length >= 3 ? quantile(perspectives, 0.9)! - quantile(perspectives, 0.1)! : undefined
  let width = localFit?.width ?? rawBand(b.ensemble, t)
  if (isNum(width)) width = Math.max(0.35, width * (localFit?.width ? 0.4 + 0.6 * Math.min(1, lead / 24) : 1))
  const hour: Hour = {
    ...field,
    time: t,
    temp,
    feel: feels(temp, wind, rh),
    count,
    localModel: isNum(localFit?.temp),
    condition: condition({ ...field, rain: rate != null && lead < 0.25 ? rate : rain }),
    day: isDay(t, b.place),
    spread,
    band: isNum(width) ? [temp - width, temp + width] : undefined,
    agreement: !isNum(spread) ? 'limited' : spread <= 1.8 ? 'high' : spread <= 3.5 ? 'mixed' : 'low',
  }
  return hour
}
function correctNearTerm(hours: Hour[], o: Observation, at: number) {
  const first = hours[0],
    second = hours[1]
  if (
    !first ||
    !second ||
    first.time !== atHour(at) ||
    second.time - first.time !== HOUR ||
    o.station.distance > 20
  )
    return
  const progress = (at - first.time) / HOUR
  const now = first.temp + (second.temp - first.temp) * progress
  const delta =
    clamp(o.temp - now, -4, 4) *
    clamp(1 - o.station.distance / 22, 0.08, 1) *
    clamp(1 - (at - o.time) / (45 * MIN), 0, 1)
  for (const h of hours) {
    const lead = (h.time - at) / HOUR
    if (lead <= 0 || lead >= 12) continue
    const adjustment = delta * Math.exp(-lead / 4) * (1 - lead / 12)
    h.temp += adjustment
    if (h.band) h.band = [h.band[0] + adjustment, h.band[1] + adjustment]
    h.feel = feels(h.temp, h.wind, h.rh)
    h.condition = condition(h)
  }
}
function measured(h: Hour, o: Observation, at: number, b: Bundle): Hour {
  const current = {
    ...h,
    temp: o.temp,
    wind: o.wind ?? h.wind,
    dir: o.dir ?? h.dir,
    gust: o.gust ?? h.gust,
    rh: o.rh ?? h.rh,
    pressure: o.pressure ?? h.pressure,
    vis: o.vis ?? h.vis,
    cloud: o.cloud ?? h.cloud,
    observed: true,
    condition: observedCondition(o, h.condition),
    day: isDay(at, b.place),
  }
  current.feel = feels(current.temp, current.wind, current.rh)
  return current
}
export function makeDay(b: Bundle, at: number, i: number, hours: Hour[]): Day | undefined {
  const start = midnight(at, i),
    end = midnight(at, i + 1)
  const dayHours = hours.filter((h) => h.time >= start && h.time < end)
  if (!dayHours.length) return
  const expected = (end - Math.max(atHour(at), start)) / HOUR
  const temps = dayHours.map((h) => h.temp)
  const amounts = dayHours.map((h) => h.rain).filter(isNum)
  const winds = dayHours.map((h) => h.wind).filter(isNum)
  const gusts = dayHours.map((h) => h.gust).filter(isNum)
  const pops = dayHours.map((h) => h.pop).filter(isNum)
  const gaps = dayHours.length !== expected
  const total = !gaps && amounts.length === expected ? amounts.reduce((x, y) => x + y, 0) : undefined
  const risk = ensembleWet(b.ensemble, gaps ? [] : dayHours.map((h) => h.time))
  const sun = solar(start + 12 * HOUR, b.place)
  return {
    date: localDate(start),
    start,
    end,
    hours: dayHours,
    high: Math.max(...temps),
    low: Math.min(...temps),
    condition: dayCondition(dayHours, total),
    rain: total,
    pop: risk.pop,
    popMembers: risk.count,
    wind: winds.length ? Math.max(...winds) : undefined,
    gust: gusts.length ? Math.max(...gusts) : undefined,
    sun,
    uncertainty: mean(dayHours.map((h) => h.spread)),
    partial: gaps,
    isToday: i === 0,
    peakPop: pops.length ? Math.max(...pops) : undefined,
  }
}
export function makeReport(b: Bundle, now = Date.now()): Report | undefined {
  const active = new Set(
    Object.entries(b.members)
      .filter(([, table]) => Object.entries(table).some(([t, h]) => +t >= atHour(b.at) && isNum(h.temp)))
      .map(([name]) => name),
  )
  const activeFeeds = new Set(
    Object.entries(groups)
      .filter(([, keys]) => keys.some((k) => active.has(k)))
      .map(([k]) => k),
  )
  const freshReceipts = Object.entries(b.feeds).filter(
    ([k, v]) => v && activeFeeds.has(k) && (!v.error || v.cached),
  )
  const asOf = Math.max(0, ...freshReceipts.map(([, v]) => v!.at)) || b.at
  const stale = now - asOf > 3 * HOUR || b.at < now - 45 * MIN || now < b.at - 5 * MIN
  const at = stale ? Math.min(b.at, asOf) : now
  const omittedRain = rainOutliers(b, atHour(at))
  b = screenedBundle(b, omittedRain)
  const local = distance(b.place, HELSINKI) < 2.5
  const sourceObs = last(b.observations.filter((o) => o.time <= at + MIN))
  const station =
    sourceObs && at - sourceObs.time < 45 * MIN && sourceObs.station.distance <= 30 ? sourceObs : undefined
  const nowcast =
    !stale && b.nowcast && now - (b.feeds.nowcast?.issued ?? 0) < 15 * MIN ? b.nowcast : undefined
  const warnings =
    !stale && now - (b.feeds.alerts?.at ?? 0) < 15 * MIN ? b.warnings?.filter((w) => w.end > now) : undefined
  const hours: Hour[] = []
  for (let i = 0; i <= 120; i++) {
    const entry = blend(b, atHour(at) + i * HOUR, at, local, nowcast)
    if (entry) hours.push(entry)
  }
  // A later hour cannot stand in for current conditions. A fresh station
  // can still establish a current row without inventing hourly predictions.
  if ((!hours.length || hours[0].time !== atHour(at)) && station && hours.length) {
    hours.unshift({
      time: atHour(at),
      temp: station.temp,
      day: isDay(at, b.place),
      observed: true,
      count: 0,
      agreement: 'limited',
      localModel: false,
      condition: 'unknown',
    })
  }
  if (!hours.length || hours[0].time !== atHour(at)) return
  if (station && !hours[0].observed) correctNearTerm(hours, station, at)
  const current = station ? measured(hours[0], station, at, b) : { ...hours[0], day: isDay(at, b.place) }
  const timeline = hours.map((h) => ({ ...h }))
  if (current.time === atHour(at) && station) timeline[0] = { ...current, band: undefined }
  const days = Array.from({ length: 5 }, (_, i) => makeDay(b, at, i, timeline)).filter((d): d is Day => !!d)
  const sources = (Object.keys(b.members) as Source[]).filter((m) =>
    Object.entries(b.members[m]!).some(([t, h]) => +t >= atHour(at) && isNum(h.temp)),
  )
  const ensembleSize =
    b.ensemble?.reduce((sum, g) => sum + (g.temp[atHour(at) + HOUR]?.filter(isNum).length ?? 0), 0) ?? 0
  return {
    place: b.place,
    at,
    current,
    station,
    days,
    hours: timeline,
    warnings,
    nowcast,
    asOf,
    sources,
    ensembleSize,
    omittedRain,
    stale,
  }
}
export type WindowOptions = {
  length?: 1 | 2 | 3
  daylightOnly?: boolean
  warnings?: Report['warnings']
}
export function bestWindow(day: Day, at: number, options: WindowOptions = {}) {
  const length = options.length ?? 3
  const values = day.hours.filter((h) => h.time >= at && isNum(h.pop) && isNum(h.wind) && isNum(h.rain))
  const slots = values
    .map((h, i) => {
      const span = values.slice(i, i + length)
      const end = h.time + length * HOUR
      if (span.length !== length || span[length - 1].time + HOUR !== end) return
      if (options.warnings?.some((w) => w.start < end && w.end > h.time)) return
      if (span.some((v) => ['freezing', 'thunder', 'hail', 'tornado'].includes(v.condition))) return
      const daylight =
        day.sun?.polar === 'up'
          ? length
          : day.sun?.polar === 'down'
            ? 0
            : isNum(day.sun?.rise) && isNum(day.sun?.set)
              ? Math.max(0, Math.min(day.sun.set, end) - Math.max(day.sun.rise, h.time)) / HOUR
              : span.filter((v) => v.day).length
      if (options.daylightOnly && daylight < length) return
      const wet = mean(span.map((v) => v.pop))!,
        rain = span.reduce((s, v) => s + v.rain!, 0)
      const wind = Math.max(...span.map((v) => v.wind!))
      const gust = Math.max(...span.map((v) => v.gust ?? 0))
      const hour = hh(h.time)
      const penalty = hour < 7 || hour > 20 ? 40 : 0
      return {
        start: h.time,
        end,
        times: span.map((v) => v.time),
        rain,
        wind,
        pop: wet,
        daylight,
        score:
          wet + Math.min(50, rain * 24) + wind * 1.8 + Math.max(0, gust - 10) * 2 + penalty - daylight * 5,
      }
    })
    .filter((v): v is NonNullable<typeof v> => !!v)
  return slots.sort((a, b) => a.score - b.score)[0]
}
