// Read the supplied gauges directly. Each hour's value is indexed by the end
// of the collection period, regardless of daylight saving time in Finland.
import assert from 'node:assert/strict'
import {
  checkResults,
  compare,
  csv,
  gaugeTable,
  matchForecast,
  number,
  raw,
  sites,
  trainingSites,
} from './rain-risk-audit.mjs'
const chosen = trainingSites()
const fit = JSON.parse(raw('fit.json'))
assert.deepEqual(fit.keys, sites)
for (const [k, v] of Object.entries(chosen)) {
  const { measured, base } = fit.sites[k]
  compare({ measured, base }, v)
}
const source = JSON.parse(raw('observations.json.gz'))
assert.deepEqual(Object.keys(source), sites)
const tables = Object.fromEntries(sites.map((key) => [key, gaugeTable(source[key], key, false)]))
const predictions = csv('forecasts.csv.gz')
const ledger = csv('pairs.csv.gz')
assert.equal(predictions.length, 38880)
assert.equal(ledger.length, predictions.length)
const pairs = predictions.map((r, i) => {
  const pair = matchForecast(r, i, tables)
  const { status, observed, ...issued } = ledger[i]
  assert.deepEqual(issued, r)
  assert.equal(status, pair.status)
  assert.equal(number(observed), pair.observed)
  return pair
})
const stats = csv('all-results.csv'),
  reliability = csv('reliability.csv'),
  detections = csv('detections.csv')
const decision = checkResults(
  pairs,
  raw('../stations/draws.bin.gz'),
  JSON.parse(raw('results.json')),
  stats,
  reliability,
  detections,
)
console.log(
  'Recomputed',
  pairs.length,
  'hourly pairs,',
  stats.length,
  'Brier comparisons,',
  reliability.length,
  'bins,',
  detections.length,
  'detection tables, all four intervals and the decision',
  decision,
)
