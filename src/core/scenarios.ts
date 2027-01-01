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
const tests: Record<
  EventKey,
  { axis: 'temp' | 'rain' | 'wind'; applies: (v: number[], fraction: number) => boolean }
> = {
  wet: { axis: 'rain', applies: (v) => v.some((n) => n >= 0.1) },
  one: { axis: 'rain', applies: (v, f) => v.reduce((sum, n, i) => sum + (i ? n : n * f), 0) >= 1 - 1e-8 },
  five: { axis: 'rain', applies: (v, f) => v.reduce((sum, n, i) => sum + (i ? n : n * f), 0) >= 5 - 1e-8 },
  burst: { axis: 'rain', applies: (v) => v.some((n) => n >= 2) },
  freeze: { axis: 'temp', applies: (v) => v.some((n) => n <= 0) },
  wind: { axis: 'wind', applies: (v) => v.some((n) => n >= 10) },
}

// Member index is stable across valid hours in one ensemble. Exclude members
// with missing values and require enough of the original system to compare.
export function likelihood(
  groups: EnsembleGroup[] | undefined,
  times: number[],
  event: EventKey,
  at = 0,
): Counts {
  const result: Counts = { count: 0, systems: 0 }
  if (!groups?.length || !times.length) return result
  const { axis, applies } = tests[event]
  const fraction = clamp((times[0] + HOUR - at) / HOUR, 0, 1)
  const probabilities: number[] = []
  for (const g of groups) {
    const table = g[axis]
    if (!table) continue
    let matches = 0,
      n = 0
    const values: number[] = []
    for (let i = 0; i < g.count; i++) {
      values.length = 0
      for (const t of times) {
        const x = table[t]?.[i]
        if (!isNum(x)) break
        values.push(x)
      }
      if (values.length !== times.length) continue
      if (applies(values, fraction)) matches++
      n++
    }
    if (n >= Math.max(3, 0.6 * g.count)) {
      probabilities.push((100 * matches) / n)
      result.count += n
      result.systems++
    }
  }
  result.pop = mean(probabilities)
  return result
}
export function riskTable(groups: EnsembleGroup[] | undefined, day: Day, at: number) {
  const times = day.partial ? [] : day.hours.map((h) => h.time)
  return Object.fromEntries(eventNames.map((k) => [k, likelihood(groups, times, k, at)])) as Record<
    EventKey,
    Counts
  >
}
