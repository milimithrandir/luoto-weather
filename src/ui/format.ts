import type { Condition, Day, Hour, Lang } from '../core/types.ts'
import { isNum } from '../core/math.ts'
import { cap, clock, dayMonth, HOUR, localDate, weekday } from '../core/time.ts'

const words: Record<Condition, [string, string]> = {
  clear: ['Clear', 'Selkeää'],
  fair: ['Mostly clear', 'Melko selkeää'],
  partly: ['Partly cloudy', 'Puolipilvistä'],
  cloudy: ['Mostly cloudy', 'Melko pilvistä'],
  overcast: ['Overcast', 'Pilvistä'],
  mist: ['Mist', 'Utua'],
  fog: ['Fog', 'Sumua'],
  drizzle: ['Light rain', 'Heikkoa sadetta'],
  rain: ['Rain', 'Vesisadetta'],
  heavy: ['Heavy rain', 'Voimakasta sadetta'],
  snow: ['Snow', 'Lumisadetta'],
  snowfall: ['Heavy snow', 'Runsasta lumisadetta'],
  sleet: ['Sleet', 'Räntää'],
  freezing: ['Freezing rain', 'Jäätävää sadetta'],
  thunder: ['Thunderstorms', 'Ukkosta'],
  hail: ['Hail', 'Raekuuroja'],
  pellets: ['Ice pellets', 'Jäärakeita'],
  tornado: ['Tornado', 'Trombi'],
  unknown: ['Unavailable', 'Ei tietoa'],
}
export const describe = (c: Condition, l: Lang, day = false) =>
  day && c === 'clear' ? (l === 'fi' ? 'Aurinkoista' : 'Sunny') : words[c][l === 'fi' ? 1 : 0]
export function num(v: number | undefined, l: Lang, d = 0) {
  if (!isNum(v)) return '–'
  const n = Math.abs(v) < 0.5 * 10 ** -d ? 0 : v
  return n
    .toLocaleString(l === 'fi' ? 'fi-FI' : 'en-GB', {
      minimumFractionDigits: d,
      maximumFractionDigits: d,
      useGrouping: false,
    })
    .replace('-', '−')
}
export function degree(v: number | undefined, l: Lang, d = 0) {
  return isNum(v) ? num(v, l, d) + '°' : '–'
}
export const amount = (v: number | undefined, l: Lang) =>
  isNum(v) ? (v > 0 && v < 0.05 ? '<' + num(0.1, l, 1) : num(v, l, v === 0 ? 0 : 1)) + ' mm' : '–'
export const pct = (v: number | undefined, l: Lang) => (isNum(v) ? num(v, l) + '%' : '–')
export const chance = (v: number | undefined, l: Lang) =>
  isNum(v) && v > 0 && v < 0.5 ? '<1%' : isNum(v) && v >= 99.5 && v < 100 ? '>99%' : pct(v, l)
export const briefDate = (time: number, lang: Lang) => weekday(time, lang, true) + ' ' + dayMonth(time, lang)
export function labelHour(t: number, lang: Lang, at: number) {
  return localDate(t) === localDate(at) ? clock(t) : weekday(t, lang, true) + ' ' + clock(t)
}
export function dayTitle(day: Day, l: Lang) {
  return day.isToday ? (l === 'fi' ? 'Tänään' : 'Today') : weekday(day.start + 12 * HOUR, l)
}
export const duration = (minutes: number | undefined, l: Lang) =>
  isNum(minutes) ? Math.floor(minutes / 60) + (l === 'fi' ? ' t ' : ' h ') + (minutes % 60) + ' min' : '–'
export function windText(v: number | undefined, l: Lang, d = 1) {
  return isNum(v) ? num(v, l, d) + ' m/s' : '–'
}
export function headline(hours: Hour[], lang: Lang, at: number) {
  const fi = lang === 'fi',
    first = hours[0]
  if (!first) return ''
  const next = hours.filter((h) => h.time < first.time + 12 * HOUR)
  const wet = next.filter((h) => (h.pop ?? 0) >= 55 && (h.rain ?? 0) >= 0.08)
  const several = wet.length >= 3
  const strongest = [...wet].sort((a, b) => (b.rain ?? 0) - (a.rain ?? 0))[0]
  const dry = next.find(
    (_, i) =>
      i > 0 &&
      i < next.length - 1 &&
      next.slice(i, i + 2).every((t) => (t.pop ?? 100) < 30 && (t.rain ?? 1) < 0.08),
  )
  const drop = next.find((h) => h.temp <= 0 && first.temp > 0)
  const gust = [...next].sort((a, b) => (b.gust ?? 0) - (a.gust ?? 0))[0]
  const t = (h: Hour) => labelHour(h.time, lang, at)
  const main: string[] = []
  if (strongGust(gust))
    main.push(
      fi
        ? `Puuskat yltävät nopeuteen ${windText(gust.gust, lang, 0)} klo ${t(gust)}.`
        : `Gusts reach ${windText(gust.gust, lang, 0)} around ${t(gust)}.`,
    )
  if (drop)
    main.push(
      fi ? `Lämpötila laskee nollaan noin klo ${t(drop)}.` : `Temperatures reach freezing around ${t(drop)}.`,
    )
  if (wet.length) {
    const type =
      strongest.condition === 'snow' || strongest.condition === 'snowfall'
        ? fi
          ? 'Lumisade'
          : 'Snow'
        : strongest.condition === 'sleet'
          ? fi
            ? 'Räntäsade'
            : 'Sleet'
          : fi
            ? 'Sade'
            : 'Rain'
    if (
      wet[0].time > first.time + HOUR &&
      !['drizzle', 'rain', 'sleet', 'heavy', 'snowfall', 'snow', 'thunder', 'freezing'].includes(
        first.condition,
      )
    )
      main.push(
        fi ? `${type} on todennäköistä klo ${t(wet[0])} alkaen.` : `${type} is likely from ${t(wet[0])}.`,
      )
    else if (several && strongest.time > at)
      main.push(
        fi
          ? `${type} on voimakkaimmillaan noin klo ${t(strongest)}.`
          : `${type} peaks around ${t(strongest)}.`,
      )
    if (dry && dry.time > wet[0].time)
      main.push(fi ? `Sade hellittää noin klo ${t(dry)}.` : `A drier spell starts around ${t(dry)}.`)
    if (!main.length)
      main.push(
        fi ? 'Ajoittaista sadetta lähitunteina.' : 'Expect intermittent precipitation in the next few hours.',
      )
  } else if (next.length >= 6 && next.slice(0, 6).every((h) => (h.pop ?? 100) < 30 && (h.rain ?? 1) < 0.08))
    main.push(fi ? 'Lähitunnit ovat todennäköisesti poutaisia.' : 'The next few hours look mostly dry.')
  else if (next.some((h) => (h.pop ?? 0) >= 30))
    main.push(fi ? 'Paikoin voi sataa lähitunteina.' : 'A chance of showers in the next few hours.')
  if (main.length < 2 && next.length > 5) {
    const end = next[5]
    const diff = Math.round(end.temp) - Math.round(first.temp)
    if (Math.abs(diff) >= 2)
      main.push(
        fi
          ? `Lämpötila ${diff > 0 ? 'nousee' : 'laskee'} lukemaan ${degree(end.temp, lang)} klo ${t(end)} mennessä.`
          : `${diff > 0 ? 'Warming' : 'Cooling'} to ${degree(end.temp, lang)} by ${t(end)}.`,
      )
    else if (next.slice(0, 6).every((h) => Math.abs(h.temp - first.temp) <= 1.3)) {
      const med =
        (Math.min(...next.slice(0, 6).map((h) => h.temp)) +
          Math.max(...next.slice(0, 6).map((h) => h.temp))) /
        2
      main.push(
        fi ? `Lämpötila on noin ${num(med, lang)} astetta.` : `Temperatures stay near ${degree(med, lang)}.`,
      )
    }
  }
  return cap(main.slice(0, 2).join(' '))
}
function strongGust(g: Hour | undefined) {
  return g && (g.gust ?? 0) >= 14
}
