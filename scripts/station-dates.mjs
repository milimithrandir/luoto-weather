// Descriptive breakdown prepared after the three primary tests. Keep every date.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'

const path = 'artifacts/evaluation/stations/'
const input = gunzipSync(await readFile(path + 'pairs.csv.gz'))
  .toString('utf8')
  .trimEnd()
  .split('\n')
const headings = input.shift().split(',')
const read = (cells, label) => {
  const num = cells[headings.indexOf(label)]
  if (num === '') return null
  assert.ok(Number.isFinite(Number(num)))
  return Number(num)
}
const { formal } = JSON.parse(await readFile(path + 'results.json', 'utf8'))
const byDate = new Map()
const cols = ['date', 'reference', 'n', 'candidate_mae', 'reference_mae', 'gain', 'closer', 'farther', 'ties']
const records = [cols.join(',')]
for (const line of input) {
  const cells = line.split(',')
  assert.equal(cells.length, headings.length)
  const date = cells[headings.indexOf('date')]
  if (!byDate.has(date)) byDate.set(date, [])
  byDate.get(date).push(cells)
}
assert.equal(byDate.size, 54)
for (const [ref, info] of Object.entries(formal)) {
  let total = 0,
    sum = 0,
    losses = 0
  for (const [date, group] of byDate) {
    assert.equal(group.length, 7 * 120)
    let n = 0,
      first = 0,
      second = 0,
      closer = 0,
      farther = 0
    for (const cells of group) {
      const t = read(cells, 'observed'),
        a = read(cells, 'candidate'),
        b = read(cells, ref)
      if (t == null || a == null || b == null) continue
      const x = Math.abs(a - t),
        y = Math.abs(b - t)
      n++
      first += x
      second += y
      if (x < y) closer++
      if (x > y) farther++
    }
    const value = (s) => (n ? (s / n).toFixed(8) : '')
    if (first > second) losses++
    records.push(
      [
        date,
        ref,
        n,
        value(first),
        value(second),
        value(second - first),
        closer,
        farther,
        n - closer - farther,
      ].join(','),
    )
    total += n
    sum += second - first
  }
  assert.equal(total, info.pooled.n)
  assert.ok(Math.abs(sum / total - info.pooled.gain) < 1e-8)
  console.log(ref, 'had lower mean error than the station forecast on', losses, 'of', byDate.size, 'dates')
}
const dest = path + 'by-date.csv'
const table = records.join('\n') + '\n'
if (process.argv.includes('--write')) await writeFile(dest, table, { flag: 'wx' })
else assert.equal(await readFile(dest, 'utf8'), table)
