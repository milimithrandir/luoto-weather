// Derive the compact in-app view from the complete public tables. Never
// select by performance or coverage, even when a product has no matches.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { models } from '../src/core/types.ts'

const path = 'artifacts/evaluation/stations/'
const read = (key) => readFile(path + key, 'utf8')
const result = JSON.parse(await read('results.json'))
const sample = JSON.parse(await read('sample.json'))
const [header, ...lines] = (await read('all-references.csv')).trimEnd().split('\n')
const columns = header.split(',')
const ids = ['met', 'ifs', 'general', 'mean', ...models.filter((k) => k !== 'ifs')]
const scores = Object.fromEntries(ids.map((k) => [k, {}]))
const summaries = {}
assert.equal(lines.length, 984)
for (const line of lines) {
  const values = line.split(',')
  assert.equal(columns.length, values.length)
  const row = Object.fromEntries(columns.map((k, i) => [k, values[i]]))
  const { reference, window, site } = row
  assert.ok(ids.includes(reference))
  const selection = (scores[reference][window] ??= {})
  assert.ok(!Object.hasOwn(selection, site))
  const p = {}
  for (const [out, k] of Object.entries({
    n: 'n',
    possible: 'possible',
    local: 'candidate_mae',
    base: 'general_mae',
    ref: 'reference_mae',
    gain: 'gain',
    fallback: 'fallback',
  })) {
    const n = row[k] === '' ? null : Number(row[k])
    assert.ok(n === null || Number.isFinite(n))
    if (window === 'all' && result.formal[reference]) {
      const group = result.formal[reference]
      const detail = site === 'all' ? group.pooled : group.sites[site]
      assert.equal(n, detail[k])
    }
    p[out] = n
  }
  selection[site] = p
}
for (const [k, v] of Object.entries(result.formal)) {
  summaries[k] = { decision: v.decision, short: v.interval15, long: v.interval30, missing: v.reasons }
}
const view = { sites: sample.sites, offer: result.adopt_station_estimates, summaries, scores }
const dest = 'src/data/regions.json'
const serialized = JSON.stringify(view) + '\n'
if (process.argv.includes('--write')) await writeFile(dest, serialized, { flag: 'wx' })
else assert.equal(await readFile(dest, 'utf8'), serialized)
console.log('Verified all', lines.length, 'station comparison rows in the app.')
