// Check the independent annual gauge comparison using only published artifacts.
// Unlike the image replay, this reconstructs paired periods, event counts,
// block intervals and release decisions. No weather or fitting service needed.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { archive } from './evidence.mjs'
import { close, compare, detections, number } from './weather-audit.mjs'
import { HOUR, MIN, iso } from '../src/core/time.ts'
import { isNum, clean, mean, quantile } from '../src/core/math.ts'

const path = 'artifacts/evaluation/helsinki-radar/'
const { raw, csv, seal } = archive(path)
const start = Date.UTC(2025, 11, 26, 1)
const size = 1456
const key = (t) => iso(t).slice(0, 19).replaceAll('-', '').replaceAll(':', '')
const periods = Array.from({ length: size }, (_, i) => start + 6 * i * HOUR)
const products = ['motion', 'persistence', 'zero']
const further = [...products, 'luoto', 'nordic']
const pct = (x, y) => (y ? x / y : null)
const distribution = (xs) => {
  const a = {}
  for (const x of xs) if (x != null) a[x] = (a[x] ?? 0) + 1
  return a
}
const matches = (rows) => rows.filter((r) => r.pair === 'matched')

function station(rows) {
  const valid = new Set(periods.map((t) => key(t + HOUR)))
  const data = new Map()
  for (const r of rows) {
    assert.ok(valid.has(r.utctime) && !data.has(r.utctime))
    assert.equal(r.fmisid, 100971)
    close(r.stationlat, 60.17523, 0.00005)
    close(r.stationlon, 24.94459, 0.00005)
    const v = clean(r.r_1h, -1, 300)
    data.set(r.utctime, isNum(v) ? Math.max(0, v) : undefined)
  }
  return data
}

export function paired(predictions, measurements, first, ledger) {
  assert.equal(first.length, 266)
  assert.equal(predictions.length, size)
  assert.equal(ledger.length, size)
  const readings = station(measurements)
  return predictions.map((f, i) => {
    const t = periods[i],
      cutoff = t - 5 * MIN
    compare({ date: iso(t).slice(0, 10), cutoff: iso(cutoff), start: iso(t), end: iso(t + HOUR) }, f)
    const observed = readings.get(key(t + HOUR))
    const { status } = f
    assert.ok(['no_pair', 'tracked', 'unresolved', 'incomplete'].includes(status))
    const age = number(f.age)
    if (status === 'no_pair') assert.equal(age, undefined)
    else {
      assert.ok([5, 10, 15].includes(age))
      if ('latest' in f)
        compare({ latest: iso(cutoff - age * MIN), previous: iso(cutoff - (age + 15) * MIN) }, f)
    }
    const available = ['tracked', 'unresolved'].includes(status)
    const motion = number(f.motion),
      persistence = number(f.persistence)
    for (const v of [motion, persistence]) {
      assert.equal(isNum(v), available)
      if (available) assert.ok(v >= 0 && v < 65.535)
      else assert.equal(v, undefined)
    }
    if (status === 'unresolved') assert.equal(motion, persistence)
    const pair = !available ? status : isNum(observed) ? 'matched' : 'missing_reading'
    const overlap = i >= 392 && i % 4 === 0
    const old = overlap ? first[(i - 392) / 4] : undefined
    if (overlap) {
      compare({ start_utc: iso(t), last_observation_utc: iso(t + HOUR), observed }, old)
    }
    const luoto = number(old?.luoto),
      nordic = number(old?.reference)
    const common = Number(pair === 'matched' && isNum(luoto) && isNum(nordic))
    const row = { ...f, motion, persistence, age, observed, pair, luoto, nordic, common }
    for (const [k, v] of Object.entries(row)) {
      if (v === '' || ['date', 'start', 'end', 'cutoff', 'latest', 'previous', 'status', 'pair'].includes(k))
        assert.equal(ledger[i][k], v)
      else close(number(v), number(ledger[i][k]))
    }
    assert.deepEqual(Object.keys(row).sort(), Object.keys(ledger[i]).sort())
    return { ...row, zero: 0, overlap }
  })
}

function check(rows, report, common = false) {
  const sample = common ? rows.filter((v) => v.common) : matches(rows)
  assert.equal(report.possible, rows.length)
  assert.equal(report.n, sample.length)
  const labels = common ? further : products
  assert.deepEqual(Object.keys(report.forecasts).sort(), [...labels].sort())
  for (const name of labels) {
    const e = sample.map((v) => v[name] - v.observed)
    const a = e.map(Math.abs)
    const item = report.forecasts[name]
    compare(
      {
        bias: mean(e),
        mae: mean(a),
        median: quantile(a),
        rmse: a.length ? Math.sqrt(mean(e.map((v) => v * v))) : null,
        worst: a.length ? Math.max(...a) : null,
      },
      item,
    )
    for (const threshold of [0.1, 1]) {
      const table = detections(
        sample.map((v) => v.observed >= threshold),
        sample.map((v) => v[name] >= threshold),
      )
      const { hits, misses, false_alarms } = table
      compare(
        {
          ...table,
          detected_fraction: pct(hits, hits + misses),
          false_fraction: pct(false_alarms, hits + false_alarms),
        },
        item[String(threshold)],
      )
    }
  }
}

function sums(rows) {
  const a = matches(rows)
  const event = a.map((r) => r.observed >= 0.1)
  const counts = (k) => {
    const d = detections(
      event,
      a.map((r) => r[k] >= 0.1),
    )
    return [d.hits, d.hits + d.misses + d.false_alarms]
  }
  const gain = a.reduce(
    (s, r) => s + Math.abs(r.observed - r.persistence) - Math.abs(r.observed - r.motion),
    0,
  )
  return [a.length, gain, ...counts('motion'), ...counts('persistence')]
}

function changes([n, d, hit, union, sh, su]) {
  return { mae: pct(d, n), csi: union && su ? hit / union - sh / su : null }
}
export function annualTests(rows, indices) {
  assert.equal(rows.length, size)
  let offset = 0
  const base = sums(rows)
  const gains = changes(base)
  const tests = { mae: { gain: gains.mae, intervals: {} }, csi: { gain: gains.csi, intervals: {} } }
  for (const blocks of [52, 26]) {
    const length = size / blocks
    const values = Array.from({ length: blocks }, (_, i) => sums(rows.slice(length * i, length * (i + 1))))
    const dist = { mae: [], csi: [] }
    for (let i = 0; i < 20000; i++) {
      const totals = [0, 0, 0, 0, 0, 0]
      for (let j = 0; j < blocks; j++) {
        const index = indices[offset++]
        assert.ok(index < blocks)
        const v = values[index]
        for (let l = 0; l < v.length; l++) totals[l] += v[l]
      }
      const effect = changes(totals)
      for (const field of Object.keys(dist)) dist[field].push(effect[field])
    }
    for (const [key, d] of Object.entries(dist)) {
      tests[key].intervals[length / 4] = d.every(isNum) ? [quantile(d, 0.0125), quantile(d, 0.9875)] : null
    }
  }
  assert.equal(offset, indices.length)
  for (const item of Object.values(tests)) {
    const pairs = Object.values(item.intervals)
    item.decision =
      base[0] / size < 0.9
        ? 'insufficient'
        : pairs.every((v) => v?.[0] > 0)
          ? 'motion'
          : pairs.every((v) => v?.[1] < 0)
            ? 'persistence'
            : 'inconclusive'
  }
  return tests
}

export function verify(rows, report, groups) {
  assert.equal(report.station, 100971)
  assert.equal(report.scheduled, size)
  for (const [field, k] of [
    ['pairs', 'pair'],
    ['status', 'status'],
    ['ages', 'age'],
  ])
    assert.deepEqual(report[field], distribution(rows.map((r) => r[k])))
  check(rows, report.annual)
  const subset = rows.filter((r) => r.overlap)
  check(subset, report.common, true)
  const parts = new Map()
  for (const item of rows) {
    for (const label of [item.date.slice(0, 7), item.start.slice(11, 13) + ' UTC', item.status]) {
      if (['incomplete', 'no_pair'].includes(label)) continue
      if (!parts.has(label)) parts.set(label, [])
      parts.get(label).push(item)
    }
  }
  if (!parts.has('tracked')) parts.set('tracked', [])
  if (!parts.has('unresolved')) parts.set('unresolved', [])
  assert.equal(parts.size, 19)
  assert.deepEqual(Object.keys(groups).sort(), [...parts.keys()].sort())
  for (const [k, part] of parts) check(part, groups[k])
  const tests = annualTests(rows, raw('draws.bin.gz'))
  for (const [k, test] of Object.entries(tests)) {
    const other = report.tests[k]
    compare({ gain: test.gain, decision: test.decision }, other)
    for (const days of [7, 14]) {
      const range = test.intervals[days]
      if (range) range.forEach((v, i) => close(v, other.intervals[days][i]))
      else assert.equal(other.intervals[days], null)
    }
  }
  const { motion, luoto } = report.common.forecasts
  const score = [motion['0.1'].csi, luoto['0.1'].csi]
  const gates = {
    mae_primary: tests.mae.decision === 'motion',
    csi_primary: tests.csi.decision === 'motion',
    coverage: report.common.n >= 0.9 * subset.length,
    mae_existing: [motion.mae, luoto.mae].every(isNum) && motion.mae <= luoto.mae,
    csi_existing: score.every(isNum) && score[0] >= score[1],
  }
  assert.deepEqual(gates, report.gates)
  assert.equal(report.offer, Object.values(gates).every(Boolean))
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  seal('fixed.sha256', 'c0fdd80ce9ea17104ea5d4113f79e8d6e36e14fd44ecdb25973b4b8f0b304eeb', undefined, '.')
  const first = archive('artifacts/evaluation/rain-wind/')
    .csv('pairs.csv.gz')
    .filter((r) => r.variable === 'rain' && r.hours === '1' && r.hour === '1')
  const rows = paired(csv('forecasts.csv'), JSON.parse(raw('gauge.json.gz')), first, csv('pairs.csv.gz'))
  verify(rows, JSON.parse(raw('results.json')), JSON.parse(raw('groups.json')))
  console.log(
    'Checked 1,456 Helsinki gauge periods, 19 splits, 266 model targets and 40,000 paired block draws.',
  )
}
