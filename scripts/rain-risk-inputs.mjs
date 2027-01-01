// Generate all the planned hourly probabilities without opening any test gauges.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { gzipSync, gunzipSync } from 'node:zlib'
import { seal } from './rain-risk-audit.mjs'
import { iso, HOUR, MIN } from '../src/core/time.ts'
import { isNum } from '../src/core/math.ts'
import { MODEL_INFO, models } from '../src/core/types.ts'
import { stationRain, riskMethods } from '../src/core/stationRain.ts'
import sample from '../artifacts/evaluation/stations/sample.json' with { type: 'json' }

const dir = 'artifacts/evaluation/rain-risk/'
const write = process.argv.includes('--write')
const bytes = async (f) => readFile(dir + f)
const digest = (x) => createHash('sha256').update(x).digest('hex')
if (!write)
  seal('inputs.sha256', 'a7f66381b64822bbfad3339df0c00b05e98a00b76e54f2fe577271297d86447a', [
    'method.sha256',
    'fit.json',
    'coverage.csv',
    'training-gauges.json.gz',
    'training.json.gz',
    'cycles.json.gz',
    'availability.csv',
    'forecasts.csv.gz',
  ])
const protocol = (await bytes('method.sha256')).toString().trimEnd().split('\n')
assert.equal(protocol.length, 10)
for (const line of protocol) {
  const [sha, file] = line.split('  ')
  assert.equal(digest(await readFile(file)), sha, file)
}
const data = JSON.parse(gunzipSync(await bytes('cycles.json.gz')))
const model = JSON.parse(await bytes('fit.json'))
const places = ['turku', 'oulu', 'kuopio', 'vaasa', 'kilpisjarvi', 'helsinki']
assert.deepEqual(model.keys, places)
assert.deepEqual(model.models, models.slice(0, 13))
const families = {}
for (const [i, key] of model.models.entries()) (families[MODEL_INFO[key][2]] ??= []).push(i)
assert.deepEqual(model.families, Object.values(families))
assert.equal(model.start, '2025-01-01')
assert.equal(model.end, '2026-03-25')
assert.deepEqual(
  Object.keys(data),
  sample.cases.map((c) => c.cutoff.slice(0, 10)),
)
const fields = [
  'issue',
  'site',
  'id',
  'cutoff',
  'start',
  'end',
  'hour',
  'products',
  'capped_full',
  'capped_simple',
  ...riskMethods.flatMap((k) => [k + '_01', k + '_10']),
]
const rows = [fields.join(',')]
const coverage = ['date,site,model,disposition,available']
const seen = new Set()
for (const [i, meta] of sample.cases.entries()) {
  const date = meta.cutoff.slice(0, 10)
  const cutoff = Date.parse(meta.cutoff),
    run = Date.parse(meta.model_cycle),
    zero = Date.parse(meta.met_cycle)
  const entry = data[date]
  assert.deepEqual(entry.sites, places)
  assert.equal(entry.date, date)
  assert.equal(entry.params.run, iso(run).slice(0, 16))
  assert.equal(run, zero - 12 * HOUR)
  assert.equal(cutoff, zero + 55 * MIN)
  assert.deepEqual([...entry.keys, ...entry.omitted.map((v) => v.key)].toSorted(), model.models.toSorted())
  assert.ok(entry.omitted.every((e) => e.reason.includes('not available')))
  assert.equal(entry.params.models, entry.keys.map((k) => MODEL_INFO[k][0]).join(','))
  assert.equal(entry.params.hourly, 'precipitation')
  for (const [j, key] of places.entries()) {
    const place = model.sites[key],
      input = entry.body[j]
    const standard = key === 'helsinki' ? { id: 100971, lat: 60.1699, lon: 24.9384 } : sample.sites[key]
    for (const name of ['id', 'lat', 'lon']) assert.equal(place[name], standard[name])
    assert.equal(Number(entry.params.latitude.split(',')[j]), place.lat)
    assert.equal(Number(entry.params.longitude.split(',')[j]), place.lon)
    assert.equal(input.location_id ?? 0, j)
    const h = input.hourly
    assert.equal(h.time.length, 134)
    assert.ok(h.time.every((v, n) => v * 1000 === run + n * HOUR))
    const members = {}
    for (const m of model.models) {
      const column = 'precipitation_' + MODEL_INFO[m][0]
      const series = h[column]
      const omitted = !entry.keys.includes(m)
      const table = (members[m] = {})
      if (series) {
        assert.ok(!omitted && series.length === 134)
        assert.equal(input.hourly_units[column], 'mm')
        for (let hour = 1; hour <= 120; hour++) {
          const end = (zero - run) / HOUR + hour + 1
          const mm = series[end],
            t = zero + hour * HOUR
          assert.equal(h.time[end] * 1000, t + HOUR)
          if (isNum(mm) && mm >= 0 && mm <= 300) table[t] = { rain: mm }
        }
      }
      const n = Object.keys(table).length
      const status = omitted
        ? 'no_run'
        : !series
          ? 'no_field'
          : n === 120
            ? 'complete'
            : n
              ? 'partial'
              : 'empty'
      coverage.push([date, key, m, status, n].join(','))
    }
    for (let hour = 1; hour <= 120; hour++) {
      const t = zero + hour * HOUR
      const tag = key + '-' + t
      assert.ok(!seen.has(tag) && t > cutoff)
      seen.add(tag)
      const p = stationRain(model, key, members, t, cutoff)
      const count = model.models.filter((m) => isNum(members[m]?.[t]?.rain)).length
      const estimates = riskMethods.flatMap((k) => (p ? p.result[k] : [null, null]))
      assert.ok(estimates.every((v) => v == null || (isNum(v) && v >= 0 && v <= 1)))
      rows.push(
        [
          i,
          key,
          place.id,
          iso(cutoff),
          iso(t),
          iso(t + HOUR),
          hour,
          count,
          p ? Number(p.capped.includes('full')) : null,
          p ? Number(p.capped.includes('simple')) : null,
          ...estimates,
        ].join(','),
      )
    }
  }
}
assert.equal(rows.length, 38881)
assert.equal(coverage.length, 4213)
for (const [file, lines] of [
  ['forecasts.csv.gz', rows],
  ['availability.csv', coverage],
]) {
  const raw = Buffer.from(lines.join('\n') + '\n'),
    gz = file.endsWith('.gz')
  if (write) await writeFile(dir + file, gz ? gzipSync(raw, { level: 9 }) : raw, { flag: 'wx' })
  else {
    const saved = gz ? gunzipSync(await bytes(file)) : await bytes(file)
    if (gz) {
      const frozen = saved.toString().trimEnd().split('\n')
      assert.equal(frozen.length, lines.length)
      let largest = 0
      for (const [i, row] of frozen.entries()) {
        if (row === lines[i]) continue
        const a = row.split(','),
          b = lines[i].split(',')
        for (let j = 10; j < 14; j++) {
          if (a[j] === b[j]) continue
          assert.ok(i && a[j] && b[j])
          largest = Math.max(largest, Math.abs(Number(a[j]) - Number(b[j])))
          b[j] = a[j]
        }
        assert.deepEqual(a, b)
      }
      assert.ok(largest <= 1e-12)
      console.log('Largest absolute numerical difference:', largest)
    } else assert.ok(raw.equals(saved))
  }
  console.log(file, lines.length - 1, digest(raw))
}
