import type { Bundle, Observation, Report } from './types.ts'
import { DAY, HOUR, keyFor, MIN } from './time.ts'
import { isNum, mean } from './math.ts'

export const windows = [6, 24, 48, 72, 96, 120] as const
export type ScoreField = 'temp' | 'wind' | 'rain'
type Triplet = { luoto: number; fmi: number; met: number; actual?: number }
export type RunSample = Triplet & {
  issue: number
  valid: number
  station: number
  lead: number
  wind?: Triplet
  rain?: Triplet
}
export type Ledger = Record<string, RunSample>
const round = (v: number) => Math.round(v * 100) / 100
function triplet(luoto?: number, fmi?: number, met?: number): Triplet | undefined {
  if (!isNum(luoto) || !isNum(fmi) || !isNum(met)) return
  return { luoto: round(luoto), fmi: round(fmi), met: round(met) }
}
// Save at most one draw per valid hour and lead. The station and all three
// predictions must already be known before that hour. Never impute a rival.
export function record(book: Ledger, b: Bundle, r: Report, now: number) {
  const out: Ledger = {}
  for (const [k, v] of Object.entries(book)) {
    if (v.valid > now - 35 * DAY && v.issue < v.valid && v.issue <= now) out[k] = { ...v }
  }
  if (
    r.stale ||
    !r.station ||
    r.station.station.distance > 10 ||
    keyFor(b.place) !== keyFor(r.place) ||
    now - b.at > 15 * MIN ||
    now < b.at - MIN ||
    b.feeds.fmi?.error ||
    b.feeds.met?.error
  )
    return out
  for (const h of r.hours) {
    const t = h.time,
      delta = (t - now) / HOUR
    if (h.observed || delta <= 2) continue
    const lead = windows.find((l) => Math.abs(l - delta) <= (l === 6 ? 2 : 3))
    if (!lead) continue
    const fmi = b.members.fmi?.[t],
      met = b.members.met?.[t]
    const temp = triplet(h.temp, fmi?.temp, met?.temp)
    if (!temp || !fmi || !met) continue
    const k = lead + '-' + t,
      old = out[k]
    if (old && (isNum(old.actual) || Math.abs(lead - (t - old.issue) / HOUR) <= Math.abs(lead - delta)))
      continue
    out[k] = {
      issue: now,
      valid: t,
      station: r.station.station.id,
      lead,
      ...temp,
      wind: triplet(h.wind, fmi.wind, met.wind),
      rain: triplet(h.rain, fmi.rain, met.rain),
    }
  }
  return out
}
export function match(book: Ledger, readings: Observation[], now: number): Ledger {
  const lookup = new Map(
    readings.filter((r) => r.time <= now && r.time % HOUR === 0).map((r) => [r.station.id + '-' + r.time, r]),
  )
  return Object.fromEntries(
    Object.entries(book).map(([k, s]) => {
      if (s.issue >= s.valid || s.valid > now) return [k, s]
      const reading = lookup.get(s.station + '-' + s.valid)
      // The total at t+1 h measures the forecast interval starting at t.
      const accumulated = lookup.get(s.station + '-' + (s.valid + HOUR))?.previousRain
      const result = { ...s }
      if (isNum(reading?.temp)) result.actual = reading.temp
      if (s.wind && isNum(reading?.wind)) result.wind = { ...s.wind, actual: reading.wind }
      if (s.rain && isNum(accumulated)) result.rain = { ...s.rain, actual: accumulated }
      return [k, result]
    }),
  )
}
export function needsReading(s: RunSample, now: number) {
  return [s, s.wind, s.rain].some((v, i) => {
    const end = s.valid + (i === 2 ? HOUR : 0)
    return v && !isNum(v.actual) && end >= now - 6 * DAY && end <= now - 24 * HOUR
  })
}
export function scoreSummary(ledger: Ledger, field: ScoreField = 'temp', now = Date.now()) {
  const all = Object.values(ledger).flatMap((x) => {
    const f = field === 'temp' ? x : x[field]
    return f && x.issue < x.valid
      ? [{ ...f, lead: x.lead, valid: x.valid + (field === 'rain' ? HOUR : 0) }]
      : []
  })
  const rows = windows.map((lead) => {
    const done = all.filter((x) => x.lead === lead && isNum(x.actual))
    const error = (k: 'fmi' | 'met' | 'luoto') => mean(done.map((x) => Math.abs(x[k] - x.actual!)))
    return { lead, n: done.length, luoto: error('luoto'), fmi: error('fmi'), met: error('met') }
  })
  const missed = all.filter((x) => !isNum(x.actual) && x.valid < now - 6 * DAY).length
  const pending = all
    .filter((x) => !isNum(x.actual) && x.valid >= now - 6 * DAY)
    .sort((a, b) => a.valid - b.valid)
  return {
    rows,
    scored: rows.reduce((s, v) => s + v.n, 0),
    missed,
    pending: pending.length,
    first: pending[0]?.valid,
  }
}
export function ledgerCsv(book: Ledger) {
  const ordered = Object.values(book).sort((a, b) => a.valid - b.valid || a.lead - b.lead)
  const columns = (v?: Triplet) => [v?.luoto, v?.fmi, v?.met, v?.actual].map((x) => (isNum(x) ? x : ''))
  const fields = ['C', 'wind_ms', 'precip_mm_next_h'].flatMap((s) =>
    ['luoto', 'fmi', 'met_norway', 'observed'].map((n) => n + '_' + s),
  )
  return [
    'issued_utc,valid_utc,target_lead_hours,actual_lead_hours,fmi_station,' + fields.join(','),
    ...ordered.map((s) =>
      [
        new Date(s.issue).toISOString(),
        new Date(s.valid).toISOString(),
        s.lead,
        round((s.valid - s.issue) / HOUR),
        s.station,
        ...columns(s),
        ...columns(s.wind),
        ...columns(s.rain),
      ].join(','),
    ),
  ].join('\r\n')
}
