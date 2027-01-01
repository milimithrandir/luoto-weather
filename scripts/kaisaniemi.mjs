// Follow only the original Helsinki subset. Nothing here requests another
// location or updates the pre-existing, partial multi-location comparison.
import assert from 'node:assert/strict'
import { archive, hash } from './evidence.mjs'
import { apiUrls } from '../src/data/load.ts'
import { HOUR, iso } from '../src/core/time.ts'
import { isNum } from '../src/core/math.ts'

export const dir = 'artifacts/evaluation/helsinki/'
export const first = Date.UTC(2027, 0, 1, 4)
export const last = Date.UTC(2027, 0, 2, 2)
export const station = 100971
export const variables = ['temp', 'wind', 'rain']
export const products = ['luoto', 'fmi', 'met']
const { raw, csv } = archive(dir)
export const data = JSON.parse(raw('../issued.json')).sets.helsinki

export function schedule() {
  assert.equal(
    hash(raw('../issued.json')),
    'c8a79c82ea2eb1e39a112f6eb1f425f1457bc10f0c2054463b5bba373b80d315',
  )
  assert.equal(hash(raw('forecast.csv')), '3258b6c1f35a260f3528c07807dae03436d3fd8e9a789d258137de2fb120a3f1')
  assert.equal(data.station.id, station)
  assert.deepEqual([data.place.lat, data.place.lon], [60.1699, 24.9384])
  assert.ok(Date.parse(data.issued) < first)
  const rows = csv('forecast.csv')
  assert.equal(rows.length, 68)
  return rows.map((r, i) => {
    const col = i % 3,
      key = variables[col]
    const t = first + Math.floor(i / 3) * HOUR
    const end = t + (key === 'rain' ? HOUR : 0)
    assert.deepEqual(
      [r.site, r.station, r.variable, r.target_utc, r.measured_at_utc, r.status, r.observed],
      ['helsinki', String(station), key, iso(t), iso(end), 'pending', ''],
    )
    assert.ok(end <= last)
    const source = data.values.find((v) => v[0] === r.target_utc)
    assert.ok(source)
    const triple = products.map((_, j) => source[1 + 3 * j + col])
    assert.deepEqual(
      triple.map((v) => (v == null ? '' : String(v))),
      [r.luoto, r.fmi, r.met_norway],
    )
    return { key, t, end, triple }
  })
}

export function endpoint(at) {
  const end = Math.min(last, Math.floor(at / HOUR) * HOUR)
  assert.ok(end >= first)
  const u = new URL(apiUrls.observations)
  u.search = new URLSearchParams({
    producer: 'opendata',
    precision: 'double',
    tz: 'UTC',
    format: 'json',
    fmisid: String(station),
    starttime: iso(first),
    endtime: iso(end),
    timestep: '60',
    param: 'utctime,fmisid,stationname,stationlat,stationlon,t2m,ws_10min,r_1h',
  })
  return u.href
}
const bounded = (x, min, max) => (isNum(x) && x >= min && x <= max ? x : null)
export function checkReadings(capture) {
  const requested = Date.parse(capture.requested),
    received = Date.parse(capture.retrieved)
  assert.ok(isNum(requested) && isNum(received) && requested <= received)
  assert.equal(capture.url, endpoint(requested))
  const points = new Map()
  for (const r of capture.rows) {
    assert.equal(r.fmisid, station)
    assert.match(r.utctime, /^2027010[12]T\d\d0000$/)
    const t = Date.parse(r.utctime.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)0000$/, '$1-$2-$3T$4:00:00Z'))
    assert.ok(!points.has(t) && t >= first && t <= last && t <= requested)
    if (r.stationlat != null) assert.ok(Math.abs(r.stationlat - data.station.lat) < 0.00005)
    if (r.stationlon != null) assert.ok(Math.abs(r.stationlon - data.station.lon) < 0.00005)
    const total = bounded(r.r_1h, -1, 300)
    points.set(t, {
      temp: bounded(r.t2m, -70, 55),
      wind: bounded(r.ws_10min, 0, 90),
      rain: total == null ? null : Math.max(total, 0),
    })
  }
  return points
}
export function align(targets, capture) {
  const readings = checkReadings(capture),
    at = Date.parse(capture.requested)
  return targets.map(({ key, t, end, triple }) => {
    const obs = readings.get(end)?.[key] ?? null
    const status =
      end > at
        ? 'pending'
        : !triple.every(isNum)
          ? 'missingForecast'
          : obs == null
            ? 'missingReading'
            : 'matched'
    return { key, t: iso(t), end: iso(end), triple, obs, status }
  })
}
export function aggregate(all) {
  return Object.fromEntries(
    variables.map((metric) => {
      const rows = all.filter((v) => v.key === metric)
      const pairs = rows.filter((v) => v.status === 'matched')
      const n = pairs.length
      const calc = (op) =>
        Object.fromEntries(
          products.map((p, j) => {
            const errors = pairs.map((v) => v.triple[j] - v.obs)
            return [p, n ? Number(op(errors).toFixed(7)) : null]
          }),
        )
      const count = (s) => rows.filter((v) => v.status === s).length
      const pending = count('pending'),
        missingReading = count('missingReading'),
        missingForecast = count('missingForecast')
      assert.equal(n + pending + missingReading + missingForecast, rows.length)
      return [
        metric,
        {
          possible: rows.length,
          n,
          pending,
          missingReading,
          missingForecast,
          mae: calc((e) => e.reduce((a, x) => a + Math.abs(x), 0) / n),
          bias: calc((e) => e.reduce((a, x) => a + x, 0) / n),
          worst: calc((e) => Math.max(...e.map(Math.abs))),
        },
      ]
    }),
  )
}
