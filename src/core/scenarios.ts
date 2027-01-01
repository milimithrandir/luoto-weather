import type { Day, EnsembleGroup } from './types.ts'
import { HOUR } from './time.ts'
import { isNum, mean, clamp } from './math.ts'

export const eventNames = ['wet', 'one', 'five', 'burst', 'freeze', 'wind'] as const
export type EventKey = (typeof eventNames)[number]
export type Counts = { pop?: number; count: number; systems: number }
export const ensembleNames: Record<string, string> = {
  ecmwf_ifs_europe_ensemble: 'ECMWF IFS',
  ecmwf_aifs_europe_ensemble: 'ECMWF AIFS',
  ncep_gefs_seamless: 'NOAA GEFS',
  icon_seamless_eps: 'DWD ICON',
  ukmo_global_ensemble_20km: 'UK Met Office',
  cmc_gem_geps: 'ECCC GEPS',
}

type Axis = 'temp' | 'rain' | 'wind'
type Statistic = (values: number[], fraction: number) => number
type Distribution = { values: number[][]; count: number }
const total: Statistic = (v, f) => v.reduce((sum, n, i) => sum + (i ? n : n * f), 0)

// The member index stays fixed along a path. Apply the statistic before
// pooling. A sum of hourly percentiles describes no particular weather path.
function sample(
  groups: EnsembleGroup[] | undefined,
  times: number[],
  at: number,
  axis: Axis,
  evaluate: Statistic,
): Distribution {
  const values: number[][] = []
  let count = 0
  if (!times.length || !groups?.length) return { values, count }
  const fraction = clamp((times[0] + HOUR - at) / HOUR, 0, 1)
  for (const g of groups) {
    const table = g[axis]
    if (!table) continue
    const eligible: number[] = []
    const path: number[] = []
    for (let i = 0; i < g.count; i++) {
      path.length = 0
      for (const t of times) {
        const x = table[t]?.[i]
        if (!isNum(x)) break
        path.push(x)
      }
      if (path.length === times.length) eligible.push(evaluate(path, fraction))
    }
    if (eligible.length >= Math.max(3, 0.6 * g.count)) {
      values.push(eligible)
      count += eligible.length
    }
  }
  return { values, count }
}
const tests: Record<EventKey, [Axis, Statistic]> = {
  wet: ['rain', (v) => Number(v.some((n) => n >= 0.1))],
  one: ['rain', (v, f) => Number(total(v, f) >= 1 - 1e-8)],
  five: ['rain', (v, f) => Number(total(v, f) >= 5 - 1e-8)],
  burst: ['rain', (v) => Number(v.some((n) => n >= 2))],
  freeze: ['temp', (v) => Number(v.some((n) => n <= 0))],
  wind: ['wind', (v) => Number(v.some((n) => n >= 10))],
}
export function likelihood(
  groups: EnsembleGroup[] | undefined,
  times: number[],
  event: EventKey,
  at = 0,
): Counts {
  const { values, count } = sample(groups, times, at, ...tests[event])
  const pop = mean(values.map((v) => (100 * v.reduce((a, b) => a + b, 0)) / v.length))
  return { count, systems: values.length, pop }
}
export function riskTable(groups: EnsembleGroup[] | undefined, day: Day, at: number) {
  const times = day.partial ? [] : day.hours.map((h) => h.time)
  return Object.fromEntries(eventNames.map((k) => [k, likelihood(groups, times, k, at)])) as Record<
    EventKey,
    Counts
  >
}

export const rangeNames = ['high', 'low', 'rain', 'wind'] as const
export type RangeKey = (typeof rangeNames)[number]
export type MemberRange = { p10?: number; median?: number; p90?: number; count: number; systems: number }
const ranges: Record<RangeKey, [Axis, Statistic]> = {
  high: ['temp', (v) => Math.max(...v)],
  low: ['temp', (v) => Math.min(...v)],
  rain: ['rain', total],
  wind: ['wind', (v) => Math.max(...v)],
}

function interval({ values, count }: Distribution): MemberRange {
  const systems = values.length
  if (!systems) return { count, systems }
  const rows = values
    .flatMap((series) => series.map((v) => ({ v, weight: 1 / (systems * series.length) })))
    .sort((a, b) => a.v - b.v)
  // Weighted empirical quantiles. Each qualifying system contributes one
  // equal share even when it has substantially more members than another.
  function percentile(target: number) {
    let mass = 0
    for (const { v, weight } of rows) {
      mass += weight
      if (mass + 1e-12 >= target) return v
    }
    return rows[rows.length - 1].v
  }
  return { count, systems, p10: percentile(0.1), median: percentile(0.5), p90: percentile(0.9) }
}
export function dailyRanges(groups: EnsembleGroup[] | undefined, day: Day, at: number) {
  const times = day.partial ? [] : day.hours.map((h) => h.time)
  return Object.fromEntries(
    rangeNames.map((k) => [k, interval(sample(groups, times, at, ...ranges[k]))]),
  ) as Record<RangeKey, MemberRange>
}
