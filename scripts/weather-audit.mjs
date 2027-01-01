// Independent readers and paired block calculation. No Python dependencies.
import assert from 'node:assert/strict'
import { archive } from './evidence.mjs'
import { HOUR, DAY, iso } from '../src/core/time.ts'
import { clean, isNum, quantile } from '../src/core/math.ts'

const path = 'artifacts/evaluation/rain-wind/'
const { raw, seal } = archive(path)
export const date0 = Date.UTC(2026, 3, 3)
export const count = 266
const repeats = 20000
export const tags = ['wind', 'rain']
export const number = (s) => (s === '' || s == null ? undefined : Number(s))
const compact = (t) => iso(t).replaceAll('-', '').replaceAll(':', '').slice(0, 15)
export function close(a, b, epsilon = 1e-9) {
  if (a == null || b == null) assert.ok(a == null && b == null, `missing value differs ${a}, ${b}`)
  else assert.ok(isNum(a) && isNum(b) && Math.abs(a - b) < epsilon, `${a} differs from ${b}`)
}
export function compare(obj, row) {
  for (const [key, value] of Object.entries(obj)) {
    assert.ok(Object.hasOwn(row, key), key)
    if (typeof value === 'number' || value == null) close(value, number(row[key]))
    else assert.equal(String(value), String(row[key]))
  }
}
export function gauge() {
  seal(
    'predictions.sha256',
    'ff2cdc2429392434dcf6d48c49447919db1c1e62925815973d583e125c3bd749',
    undefined,
    '.',
  )
  const data = JSON.parse(raw('observations.json.gz'))
  assert.equal(data.source, 'https://opendata.fmi.fi/timeseries')
  assert.equal(data.params.fmisid, 100971)
  assert.equal(data.params.starttime, '2026-12-28T00:00:00Z')
  assert.equal(data.params.endtime, '2026-12-29T01:00:00Z')
  const end = date0 + 265 * DAY + 121 * HOUR
  const allowed = new Map(
    Array.from({ length: 6481 }, (_, i) => [compact(date0 + (i + 1) * HOUR), date0 + (i + 1) * HOUR]),
  )
  assert.equal(allowed.get(compact(end)), end)
  const hours = new Map()
  for (const key of ['first', 'extra'])
    for (const r of data[key]) {
      const t = allowed.get(r.utctime)
      assert.ok(t && !hours.has(t))
      assert.equal(t < Date.UTC(2026, 11, 28), key === 'first')
      assert.equal(r.fmisid, 100971)
      close(r.stationlat, 60.17523, 0.00005)
      close(r.stationlon, 24.94459, 0.00005)
      const p = clean(r.r_1h, -1, 300)
      hours.set(t, { wind: clean(r.ws_10min, 0, 100), rain: isNum(p) ? Math.max(p, 0) : undefined })
    }
  return (key, t) => {
    assert.ok(tags.includes(key))
    const stamp = t + (key === 'rain' ? HOUR : 0)
    assert.ok(stamp >= date0 + HOUR && stamp <= end && t % HOUR === 0)
    return hours.get(stamp)?.[key]
  }
}

export function pairedBlocks(totals, tests) {
  const indices = raw('draws.bin.gz')
  let pos = 0
  const result = {}
  assert.equal(totals.length, count)
  for (const days of [7, 14]) {
    const n = count / days
    const sums = Array(n).fill(0)
    const sizes = Array(n).fill(0)
    for (const [i, scores] of totals.entries()) {
      const block = Math.floor(i / days)
      for (const score of scores) {
        assert.ok(isNum(score))
        sums[block] += score
        sizes[block]++
      }
    }
    const gains = []
    for (let i = 0; i < repeats; i++) {
      let total = 0,
        size = 0
      for (let j = 0; j < n; j++) {
        const k = indices[pos++]
        assert.ok(k < n)
        total += sums[k]
        size += sizes[k]
      }
      if (size) gains.push(total / size)
    }
    const tail = 0.05 / (2 * tests)
    result[days] = gains.length === repeats ? [quantile(gains, tail), quantile(gains, 1 - tail)] : null
  }
  assert.equal(indices.length, pos)
  return result
}
export function checkBlocks(totals, tests, possible, expected) {
  const intervals = pairedBlocks(totals, tests)
  const gains = totals.flat()
  const coverage = gains.length / possible
  const decision =
    coverage < 0.9
      ? 'insufficient'
      : [7, 14].every((k) => intervals[k]?.[0] > 0)
        ? 'lower_luoto'
        : [7, 14].every((k) => intervals[k]?.[1] < 0)
          ? 'lower_reference'
          : 'inconclusive'
  assert.equal(expected.n, gains.length)
  assert.equal(expected.possible, possible)
  close(expected.gain, gains.length ? gains.reduce((a, b) => a + b) / gains.length : undefined)
  assert.equal(expected.decision, decision)
  for (const k of [7, 14]) {
    if (!intervals[k]) assert.equal(expected.intervals[k], null)
    else intervals[k].forEach((value, i) => close(value, expected.intervals[k][i]))
  }
  return decision
}

export function detections(obs, called) {
  let hits = 0,
    misses = 0,
    falseAlarms = 0,
    below = 0
  assert.equal(obs.length, called.length)
  for (const [i, event] of obs.entries()) {
    if (event) {
      if (called[i]) hits++
      else misses++
    } else if (called[i]) falseAlarms++
    else below++
  }
  const total = hits + misses + falseAlarms
  return { hits, misses, false_alarms: falseAlarms, below, csi: total ? hits / total : null }
}
