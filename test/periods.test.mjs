import assert from 'node:assert/strict'
import test from 'node:test'
import { bundle, fixtureTime } from './fixtures.mjs'
import { makeReport } from '../src/core/forecast.ts'
import { atHour, HOUR, DAY } from '../src/core/time.ts'
import { windowEstimates, windowEvents } from '../src/core/windowRisk.ts'
import { screenedBundle } from '../src/core/quality.ts'
import { nextPeriods, periodRange, periodReader } from '../src/ui/periods.ts'
import fit from '../artifacts/evaluation/windows/coefficients.json' with { type: 'json' }

test('The paper and on-screen report use complete future hours and the same released probabilities', () => {
  const b = bundle(),
    r = makeReport(b, fixtureTime)
  const rows = nextPeriods(periodReader(b, r), r.at)
  const first = atHour(r.at) + HOUR
  assert.equal(rows.length, 8)
  assert.equal(rows[0].start, first)
  assert.equal(rows[7].start + 3 * HOUR, first + DAY)
  const { members } = screenedBundle(b, r.omittedRain)
  for (const row of rows) {
    const series = r.hours.filter((h) => h.time >= row.start && h.time < row.start + 3 * HOUR)
    assert.equal(series.length, 3)
    assert.equal(row.wind, Math.max(...series.map((h) => h.wind)))
    assert.equal(row.gust, Math.max(...series.map((h) => h.gust)))
    assert.equal(
      row.rain,
      series.reduce((a, h) => a + h.rain, 0),
    )
    const values = windowEstimates(fit, r.place, members, r.at, row.start)
    for (const k of windowEvents) assert.equal(row.probabilities[k], 100 * values[k].model)
  }
})

test('Missing readings do not become zero and stale reports offer no chances', () => {
  const b = bundle(),
    r = makeReport(b, fixtureTime)
  const start = atHour(r.at) + HOUR
  r.hours.find((h) => h.time === start + HOUR).gust = undefined
  r.hours.find((h) => h.time === start + 2 * HOUR).rain = undefined
  const row = periodReader(b, { ...r, stale: true })(start)
  assert.ok(row.wind > 0)
  assert.equal(row.gust, undefined)
  assert.equal(row.rain, undefined)
  assert.deepEqual(row.probabilities, {})
})

test('Three hours refer to elapsed time at both Helsinki clock changes', () => {
  assert.match(periodRange(Date.parse('2026-03-29T00:00Z'), 'en'), /02:00 UTC\+2–06:00 UTC\+3/)
  assert.match(periodRange(Date.parse('2026-10-25T00:00Z'), 'fi'), /03:00 UTC\+3–05:00 UTC\+2/)
  assert.match(periodRange(Date.parse('2026-12-31T19:00Z'), 'en'), /Thu 21:00–Fri 00:00/)
})
