// Recompute the published town errors from raw hourly readings and native
// forecast cells with independently projected coordinates.
import assert from 'node:assert/strict'
import { archive } from './evidence.mjs'
import { models } from '../src/core/types.ts'
import { nordic, thermometer, iso, first, hour, day, dates, number, close } from './temperature-sources.mjs'
import { dir, sites, checkTownResults } from './town-audit.mjs'

const { csv, raw } = archive(dir)
const sample = JSON.parse(raw('sample.json'))
const places = Object.fromEntries(Object.entries(sample).filter(([, v]) => v.status === 'included'))
assert.deepEqual(Object.keys(places), sites)
const stations = Object.fromEntries(sites.map((k) => [k, places[k].station]))
const history = Object.fromEntries(sites.map((k) => [k, []]))
const readings = thermometer(JSON.parse(raw('observations.json.gz')), stations, (k, r, t) => {
  if (t <= first || t > first + 270 * day) return
  const lat = r.stationlat ?? null,
    lon = r.stationlon ?? null
  let item = history[k].find((v) => v.lat === lat && v.lon === lon)
  if (!item) {
    item = { lat, lon, from: r.utctime, to: r.utctime, n: 0 }
    history[k].push(item)
  }
  item.n++
  if (r.utctime < item.from) item.from = r.utctime
  if (r.utctime > item.to) item.to = r.utctime
})
const regional = archive('artifacts/evaluation/stations')
const met = JSON.parse(raw('met.json.gz'))
const prior = JSON.parse(regional.raw('met.json.gz'))
for (const d of dates) assert.equal(met.cycles[d].metadata, prior.cycles[d].metadata)
const reference = nordic(met, csv('cells.csv'), places)
const cases = csv('forecasts.csv.gz')
const pairs = csv('pairs.csv.gz')
assert.equal(cases.length, 45360)
assert.equal(pairs.length, cases.length)
const unique = new Set()
const rows = cases.map((pred, i) => {
  const site = sites[Math.floor(i / 120) % 7]
  const lead = (i % 120) + 1
  const issue = Math.floor(i / (7 * 120))
  const date = dates[issue]
  const valid = Date.parse(date) + lead * hour
  const row = pairs[i]
  const key = site + valid
  assert.ok(!unique.has(key))
  unique.add(key)
  for (const [k, value] of Object.entries({
    site,
    hour: lead,
    station: stations[site].id,
    date,
    valid: iso(valid),
    cutoff: iso(Date.parse(date) + 55 * 60000),
  })) {
    assert.equal(pred[k], String(value))
    assert.equal(row[k], String(value))
  }
  assert.ok(['0', '1'].includes(row.fitted) && row.fitted === pred.fitted)
  if (pred.fitted === '0') assert.equal(pred.candidate, pred.general)
  const inputs = models.map((k) => number(pred[k])).filter(Number.isFinite)
  close(inputs.reduce((a, b) => a + b, 0) / inputs.length, pred.mean, 1e-10)
  const values = {
    observed: readings.get(key) ?? NaN,
    met: reference.get(date + site).temp[lead] ?? NaN,
    pooled: number(pred.candidate),
    general: number(pred.general),
    mean: number(pred.mean),
    ifs: number(pred.ifs),
  }
  for (const [k, v] of Object.entries(values)) close(v, row[k], 1e-10)
  return { site, hour: lead, issue, ...values, fitted: Number(pred.fitted) }
})
const report = JSON.parse(raw('results.json'))
assert.deepEqual(report.positions, history)
const stats = csv('scores.csv')
const issues = csv('by-date.csv')
checkTownResults(rows, report, stats, issues, regional.raw('draws.bin.gz'))
console.log(
  'Recalculated',
  rows.length,
  'town forecasts,',
  stats.length,
  'group scores,',
  issues.length,
  'issue scores, ten intervals and all release requirements.',
  report.offer,
)
