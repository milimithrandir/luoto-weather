// Pre-specified diagnostic of delayed data and missing families. The generated
// rows never replace any forecast. --replay requires the verification archive.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { gzipSync, gunzipSync } from 'node:zlib'
import { makeReport } from '../src/core/forecast.ts'
import { parseModels } from '../src/data/parsers.ts'
import { HELSINKI, MODEL_INFO, models, regional } from '../src/core/types.ts'
import { iso, DAY, HOUR, MIN } from '../src/core/time.ts'

const base = 'artifacts/evaluation/archives/'
const write = process.argv.includes('--write')
const replay = write || process.argv.includes('--replay')
const hash = (b) => createHash('sha256').update(b).digest('hex')
const raw = async (name) => gunzipSync(await readFile(base + name))
async function csv(name, sha) {
  const bytes = await raw(name + '.csv.gz')
  if (sha) assert.equal(hash(bytes), sha)
  const [head, ...lines] = bytes.toString().trimEnd().split('\n')
  const labels = head.split(',')
  return lines.map((line) => {
    const v = line.split(',')
    assert.equal(v.length, labels.length)
    return Object.fromEntries(labels.map((label, j) => [label, v[j]]))
  })
}
const original = await csv('predictions', '083671a2f908ecc275b5a06ea6d65e3b409fd942520d6656686cbd09aa9ae2a7')
const first = Date.UTC(2026, 9, 1)
const families = [...new Set(models.map((k) => MODEL_INFO[k][2]))]
const remove = {
  unchanged: [],
  ...Object.fromEntries(families.map((f) => ['without_' + f, models.filter((k) => MODEL_INFO[k][2] === f)])),
  without_regional: [...regional],
}
const keys = ['unchanged', 'day_earlier', ...Object.keys(remove).slice(1)]
assert.equal(keys.length, 13)
const variants = 'available-inputs'
const fields = ['cutoff', 'valid', 'hour', ...keys]
const get = (n) => (n === undefined || n === '' ? NaN : Number(n))
const delayed = (day, index) =>
  day === 0 ? undefined : get(original[(day - 1) * 120 + index + 24].luoto_temp)
for (const [file, digest] of Object.entries({
  'src/data/fit.json': 'e599c47af4beaa948f0adf2ba17829c89cf5e73ced2f250ab8dc230a46f3554c',
  'src/core/forecast.ts': '0f0703e5e309bc32ea3778f624b26b23321fc550358f67b45a5516a9548bd813',
  'src/core/local.ts': '6fc608eb65b8af8ce09294704a2886841150f9cf0dd6f86fa74799ee299a20c6',
  'src/data/parsers.ts': 'a5497d29f6303da6fa262d89eeb0904d104d35f54ea4d6f1ed4c7fe5cde21d2e',
}))
  assert.equal(hash(await readFile(file)), digest)

if (replay) {
  const rows = [fields.join(',')]
  for (let day = 0; day < 84; day++) {
    const start = first + day * DAY,
      at = start + 55 * MIN,
      run = start - 12 * HOUR
    const bundle = JSON.parse(
      gunzipSync(await readFile('calibration/cache/cycles/' + iso(run).slice(0, 10) + '.json.gz')),
    )
    assert.equal(bundle.run, iso(run).slice(0, 16))
    const source = parseModels(bundle.body, bundle.keys)
    const series = {}
    for (const [label, exclude] of Object.entries(remove)) {
      const members = Object.fromEntries(Object.entries(source).filter(([id]) => !exclude.includes(id)))
      const r = makeReport({ at, place: HELSINKI, feeds: {}, members, observations: [] }, at)
      assert.ok(r && !r.stale && !r.station)
      series[label] = new Map(r.hours.map((h) => [h.time, h.temp]))
    }
    for (let i = 0; i < 48; i++) {
      const t = start + HOUR * (i + 1)
      const row = keys.map((k) => (k === 'day_earlier' ? delayed(day, i) : series[k].get(t)))
      assert.ok(row.every((v) => Number.isFinite(v) || v === undefined))
      assert.equal(row[0], get(original[day * 120 + i].luoto_temp))
      rows.push([iso(at), iso(t), i + 1, ...row].join(','))
    }
  }
  const bytes = Buffer.from(rows.join('\n') + '\n')
  const name = variants + '.csv.gz'
  if (write) await writeFile(base + name, gzipSync(bytes, { level: 9 }), { flag: 'wx' })
  else assert.ok(bytes.equals(await raw(name)))
  console.log('Reconstructed', rows.length - 1, 'rows, digest', hash(bytes))
}

// Only after the forecasts are generated, match them to the same primary sample.
const predictions = await csv(variants, '45d613eba5ca27caebb10b5747a87837cd0a4e85e7330be1d0c77ca923ceacbe')
const schedule = await csv('met-pairs', '17c0c66e7deedeb33c542c5ea423076c87ecc75a33f5a8cc576242d61fd95474')
const grids = JSON.parse(await raw('met-nordic.json.gz')).forecasts
assert.equal(schedule.length, predictions.length)
assert.equal(schedule.length, 4032)
const records = []
for (let day = 0; day < 84; day++) {
  const t0 = first + day * DAY,
    date = iso(t0).slice(0, 10)
  const grid = grids[date]
  const point = new Map()
  if (!grid.catalog) {
    for (const [, h, val] of grid.subset.matchAll(/^\[(\d+)\]\[1\], [^,]+, ([^\n]+)$/gm))
      point.set(Number(h), Number(val) - 273.15)
    assert.equal(point.size, 49)
  }
  for (let i = 0; i < 48; i++) {
    const idx = day * 48 + i,
      r = predictions[idx],
      p = schedule[idx]
    assert.deepEqual(Object.keys(r), fields)
    assert.equal(r.cutoff, iso(t0 + 55 * MIN))
    assert.equal(r.valid, iso(t0 + (i + 1) * HOUR))
    assert.equal(+r.hour, i + 1)
    assert.equal(r.cutoff, p.cutoff)
    assert.equal(r.valid, p.valid)
    assert.equal(r.unchanged, original[day * 120 + i].luoto_temp)
    if (day) {
      const prior = original[(day - 1) * 120 + 24 + i]
      assert.equal(r.valid, prior.valid)
      assert.equal(Date.parse(prior.cutoff), Date.parse(r.cutoff) - DAY)
      assert.equal(r.day_earlier, prior.luoto_temp)
    } else assert.equal(r.day_earlier, '')
    if (p.reason !== 'eligible') continue
    const b = point.get(i + 1),
      y = get(p.temp)
    assert.ok(Math.abs(b - get(p.met)) < 5.1e-8 && Number.isFinite(y))
    records.push({ r, b, y, week: Math.floor(day / 7) + 1, h: i + 1 })
  }
}
assert.equal(records.length, 3884)
const windows = [
  ['all', records],
  ['first', records.filter((v) => v.h <= 24)],
  ['second', records.filter((v) => v.h > 24)],
  ...Array.from({ length: 12 }, (_, i) => ['week_' + (i + 1), records.filter((v) => v.week === i + 1)]),
]
const lines = ['case,window,excluded,primary,matched,luoto_mae,met_mae,met_minus_luoto,change_from_original']
for (const k of keys) {
  for (const [name, rows] of windows) {
    const paired = rows.filter((v) => Number.isFinite(get(v.r[k])))
    const err = (fn) => paired.reduce((sum, v) => sum + Math.abs(fn(v) - v.y), 0) / paired.length
    const a = err((v) => get(v.r[k])),
      b = err((v) => v.b),
      orig = err((v) => get(v.r.unchanged))
    const f = (x) => (Number.isFinite(x) ? x.toFixed(8) : '')
    lines.push(
      [
        k,
        name,
        (remove[k] ?? []).join(' '),
        rows.length,
        paired.length,
        ...[a, b, b - a, a - orig].map(f),
      ].join(','),
    )
    if (name === 'all') console.log(k, paired.length, f(a), f(b - a))
  }
}
assert.equal(lines.length, 196)
const file = base + 'input-sensitivity.csv'
const table = lines.join('\n') + '\n'
if (write) await writeFile(file, table, { flag: 'wx' })
else assert.equal(table, await readFile(file, 'utf8'))
