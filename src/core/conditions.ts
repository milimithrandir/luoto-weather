import type { Condition, Fields, Observation, Hour } from './types.ts'
import { isNum, mean } from './math.ts'

export const wetTypes: Condition[] = [
  'drizzle',
  'rain',
  'heavy',
  'sleet',
  'snow',
  'snowfall',
  'freezing',
  'thunder',
  'hail',
  'pellets',
]
export const isWet = (condition: Condition) => wetTypes.includes(condition)
function cover(c?: number): Condition {
  if (!isNum(c)) return 'unknown'
  if (c < 10) return 'clear'
  if (c < 33) return 'fair'
  if (c < 67) return 'partly'
  if (c < 90) return 'cloudy'
  return 'overcast'
}
export function phase(x: Fields): Condition {
  const { temp: t, rain: p, form, snow } = x
  if (form === 4 || form === 5) return 'freezing'
  if (form === 3 || (form == null && isNum(t) && (t <= -0.4 || (t < 1.6 && (snow ?? 0) > 0.35 * (p ?? 0)))))
    return (p ?? 0) >= 1.2 ? 'snowfall' : 'snow'
  if (form === 2 || (form == null && isNum(t) && t < 1.2)) return 'sleet'
  if ((p ?? 0) >= 3) return 'heavy'
  if (form === 0 || (p ?? 0) < 0.35) return 'drizzle'
  return 'rain'
}
export function condition(x: Fields): Condition {
  if ((x.thunder ?? 0) >= 40) return 'thunder'
  if ((x.pop ?? 0) >= 50 || ((x.rain ?? 0) >= 0.12 && (x.pop ?? 50) >= 35) || (x.rain ?? 0) >= 0.75)
    return phase(x)
  if ((x.vis ?? Infinity) < 1000) return 'fog'
  if ((x.vis ?? Infinity) < 3000 && (x.rh ?? 0) > 93) return 'mist'
  return cover(x.cloud)
}
export function observedCondition(o: Observation, fallback: Condition): Condition {
  const code = o.wawa ?? -1
  // WMO Manual on Codes, table 4680 (automatic stations). Codes 20–26
  // are events that ended before the observation, not current precipitation.
  if (code === 99) return 'tornado'
  if (code >= 90 && code <= 96) return 'thunder'
  if (code === 89) return 'hail'
  if (code >= 74 && code <= 76) return 'pellets'
  if ([47, 48, 54, 55, 56, 64, 65, 66].includes(code)) return 'freezing'
  if ([67, 68].includes(code)) return 'sleet'
  if ([46, 73, 87].includes(code)) return 'snowfall'
  if ([45, 70, 71, 72, 77, 78, 85, 86].includes(code)) return 'snow'
  if ([50, 51, 52, 53, 57, 61, 81].includes(code)) return 'drizzle'
  if ([44, 63, 83, 84].includes(code)) return 'heavy'
  if ([43, 58, 60, 62, 82].includes(code)) return 'rain'
  if (code === 42) return o.temp < 0 ? 'snowfall' : 'heavy'
  if ((o.rate ?? 0) >= 0.1 || [40, 41, 80].includes(code)) return phase({ temp: o.temp, rain: o.rate })
  if ((code >= 30 && code <= 35) || (o.vis ?? Infinity) < 1000) return 'fog'
  if (code === 10 || ((o.vis ?? Infinity) < 3000 && (o.rh ?? 0) > 93)) return 'mist'
  if (isNum(o.cloud)) return cover(o.cloud)
  // The weather sensor works and detects no precipitation. Missing cloud
  // data must not let the forecast report rain or snow as current.
  // A zero gauge rate is no such evidence. Gauges miss light precipitation.
  return code >= 0 && isWet(fallback) ? 'unknown' : fallback
}
export function dayCondition(hours: Hour[], amount?: number): Condition {
  const wet = hours.filter((h) => isWet(h.condition))
  const likely = hours.filter((h) => (h.pop ?? 0) >= 45)
  if (hours.some((h) => (h.thunder ?? 0) >= 50)) return 'thunder'
  if (wet.length && (likely.length || wet.length >= 2 || (amount ?? 0) >= 0.8)) {
    const totals = new Map<Condition, number>()
    for (const h of wet) {
      const type = h.condition === 'heavy' ? 'rain' : h.condition === 'snowfall' ? 'snow' : h.condition
      totals.set(type, (totals.get(type) ?? 0) + Math.max(0.05, h.rain ?? 0))
    }
    const leading = [...totals].sort((a, b) => b[1] - a[1])[0][0]
    if (leading === 'rain' && wet.filter((h) => h.condition === 'heavy').length >= 2) return 'heavy'
    if (leading === 'snow' && wet.filter((h) => h.condition === 'snowfall').length >= 2) return 'snowfall'
    return leading
  }
  if (hours.filter((x) => x.condition === 'fog').length > hours.length / 3) return 'fog'
  const daylight = hours.filter((h) => h.day)
  return cover(mean((daylight.length ? daylight : hours).map((h) => h.cloud)))
}
