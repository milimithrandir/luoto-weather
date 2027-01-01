import test from 'node:test'
import assert from 'node:assert/strict'
import { detectionScores, csiDraws } from '../scripts/verify-hits.mjs'
import { count, date0 } from '../scripts/weather-audit.mjs'
import { DAY, iso } from '../src/core/time.ts'

test('Event ratios pool detections rather than averaging dates and never ignore unsupported draws', () => {
  const daily = Array.from({ length: count }, () => [0, 0, 0, 0])
  daily[0] = [1, 1, 1, 8]
  daily[1] = [1, 19, 1, 2]
  const draws = Buffer.alloc(20000 * (38 + 19))
  const result = csiDraws(daily, draws)
  assert.deepEqual(result, { 7: [-0.1, -0.1], 14: [-0.1, -0.1] })
  draws.fill(1, 0, 38)
  assert.deepEqual(csiDraws(daily, draws), { 7: null, 14: [-0.1, -0.1] })
})

test('Hourly pairs retain every all-clear, classify exact thresholds and publish a loss', () => {
  const rows = Array.from({ length: count * 48 }, (_, i) => ({
    date: iso(date0 + DAY * Math.floor(i / 48)).slice(0, 10),
    hour: (i % 48) + 1,
    luoto: '0.09999999999999999',
    observed: i % 48 ? '0' : '0.1',
    reference: i % 48 ? '0' : '0.1',
    status: 'matched',
  }))
  const s = detectionScores(rows, 0.1)
  assert.equal(s.luoto.misses, 266)
  assert.equal(s.luoto.below, 47 * 266)
  assert.equal(s.luoto.false_fraction, null)
  assert.equal(s.reference.hits, 266)
  assert.equal(s.decision, 'higher_reference')
  assert.equal(s.gain, -1)
  rows[0].observed = ''
  assert.throws(() => detectionScores(rows, 0.1))
  for (const row of rows.slice(0, 27 * 48)) {
    row.observed = ''
    row.status = 'missing_reading'
  }
  const partial = detectionScores(rows, 0.1)
  assert.equal(partial.n, (266 - 27) * 48)
  assert.equal(partial.decision, 'insufficient')
})
