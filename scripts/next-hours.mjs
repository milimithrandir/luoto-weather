// An explicit, single capture from the regular app cache. The default
// path is strictly offline and verifies every published forecast again.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { gunzipSync, gzipSync } from 'node:zlib'
import { makeReport } from '../src/core/forecast.ts'
import { HELSINKI } from '../src/core/types.ts'
import { HOUR, MIN, iso, keyFor } from '../src/core/time.ts'
import { isNum } from '../src/core/math.ts'
import { aggregate, align, dir, last, products } from './kaisaniemi.mjs'

const folder = 'artifacts/evaluation/short-range/'
const issues = [6, 12, 18, 24].map((h) => Date.UTC(2027, 0, 1, h))
const open = async (file) => JSON.parse(await readFile(file, 'utf8'))
const text = (value) => JSON.stringify(value, null, 2) + '\n'
const filename = (hour) => folder + iso(hour).slice(0, 13).replaceAll('-', '') + 'Z'
const pretty = (at) => iso(at).slice(0, 16).replace('T', ' ')
const station = 100971
const variables = ['wind', 'rain']
const thresholds = { wind: [4, 6], rain: [0.1, 1] }

function times(hour) {
  assert.ok(issues.includes(hour))
  const rows = []
  for (let lead = 1; lead <= 6; lead++) {
    for (const key of variables) {
      const t = hour + lead * HOUR
      const end = t + (key === 'rain' ? HOUR : 0)
      if (end <= last) rows.push({ key, t, end })
    }
  }
  return rows
}

function forecast(hour, b, issued) {
  assert.deepEqual(b.place, HELSINKI)
  assert.ok(b.at >= hour + 35 * MIN && b.at < hour + 50 * MIN)
  assert.ok(b.at <= issued && issued <= hour + 55 * MIN)
  assert.ok(b.observations.every((x) => x.time <= issued))
  assert.ok(Object.values(b.feeds).every((x) => x.at <= issued))
  const report = makeReport(b, issued)
  const rows = times(hour).map(({ key, t, end }) => {
    const current = report?.hours.find((v) => v.time === t)
    const triple = [current, b.members.fmi?.[t], b.members.met?.[t]].map((v) =>
      isNum(v?.[key]) ? v[key] : null,
    )
    return { key, t: iso(t), end: iso(end), triple }
  })
  return {
    retrieved: iso(b.at),
    issued: iso(issued),
    place: b.place,
    station,
    products,
    stale: report?.stale ?? null,
    rows,
  }
}

const action = process.argv[2] ?? 'check'
if (action === 'save') {
  const b = await readFile('.cache/' + keyFor(HELSINKI) + '.json')
  const bundle = JSON.parse(b)
  const hour = Math.floor(bundle.at / HOUR) * HOUR
  const path = filename(hour)
  const value = forecast(hour, bundle, Date.now())
  await mkdir(folder, { recursive: true })
  await writeFile(path + '.json.gz', gzipSync(b), { flag: 'wx' })
  await writeFile(path + '.json', text(value), { flag: 'wx' })
  console.log(value.issued, value.rows.length, 'targets saved before', value.rows[0].t)
}
assert.ok(['save', 'check', 'score', 'verify'].includes(action))
const targets = []
const flags = []
for (const hour of issues) {
  const file = filename(hour)
  const present = existsSync(file + '.json')
  assert.equal(present, existsSync(file + '.json.gz'))
  if (!present) {
    for (const row of times(hour)) targets.push({ ...row, triple: [null, null, null] })
    continue
  }
  const input = JSON.parse(gunzipSync(await readFile(file + '.json.gz')))
  const value = await open(file + '.json')
  const output = forecast(hour, input, Date.parse(value.issued))
  // Keep the published numbers for scoring. Transcendental functions in
  // the local wind fit can round differently between JS architectures.
  for (const [i, row] of output.rows.entries()) {
    const original = value.rows[i].triple[0]
    if (row.key !== 'wind' || original === row.triple[0]) continue
    const speed = row.triple[0]
    assert.ok(isNum(original) && isNum(speed) && Math.abs(original - speed) <= 2e-12)
    for (const threshold of thresholds.wind) assert.equal(speed >= threshold, original >= threshold)
    row.triple[0] = original
  }
  assert.deepEqual(value, output)
  for (const row of value.rows)
    targets.push({ key: row.key, t: Date.parse(row.t), end: Date.parse(row.end), triple: row.triple })
  flags.push({ issue: value.issued, stale: value.stale, n: value.rows.length })
}
assert.equal(targets.length, 39)
assert.equal(new Set(targets.map((r) => r.key + r.t)).size, 39)
assert.equal(Math.max(...targets.map((r) => r.end)), last)
console.log(
  'Verified',
  flags.length,
  'of 4 scheduled issues,',
  flags.reduce((n, r) => n + r.n, 0),
  'of 39 target rows captured.',
)

if (action === 'score' || action === 'verify') {
  const capture = await open(dir + 'observations.json')
  assert.ok(Date.parse(capture.requested) >= last, 'Score only once all 39 targets are due')
  const rows = align(targets, capture)
  const { wind, rain } = aggregate(rows)
  assert.equal(wind.pending + rain.pending, 0)
  assert.equal(wind.possible, 20)
  assert.equal(rain.possible, 19)
  const scores = { wind, rain }
  const counts = []
  for (const key of variables) {
    const paired = rows.filter((r) => r.key === key && r.status === 'matched')
    for (const threshold of thresholds[key]) {
      for (const [j, product] of products.entries()) {
        const observed = paired.filter((r) => r.obs >= threshold)
        const called = (r) => r.triple[j] >= threshold
        const hits = observed.filter(called).length
        const misses = observed.length - hits
        const falseAlarms = paired.filter(called).length - hits
        const below = paired.length - hits - misses - falseAlarms
        counts.push({ key, threshold, product, hits, misses, falseAlarms, below })
      }
    }
  }
  const report = { station, flags, retrieved: capture.retrieved, scores, counts, rows }
  const csv = [
    'variable,target_utc,measured_at_utc,status,luoto,fmi,met_norway,observed',
    ...rows.map((r) => [r.key, r.t, r.end, r.status, ...r.triple, r.obs].join(',')),
    '',
  ].join('\n')
  const readme = [
    '# Refreshed short-range forecast check',
    '',
    'Central Helsinki, 1–2 January 2027 · FMI Kaisaniemi 100971. This is one winter episode. Its hours overlap the [first forecast](../helsinki/). The two tests must stay separate.',
    '',
    'We saved ' +
      flags.length +
      ' of the four [scheduled issues](../../../docs/short-range-plan.md) in advance. The table shows mean absolute error on matching hours. Lower is better. Luoto also has access to the direct FMI and MET Norway point forecasts as inputs.',
    '',
    '| Quantity | Paired hours | Luoto | FMI | MET Norway |',
    '| --- | ---: | ---: | ---: | ---: |',
    ...variables.map((k) => {
      const m = scores[k]
      return (
        '| ' +
        [
          k === 'wind' ? 'Wind (m/s)' : 'Precipitation (mm in the hour)',
          m.n + ' / ' + m.possible,
          ...products.map((p) => m.mae[p]?.toFixed(4) ?? '—'),
        ].join(' | ') +
        ' |'
      )
    }),
    '',
    'Wind verifies at the stated time. Precipitation verifies an hour later. Observations retrieved ' +
      pretty(Date.parse(capture.retrieved)) +
      ' UTC. Missing forecasts or readings remain in the [hourly ledger](pairs.csv).',
    '',
    '[Bias, worst errors, hits, misses and false alarms](results.json) · [Raw observations](../helsinki/observations.json) · [Data credits](../../../DATA.md). Each UTC issue file has a matching compressed input bundle. Run `node scripts/next-hours.mjs verify` offline.',
    '',
  ].join('\n')
  for (const [name, content] of [
    ['pairs.csv', csv],
    ['results.json', text(report)],
    ['README.md', readme],
  ]) {
    if (action === 'score') await writeFile(folder + name, content)
    else assert.equal(await readFile(folder + name, 'utf8'), content)
  }
  console.log(
    readme
      .split('\n')
      .filter((s) => s.startsWith('| '))
      .join('\n'),
  )
}
