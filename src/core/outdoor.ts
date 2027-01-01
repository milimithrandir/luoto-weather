import type { Day, Lang } from './types.ts'
import { bestWindow, type WindowOptions } from './forecast.ts'
import { localDate } from './time.ts'
import { isNum } from './math.ts'

export const planningLimits = {
  rain: [0.1, 0.5, 1, 2],
  wind: [4, 6, 8, 10],
  gust: [8, 10, 12, 15],
} as const
export type Limit = keyof typeof planningLimits
export type Plan = {
  length: 1 | 2 | 3
  daylightOnly: boolean
  rain?: number
  wind?: number
  gust?: number
}
export const initialPlan: Plan = { length: 3, daylightOnly: false }
export function hasLimits(plan: Plan) {
  return [plan.rain, plan.wind, plan.gust].some(isNum)
}

// A planning filter only. Never infer or suppress an official warning
// from an hourly model gust. Use the calendar date in Finland.
// https://www.ilmatieteenlaitos.fi/tuulivaroitukset
export function gustLimit(t: number) {
  const month = Number(localDate(t).slice(5, 7))
  return month >= 5 && month <= 10 ? 15 : 20
}

type Options = WindowOptions & Partial<Plan>
function withinLimits(day: Day, at: number, options: Options) {
  const n = options.length ?? 3
  // Enumerate complete periods. A limit on the total amount must never be
  // tested on an average rate or just the first hour of the period.
  const possible = day.hours.flatMap((_, i) => {
    const hours = day.hours.slice(i, i + n)
    if (hours.length !== n) return []
    const candidate = bestWindow({ ...day, hours }, at, options)
    if (!candidate) return []
    const gusts = hours.map((h) => h.gust)
    const gust = gusts.every(isNum) ? Math.max(...gusts) : undefined
    if (isNum(options.rain) && candidate.rain >= options.rain - 1e-10) return []
    if (isNum(options.wind) && candidate.wind >= options.wind) return []
    if (isNum(options.gust) && (!isNum(gust) || gust >= options.gust)) return []
    return [{ ...candidate, gust }]
  })
  return possible.sort((a, b) => a.score - b.score)[0]
}

// Ranking the least wet period still yields a winner when every hour is
// heavy snow. Apply eligibility first, keeping the time gaps intact.
export function outdoorWindow(day: Day, at: number, options: Options) {
  const hours = day.hours.filter((h) => h.condition !== 'heavy' && h.condition !== 'snowfall')
  const light = { ...day, hours }
  const filtered = {
    ...light,
    hours: hours.filter((h) => Math.max(h.wind ?? 0, h.gust ?? 0) < gustLimit(h.time)),
  }
  const slot = withinLimits(filtered, at, options)
  if (slot) return { slot }
  if (bestWindow(filtered, at, options)) return { reason: 'limits' as const }
  if (filtered.hours.length !== hours.length && bestWindow(light, at, options))
    return { reason: 'wind' as const }
  if (options.warnings?.length && bestWindow(filtered, at, { ...options, warnings: undefined }))
    return { reason: 'warning' as const }
  if (hours.length !== day.hours.length && bestWindow(day, at, options))
    return { reason: 'precipitation' as const }
  if (options.daylightOnly && bestWindow(filtered, at, { ...options, daylightOnly: false }))
    return { reason: 'dark' as const }
  return { reason: 'empty' as const }
}

export function noWindow(reason: ReturnType<typeof outdoorWindow>['reason'], lang: Lang) {
  const fi = lang === 'fi'
  switch (reason) {
    case 'warning':
      return fi
        ? 'Kaikille sopiville jaksoille on annettu varoitus.'
        : 'An FMI warning covers every matching period.'
    case 'precipitation':
      return fi
        ? 'Kaikille muuten sopiville jaksoille ennustetaan runsasta vesi- tai lumisadetta.'
        : 'Every otherwise suitable period includes heavy rain or snow.'
    case 'limits':
      return fi
        ? 'Yksikään jakso ei täytä valitsemiasi rajoja kaikilta osin. Kokeile lyhyempää jaksoa tai muuta rajoja.'
        : 'No period has complete forecasts within your limits. Try a shorter period or adjust the limits.'
    case 'wind':
      return fi
        ? 'Kaikille muuten sopiville jaksoille ennustetaan voimakasta tuulta tai kovia puuskia.'
        : 'Strong winds or gusts are forecast in every otherwise suitable period.'
    case 'dark':
      return fi
        ? 'Valoisaan aikaan ei löydy sopivaa jaksoa.'
        : 'No matching period fits entirely in daylight.'
    default:
      return fi
        ? 'Sopivaa jaksoa ei löytynyt. Kokeile toista ajankohtaa.'
        : 'No matching period. Try a different length or day.'
  }
}
