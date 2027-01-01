import assert from 'node:assert/strict'
import test from 'node:test'
import { DAY, HOUR, MIN, atHour } from '../src/core/time.ts'
import { makeReport } from '../src/core/forecast.ts'
import { detectionSummary, ledgerCsv, match, needsReading, record, scoreSummary } from '../src/core/score.ts'
import { bundle, fixtureTime } from './fixtures.mjs'

const valid = atHour(fixtureTime) + 8 * HOUR
const station = 100971
function forecast(now, temp = 1, rain = 0.0997, wind = 5.998) {
  const b = bundle(),
    r = makeReport(b, fixtureTime)
  b.at = now
  b.members.fmi[valid] = { temp, wind: 6, rain: 0.1 }
  b.members.met[valid] = { temp, wind: 5.7, rain: 0 }
  r.station.station.id = station
  r.at = now
  r.hours = [{ time: valid, wind, temp, rain }]
  return [b, r, now]
}
const observations = [
  { time: valid, station: { id: station }, wind: 6, temp: 3, previousRain: 11 },
  { time: valid + HOUR, station: { id: station }, wind: 12, temp: 4, previousRain: 0.1 },
]
const end = valid + HOUR

test('Unrounded forecasts resolve a wet boundary and a wind boundary with no data from the future', () => {
  const book = record({}, ...forecast(fixtureTime))
  const before = match(book, observations, valid - MIN)
  assert.equal(detectionSummary(before, 'wind', 6, 0, valid).n, 0)
  const at = match(book, observations, valid)
  assert.equal(detectionSummary(at, 'rain', 0.1, 0, valid).n, 0)
  const done = match(at, observations, end)
  for (const [k, v] of [
    ['wind', 6],
    ['rain', 0.1],
  ]) {
    const { n, distinct, rows, stations } = detectionSummary(done, k, v, 0, end)
    assert.equal(n, 1)
    assert.equal(distinct, 1)
    assert.deepEqual(stations, [100971])
    assert.deepEqual(
      rows.map((x) => [x.hits, x.misses, x.falseAlarms]),
      [
        [0, 1, 0],
        [1, 0, 0],
        [0, 1, 0],
      ],
    )
    assert.equal(detectionSummary(done, k, v, 24, end).n, 0)
  }
  assert.equal(detectionSummary(done, 'rain', 0.1, 6, end - MIN).n, 0)
  assert.equal(detectionSummary(done, 'rain', 1, 6, end).rows[1].falseAlarms, 0)
  const [header, row] = ledgerCsv(done)
    .split('\r\n')
    .map((x) => x.split(','))
  const pick = (name) => row[header.indexOf(name)]
  assert.equal(pick('forecast_precision'), 'raw')
  assert.equal(+pick('luoto_wind_ms'), 5.998)
  assert.equal(+pick('luoto_precip_mm_next_h'), 0.0997)
  assert.equal(+pick('observed_precip_mm_next_h'), 0.1)
  assert.equal(Date.parse(pick('precip_gauge_utc')), valid + HOUR)
})

test('Variable-specific matching retains original issue and station when a new run omits one field', () => {
  const first = record({}, ...forecast(fixtureTime))
  const now = valid - 6 * HOUR
  const [b, r] = forecast(now, 4, 0.02, 6.1)
  r.station.station.id = 1234
  delete b.members.met[valid].rain
  const next = record(first, b, r, now)
  assert.equal(Object.keys(next).length, 2)
  const rows = Object.values(next)
  const earlier = rows.find((v) => v.rain)
  const later = rows.find((v) => v.wind)
  assert.equal(earlier.issue, fixtureTime)
  assert.equal(earlier.station, station)
  assert.equal(earlier.luoto, undefined)
  assert.equal(later.issue, now)
  assert.equal(later.station, 1234)
  assert.equal(later.luoto, 4)
  assert.equal(later.rain, undefined)
  const same = record(next, b, r, now)
  assert.deepEqual(next, same)
  const done = match(same, observations, end)
  assert.equal(scoreSummary(done, 'wind', end).scored, 0)
  assert.equal(scoreSummary(done, 'rain', end).scored, 1)
  assert.equal(scoreSummary(done, 'temp', end).pending, 1)
  assert.equal(
    needsReading(
      Object.values(done).find((v) => v.rain),
      end + 2 * DAY,
    ),
    false,
  )
  assert.equal(
    needsReading(
      Object.values(done).find((v) => v.wind),
      end + 2 * DAY,
    ),
    true,
  )
  assert.equal(ledgerCsv(done).split('\r\n').length, 3)
})

test('A complete rain or wind forecast can stand alone, with no fabricated temperature match', () => {
  const [b, r] = forecast(fixtureTime)
  delete b.members.met[valid].temp
  const input = record({}, b, r, fixtureTime)
  assert.equal(scoreSummary(input, 'temp', fixtureTime).pending, 0)
  assert.equal(scoreSummary(input, 'rain', fixtureTime).pending, 1)
  assert.equal(scoreSummary(input, 'wind', fixtureTime).pending, 1)
  const done = match(input, observations, end)
  assert.equal(Object.values(done)[0].actual, undefined)
  assert.equal(scoreSummary(done, 'temp', end).scored, 0)
  assert.equal(needsReading(Object.values(done)[0], end + DAY), false)
  const txt = ledgerCsv(done).split('\r\n')[1].split(',')
  assert.deepEqual(txt.slice(5, 9), ['', '', '', ''])
  assert.equal(scoreSummary(done, 'wind', end + 36 * DAY).scored, 0)
  b.feeds.fmi.issued = valid
  assert.deepEqual(record({}, b, r, fixtureTime), {})
})

test('Old two-decimal forecasts still contribute to errors but never to event counts', () => {
  const [value] = Object.values(record({}, ...forecast(fixtureTime)))
  delete value.precision
  value.rain.luoto = 0.1
  const book = match({ legacy: value }, observations, end)
  assert.equal(scoreSummary(book, 'rain', end).scored, 1)
  const check = detectionSummary(book, 'rain', 0.1, 0, end)
  assert.equal(check.n, 0)
  assert.equal(check.skipped, 1)
  assert.match(ledgerCsv(book), /rounded_2dp/)
})

test('Distinguish repeated forecast leads from independent readings and include false alarms', () => {
  const [value] = Object.values(record({}, ...forecast(fixtureTime)))
  const longer = structuredClone(value)
  longer.lead = 24
  longer.issue = valid - 24 * HOUR
  const dry = observations.map((s) => ({ ...s, previousRain: 0 }))
  const data = match({ value, longer }, dry, end)
  const check = detectionSummary(data, 'rain', 0.1, 0, end)
  assert.equal(check.n, 2)
  assert.equal(check.distinct, 1)
  assert.equal(check.rows[1].falseAlarms, 2)
  assert.equal(detectionSummary(data, 'rain', 0.1, 24, end).rows[1].falseAlarms, 1)
})
