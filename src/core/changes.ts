import type { Day, Report } from './types.ts'
import { HOUR, atHour, keyFor } from './time.ts'
import { isNum } from './math.ts'

type HourlyValues = { time: number; temp: number; wind?: number; rain?: number }
type Summary = { high: number; low: number; rain?: number; wind?: number }
export const changeFields = ['high', 'low', 'rain', 'wind'] as const
export type ChangeField = (typeof changeFields)[number]
export type PreviousForecast = {
  place: string
  at: number
  asOf: number
  inputs: string
  // Keep the hourly values for an exact comparison of the rest of today.
  // The other days use the original full-day estimates as displayed.
  hours: HourlyValues[]
  days: Record<string, Summary>
}
const inputs = (r: Report) =>
  [[...r.sources].sort().join(','), r.ensembleSize, [...r.omittedRain].sort().join(',')].join('|')
const eligible = (r: Report) => !r.stale && r.sources.length >= 4 && r.hours.length > 2
function wholeDay(d: Day): Summary {
  return {
    high: d.high,
    low: d.low,
    rain: d.rain,
    wind: d.hours.every((h) => isNum(h.wind)) ? d.wind : undefined,
  }
}
export function keepForecasts(previous: PreviousForecast[], r: Report) {
  const place = keyFor(r.place)
  const recent = previous
    .filter((v) => v.place === place && v.at <= r.at && v.at >= r.at - 36 * HOUR)
    .sort((a, b) => b.at - a.at)
  const first = recent[0]
  if (!eligible(r) || (first && (r.at - first.at < 3 * HOUR || r.asOf <= first.asOf))) return recent
  const days = Object.fromEntries(
    r.days.filter((d) => !d.isToday && !d.partial).map((d) => [d.date, wholeDay(d)]),
  )
  const hours = r.hours
    .filter((h) => h.time > r.at && h.time <= r.at + 62 * HOUR && !h.observed)
    .map(({ time, temp, wind, rain }) => ({ time, temp, wind, rain }))
  return [{ place, at: r.at, asOf: r.asOf, inputs: inputs(r), days, hours }, ...recent].slice(0, 13)
}
function remainder(hours: HourlyValues[], from: number, to: number): Summary | undefined {
  const hs = hours.filter((h) => h.time >= from && h.time < to)
  if (
    hs.length < 2 ||
    hs.length !== (to - from) / HOUR ||
    hs.some((h, i) => h.time !== from + i * HOUR || !isNum(h.temp))
  )
    return
  const temp = hs.map((h) => h.temp)
  const wind = hs.map((h) => h.wind),
    rain = hs.map((h) => h.rain)
  return {
    high: Math.max(...temp),
    low: Math.min(...temp),
    wind: wind.every(isNum) ? Math.max(...wind) : undefined,
    rain: rain.every(isNum) ? rain.reduce((a, b) => a + b, 0) : undefined,
  }
}
export function changes(previous: PreviousForecast[], r: Report, day: Day) {
  if (!eligible(r) || day.partial) return
  const prior = previous
    .filter(
      (v) =>
        v.place === keyFor(r.place) && r.asOf > v.asOf && r.at - v.at >= 3 * HOUR && r.at - v.at <= 36 * HOUR,
    )
    .sort((a, b) => Math.abs(r.at - a.at - 6 * HOUR) - Math.abs(r.at - b.at - 6 * HOUR))
  const from = day.isToday ? atHour(r.at) + HOUR : day.start
  const current = day.isToday ? remainder(day.hours, from, day.end) : wholeDay(day)
  if (!current) return
  for (const copy of prior) {
    const was = day.isToday ? remainder(copy.hours, from, day.end) : copy.days[day.date]
    if (!was) continue
    const rows = changeFields.flatMap((k) => {
      const a = was[k],
        b = current[k]
      if (!isNum(a) || !isNum(b)) return []
      // Differences agree with the rounded numbers shown alongside them.
      const display = (x: number) => Math.sign(x) * Math.round(Math.abs(x) * 10)
      return [
        { key: k, before: display(a) / 10, now: display(b) / 10, delta: (display(b) - display(a)) / 10 },
      ]
    })
    if (rows.length) return { at: copy.at, from, to: day.end, rows, inputsChanged: copy.inputs !== inputs(r) }
  }
}
