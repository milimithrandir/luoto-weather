import fit from '../data/extremes.json' with { type: 'json' }
import dark from '../data/winter.json' with { type: 'json' }
import { HOUR, localDate, midnight } from './time.ts'
import { clamp, isNum } from './math.ts'
import type { Hour } from './types.ts'

export type Peaks = { high: number; low: number; wind?: number }
type Metric = keyof Peaks

// Averaging hourly tracks softens maxima and minima when the timing differs.
// Estimate the expected extreme separately, preserving each hourly forecast.
export function dailyPeaks(hours: Hour[], at: number, index: number, start: number, end: number) {
  const values = hours.map((h) => h.temp)
  const winds = hours.map((h) => h.wind).filter(isNum)
  const gusts = hours.map((h) => h.gust).filter(isNum)
  const raw: Peaks = {
    high: Math.max(...values),
    low: Math.min(...values),
    wind: winds.length ? Math.max(...winds) : undefined,
  }
  if (
    at > start ||
    hours.length !== (end - start) / HOUR ||
    !hours.every((h, i) => h.time === start + HOUR * i && !h.observed && h.localModel)
  )
    return raw

  // Fractional lead in local calendar days. Clock changes do not move a
  // forecast made at midnight between adjacent calibration groups.
  const current = midnight(at)
  const lead = clamp(index - (at - current) / (midnight(at, 1) - current), 0, 4)
  const left = Math.floor(lead)
  const month = +localDate(start).slice(5, 7)
  const summer = month >= 4 && month <= 9
  const offset = (key: Metric) => {
    const { adjustment, validation } = fit[key]
    if (!validation.passed || (!summer && !dark[key].include)) return 0
    return adjustment[left] + (lead - left) * (adjustment[Math.ceil(lead)] - adjustment[left])
  }
  let wind = raw.wind
  if (isNum(wind) && hours.every((h) => h.localWind && isNum(h.wind))) {
    wind += offset('wind')
    // Gusts give an upper limit only with full coverage for this day.
    if (gusts.length === hours.length) wind = Math.max(raw.wind!, Math.min(wind, Math.max(...gusts)))
  }
  const high = raw.high + offset('high'),
    low = raw.low + offset('low')
  if (high === raw.high && low === raw.low && wind === raw.wind) return raw
  return { high, low, wind, hourlyPeaks: raw }
}
