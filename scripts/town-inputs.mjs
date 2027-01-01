// The only measured temperatures in this replay are the prior training
// sample and the separate post-period station selection.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { archive, hash } from './evidence.mjs'
import { compareCandidate, temperatureLedger } from './temperature-ledger.mjs'

const dir = 'artifacts/evaluation/towns/'
const write = process.argv.includes('--write')
const checkFit = process.argv.includes('--fit-only')
const { raw, seal } = archive(dir)
seal('frozen.sha256', 'b16195b81cc6d5a1e0c02e4670273d9e7e99959ea6b9c35d46bdf59a116d2f11', null, '.')
const regional = JSON.parse(readFileSync('artifacts/evaluation/stations/sample.json'))
const places = JSON.parse(raw('sample.json'))
const fitted = JSON.parse(raw('fit.json'))
const trainingIds = Object.values(regional.sites).map((v) => v.id)
assert.deepEqual(fitted.training_ids, trainingIds)
assert.equal(fitted.fits.length, 5)
assert.equal(fitted.start, regional.training_start)
assert.equal(fitted.end, regional.training_end_inclusive)
assert.deepEqual(Object.keys(fitted), ['start', 'end', 'training_ids', 'models', 'families', 'fits'])
const entries = Object.entries(places).filter(([, v]) => v.status === 'included')
const sites = Object.fromEntries(
  entries.map(([k, { station, name, lat, lon, region }]) => {
    assert.ok(!trainingIds.includes(station.id) && station.id !== 100971)
    assert.ok(station.km <= 10)
    // Use the built-in place coordinates. The station supplies only its identifier.
    return [k, { name, lat, lon, region, id: station.id }]
  }),
)
assert.equal(Object.keys(sites).length, 7)
const model = {
  ...fitted,
  sites: Object.fromEntries(Object.entries(sites).map(([k, p]) => [k, { ...p, fits: fitted.fits }])),
}
const sample = { ...regional, sites }
assert.equal(new Set(Object.values(model.sites).map((v) => v.fits)).size, 1)
if (checkFit) {
  console.log('Verified a single set of five fits with no town-specific training.')
} else {
  const data = JSON.parse(raw('cycles.json.gz'))
  const original = JSON.parse(archive('artifacts/evaluation/stations/').raw('cycles.json.gz'))
  for (const [date, record] of Object.entries(data)) {
    const earlier = original[date]
    assert.deepEqual(record.omitted.slice(0, earlier.omitted.length), earlier.omitted)
    assert.ok(record.keys.every((k) => earlier.keys.includes(k)))
    assert.equal(record.params.hourly, 'temperature_2m')
    assert.equal(record.params.timeformat, 'unixtime')
    assert.equal(record.params.forecast_hours, '133')
    assert.equal(record.body.length, 7)
    for (const point of record.body)
      for (const k of Object.keys(point.hourly)) {
        if (k !== 'time') assert.equal(point.hourly_units[k], '°C')
        assert.equal(point.hourly[k].length, 133)
      }
  }
  const { count, forecasts, coverage } = temperatureLedger(sample, data, model)
  assert.equal(count, 45360)
  if (write) {
    writeFileSync(dir + 'forecasts.csv.gz', gzipSync(forecasts, { level: 9 }), { flag: 'wx' })
    writeFileSync(dir + 'coverage.csv', coverage, { flag: 'wx' })
  }
  compareCandidate(raw('forecasts.csv.gz'), forecasts)
  assert.ok(raw('coverage.csv').equals(Buffer.from(coverage)))
  console.log(
    'Verified',
    count,
    'targets across all seven towns. Forecast table',
    hash(raw('forecasts.csv.gz')),
  )
}
