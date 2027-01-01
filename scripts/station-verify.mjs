// Independent of the Python scorer. Start from full-precision frozen predictions,
// original FMI point readings and MET Norway's operational grid responses.
// Rebuild each match and every reported comparison, including losses and gaps.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import {
  number,
  close,
  hour,
  day,
  iso,
  first,
  dates,
  thermometer,
  nordic,
  limits,
} from './temperature-sources.mjs'

const directory = 'artifacts/evaluation/stations/'
async function bytes(name, hash) {
  const b = await readFile(directory + name)
  const data = name.endsWith('.gz') ? gunzipSync(b) : b
  if (hash) assert.equal(createHash('sha256').update(data).digest('hex'), hash, name)
  return data
}
const json = async (name) => JSON.parse(await bytes(name))
async function csv(name) {
  const [header, ...lines] = (await bytes(name)).toString().trimEnd().split(/\r?\n/)
  const fields = header.split(',')
  assert.equal(new Set(fields).size, fields.length)
  return lines.map((line) => {
    const values = line.split(',')
    assert.ok(!line.includes('"') && fields.length === values.length)
    return Object.fromEntries(fields.map((k, i) => [k, values[i]]))
  })
}
const sample = await json('sample.json')
const sites = ['turku', 'tampere', 'oulu', 'kuopio', 'vaasa', 'rovaniemi', 'kilpisjarvi']
assert.deepEqual(Object.keys(sample.sites), sites)
assert.deepEqual(
  sites.map((s) => sample.sites[s].id),
  [100949, 101311, 108040, 101586, 101485, 101928, 102016],
)
const selection = await bytes(
  'draws.bin.gz',
  'a242ef6d85e51c7d6fb1072a5be4017f2646dd968d55a4055bad4b6d0f016bc7',
)
const repeats = 20_000
assert.equal(selection.length, (18 + 9) * repeats)
const models = [
  'ifs',
  'aifs',
  'icon',
  'gfs',
  'ukmo',
  'gem',
  'jma',
  'arpege',
  'nordic',
  'dmi',
  'knmi',
  'aigfs',
  'aicon',
  'ifsmean',
  'aifsmean',
]
const fields = ['candidate', 'general', 'mean', ...models]
const studies = ['met', 'general', 'mean', ...models]
async function matches() {
  const sources = nordic(await json('met.json.gz'), await csv('met-manifest.csv'), sample.sites)
  const observations = thermometer(await json('observations.json.gz'), sample.sites)
  const input = await csv('forecasts.csv.gz'),
    audit = await csv('pairs.csv.gz')
  assert.equal(input.length, 45360)
  assert.equal(audit.length, input.length)
  const seen = new Set()
  return input.map((v, id) => {
    const site = sites[Math.floor(id / 120) % 7]
    const issue = Math.floor(id / (7 * 120))
    const h = (id % 120) + 1
    const base = first + 5 * day * issue,
      valid = base + h * hour
    const key = site + valid
    assert.ok(!seen.has(key))
    seen.add(key)
    const row = audit[id]
    for (const [name, value] of Object.entries({
      site,
      date: dates[issue],
      station: sample.sites[site].id,
      hour: h,
      valid: iso(valid),
      cutoff: iso(base + 55 * 60_000),
    })) {
      assert.equal(v[name], String(value))
      assert.equal(row[name], String(value))
    }
    assert.equal(+row.issue, issue)
    assert.ok(['0', '1'].includes(v.fitted))
    assert.equal(row.fitted, v.fitted)
    const all = Object.fromEntries(fields.map((k) => [k, number(v[k])]))
    const available = models.map((k) => all[k]).filter(Number.isFinite)
    close(available.reduce((a, b) => a + b, 0) / available.length, v.mean, 1e-10)
    if (+v.fitted) assert.ok(Number.isFinite(all.candidate))
    else assert.equal(v.candidate, v.general)
    const remote = sources.get(v.date + site)
    assert.equal(row.met_status, h <= 48 ? remote.status : 'beyond_48')
    const data = { ...all, observed: observations.get(key) ?? NaN, met: remote.temp[h] ?? NaN }
    for (const k in data) close(data[k], row[k], 1e-9)
    return { site, issue, h, fitted: +v.fitted, ...data }
  })
}
function reason(r, k) {
  if (!Number.isFinite(r.candidate)) return 'missing_candidate'
  if (!Number.isFinite(r[k])) return 'missing_reference'
  if (!Number.isFinite(r.observed)) return 'missing_observation'
  return 'included'
}
function compare(rows, k, expected) {
  const reasons = { included: 0, missing_candidate: 0, missing_reference: 0, missing_observation: 0 }
  const deltas = []
  let fit = 0,
    wins = 0,
    losses = 0
  let sumA = 0,
    sumB = 0,
    sumC = 0,
    biasA = 0,
    biasB = 0,
    sqA = 0,
    sqB = 0,
    maxA = 0,
    maxB = 0
  for (const r of rows) {
    const why = reason(r, k)
    reasons[why]++
    if (why !== 'included') continue
    fit += r.fitted
    const a = r.candidate - r.observed,
      b = r[k] - r.observed
    const x = Math.abs(a),
      y = Math.abs(b)
    sumA += x
    sumB += y
    sumC += Math.abs(r.general - r.observed)
    biasA += a
    biasB += b
    sqA += a * a
    sqB += b * b
    maxA = Math.max(maxA, x)
    maxB = Math.max(maxB, y)
    wins += Number(x < y)
    losses += Number(x > y)
    deltas.push([r.issue, y - x])
  }
  const n = reasons.included
  const metrics = {
    possible: rows.length,
    n,
    fallback: n - fit,
    candidate_mae: sumA / n,
    reference_mae: sumB / n,
    general_mae: sumC / n,
    gain: (sumB - sumA) / n,
    candidate_bias: biasA / n,
    reference_bias: biasB / n,
    candidate_rmse: Math.sqrt(sqA / n),
    reference_rmse: Math.sqrt(sqB / n),
    candidate_worst: n ? maxA : NaN,
    reference_worst: n ? maxB : NaN,
    closer: wins,
    farther: losses,
    ties: n - wins - losses,
  }
  for (const name in metrics) close(metrics[name], expected[name], 5.1e-9)
  return { metrics, reasons, deltas }
}
function primary(rows, report) {
  assert.equal(report.issues, 54)
  assert.equal(report.sites, 7)
  assert.equal(report.possible, 45360)
  assert.equal(report.resamples, repeats)
  close(1 - 0.05 / 3, report.level, 1e-12)
  assert.deepEqual(Object.keys(report.formal), ['met', 'ifs', 'general'])
  let eligible = false
  for (const [k, d] of Object.entries(report.formal)) {
    const last = k === 'met' ? 48 : 120
    assert.equal(d.hours, last)
    const within = rows.filter((v) => v.h <= last)
    const { metrics, reasons, deltas } = compare(within, k, d.pooled)
    assert.deepEqual(reasons, d.reasons)
    assert.deepEqual(Object.keys(d.sites), sites)
    const bySite = sites.map(
      (site) =>
        compare(
          within.filter((v) => v.site === site),
          k,
          d.sites[site],
        ).metrics,
    )
    const bands = [15, 30].map((days) => {
      const result = limits(deltas, days, selection, 3)
      result.forEach((v, i) => close(v, d['interval' + days][i], 5.1e-9))
      return result
    })
    const sufficient = metrics.n >= 0.9 * metrics.possible && bySite.every((v) => v.n >= 0.75 * v.possible)
    const outcome = !sufficient
      ? 'insufficient_coverage'
      : bands.every(([a]) => a > 0)
        ? 'lower_candidate'
        : bands.every(([, b]) => b < 0)
          ? 'lower_reference'
          : 'inconclusive'
    assert.equal(outcome, d.decision)
    if (k === 'general')
      eligible =
        outcome === 'lower_candidate' &&
        metrics.reference_mae > 0 &&
        metrics.candidate_mae <= metrics.reference_mae * 0.98 &&
        bySite.every((v) => v.candidate_mae <= v.reference_mae * 1.05)
    console.log(k, metrics.n, 'matched,', outcome)
  }
  assert.equal(report.adopt_station_estimates, eligible)
}
function descriptive(rows, table) {
  const index = new Map(table.map((r) => [[r.reference, r.window, r.site].join('/'), r]))
  assert.equal(index.size, table.length)
  let verified = 0
  for (const ref of studies) {
    const last = ref === 'met' ? 48 : 120
    const windows = [
      ['all', 1, last],
      ...Array.from({ length: last / 24 }, (_, i) => ['day_' + (i + 1), 1 + i * 24, (i + 1) * 24]),
      ['last_hour', last, last],
    ]
    for (const [label, lo, hi] of windows) {
      const matching = rows.filter((r) => r.h >= lo && r.h <= hi)
      for (const site of ['all', ...sites]) {
        const key = [ref, label, site].join('/')
        const v = index.get(key)
        assert.ok(v, key)
        assert.equal(+v.first, lo)
        assert.equal(+v.last, hi)
        compare(site === 'all' ? matching : matching.filter((r) => r.site === site), ref, v)
        index.delete(key)
        verified++
      }
    }
  }
  assert.equal(index.size, 0)
  assert.equal(verified, 984)
  console.log('Checked', rows.length, 'station-hours and', verified, 'comparisons against original data.')
}
const rows = await matches()
primary(rows, await json('results.json'))
descriptive(rows, await csv('all-references.csv'))
