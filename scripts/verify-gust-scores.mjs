// Recompute the entire gust scorecard, including unavailable cases and
// every decision that can keep an estimate out of the live report.
import assert from 'node:assert/strict'
import { book, station } from './gust-inputs.mjs'
import { count, date0, compare, number, checkBlocks, detections } from './weather-audit.mjs'
import { models } from '../src/core/types.ts'
import { mean, quantile, isNum } from '../src/core/math.ts'
import { DAY, HOUR, iso } from '../src/core/time.ts'

const levels = [8, 10, 12, 15, 20]
const limits = [0.1, 0.25, 0.5]
const bins = [0, 0.05, 0.1, 0.2, 0.4, 0.6, 0.8, 1]
const methods = ['model', 'basic', 'vote', 'frequency']
const direct = ['model', 'original', 'basic']
const sizes = (rows) => ({ n: rows.length, distinct: new Set(rows.map((v) => v.time)).size })
function speed(rows, key) {
  const delta = rows.map((v) => v[key] - v.y)
  const xs = delta.map(Math.abs)
  return {
    mae: mean(xs),
    bias: mean(delta),
    median: quantile(xs),
    rmse: delta.length ? Math.sqrt(mean(delta.map((v) => v * v))) : undefined,
    worst: xs.length ? Math.max(...xs) : undefined,
  }
}
function probability(rows, key) {
  const y = rows.map((v) => v.y)
  return {
    n: y.length,
    events: y.reduce((s, n) => s + n, 0),
    probability: mean(rows.map((v) => v[key])),
    rate: mean(y),
    brier: mean(rows.map((v) => (v.y - v[key]) ** 2)),
  }
}
function detect(rows, key, level, chance = false) {
  return detections(
    rows.map((v) => v.y >= (chance ? 1 : level)),
    rows.map((v) => v[key] >= level),
  )
}

function readPairs(reader, measure, width) {
  const hourly = width === 1
  const preds = reader.csv(hourly ? 'forecasts.csv.gz' : 'probabilities.csv.gz')
  const verified = reader.csv(hourly ? 'hourly-pairs.csv.gz' : 'windows-pairs.csv.gz')
  const size = 120 / width
  assert.equal(preds.length, count * size)
  assert.equal(verified.length, preds.length)
  const names = hourly ? [...direct, 'mean', ...models] : methods
  const result = preds.map((row, i) => {
    const hour = (i % size) * width + 1
    const issue = Math.floor(i / size)
    const day = date0 + issue * DAY
    const time = day + hour * HOUR
    compare({ date: iso(day).slice(0, 10), hour, valid: iso(time) }, row)
    const values = Object.fromEntries(names.map((k) => [k, number(row[k])]))
    const peak = measure(time, width)
    const y = hourly || !isNum(peak) ? peak : Number(peak >= 10)
    const pair = !isNum(values.model) ? 'missing_forecast' : isNum(y) ? 'matched' : 'missing_reading'
    const extra = hourly ? {} : { event: y }
    for (const [k, v] of Object.entries(row)) assert.equal(verified[i][k], v)
    compare({ peak, pair, ...extra }, verified[i])
    for (const key of hourly ? direct : methods) assert.equal(isNum(values[key]), isNum(values.model))
    return { issue, time, day: Math.ceil(hour / 24), ...values, y, pair, adjusted: row.status === 'adjusted' }
  })
  return result
}
function groups(rows, day) {
  return day ? rows.filter((v) => v.day === day) : rows
}

function products(reader, rows) {
  const pairwise = reader.csv('pairwise.csv'),
    summary = reader.csv('common.csv'),
    counts = reader.csv('detections.csv')
  for (let day = 0; day <= 5; day++) {
    const schedule = groups(rows, day)
    const possible = schedule.length
    let common = schedule.filter((v) => v.pair === 'matched' && isNum(v.mean))
    const list = [...direct, 'mean']
    for (const reference of ['mean', ...models]) {
      const pairs = schedule.filter((v) => v.pair === 'matched' && isNum(v[reference]))
      const n = pairs.length
      const eligible = n >= 0.9 * possible
      if (eligible && reference !== 'mean') {
        list.push(reference)
        common = common.filter((v) => isNum(v[reference]))
      }
      const gains = pairs.map((v) => Math.abs(v.y - v[reference]) - Math.abs(v.y - v.model))
      compare(
        {
          day,
          reference,
          n,
          possible,
          eligible: Number(eligible),
          model_mae: speed(pairs, 'model').mae,
          reference_mae: speed(pairs, reference).mae,
          gain: mean(gains),
          wins: gains.filter((v) => v > 0).length,
          losses: gains.filter((v) => v < 0).length,
          ties: gains.filter((v) => v === 0).length,
        },
        pairwise.shift(),
      )
    }
    for (const forecast of list) {
      const label = { day, forecast, n: common.length }
      compare({ ...label, possible, ...speed(common, forecast) }, summary.shift())
      for (const threshold of levels)
        compare({ ...label, threshold, ...detect(common, forecast, threshold) }, counts.shift())
    }
  }
  assert.equal(pairwise.length + summary.length + counts.length, 0)
}

export function gates(result, hourly) {
  const [all, ...days] = result.by_day
  const ref = hourly ? 'original' : 'vote'
  const score = hourly ? 'mae' : 'brier'
  const eligible = days.length === 5 && days.every((v) => v.n > 0)
  const score0 = all.model[score]
  const checks = {
    coverage_and_intervals: result.decision === 'lower_luoto',
    two_percent: all.n > 0 && score0 <= all[ref][score] * 0.98,
    simple: all.n > 0 && score0 <= all.basic[score],
    no_big_loss: eligible && days.every((v) => v.model[score] <= 1.05 * v[ref][score]),
  }
  if (hourly) {
    const f = all.model.detections,
      r = all.original.detections
    checks.four_days = eligible && days.filter((v) => v.model.mae < v.original.mae).length >= 4
    checks.rmse = all.n > 0 && all.model.rmse <= all.original.rmse
    checks.adjusted = eligible && days.every((v) => v.adjusted / v.n >= 0.9)
    checks.csi10 = [r[10].csi, f[10].csi].every(isNum) && f[10].csi >= r[10].csi
    const occurrence = f[15].hits + f[15].misses
    checks.recall15 = occurrence > 0 && f[15].hits / occurrence >= r[15].hits / occurrence
  } else checks.frequency = all.n > 0 && score0 < all.frequency.brier
  return checks
}

export function verify(reader, measure) {
  const totals = JSON.parse(reader.raw('results.json'))
  const weeks = reader.csv('weeks.csv')
  const reliability = reader.csv('reliability.csv')
  for (const width of [1, 3]) {
    const hourly = width === 1
    const result = hourly ? totals.hourly : totals.windows
    const target = hourly ? 'original' : 'vote'
    const rows = readPairs(reader, measure, width)
    const matched = rows.filter((v) => v.pair === 'matched')
    const loss = (v, key) => (hourly ? Math.abs(v[key] - v.y) : (v[key] - v.y) ** 2)
    const groupsOfIssues = Array.from({ length: count }, () => [])
    for (const v of matched) groupsOfIssues[v.issue].push(loss(v, target) - loss(v, 'model'))
    checkBlocks(groupsOfIssues, 2, rows.length, result)
    compare(
      {
        ...sizes(matched),
        missing_forecast: rows.filter((v) => v.pair === 'missing_forecast').length,
        missing_reading: rows.filter((v) => v.pair === 'missing_reading').length,
      },
      result,
    )
    assert.equal(result.by_day.length, 6)
    for (const [day, r] of result.by_day.entries()) {
      const data = groups(matched, day)
      compare({ day, ...sizes(data) }, r)
      if (hourly) {
        assert.equal(r.adjusted, data.filter((v) => v.adjusted).length)
        for (const k of direct) {
          compare(speed(data, k), r[k])
          for (const z of levels) compare(detect(data, k, z), r[k].detections[z])
        }
      } else {
        for (const method of methods) {
          compare(probability(data, method), r[method])
          for (const q of limits) compare(detect(data, method, q, true), r[method].detections[q * 100])
          for (const [i, lo] of bins.slice(0, -1).entries()) {
            const hi = bins[i + 1]
            const bin = data.filter((v) => v[method] >= lo && (hi === 1 || v[method] < hi))
            compare({ day, method, lo, hi, ...probability(bin, method) }, reliability.shift())
          }
        }
      }
    }
    for (let i = 0; i < count; i += 7) {
      const part = matched.filter((v) => v.issue >= i && v.issue < i + 7)
      compare(
        {
          hours: width,
          first: iso(date0 + i * DAY).slice(0, 10),
          n: part.length,
          model: mean(part.map((v) => loss(v, 'model'))),
          reference: mean(part.map((v) => loss(v, target))),
        },
        weeks.shift(),
      )
    }
    const decision = gates(result, hourly)
    assert.deepEqual(result.checks, decision)
    assert.equal(result.offer, Object.values(decision).every(Boolean))
    if (hourly) products(reader, rows)
  }
  assert.equal(weeks.length + reliability.length, 0)
  console.log(
    'Verified 42,560 scheduled gust forecasts, 96 paired comparisons, 168 probability bins and both decisions.',
  )
}
if (import.meta.main)
  verify(
    book,
    station(
      JSON.parse(book.raw('observations.json.gz')),
      date0 + HOUR,
      date0 + (count - 1) * DAY + 121 * HOUR,
    ),
  )
