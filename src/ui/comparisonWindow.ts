import type { Fields } from '../core/types.ts'
import { isNum } from '../core/math.ts'
import { HOUR } from '../core/time.ts'

export const comparisonRanges = [24, 48, 120] as const
export type ComparisonRange = (typeof comparisonRanges)[number]
export type ComparisonMetric = 'temp' | 'wind' | 'rain' | 'gust'

export function peakIndex(rows: { time: number; items: { luoto?: Fields } }[], metric: ComparisonMetric) {
  // The maximum refers to the displayed hourly curve, independently of
  // any adjustment for full calendar days. Never rank partial forecasts.
  if (!rows.length) return
  const values = rows.map((r) => r.items.luoto?.[metric])
  if (!values.every(isNum) || rows.some((r, i) => r.time !== rows[0].time + i * HOUR)) return
  const high = Math.max(...values)
  if (high === Math.min(...values)) return
  return values.indexOf(high)
}

// Leave enough horizontal space for local time labels on small screens.
export function hourSteps(hours: number, width: number) {
  const narrow = width < 315,
    compact = width < 670
  const step =
    hours <= 24 ? (compact ? 6 : 3) : hours <= 48 ? (compact ? 12 : 6) : narrow ? 30 : compact ? 24 : 12
  return Array.from({ length: Math.ceil(hours / step) }, (_, i) => i * step)
}
