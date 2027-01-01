import type { Bundle, Observation, Report } from './types.ts'
import { DAY, HOUR, keyFor, MIN } from './time.ts'
import { isNum, mean } from './math.ts'

export const windows = [6, 24, 48, 72, 96, 120] as const
const fields = ['temp', 'wind', 'rain'] as const
export type ScoreField = (typeof fields)[number]
type Triplet = { luoto: number; fmi: number; met: number; actual?: number }
export type RunSample = Partial<Triplet> & {
  issue: number
  valid: number
  station: number
  lead: number
  // Older on-device checks used two decimal places. They remain in the
  // error calculation, but cannot resolve a threshold at 0.1 mm.
  precision?: 'raw'
  wind?: Triplet
  rain?: Triplet
}
export type Ledger = Record<string, RunSample>
const round = (v: number) => Math.round(v * 100) / 100
function triplet(luoto?: number, fmi?: number, met?: number): Triplet | undefined {
  if (!isNum(luoto) || !isNum(fmi) || !isNum(met)) return
  return { luoto, fmi, met }
}
function select(s: RunSample, k: ScoreField) {
  const v = k === 'temp' ? s : s[k]
  if (!v) return
  const group = triplet(v.luoto, v.fmi, v.met)
  if (!group) return
  if (isNum(v.actual)) group.actual = v.actual
  return group
}

const endAt = (s: RunSample, k: ScoreField) => s.valid + (k === 'rain' ? HOUR : 0)

// Choose one draw per field, lead and target. A later forecast with
// missing rain cannot erase an earlier complete three-way comparison.
// Retain each original issue time and station if different runs qualify.
export function record(book: Ledger, b: Bundle, r: Report, now: number) {
  const out: Ledger = {}
  const candidates = new Map<string, Partial<Record<ScoreField, RunSample>>>()
  function keep(s: RunSample) {
    const id = s.lead + '-' + s.valid
    const row = candidates.get(id) ?? {}
    const offset = (v: RunSample) => Math.abs(v.lead - (v.valid - v.issue) / HOUR)
    for (const k of fields) {
      if (!select(s, k)) continue
      const old = row[k]
      if (!old || offset(s) < offset(old)) row[k] = s
    }
    candidates.set(id, row)
  }
  for (const [key, s] of Object.entries(book)) {
    if (s.valid <= now - 35 * DAY || s.issue >= s.valid || s.issue > now) continue
    if (s.valid <= now) out[key] = { ...s }
    else keep(s)
  }
  const sourcesReady = [b.feeds.fmi, b.feeds.met].every(
    (receipt) =>
      receipt &&
      !receipt.error &&
      receipt.at <= now + MIN &&
      (!isNum(receipt.issued) || receipt.issued <= now),
  )
  if (
    !r.stale &&
    r.station &&
    r.station.station.distance <= 10 &&
    keyFor(b.place) === keyFor(r.place) &&
    now - b.at <= 15 * MIN &&
    now >= b.at - MIN &&
    sourcesReady
  ) {
    for (const h of r.hours) {
      const t = h.time,
        delta = (t - now) / HOUR
      if (h.observed || delta <= 2) continue
      const lead = windows.find((l) => Math.abs(l - delta) <= (l === 6 ? 2 : 3))
      if (!lead) continue
      const fmi = b.members.fmi?.[t],
        met = b.members.met?.[t]
      if (!fmi || !met) continue
      keep({
        issue: now,
        valid: t,
        station: r.station.station.id,
        lead,
        precision: 'raw',
        ...triplet(h.temp, fmi.temp, met.temp),
        wind: triplet(h.wind, fmi.wind, met.wind),
        rain: triplet(h.rain, fmi.rain, met.rain),
      })
    }
  }
  for (const [key, best] of candidates) {
    for (const k of fields) {
      const s = best[k]
      if (!s) continue
      const { issue, valid, station, lead, precision } = s
      const id = key + '-' + issue + '-' + station
      const target = (out[id] ??= { issue, valid, station, lead, precision })
      if (k === 'temp') Object.assign(target, select(s, k))
      else target[k] = select(s, k)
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
      const accumulated = lookup.get(s.station + '-' + endAt(s, 'rain'))?.previousRain
      const result = { ...s }
      if (select(s, 'temp') && isNum(reading?.temp)) result.actual = reading.temp
      if (s.wind && isNum(reading?.wind)) result.wind = { ...s.wind, actual: reading.wind }
      if (s.rain && isNum(accumulated)) result.rain = { ...s.rain, actual: accumulated }
      return [k, result]
    }),
  )
}
export function needsReading(s: RunSample, now: number) {
  return fields.some((k) => {
    const v = select(s, k)
    const end = endAt(s, k)
    return v && !isNum(v.actual) && end >= now - 6 * DAY && end <= now - 24 * HOUR
  })
}

function cases(ledger: Ledger, field: ScoreField, now: number) {
  return Object.values(ledger).flatMap((x) => {
    const f = select(x, field)
    if (!f || x.issue >= x.valid || x.issue > now || x.valid <= now - 35 * DAY) return []
    const valid = endAt(x, field)
    return [
      {
        ...f,
        actual: valid <= now ? f.actual : undefined,
        lead: x.lead,
        valid,
        raw: x.precision === 'raw',
        station: x.station,
      },
    ]
  })
}

export function scoreSummary(ledger: Ledger, field: ScoreField = 'temp', now = Date.now()) {
  const all = cases(ledger, field, now)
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

export const liveThresholds = { rain: [0.1, 1], wind: [4, 6, 8] }
export function detectionSummary(
  ledger: Ledger,
  field: 'wind' | 'rain',
  threshold: number,
  lead = 0,
  now = Date.now(),
) {
  const scored = cases(ledger, field, now).filter((x) => isNum(x.actual) && (!lead || x.lead === lead))
  const raw = scored.filter((x) => x.raw)
  const result = (key: 'luoto' | 'fmi' | 'met') => {
    let hits = 0,
      misses = 0,
      falseAlarms = 0
    for (const x of raw) {
      const call = x[key] >= threshold
      if (x.actual! >= threshold) call ? hits++ : misses++
      else if (call) falseAlarms++
    }
    return { hits, misses, falseAlarms }
  }
  return {
    n: raw.length,
    skipped: scored.length - raw.length,
    distinct: new Set(raw.map((x) => x.station + '-' + x.valid)).size,
    stations: [...new Set(raw.map((x) => x.station))],
    rows: [result('luoto'), result('fmi'), result('met')],
  }
}

export function ledgerCsv(book: Ledger) {
  const ordered = Object.values(book).sort(
    (a, b) => a.valid - b.valid || a.lead - b.lead || a.issue - b.issue,
  )
  const columns = (v?: Triplet) => [v?.luoto, v?.fmi, v?.met, v?.actual].map((x) => (isNum(x) ? x : ''))
  const names = ['C', 'wind_ms', 'precip_mm_next_h'].flatMap((s) =>
    ['luoto', 'fmi', 'met_norway', 'observed'].map((n) => n + '_' + s),
  )
  return [
    'issued_utc,valid_utc,target_lead_hours,actual_lead_hours,fmi_station,' +
      names.join(',') +
      ',forecast_precision,precip_gauge_utc',
    ...ordered.map((s) =>
      [
        new Date(s.issue).toISOString(),
        new Date(s.valid).toISOString(),
        s.lead,
        round((s.valid - s.issue) / HOUR),
        s.station,
        ...fields.flatMap((k) => columns(select(s, k))),
        s.precision ?? 'rounded_2dp',
        s.rain ? new Date(endAt(s, 'rain')).toISOString() : '',
      ].join(','),
    ),
  ].join('\r\n')
}
