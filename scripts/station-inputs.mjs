// Produce predictions at exactly the public sample's timestamps and locations.
// Only read archived model inputs and frozen parameters here. The station
// observations used for verification are handled by a separate program.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { gzipSync, gunzipSync } from 'node:zlib'
import { compareCandidate, temperatureLedger } from './temperature-ledger.mjs'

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
const { count, forecasts, coverage } = temperatureLedger(sample, data, fit)
if (!testOnly) {
  await save('forecasts.csv.gz', forecasts)
  await save('coverage.csv', coverage)
}
console.log(
  testOnly ? 'Checked coverage for' : 'Reproduced',
  count,
  'distinct site-hours,',
  Object.keys(data).length,
  'five-day cutoffs.',
)
