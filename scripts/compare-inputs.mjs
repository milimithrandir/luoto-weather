// Frozen historical replay. Write the prediction file before loading any
// observations. Do not fetch later weather data or change the model here.
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { gzipSync, gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { makeReport } from '../src/core/forecast.ts'
import { HELSINKI, models } from '../src/core/types.ts'
import { DAY, HOUR, MIN, iso } from '../src/core/time.ts'
import { clean, isNum, mean } from '../src/core/math.ts'
import { parseModels } from '../src/data/parsers.ts'

const out = 'artifacts/evaluation/archives/'
const check = process.argv.includes('--check')
const load = async (file) => JSON.parse(gunzipSync(await readFile('calibration/cache/' + file + '.json.gz')))
const hashes = {
  'src/data/fit.json': 'e599c47af4beaa948f0adf2ba17829c89cf5e73ced2f250ab8dc230a46f3554c',
  'src/core/forecast.ts': '0f0703e5e309bc32ea3778f624b26b23321fc550358f67b45a5516a9548bd813',
  'src/core/local.ts': '6fc608eb65b8af8ce09294704a2886841150f9cf0dd6f86fa74799ee299a20c6',
}
for (const [file, hash] of Object.entries(hashes))
  assert.equal(
    createHash('sha256')
      .update(await readFile(file))
      .digest('hex'),
    hash,
    'Run this replay on the locked release. File differs: ' + file,
  )
const write = async (key, lines) => {
  const raw = Buffer.from(lines.join('\n') + '\n')
  const file = out + key + '.csv.gz'
  if (check) assert.ok(gunzipSync(await readFile(file)).equals(raw), 'Different ' + key + ' data')
  else await writeFile(file, gzipSync(raw, { level: 9 }), { flag: 'wx' })
  console.log(
    check ? 'Reproduced' : 'Saved',
    lines.length - 1,
    key,
    'rows, raw SHA-256',
    createHash('sha256').update(raw).digest('hex'),
  )
}
await mkdir(out, { recursive: true })
const fields = ['temp', 'wind', 'rain']
const names = ['luoto', 'mean', ...models]
const columns = ['run', 'cutoff', 'valid', 'hour', ...names.flatMap((n) => fields.map((k) => n + '_' + k))]
const rows = [columns.join(',')]
const start = Date.parse('2026-10-01T00:00Z')
for (let i = 0; i < 84; i++) {
  const date = start + DAY * i,
    at = date + 55 * MIN,
    run = date - 12 * HOUR
  const bundle = await load('cycles/' + iso(run).slice(0, 10))
  assert.equal(bundle.run, iso(run).slice(0, 16))
  const h = bundle.body.hourly
  assert.ok(h.time.every((t, j) => t * 1000 === run + j * HOUR))
  assert.equal(h.time.length, 133)
  const members = parseModels(bundle.body, bundle.keys)
  const b = { at, place: HELSINKI, members, feeds: {}, observations: [] }
  const r = makeReport(b, at)
  assert.ok(r && !r.stale && !r.station)
  const product = Object.fromEntries(r.hours.map((h) => [h.time, h]))
  for (let n = 1; n <= 120; n++) {
    const t = date + n * HOUR
    assert.ok(t > at && t <= h.time.at(-1) * 1000)
    const values = names.flatMap((name) =>
      fields.map((k) => {
        if (name === 'luoto') return product[t]?.[k]
        if (name === 'mean') return mean(Object.values(members).map((table) => table[t]?.[k]))
        return members[name]?.[t]?.[k]
      }),
    )
    assert.ok(values.every((x) => x === undefined || isNum(x)))
    rows.push([iso(run), iso(at), iso(t), n, ...values].join(','))
  }
}
assert.equal(rows.length, 10081)
await write('predictions', rows)
// Keep the original hour-ending convention in the observation ledger.
// The scoring code, not this extraction, aligns precipitation with the next hour.
const observations = ['valid,station,temp,wind,previous_rain']
const stamps = new Set()
for (const v of await load('kaisaniemi-2026')) {
  assert.equal(v.fmisid, 100971)
  const t = Date.parse(v.utctime.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)$/, '$1-$2-$3T$4:$5:$6Z'))
  assert.ok(Number.isFinite(t) && t % HOUR === 0)
  if (t < start) continue
  assert.ok(!stamps.has(t))
  stamps.add(t)
  const rain = clean(v.r_1h, -1, 300)
  observations.push(
    [
      iso(t),
      v.fmisid,
      clean(v.t2m, -70, 55),
      clean(v.ws_10min, 0, 100),
      isNum(rain) ? Math.max(0, rain) : undefined,
    ].join(','),
  )
}
await write('station', observations)
