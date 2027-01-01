// Check the common-sample ranking and every pair against the same Helsinki
// gauge. Products missing an entire horizon stay in the pairwise ledger.
import assert from 'node:assert/strict'
import { archive } from './evidence.mjs'
import { date0, count, gauge, number, close, compare, detections } from './weather-audit.mjs'
import { models } from '../src/core/types.ts'
import { DAY, HOUR, iso } from '../src/core/time.ts'
import { mean, quantile, isNum } from '../src/core/math.ts'

const { csv, raw } = archive('artifacts/evaluation/rain-wind')
const forecasts = csv('forecasts.csv.gz')
const overall = JSON.parse(raw('five-days.json'))
const pairwise = csv('pairwise.csv'),
  common = csv('common.csv')
const diagnostics = csv('diagnostics.csv')
let d = 0
const reading = gauge()
const names = ['luoto', 'mean', ...models]
let p = 0,
  c = 0
assert.equal(forecasts.length, 120 * count)
function errors(xs) {
  const a = xs.map(Math.abs)
  return {
    mae: mean(a),
    bias: mean(xs),
    rmse: Math.sqrt(mean(xs.map((x) => x * x))),
    median: quantile(a),
    worst: Math.max(...a),
  }
}
for (const variable of ['wind', 'rain']) {
  const rows = forecasts.map((r, i) => {
    const hour = (i % 120) + 1,
      valid = date0 + Math.floor(i / 120) * DAY + hour * HOUR
    assert.equal(r.valid, iso(valid))
    const y = reading(variable, valid)
    const values = Object.fromEntries(names.map((k) => [k, number(r[k + '_' + variable])]))
    close(values.mean, mean(models.map((k) => values[k])))
    return { day: Math.ceil(hour / 24), y, ...values }
  })
  for (const period of ['all', '1', '2', '3', '4', '5']) {
    const scheduled = period === 'all' ? rows : rows.filter((r) => r.day === +period)
    const source = scheduled.filter((r) => isNum(r.y) && isNum(r.luoto))
    const selected = ['luoto', 'mean']
    const meta = { variable, lead_day: period, possible: scheduled.length }
    for (const k of names.slice(1)) {
      const sample = source.filter((r) => isNum(r[k]))
      const n = sample.length,
        eligible = +(n >= 0.9 * scheduled.length)
      if (eligible && k !== 'mean') selected.push(k)
      const l = sample.map((r) => Math.abs(r.luoto - r.y)),
        ref = sample.map((r) => Math.abs(r[k] - r.y))
      const gains = ref.map((v, j) => v - l[j])
      compare(
        {
          ...meta,
          reference: k,
          n,
          eligible,
          luoto_mae: mean(l),
          reference_mae: mean(ref),
          gain: mean(gains),
          wins: gains.filter((v) => v > 0).length,
          ties: gains.filter((v) => v === 0).length,
          losses: gains.filter((v) => v < 0).length,
        },
        pairwise[p++],
      )
    }
    const sample = source.filter((r) => selected.every((k) => isNum(r[k])))
    for (const k of [...selected, 'zero']) {
      const get = (r) => (k === 'zero' ? 0 : r[k])
      for (const threshold of variable === 'wind' ? [4, 6, 8] : [0.1, 1]) {
        const test = detections(
          sample.map((r) => r.y >= threshold),
          sample.map((r) => get(r) >= threshold),
        )
        compare(
          {
            variable,
            lead_day: period,
            name: k,
            n: sample.length,
            threshold,
            ...errors(sample.map((r) => get(r) - r.y)),
            ...test,
          },
          diagnostics[d++],
        )
      }
    }
    const summary = overall[variable][period]
    const scores = Object.fromEntries(selected.map((k) => [k, errors(sample.map((r) => r[k] - r.y))]))
    const ranked = selected.slice().sort((x, y) => scores[x].mae - scores[y].mae)
    assert.equal(summary.n, sample.length)
    assert.equal(summary.possible, scheduled.length)
    assert.deepEqual(summary.ranked, ranked)
    assert.deepEqual(Object.keys(summary.mae), selected)
    close(summary.difference_to_mean, scores.mean.mae - scores.luoto.mae)
    for (const k of selected) {
      close(summary.mae[k], scores[k].mae)
      compare({ ...meta, name: k, n: sample.length, rank: ranked.indexOf(k) + 1, ...scores[k] }, common[c++])
    }
  }
}
assert.equal(d, diagnostics.length)
assert.equal(p, pairwise.length)
assert.equal(c, common.length)
console.log(
  'Verified',
  p,
  'product comparisons and',
  c,
  'common-sample rows across the five lead days and the full period.',
)
