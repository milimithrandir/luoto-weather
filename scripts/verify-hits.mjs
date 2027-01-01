// Verify CSI directly from published pairs. The separate weather check
// proves that the pairs are complete and agree with forecasts and readings.
import assert from 'node:assert/strict'
import { archive } from './evidence.mjs'
import { number, compare, count, date0, close, detections } from './weather-audit.mjs'
import { DAY, iso } from '../src/core/time.ts'
import { isNum, quantile } from '../src/core/math.ts'

const inputs = archive('artifacts/evaluation/rain-wind')
const cases = [
  ['rain', 0.1],
  ['rain', 1],
  ['wind', 6],
]
const repeats = 20000
const ratio = (a, b) => (b ? a / b : null)
const methods = ['luoto', 'reference']
const zeros = () => [0, 0, 0, 0]
const add = (a, b) => {
  for (let i = 0; i < 4; i++) a[i] += b[i]
}
const gain = ([hits, union, other, both]) => (union && both ? hits / union - other / both : null)

export function csiDraws(rows, indices = inputs.raw('draws.bin.gz')) {
  // Each row contains hits and positives (observed OR called) for both
  // methods on one issue. Preserve empty days in their original blocks.
  const ci = {}
  assert.equal(rows.length, count)
  let pos = 0
  for (const length of [7, 14]) {
    const n = count / length
    const blocks = Array.from({ length: n }, zeros)
    rows.forEach((v, i) => add(blocks[Math.floor(i / length)], v))
    const draws = []
    for (let i = 0; i < repeats; i++) {
      const pooled = zeros()
      for (let j = 0; j < n; j++) {
        const k = indices[pos++]
        assert.ok(k < n)
        add(pooled, blocks[k])
      }
      const diff = gain(pooled)
      if (isNum(diff)) draws.push(diff)
    }
    const alpha = 0.05 / 12
    ci[length] = draws.length === repeats ? [quantile(draws, alpha), quantile(draws, 1 - alpha)] : null
  }
  assert.equal(pos, indices.length)
  return ci
}

export function detectionScores(rows, threshold) {
  assert.equal(rows.length, count * 48)
  const daily = Array.from({ length: count }, zeros)
  const samples = { luoto: [], reference: [], observed: [] }
  for (const [i, row] of rows.entries()) {
    const day = Math.floor(i / 48)
    assert.equal(row.date, iso(date0 + DAY * day).slice(0, 10))
    assert.equal(+row.hour, 1 + (i % 48))
    const keys = Object.keys(samples)
    const valid = keys.every((k) => isNum(number(row[k])))
    assert.equal(row.status === 'matched', valid)
    if (!valid) continue
    for (const k of keys) samples[k].push(+row[k] >= threshold)
    const happened = samples.observed.at(-1)
    methods.forEach((key, j) => {
      const called = samples[key].at(-1)
      if (called && happened) daily[day][2 * j]++
      if (called || happened) daily[day][2 * j + 1]++
    })
  }
  const total = zeros()
  daily.forEach((x) => add(total, x))
  const result = { n: samples.observed.length, possible: rows.length, gain: gain(total) }
  for (const k of methods) {
    const s = detections(samples.observed, samples[k])
    result[k] = {
      ...s,
      detected_fraction: ratio(s.hits, s.hits + s.misses),
      false_fraction: ratio(s.false_alarms, s.hits + s.false_alarms),
    }
  }
  const ci = csiDraws(daily)
  result.intervals = ci
  result.decision =
    10 * result.n < 9 * result.possible
      ? 'insufficient'
      : [7, 14].every((k) => ci[k]?.[0] > 0)
        ? 'higher_luoto'
        : [7, 14].every((k) => ci[k]?.[1] < 0)
          ? 'higher_reference'
          : 'inconclusive'
  return result
}

export function verifyHits(reader, label) {
  const summary = JSON.parse(reader.raw('detections.json'))
  const primary = JSON.parse(reader.raw('comparison.json'))
  compare({ reference: label, station: 100971, comparisons: 6, repeats, cutoff_utc: '00:55' }, summary)
  assert.equal(summary.cases.length, cases.length)
  const pairs = reader.csv('pairs.csv.gz').filter((r) => r.hours === '1')
  assert.equal(pairs.length, 2 * count * 48)
  cases.forEach(([key, threshold], i) => {
    const target = summary.cases[i]
    const rows = pairs.filter((r) => r.variable === key)
    const { intervals, luoto, reference, ...score } = detectionScores(rows, threshold)
    compare({ field: key, threshold, ...score }, target)
    const first = primary.tests[key].windows[1]
    assert.equal(first.n, score.n)
    for (const k of methods) {
      compare({ luoto, reference }[k], target[k])
      compare(first.events[threshold][k], target[k])
    }
    for (const k of [7, 14]) {
      const ci = intervals[k]
      if (ci === null) assert.equal(target.intervals[k], null)
      else {
        assert.equal(target.intervals[k].length, 2)
        ci.forEach((v, i) => close(v, target.intervals[k][i]))
      }
    }
  })
  console.log('Verified three hourly detection comparisons and six paired intervals for', label)
}

if (import.meta.main) {
  assert.ok(['nordic', 'meps'].includes(process.argv[2]))
  if (process.argv[2] === 'meps') verifyHits(archive('artifacts/evaluation/meps-weather'), 'HARMONIE MEPS')
  else verifyHits(inputs, 'MET Nordic')
}
