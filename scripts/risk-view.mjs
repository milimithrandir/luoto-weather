// Make a small, lossless subset of the public tables for the offline UI.
// Only index the published scores here. Recomputing them is verify-rain-risk's job.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { csv, cutoffs, edges, number, raw, sites, systems } from './rain-risk-audit.mjs'

const results = JSON.parse(raw('results.json'))
const places = JSON.parse(raw('fit.json')).sites
const studies = csv('all-results.csv')
const key = (entry) => [Number(entry.threshold_mm), entry.scope, entry.day].join('/')
const group = (name) => {
  const table = new Map()
  for (const entry of csv(name)) {
    const k = key(entry) + '/' + entry.system
    if (!table.has(k)) table.set(k, [])
    table.get(k).push(entry)
  }
  return table
}
const reliability = group('reliability.csv')
const counts = group('detections.csv')
const cards = {}
for (const row of studies) {
  const tag = key(row)
  assert.ok(!(tag in cards))
  cards[tag] = {
    n: number(row.n),
    possible: number(row.possible),
    events: number(row.events),
    noMeasurement: number(row.missing_reading),
    noForecast: number(row.missing_forecast),
    methods: systems.map((k) => {
      const index = tag + '/' + k
      const bins = reliability.get(index)
      assert.equal(bins.length, edges.length - 1)
      const events = counts.get(index)
      assert.equal(events.length, cutoffs.length)
      return {
        brier: number(row['brier_' + k]),
        mean: number(row['mean_' + k]),
        bins: bins.map((v, i) => {
          assert.equal(number(v.lo), edges[i])
          assert.equal(number(v.hi), edges[i + 1])
          return [number(v.n), number(v.events), number(v.mean_predicted)]
        }),
        counts: events.map((v, i) => {
          assert.equal(number(v.cutoff), cutoffs[i])
          return [number(v.hits), number(v.misses), number(v.false_alarms), number(v.correct_below)]
        }),
      }
    }),
  }
}
assert.equal(Object.keys(cards).length, 84)
const data = {
  offer: results.offer,
  helsinki: results.offer_helsinki,
  locations: Object.fromEntries(sites.map((s) => [s, places[s].name])),
  checks: Object.fromEntries(
    ['01', '10'].map((tag) => {
      const f = results.formal[tag]
      return [
        f.threshold,
        { decision: f.decision, failures: f.failures, intervals: [f.interval15, f.interval30] },
      ]
    }),
  ),
  cutoffs,
  edges,
  cards,
}
const output = 'src/data/rainRisk.json'
const value = JSON.stringify(data) + '\n'
if (process.argv.includes('--write')) await writeFile(output, value)
else
  assert.ok(
    value === (await readFile(output, 'utf8')),
    'Rain risk labels or values differ from their sources',
  )
console.log('Verified 84 rain probability tables with five forecasts each.')
