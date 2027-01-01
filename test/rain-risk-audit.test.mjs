import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  gauge,
  interval,
  matchForecast,
  raw,
  rules,
  summary,
  systems,
  trainingSites,
} from '../scripts/rain-risk-audit.mjs'

const first = Date.UTC(2026, 3, 3, 2)
const tables = {
  turku: new Map([
    [first - 3600000, 10],
    [first, 0.2],
    [first + 3600000, 0],
  ]),
}
function forecast() {
  const values = {
    issue: '0',
    site: 'turku',
    id: '100949',
    cutoff: '2026-04-03T00:55:00Z',
    start: '2026-04-03T01:00:00Z',
    end: '2026-04-03T02:00:00Z',
    hour: '1',
    products: '7',
    capped_full: '0',
    capped_simple: '0',
  }
  for (const key of systems) {
    values[key + '_01'] = '0.2'
    values[key + '_10'] = '0.1'
  }
  return values
}
test('Gauge sites come from the earlier 15 months, preserving negative trace codes and gaps', () => {
  const included = trainingSites()
  assert.deepEqual(Object.keys(included), ['turku', 'oulu', 'kuopio', 'vaasa', 'kilpisjarvi', 'helsinki'])
  assert.deepEqual(
    Object.values(included).map((v) => v.measured),
    [10752, 10709, 10725, 10775, 10776, 10774],
  )
  assert.deepEqual([undefined, null, '0', -1.1, -1, -0.1, 0, 1.3, 300, 301, NaN].map(gauge), [
    null,
    null,
    null,
    null,
    0,
    0,
    0,
    1.3,
    300,
    null,
    null,
  ])
})
test('Rain is paired by UTC end time and station, and rejects shifted, partial and non-monotone forecasts', () => {
  const f = forecast()
  const paired = matchForecast(f, 0, tables)
  assert.equal(paired.observed, 0.2)
  assert.equal(paired.status, 'matched')
  for (const bad of [
    { id: '108040' },
    { full_01: '' },
    { simple_10: '0.3' },
    { all_01: '1.01' },
    { products: '3' },
    { hour: '2' },
    { end: f.start },
    { start: f.end },
    { issue: '1' },
    { cutoff: f.start },
  ]) {
    assert.throws(() => matchForecast({ ...f, ...bad }, 0, tables))
  }
  assert.equal(matchForecast(f, 0, { turku: new Map() }).status, 'missing_reading')
  for (const k of Object.keys(f).slice(8)) f[k] = ''
  assert.equal(matchForecast(f, 0, { turku: new Map() }).status, 'missing_forecast')
})
test('Inclusive thresholds, last bin, misses and false alarms retain all matched cases', () => {
  const rows = [0, 0.01, 0.05, 0.1, 0.2, 0.4, 0.6, 0.8, 1].map((p, i) => {
    const row = matchForecast(forecast(), 0, tables)
    row.observed = i % 2 === 0 ? 0.1 : 0
    row.p.full['01'] = p
    return row
  })
  rows.push({ ...rows[0], status: 'missing_forecast' }, { ...rows[1], status: 'missing_reading' })
  const result = summary(rows, '01')
  assert.deepEqual(
    result.bins.full.map((v) => v.n),
    [1, 1, 1, 1, 1, 1, 1, 2],
  )
  assert.deepEqual(result.decisions.full[0], {
    cutoff: 0.1,
    hits: 3,
    misses: 2,
    false_alarms: 3,
    correct_below: 1,
  })
  assert.equal(result.score.n, 9)
  assert.equal(result.score.events, 5)
  assert.equal(result.score.missing_forecast, 1)
  assert.equal(result.score.missing_reading, 1)
  assert.equal(summary(rows, '10').score.events, 0)
  assert.equal(summary([], '10').score.brier.full, null)
})
test('Regional rules reject weaker probabilities and uncertainty despite positive average gain', () => {
  const pooled = { possible: 100, n: 90, brier: { family: 0.1, full: 0.098, base: 0.15, simple: 0.099 } }
  const sites = { a: { ...pooled, n: 75 } }
  const bands = [
    [0.0001, 0.004],
    [0.0001, 0.003],
  ]
  assert.deepEqual(rules(pooled, sites, bands), { decision: 'lower_fitted', failures: [] })
  assert.equal(rules(pooled, sites, [[0, 0.003], bands[0]]).decision, 'inconclusive')
  assert.equal(
    rules(pooled, sites, [
      [-0.02, -0.01],
      [-0.022, -0.007],
    ]).decision,
    'lower_family',
  )
  assert.equal(rules(pooled, { a: { ...pooled, n: 74 } }, bands).decision, 'insufficient_coverage')
  const weak = { ...pooled, brier: { ...pooled.brier, simple: 0.097 } }
  assert.deepEqual(rules(weak, { a: { ...pooled, brier: { family: 0.1, full: 0.106 } } }, bands).failures, [
    'simpler',
    'site_a',
  ])
})
test('Block intervals preserve the gain sign or stay missing for empty resamples', () => {
  const draws = raw('../stations/draws.bin.gz')
  const rows = Array.from({ length: 54 }, (_, block) => ({
    block,
    observed: 0,
    status: 'matched',
    p: { full: { 10: 0.5 }, family: { 10: 0 } },
  }))
  for (const size of [3, 6]) {
    assert.deepEqual(interval(rows, '10', size, draws), [-0.25, -0.25])
    assert.deepEqual(interval(rows.slice(0, 1), '10', size, draws), [null, null])
  }
})
