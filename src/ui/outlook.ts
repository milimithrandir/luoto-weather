import type { Day, Hour, Lang } from '../core/types.ts'
import { clock, HOUR, offset, weekday } from '../core/time.ts'
import { isNum } from '../core/math.ts'
import { amount, degree, num, windText } from './format.ts'

// A peak calculated from only the visible subset could understate wind.
// Preserve the daily adjustment, checking completeness for each field.
export function peakSpeed(day: Day, key: 'wind' | 'gust') {
  if (day.partial || !day.hours.length || !isNum(day[key])) return
  return day.hours.every((h) => isNum(h[key])) ? day[key] : undefined
}

// Compare complete calendar days. Treat the remainder of today separately
// so a nearly finished day never wins the "driest" comparison.
export function outlook(days: Day[], lang: Lang) {
  const fi = lang === 'fi'
  const full = days.filter((d) => !d.partial && !d.isToday)
  if (full.length < 3 || full.length !== days.length - 1) return ''
  const day = (d: Day) => weekday(d.start + 12 * HOUR, lang)
  const on = (d: Day) => (fi ? day(d).toLocaleLowerCase('fi') + 'na' : 'on ' + day(d))
  const first = full[0],
    last = full[full.length - 1],
    parts: string[] = []
  const lo = full.reduce((a, b) => (a.high <= b.high ? a : b)),
    hi = full.reduce((a, b) => (a.high >= b.high ? a : b))
  const a = degree(first.high, lang),
    b = degree(last.high, lang)
  const change = last.high - first.high
  if (Math.abs(change) >= 1.5 && hi.high - lo.high - Math.abs(change) < 1.5 && a !== b) {
    parts.push(
      fi
        ? `Päivän ylin lämpötila on ${on(first)} ${a} ja ${on(last)} ${b}.`
        : `Highs ${change > 0 ? 'rise' : 'fall'} from ${a} ${on(first)} to ${b} ${on(last)}.`,
    )
  } else if (hi.high - lo.high < 1.6) {
    const typical = degree((hi.high + lo.high) / 2, lang)
    parts.push(
      fi
        ? `Päivän ylin lämpötila pysyttelee noin ${num((hi.high + lo.high) / 2, lang)} asteessa.`
        : `Daily highs stay near ${typical}.`,
    )
  } else {
    const x = degree(hi.high, lang),
      y = degree(lo.high, lang)
    parts.push(
      fi
        ? `Päivän ylin lämpötila vaihtelee välillä ${y}…${x}.`
        : `Highs range from ${y} ${on(lo)} to ${x} ${on(hi)}.`,
    )
  }
  const gusty = full.reduce((a, b) => ((a.gust ?? 0) >= (b.gust ?? 0) ? a : b))
  const wettest = full.reduce((a, b) => ((a.rain ?? 0) >= (b.rain ?? 0) ? a : b))
  const fallback = parts.pop()!
  if (full.every((d) => isNum(d.rain))) {
    if (wettest.rain! >= 1) {
      const mm = num(wettest.rain, lang, wettest.rain! < 2 ? 1 : 0) + ' mm'
      const unique = full.every((d) => d === wettest || wettest.rain! - d.rain! >= 0.5)
      parts.push(
        fi
          ? `Sadetta kertyy ${on(wettest)} arviolta ${mm}.`
          : unique
            ? `${day(wettest)} looks wettest, with about ${mm} of precipitation.`
            : `About ${mm} of precipitation is expected ${on(wettest)}.`,
      )
    } else if (full.every((d) => (d.pop ?? 100) < 35))
      parts.push(fi ? 'Seuraavat päivät ovat enimmäkseen poutaisia.' : 'The next few days look mostly dry.')
  }
  if ((gusty.gust ?? 0) >= 10 && full.every((d) => isNum(peakSpeed(d, 'gust')))) {
    parts.push(
      fi
        ? `Puuskat voivat yltää ${on(gusty)} nopeuteen ${windText(gusty.gust, lang, 0)}.`
        : `Gusts could reach ${windText(gusty.gust, lang, 0)} ${on(gusty)}.`,
    )
  }
  if (parts.length < 2) parts.push(fallback)
  return parts.join(' ')
}

// The first hourly value already covers just the remaining minutes.
export function precipitationBy(hours: Hour[], at: number) {
  const from = Math.floor(at / HOUR) * HOUR,
    end = from + 3 * HOUR
  const rows = hours.slice(0, 3)
  const values = rows.map((h) => h.rain)
  const complete = rows.length === 3 && rows.every((h, i) => h.time === from + i * HOUR)
  return { end, total: complete && values.every(isNum) ? values.reduce((a, b) => a + b, 0) : undefined }
}

export function wettestPeriod(hours: Hour[], at: number) {
  const periods = hours.flatMap((first, i) => {
    const window = hours.slice(i, i + 3)
    if (
      first.time < at ||
      window.length < 3 ||
      window[2].time !== first.time + 2 * HOUR ||
      !window.every((h) => isNum(h.rain))
    )
      return []
    const mm = window.reduce((n, h) => n + h.rain!, 0)
    return [{ from: first.time, until: first.time + 3 * HOUR, mm }]
  })
  return periods.sort((a, b) => b.mm - a.mm)[0]
}
// Group adjacent UTC hours within one local day. A missing hour cannot
// bridge two events. Make the repeated autumn hour unambiguous.
export function freezingPeriods(d: Pick<Day, 'hours'>, at: number) {
  const values: { from: number; until: number }[] = []
  for (const h of d.hours) {
    if (h.condition !== 'freezing' || h.time + HOUR <= at) continue
    const prev = values.at(-1)
    if (prev?.until === h.time) prev.until += HOUR
    else values.push({ from: Math.max(at, h.time), until: h.time + HOUR })
  }
  return values
}
export function iceTimes(periods: ReturnType<typeof freezingPeriods>, lang: Lang, compact = false) {
  const show = ({ from, until }: (typeof periods)[number]) => {
    const ambiguous = (t: number) => clock(t - HOUR) === clock(t) || clock(t) === clock(t + HOUR)
    const includeOffset = offset(from) !== offset(until) || ambiguous(from) || ambiguous(until)
    const label = (t: number, end = false) =>
      (end && clock(t) === '00:00' ? '24:00' : clock(t)) + (includeOffset ? ' UTC+' + offset(t) / 60 : '')
    return label(from) + '–' + label(until, true)
  }
  if (compact && periods.length > 2)
    return (
      (lang === 'fi' ? 'ajoittain ' : 'at times ') +
      show({ from: periods[0].from, until: periods.at(-1)!.until })
    )
  return periods.map(show).join(', ')
}

export function dailyBrief(d: Day, at: number, lang: Lang) {
  if (d.partial) return ''
  const fi = lang === 'fi'
  const hours = d.hours.filter((h) => h.time >= at)
  if (hours.length < 2) return ''
  const peak = wettestPeriod(hours, at),
    parts: string[] = []
  const gust = hours.reduce((a, b) => ((a.gust ?? 0) >= (b.gust ?? 0) ? a : b))
  const high = hours.reduce((a, b) => (a.temp >= b.temp ? a : b)),
    low = hours.reduce((a, b) => (a.temp <= b.temp ? a : b))
  const ice = hours.filter((h) => h.condition === 'freezing')
  if (ice.length) {
    const end = ice[ice.length - 1].time + HOUR
    const steady = end - ice[0].time === ice.length * HOUR
    const period = clock(ice[0].time) + '–' + clock(end)
    parts.push(
      fi
        ? `Jäätävä sade on ${steady ? '' : 'ajoittain '}mahdollista klo ${period}.`
        : `Freezing rain is possible ${steady ? '' : 'at times '}between ${period.replace('–', ' and ')}.`,
    )
  }
  const crossing = d.hours.find((h, i) => i > 0 && h.temp <= 0 && d.hours[i - 1].temp > 0)
  if (crossing)
    parts.push(
      fi
        ? `Ilman lämpötila laskee nollaan noin klo ${clock(crossing.time)}.`
        : `Air temperature falls to freezing around ${clock(crossing.time)}.`,
    )
  if (peak && peak.mm >= 0.4 && hours.every((h) => isNum(h.rain))) {
    const period = clock(peak.from) + '–' + clock(peak.until)
    parts.push(
      fi
        ? `Eniten sadetta on odotettavissa klo ${period}, noin ${amount(peak.mm, lang)}.`
        : `The wettest stretch looks to be ${period}, with about ${amount(peak.mm, lang)}.`,
    )
  }
  if ((gust.gust ?? 0) >= 11 && hours.every((h) => isNum(h.gust))) {
    parts.push(
      fi
        ? `Tuulenpuuskat voivat yltää noin klo ${clock(gust.time)} nopeuteen ${windText(gust.gust, lang, 0)}.`
        : `Gusts could reach ${windText(gust.gust, lang, 0)} around ${clock(gust.time)}.`,
    )
  }
  if (parts.length < 2 && high.temp - low.temp >= 2) {
    const end = high.time > low.time ? high : low
    parts.push(
      fi
        ? `Lämpötila on noin ${degree(end.temp, lang)} klo ${clock(end.time)}.`
        : `Expect about ${degree(end.temp, lang)} around ${clock(end.time)}.`,
    )
  }
  return parts.slice(0, 2).join(' ')
}
