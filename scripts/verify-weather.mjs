// Check raw single-cell forecasts, aligned instruments, thresholds and
// chronological resampling. Compares every scheduled window including gaps.
import assert from 'node:assert/strict'
import { archive } from './evidence.mjs'
import {
  date0,
  count,
  gauge,
  compare,
  number,
  close,
  detections,
  checkBlocks,
  tags,
} from './weather-audit.mjs'
import { points } from './nordic-point.mjs'
import { HOUR, DAY, iso } from '../src/core/time.ts'
import { mean, quantile, isNum } from '../src/core/math.ts'

const inputs = archive('artifacts/evaluation/rain-wind')
const thresholds = { wind: [4, 6, 8], rain: [0.1, 1] }
const widths = [1, 3, 6]
const each = (n, fn) => Array.from({ length: n }, (_, i) => fn(i))
const dates = each(count, (i) => iso(date0 + i * DAY).slice(0, 10))
const earlier = (d) => d >= '2026-10-01' && d <= '2026-12-23'
assert.equal(dates.filter(earlier).length, 84)
const methods = ['luoto', 'reference', 'zero']
const scheduled = each(count, (i) => i)

export function sourceForecasts() {
  const grid = inputs.csv('forecasts.csv.gz')
  assert.equal(grid.length, count * 120)
  return scheduled.map((i) =>
    each(48, (j) => {
      const row = grid[i * 120 + j]
      const t = date0 + i * DAY + (j + 1) * HOUR
      assert.equal(row.day, dates[i])
      assert.equal(row.valid, iso(t))
      assert.equal(+row.hour, j + 1)
      return { wind: number(row.luoto_wind), rain: number(row.luoto_rain) }
    }),
  )
}

function combine(values, key) {
  if (!values.every(isNum)) return undefined
  if (key === 'rain') return values.reduce((a, b) => a + b, 0)
  return Math.max(...values)
}

export function pairedWindows(key, width, our, other, observed) {
  assert.equal(our.length, count)
  assert.equal(other.length, count)
  return scheduled.map((i) => {
    const issue = other[i]
    assert.equal(dates[i], issue.result.date)
    assert.equal(our[i].length, 48)
    assert.equal(issue.values.length, 48)
    return each(48 / width, (j) => {
      const h = j * width + 1
      const t = date0 + i * DAY + h * HOUR
      const end = t + (width - Number(key === 'wind')) * HOUR
      const reference = combine(
        issue.values.slice(h - 1, h - 1 + width).map((x) => x[key]),
        key,
      )
      const luoto = combine(
        our[i].slice(h - 1, h - 1 + width).map((x) => x[key]),
        key,
      )
      const truth = combine(
        each(width, (n) => observed(key, t + n * HOUR)),
        key,
      )
      const status =
        issue.result.status !== 'eligible'
          ? issue.result.status
          : !isNum(reference)
            ? 'missing_reference'
            : !isNum(luoto)
              ? 'missing_luoto'
              : !isNum(truth)
                ? 'missing_reading'
                : 'matched'
      if (issue.result.status !== 'eligible') assert.ok(!isNum(reference))
      const record = {
        variable: key,
        hours: width,
        date: dates[i],
        hour: h,
        start_utc: iso(t),
        last_observation_utc: iso(end),
        status,
        luoto,
        reference,
        observed: truth,
      }
      const gain = status === 'matched' ? Math.abs(reference - truth) - Math.abs(luoto - truth) : undefined
      return { record, gain }
    })
  })
}

function* splits(width) {
  const full = 48 / width
  yield ['all', 'both', scheduled, 0, full]
  yield ['lead', '1', scheduled, 0, full / 2]
  yield ['lead', '2', scheduled, full / 2, full]
  yield ['sample', 'earlier', scheduled.filter((i) => earlier(dates[i])), 0, full]
  yield ['sample', 'outside', scheduled.filter((i) => !earlier(dates[i])), 0, full]
  for (const month of new Set(dates.map((s) => s.slice(0, 7))))
    yield ['month', month, scheduled.filter((i) => dates[i].startsWith(month)), 0, full]
  for (let j = 0; j < count; j += 7) yield ['week', dates[j], scheduled.slice(j, j + 7), 0, full]
}

export function evaluateRows(rows, key, width) {
  const available = rows.map((day) => day.filter((v) => isNum(v.gain)))
  const sample = available.flat()
  const gains = sample.map((v) => v.gain)
  const below = (xs) => xs.filter((v) => v < 0).length
  const above = (xs) => xs.filter((v) => v > 0).length
  const tied = (xs) => xs.filter((v) => v === 0).length
  const series = available.map((day) => {
    if (!day.length) return null
    const sum = day.reduce((s, v) => s + v.gain, 0)
    return Math.abs(sum) < 1e-12 ? 0 : sum
  })
  const truth = sample.map((v) => v.record.observed)
  const fields = {
    possible: rows.reduce((n, r) => n + r.length, 0),
    n: sample.length,
    distinct_windows: new Set(sample.map((v) => v.record.start_utc)).size,
    gain: mean(gains),
    wins: above(gains),
    ties: tied(gains),
    losses: below(gains),
  }
  const dayCount = {
    wins: above(series),
    losses: below(series),
    ties: tied(series),
    missing: series.filter((v) => v === null).length,
  }
  const levels = thresholds[key]
  const events = Object.fromEntries(levels.map((v) => [v, {}]))
  const errors = {}
  for (const method of methods) {
    const values = sample.map((v) => (method === 'zero' ? 0 : v.record[method]))
    const miss = values.map((v, i) => v - truth[i])
    const abs = miss.map(Math.abs)
    errors[method] = {
      mae: mean(abs),
      bias: mean(miss),
      rmse: miss.length ? Math.sqrt(mean(miss.map((v) => v * v))) : null,
      median: quantile(abs),
      worst: abs.length ? Math.max(...abs) : null,
    }
    for (const level of levels) {
      const hit = (value) => value >= level - (key === 'rain' && width > 1 ? 1e-12 : 0)
      events[level][method] = detections(truth.map(hit), values.map(hit))
    }
  }
  const status = {}
  for (const day of rows)
    for (const { record } of day) status[record.status] = (status[record.status] ?? 0) + 1
  return { fields, errors, events, dayCount, status }
}

export function verifyComparison(reader, reference, others, ours = sourceForecasts(), reading = gauge()) {
  const summary = JSON.parse(reader.raw('comparison.json'))
  compare({ reference, station: 100971, cutoff_utc: '00:55', issues: count }, summary)
  const pairs = reader.csv('pairs.csv.gz'),
    periods = reader.csv('periods.csv'),
    events = reader.csv('events.csv')
  let p = 0,
    m = 0,
    e = 0
  for (const key of tags) {
    const test = summary.tests[key]
    for (const width of widths) {
      const rows = pairedWindows(key, width, ours, others, reading)
      for (const day of rows) for (const { record } of day) compare(record, pairs[p++])
      if (width === 1) {
        const changes = rows.map((day) => day.map((v) => v.gain).filter(isNum))
        const decision = checkBlocks(changes, 2, count * 48, test)
        console.log(reference, key, test.n, decision, test.intervals)
      }
      for (const [split, group, indices, from, to] of splits(width)) {
        const sample = indices.map((i) => rows[i].slice(from, to))
        const x = evaluateRows(sample, key, width)
        const tag = { variable: key, hours: width, split, group }
        const result = periods[m++]
        compare({ ...tag, ...x.fields }, result)
        for (const [name, stats] of Object.entries({ dates: x.dayCount, ...x.errors })) {
          for (const [k, v] of Object.entries(stats)) close(v, number(result[name + '_' + k]))
        }
        const all = split === 'all' ? test.windows[width] : null
        if (all) {
          compare(x.fields, all)
          assert.deepEqual(x.dayCount, all.dates)
          assert.deepEqual(x.status, all.status)
          for (const name of methods) compare(x.errors[name], all[name])
        }
        for (const threshold of thresholds[key])
          for (const forecast of methods) {
            const scores = x.events[threshold][forecast]
            compare({ ...tag, threshold, forecast, ...scores }, events[e++])
            if (all) compare(scores, all.events[threshold][forecast])
          }
      }
    }
  }
  assert.equal(p, pairs.length)
  assert.equal(p, 38304)
  assert.equal(m, periods.length)
  assert.equal(m, 312)
  assert.equal(e, events.length)
  assert.equal(e, 2340)
  console.log('Recomputed', p, 'windows,', m, 'splits,', e, 'event checks and four intervals.')
  return summary
}

if (import.meta.main) verifyComparison(inputs, 'MET Nordic', points('weather'))
