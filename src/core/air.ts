import type { AirKey, AirSample, AirTable, Day } from './types.ts'
import { HOUR } from './time.ts'
import { isNum } from './math.ts'

export const pollens = ['birch_pollen', 'alder_pollen', 'grass_pollen', 'mugwort_pollen'] as const
export type AirIndicator = AirKey | 'pollen'
export function airSeries(air: AirTable, day: Day, at: number) {
  const first = Math.max(day.start, Math.floor(at / HOUR) * HOUR)
  const times = Array.from({ length: Math.max(0, (day.end - first) / HOUR) }, (_, i) => first + HOUR * i)
  function read(sample: AirSample | undefined, field: AirIndicator) {
    if (!sample) return
    if (field !== 'pollen') return sample[field]
    const counts = pollens.map((f) => sample[f])
    if (counts.every(isNum)) return counts.reduce((x, v) => x + v, 0)
  }
  function series(field: AirIndicator) {
    const values = times.map((t) => read(air[t], field))
    const count = values.filter(isNum).length
    // A peak requires every hour in the selected span. The time selector
    // still exposes all actual model values when a forecast ends mid-day.
    const max = times.length && values.every(isNum) ? Math.max(...values) : undefined
    const peak = isNum(max) && max > 0 ? times[values.indexOf(max)] : undefined
    return { values, count, max, peak }
  }
  return { times, series }
}
