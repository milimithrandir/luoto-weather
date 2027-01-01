import { getTimes, getPosition } from 'suncalc'
import type { Lang, Place, Sun } from './types.ts'
export const HOUR = 3600000,
  MIN = 60000,
  DAY = 24 * HOUR
export const zone = 'Europe/Helsinki'
export const atHour = (t: number) => Math.floor(t / HOUR) * HOUR
export const iso = (t: number) => new Date(t).toISOString().replace('.000Z', 'Z')
const formatter = new Intl.DateTimeFormat('sv-SE', {
  timeZone: zone,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})
export const localDate = (t: number) => formatter.format(t).slice(0, 10)
export const clock = (t: number) => formatter.format(t).slice(-5)
export const hh = (t: number) => +clock(t).slice(0, 2)
export function formatted(t: number, lang: Lang, options: Intl.DateTimeFormatOptions) {
  return new Intl.DateTimeFormat(lang === 'fi' ? 'fi-FI' : 'en-GB', { ...options, timeZone: zone }).format(t)
}
export const weekday = (t: number, lang: Lang, short = false) =>
  cap(formatted(t, lang, { weekday: short ? 'short' : 'long' }))
export const dayMonth = (t: number, lang: Lang, long = false) =>
  formatted(t, lang, { month: long ? 'long' : 'short', day: 'numeric' })
export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
export function offset(t: number) {
  const [h, m] = clock(t).split(':').map(Number)
  return (Date.parse(localDate(t) + 'T00:00:00Z') + h * HOUR + m * MIN - Math.floor(t / MIN) * MIN) / MIN
}
// Finnish clocks switch at 03/04 local time. Re-evaluating the UTC offset
// at local midnight gives the correct boundary on both 23 and 25 hour days.
export function midnight(t: number, days = 0) {
  const base = Date.parse(localDate(t) + 'T00:00:00Z') + days * DAY
  return base - offset(base - 3 * HOUR) * MIN
}
export function solar(t: number, p: Place): Sun {
  const noon = midnight(t) + 12 * HOUR
  const s = getTimes(new Date(noon), p.lat, p.lon, 0, offset(noon))
  const rise = s.sunrise?.getTime(),
    set = s.sunset?.getTime()
  if (s.alwaysDown) return { polar: 'down', minutes: 0 }
  if (s.alwaysUp) return { polar: 'up', minutes: 1440 }
  return { rise, set, minutes: rise && set ? Math.round(((set - rise + DAY) % DAY) / MIN) : undefined }
}
export const isDay = (t: number, p: Place) => getPosition(new Date(t), p.lat, p.lon).altitude > -0.28
export const keyFor = (p: Place) => p.lat.toFixed(4) + ',' + p.lon.toFixed(4)
export function distance(a: Pick<Place, 'lat' | 'lon'>, b: Pick<Place, 'lat' | 'lon'>) {
  const rad = Math.PI / 180
  const f =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lon - a.lon) * rad) / 2) ** 2
  return 12742 * Math.asin(Math.min(1, Math.sqrt(f)))
}
export const withinFinland = (p: Place) =>
  Number.isFinite(p?.lat) &&
  Number.isFinite(p?.lon) &&
  p.lat >= 59.4 &&
  p.lat <= 70.15 &&
  p.lon >= 19.0 &&
  p.lon <= 31.65 &&
  typeof p.name === 'string' &&
  p.name.length > 0 &&
  p.name.length <= 100 &&
  typeof p.region === 'string'
