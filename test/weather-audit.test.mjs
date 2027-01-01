import test from 'node:test'
import assert from 'node:assert/strict'
import { readPoint } from '../scripts/nordic-point.mjs'
import { pairedWindows, evaluateRows } from '../scripts/verify-weather.mjs'
import { date0, count } from '../scripts/weather-audit.mjs'
import { DAY, HOUR, iso } from '../src/core/time.ts'

const days = (fn) => Array.from({ length: count }, (_, i) => fn(i))
const result = (i) => ({ date: iso(date0 + i * DAY).slice(0, 10), status: 'eligible' })
const hours = () => Array.from({ length: 48 }, (_, j) => ({ wind: j + 1, rain: (j + 1) / 10 }))

test('The operational run must be created by the cutoff, and a missing archive entry needs evidence', () => {
  const meta = 'String source "meps"; String grid_mapping_name "lambert_conformal_conic";'
  const status = (entry) => readPoint(date0, entry).result.status
  assert.equal(status({ metadata: meta }), 'no_timestamp')
  assert.equal(
    status({ metadata: meta + ' String history "Created 2026-04-03T00:55:01Z";' }),
    'late_or_invalid',
  )
  assert.equal(status({ catalog: 'met_forecast_1_0km_nordic_20260403T06Z.nc' }), 'missing_run')
  assert.throws(() =>
    status({ catalog: 'metpparchive/2026/04/03/met_forecast_1_0km_nordic_20260403T00Z.nc' }),
  )
  assert.throws(() => status({ metadata: meta, subset: 'late forecast' }))
})

test('Six hours start at hour one, end with the right gauge and keep incomplete windows empty', () => {
  const grid = days((i) => ({ result: result(i), values: hours() })),
    ours = days(hours)
  const reading = (_, t) => (t === date0 + 9 * HOUR ? undefined : 0)
  grid[1].values[0].rain = undefined
  ours[2][4].rain = undefined
  const rows = pairedWindows('rain', 6, ours, grid, reading)
  const wind = pairedWindows('wind', 6, ours, grid, reading)
  const v = rows[0][0].record
  assert.equal(v.start_utc, '2026-04-03T01:00:00Z')
  assert.equal(v.last_observation_utc, '2026-04-03T07:00:00Z')
  assert.equal(v.reference, 2.1)
  assert.equal(wind[0][0].record.last_observation_utc, '2026-04-03T06:00:00Z')
  assert.equal(wind[0][0].record.reference, 6)
  assert.equal(rows[0][1].record.status, 'missing_reading')
  assert.equal(rows[1][0].record.status, 'missing_reference')
  assert.equal(rows[2][0].record.status, 'missing_luoto')
  assert.equal(rows[1][0].record.reference, undefined)
  assert.equal(evaluateRows(rows, 'rain', 6).fields.n, 266 * 8 - 3)
})

test('Daily ties, dry hours and strict event thresholds are reported separately', () => {
  const row = (v, y) => ({
    record: { luoto: v, reference: 0, observed: y, status: 'matched' },
    gain: Math.abs(y) - Math.abs(v - y),
  })
  const x = evaluateRows([[row(0.1, 0.1), row(0.1, 0)], [], [row(1 - Number.EPSILON, 1)]], 'rain', 1)
  assert.equal(x.events[1].luoto.misses, 1)
  assert.equal(x.events[0.1].luoto.hits, 2)
  assert.equal(x.events[0.1].luoto.false_alarms, 1)
  assert.equal(x.events[0.1].zero.misses, 2)
  assert.deepEqual(x.dayCount, { wins: 1, losses: 0, ties: 1, missing: 1 })
  const sum = evaluateRows([[row(0.7 + 0.2 + 0.1, 1)]], 'rain', 3)
  assert.equal(sum.events[1].luoto.hits, 1)
})
