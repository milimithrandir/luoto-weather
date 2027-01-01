// The interactive and printed forecasts use the same release decision,
// clock, screened inputs and three-hour probabilities.
import { isNum } from '../core/math.ts'
import { screenedBundle } from '../core/quality.ts'
import { atHour, HOUR, offset, clock, weekday, localDate } from '../core/time.ts'
import type { Bundle, Lang, Report } from '../core/types.ts'
import { windowEstimates, windowEvents, type WindowEvent } from '../core/windowRisk.ts'
import fit from '../../artifacts/evaluation/windows/coefficients.json' with { type: 'json' }
import verdict from '../../artifacts/evaluation/windows/results.json' with { type: 'json' }
import { num } from './format.ts'

export const offered = windowEvents.filter((k) => (k === 'breeze' ? verdict.offer.wind : verdict.offer.rain))
export type Chances = Partial<Record<WindowEvent, number>>

export function periodReader(b: Bundle, r: Report) {
  const { members } = screenedBundle(b, r.omittedRain)
  const hours = new Map(r.hours.map((h) => [h.time, h]))
  return (start: number) => {
    const rows = [0, 1, 2].map((j) => hours.get(start + j * HOUR))
    const complete = (key: 'rain' | 'wind' | 'gust') => {
      const x = rows.map((h) => h?.[key])
      if (!x.every(isNum)) return
      return key === 'rain' ? x.reduce((a, b) => a + b, 0) : Math.max(...x)
    }
    const probabilities: Chances = {}
    if (!r.stale) {
      const result = windowEstimates(fit, r.place, members, r.at, start)
      for (const k of offered) {
        const v = result[k]?.model
        if (isNum(v)) probabilities[k] = 100 * v
      }
    }
    return { start, probabilities, wind: complete('wind'), gust: complete('gust'), rain: complete('rain') }
  }
}
export type Period = ReturnType<ReturnType<typeof periodReader>>
export function nextPeriods(read: ReturnType<typeof periodReader>, at: number) {
  return Array.from({ length: 8 }, (_, i) => read(atHour(at) + (1 + 3 * i) * HOUR))
}
export function riskLabels(lang: Lang) {
  const fi = lang === 'fi'
  const rain = fi ? 'Sade' : 'Precip.'
  return {
    wet: rain + ' ≥' + num(0.1, lang, 1) + ' mm',
    one: rain + ' ≥1 mm',
    breeze: (fi ? 'Tuuli' : 'Wind') + ' ≥6 m/s',
  }
}

export function periodRange(start: number, lang: Lang) {
  const end = start + 3 * HOUR
  const changed = offset(start) !== offset(end)
  const label = (t: number) => clock(t) + (changed ? ' UTC+' + offset(t) / 60 : '')
  return (
    weekday(start, lang, true) +
    ' ' +
    label(start) +
    '–' +
    (localDate(start) === localDate(end) ? '' : weekday(end, lang, true) + ' ') +
    label(end)
  )
}
