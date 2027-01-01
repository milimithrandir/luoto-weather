import assert from 'node:assert/strict'
import test from 'node:test'
import { changes, keepForecasts } from '../src/core/changes.ts'
import { bundle, fixtureTime } from './fixtures.mjs'
import { makeReport } from '../src/core/forecast.ts'
import { cities } from '../src/core/types.ts'
import { HOUR, atHour } from '../src/core/time.ts'

const previous = makeReport(bundle(), fixtureTime)
const saved = keepForecasts([], previous)
const moved = { ...previous, at: fixtureTime + 4 * HOUR, asOf: fixtureTime + 3 * HOUR }
test('Only comparable full forecast hours remain in today’s revision', () => {
  const day = structuredClone(previous.days[0])
  day.hours = day.hours.map((h) => (h.time <= moved.at ? { ...h, rain: 88, temp: -60, wind: 40 } : h))
  const result = changes(saved, moved, day)
  assert.equal(result.from, atHour(moved.at) + HOUR)
  assert.equal(result.to - result.from, 2 * HOUR)
  assert.equal(result.rows.length, 4)
  assert.ok(result.rows.every((row) => row.delta === 0))
  const gap = structuredClone(saved)
  gap[0].hours = gap[0].hours.filter((h) => h.time !== result.from)
  assert.equal(changes(gap, moved, day), undefined)
  day.hours.at(-1).rain = undefined
  assert.deepEqual(
    changes(saved, moved, day).rows.map((r) => r.key),
    ['high', 'low', 'wind'],
  )
})
test('Keep the original daily maximum and report source changes, gaps and expiry', () => {
  const tomorrow = previous.days[1]
  assert.ok(tomorrow.high > Math.max(...tomorrow.hours.map((h) => h.temp)))
  const result = changes(
    saved,
    { ...moved, sources: moved.sources.slice(1) },
    { ...tomorrow, high: tomorrow.high + 1.6 },
  )
  assert.equal(result.rows[0].delta, 1.6)
  assert.equal(result.inputsChanged, true)
  assert.equal(changes(saved, moved, { ...tomorrow, partial: true }), undefined)
  for (const delta of [
    { asOf: previous.asOf },
    { at: fixtureTime + 2 * HOUR },
    { at: fixtureTime + 37 * HOUR },
    { stale: true },
    { place: cities[1] },
  ]) {
    assert.equal(changes(saved, { ...moved, ...delta }, tomorrow), undefined)
  }
})
test('No bootstrapping from a stale or sparse forecast. Keep at most 36 hours and prefer a six-hour comparison', () => {
  assert.equal(keepForecasts([], { ...previous, stale: true }).length, 0)
  assert.equal(keepForecasts([], { ...previous, sources: ['fmi'] }).length, 0)
  let copies = saved
  for (let i = 1; i <= 40; i++)
    copies = keepForecasts(copies, { ...previous, at: fixtureTime + i * HOUR, asOf: fixtureTime + i * HOUR })
  assert.equal(copies.length, 12)
  assert.ok(copies.every((c) => c.at > fixtureTime + 3 * HOUR))
  const at = fixtureTime + 39 * HOUR
  const result = changes(copies, { ...previous, at, asOf: at }, previous.days[3])
  assert.equal(result.at, at - 6 * HOUR)
  assert.equal(keepForecasts(copies, { ...previous, place: cities[1] }).length, 1)
})
