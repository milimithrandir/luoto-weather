// Produce predictions at exactly the public sample's timestamps and locations.
// Only read archived model inputs and frozen parameters here. The station
// observations used for verification are handled by a separate program.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { gzipSync, gunzipSync } from 'node:zlib'
import { HOUR, MIN, iso } from '../src/core/time.ts'
import { isNum, mean } from '../src/core/math.ts'
import { MODEL_INFO, models } from '../src/core/types.ts'
import { parseModels } from '../src/data/parsers.ts'
import { makeReport } from '../src/core/forecast.ts'
import { stationTemperature } from '../src/core/stationTemperature.ts'

const dir = 'artifacts/evaluation/stations/'
const write = process.argv.includes('--write')
const prepare = process.argv.includes('--pack')
const testOnly = process.argv.includes('--coverage')
const sha = (raw) => createHash('sha256').update(raw).digest('hex')
const raw = async (name) => {
  const data = await readFile(name)
  return name.endsWith('.gz') ? gunzipSync(data) : data
}
// The immutable ledger is the only input to scoring, on every platform.
// For the independent replay, some V8 builds round trig functions differently.
// Report the largest discrepancy. Reject changes to any other field or to a
// single stored byte (including in every model's original archived forecast).
const seal = await readFile(dir + 'inputs.sha256')
assert.equal(sha(seal), 'a5f6e1706d4dedf00ba1d4654ef0048c765a19f8006b9a28d134f5c00376da1d')
if (!write && !testOnly) {
  for (const line of seal.toString().trim().split('\n')) {
    const [expected, file] = line.split('  ')
    assert.equal(sha(await readFile(file)), expected, file)
  }
}
function compareCandidate(expected, actual) {
  const saved = expected.toString().split('\n'),
    fresh = actual.toString().split('\n')
  assert.equal(fresh.length, saved.length)
  assert.equal(saved[0].split(',')[7], 'candidate')
  let n = 0,
    largest = 0
  for (let i = 0; i < saved.length; i++) {
    if (saved[i] === fresh[i]) continue
    const a = saved[i].split(','),
      b = fresh[i].split(',')
    const x = a[7],
      y = b[7]
    assert.ok(i > 0 && x && y && isNum(+x) && isNum(+y), 'Missing station adjustment on row ' + i)
    b[7] = x
    assert.deepEqual(b, a, 'Different non-station field on row ' + i)
    n++
    largest = Math.max(largest, Math.abs(+x - +y))
  }
  console.log(
    'Station estimate replay differences:',
    n,
    'of 45360. Maximum absolute difference in °C:',
    largest,
  )
  assert.ok(largest <= 1e-12, 'Station estimate mismatch in °C: ' + largest)
}
async function save(name, bytes) {
  const b = Buffer.from(bytes)
  if (write) await writeFile(dir + name, name.endsWith('.gz') ? gzipSync(b, { level: 9 }) : b, { flag: 'wx' })
  else if (name === 'forecasts.csv.gz') compareCandidate(await raw(dir + name), b)
  else assert.ok((await raw(dir + name)).equals(b), 'Different ' + name)
  console.log(name, sha(b))
}
const frozen = (await readFile(dir + 'frozen.sha256', 'utf8')).trim().split('\n')
assert.equal(frozen.length, 9)
for (const line of frozen) {
  const [expected, file] = line.split('  ')
  assert.equal(sha(await readFile(file)), expected, 'Use the frozen release for ' + file)
}
const sample = JSON.parse(await readFile(dir + 'sample.json'))
const sites = Object.keys(sample.sites)
assert.equal(sites.length, 7)
assert.equal(sample.cases.length, 54)
const parts = {}
if (prepare || testOnly) {
  for (const meta of sample.cases) {
    const key = meta.cutoff.slice(0, 10)
    const file = 'calibration/cache/stations/cycles/' + key + '.json.gz'
    try {
      parts[key] = JSON.parse(await raw(file))
    } catch (e) {
      if (!testOnly || e.code !== 'ENOENT') throw e
    }
  }
  if (prepare && !testOnly) {
    assert.equal(Object.keys(parts).length, 54)
    await writeFile(dir + 'cycles.json.gz', gzipSync(JSON.stringify(parts), { level: 9 }), { flag: 'wx' })
  }
}
const data = testOnly ? parts : JSON.parse(await raw(dir + 'cycles.json.gz'))
const fit = testOnly ? null : JSON.parse(await readFile(dir + 'fit.json'))
if (!testOnly) {
  assert.deepEqual(
    Object.keys(data),
    sample.cases.map((d) => d.cutoff.slice(0, 10)),
  )
  assert.equal(fit.start, sample.training_start)
  assert.equal(fit.end, sample.training_end_inclusive)
  assert.deepEqual(fit.models, models)
  assert.deepEqual(Object.keys(fit.sites), sites)
}
const rows = [
  [
    'date',
    'site',
    'station',
    'cutoff',
    'valid',
    'hour',
    'fitted',
    'candidate',
    'general',
    'mean',
    ...models,
  ].join(','),
]
const coverage = [['date', 'site', 'station', 'model', 'status', 'available_hours'].join(',')]
const seen = new Set()
for (const meta of sample.cases) {
  const key = meta.cutoff.slice(0, 10)
  const entry = data[key]
  if (!entry && testOnly) continue
  const at = Date.parse(meta.cutoff),
    run = Date.parse(meta.model_cycle),
    midnight = Date.parse(meta.met_cycle)
  assert.equal(entry.date, key)
  assert.equal(at, midnight + 55 * MIN)
  assert.equal(run, midnight - 12 * HOUR)
  assert.equal(entry.params.run, iso(run).slice(0, 16))
  assert.equal(Date.parse(meta.first_target), midnight + HOUR)
  assert.equal(Date.parse(meta.last_target), midnight + 120 * HOUR)
  assert.ok(at > Date.parse(sample.training_end_inclusive) + 7 * 24 * HOUR)
  assert.equal(entry.params.models, entry.keys.map((k) => MODEL_INFO[k][0]).join(','))
  assert.deepEqual(entry.sites, sites)
  const requested = [...entry.keys, ...entry.omitted.map((v) => v.key)]
  assert.deepEqual(requested.toSorted(), models.toSorted())
  assert.ok(entry.omitted.every((o) => o.reason.includes('not available')))
  for (const [index, name] of sites.entries()) {
    const place = sample.sites[name]
    const j = entry.body[index]
    assert.equal(j.location_id ?? 0, index)
    assert.equal(+entry.params.latitude.split(',')[index], place.lat)
    assert.equal(+entry.params.longitude.split(',')[index], place.lon)
    if (fit) for (const k of ['id', 'lat', 'lon']) assert.equal(place[k], fit.sites[name][k])
    assert.equal(j.hourly.time.length, 133)
    assert.ok(j.hourly.time.every((v, n) => v * 1000 === run + n * HOUR))
    const members = parseModels(j, entry.keys)
    const counts = Object.fromEntries(models.map((k) => [k, 0]))
    const report = makeReport({ at, place, members, feeds: {}, observations: [] }, at)
    assert.ok(report && !report.stale && !report.station && !report.hours.some((h) => h.localModel))
    const hours = new Map(report.hours.map((h) => [h.time, h.temp]))
    for (let h = 1; h <= 120; h++) {
      const valid = midnight + h * HOUR
      const identifier = name + '-' + valid
      assert.ok(!seen.has(identifier) && valid > at)
      seen.add(identifier)
      const temp = models.map((k) => members[k]?.[valid]?.temp)
      for (const [i, t] of temp.entries()) if (isNum(t)) counts[models[i]]++
      const general = hours.get(valid)
      const point = fit ? stationTemperature(fit, name, members, valid, at) : undefined
      const values = [point ?? general, general, mean(temp), ...temp]
      assert.ok(values.every((x) => x == null || isNum(x)))
      rows.push([key, name, place.id, iso(at), iso(valid), h, +isNum(point), ...values].join(','))
    }
    for (const k of models) {
      const omitted = entry.omitted.some((v) => v.key === k)
      const absent = entry.absent[name].includes(k)
      assert.equal(omitted || absent, !Object.hasOwn(j.hourly, 'temperature_2m_' + MODEL_INFO[k][0]))
      const status = omitted
        ? 'no_run'
        : absent
          ? 'no_field'
          : counts[k] === 120
            ? 'complete'
            : counts[k]
              ? 'partial'
              : 'empty'
      coverage.push([key, name, place.id, k, status, counts[k]].join(','))
    }
  }
}
assert.equal(seen.size, Object.keys(data).length * 7 * 120)
assert.ok(seen.size > 0)
if (!testOnly) {
  assert.equal(rows.length, 45361)
  assert.equal(coverage.length, 1 + 7 * 54 * 15)
  await save('forecasts.csv.gz', rows.join('\n') + '\n')
  await save('coverage.csv', coverage.join('\n') + '\n')
}
console.log(
  testOnly ? 'Checked coverage for' : 'Reproduced',
  seen.size,
  'distinct site-hours,',
  Object.keys(data).length,
  'five-day cutoffs.',
)
