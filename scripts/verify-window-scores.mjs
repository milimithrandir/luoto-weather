// Check timing, hits, calibration, intervals, comparisons and release gates
// from forecasts and the on-disk FMI observations in a second language.
import assert from 'node:assert/strict'
import { archive } from './evidence.mjs'
import { date0, count, gauge, close, compare, checkBlocks, detections, number } from './weather-audit.mjs'
import { isNum, mean } from '../src/core/math.ts'
import { DAY, HOUR, iso } from '../src/core/time.ts'
import { windowEvents } from '../src/core/windowRisk.ts'

const { csv, raw } = archive('artifacts/evaluation/windows')
const pairs = csv('pairs.csv.gz')
const estimates = csv('probabilities.csv.gz')
const results = JSON.parse(raw('results.json'))
const overall = csv('scores.csv')
const thresholds = csv('detection.csv')
const frequencies = csv('reliability.csv')
const bins = [0, 0.05, 0.1, 0.2, 0.4, 0.6, 0.8, 1]
const methods = ['model', 'vote', 'basic', 'frequency', 'products']
const at = gauge()
const loss = (p, y) => (p - y) ** 2
const metrics = (sample) => ({
  n: sample.length,
  probability: mean(sample.map((r) => r.p)),
  events: sample.filter((r) => r.y === 1).length,
  rate: mean(sample.map((r) => r.y)),
  brier: mean(sample.map((r) => loss(r.p, r.y))),
})
let scoreIndex = 0,
  binIndex = 0,
  detIndex = 0
assert.equal(pairs.length, count * 40)
assert.equal(pairs.length, estimates.length)
const passed = {}
for (const event of windowEvents) {
  const wind = event === 'breeze',
    field = wind ? 'wind' : 'rain'
  const data = results.tests[event]
  const matched = []
  const all = Array.from({ length: count }, () => [])
  let missingForecast = 0,
    missingReading = 0
  for (const [i, row] of pairs.entries()) {
    const issue = Math.floor(i / 40)
    const hour = (i % 40) * 3 + 1,
      t = date0 + issue * DAY + hour * HOUR
    assert.equal(+row.hour, hour)
    assert.equal(row.valid, iso(t))
    assert.equal(row.date, iso(date0 + issue * DAY).slice(0, 10))
    const triplet = [0, 1, 2].map((j) => at(field, t + j * HOUR))
    let obs, y
    if (triplet.every(isNum)) {
      obs = wind ? Math.max(...triplet) : triplet.reduce((a, b) => a + b)
      y = Number(wind ? obs >= 6 : obs + 1e-8 >= (event === 'wet' ? 0.1 : 1))
    }
    close(obs, number(row[event + '_observed']))
    close(y, number(row[event + '_event']))
    const values = {}
    for (const k of methods) {
      const key = event + '_' + k
      const p = number(estimates[i][key])
      if (isNum(p)) assert.ok(p >= 0 && p <= 1)
      close(p, number(row[key]))
      values[k] = p
    }
    assert.ok(Object.values(values).every((v) => isNum(v) === isNum(values.model)))
    const status = !isNum(values.model) ? 'missing_forecast' : !isNum(y) ? 'missing_reading' : 'matched'
    assert.equal(row[event + '_status'], status)
    if (status === 'missing_forecast') missingForecast++
    else if (status === 'missing_reading') missingReading++
    else {
      matched.push({ day: Math.ceil(hour / 24), y, ...values })
      all[issue].push(loss(values.vote, y) - loss(values.model, y))
    }
  }
  assert.equal(missingForecast, data.missing_forecast)
  assert.equal(missingReading, data.missing_reading)
  const decision = checkBlocks(all, 3, pairs.length, data)
  const byDay = []
  for (const day of ['all', 1, 2, 3, 4, 5]) {
    const scores = {}
    for (const method of methods) {
      const tags = { event, day, method }
      const sample = matched
        .filter((r) => day === 'all' || r.day === day)
        .map((r) => ({ p: r[method], y: r.y }))
      const score = metrics(sample)
      scores[method] = score.brier
      compare({ ...tags, ...score }, overall[scoreIndex++])
      if (day === 'all') compare(score, data.scores[method])
      for (const cutoff of [0.1, 0.25, 0.5]) {
        compare(
          {
            ...tags,
            cutoff,
            ...detections(
              sample.map((r) => r.y === 1),
              sample.map((r) => r.p >= cutoff),
            ),
          },
          thresholds[detIndex++],
        )
      }
      let included = 0
      for (let j = 1; j < bins.length; j++) {
        const from = bins[j - 1],
          to = bins[j]
        const subset = sample.filter((r) => r.p >= from && (r.p < to || to === 1))
        included += subset.length
        compare({ ...tags, from, to, ...metrics(subset) }, frequencies[binIndex++])
      }
      assert.equal(included, sample.length)
    }
    byDay.push(scores)
  }
  const v = byDay[0]
  const checks = {
    coverage_intervals: decision === 'lower_luoto',
    two_percent: v.model <= 0.98 * v.vote,
    beats_frequency: v.model < v.frequency,
    matches_or_beats_basic: v.model <= v.basic,
    no_day_over_five_percent_worse: byDay.slice(1).every((d) => d.model <= d.vote * 1.05),
  }
  assert.deepEqual(checks, data.requirements)
  passed[event] = Object.values(checks).every(Boolean)
  assert.equal(passed[event], data.pass)
}
assert.equal(scoreIndex, overall.length)
assert.equal(binIndex, frequencies.length)
assert.equal(detIndex, thresholds.length)
assert.deepEqual(results.offer, { rain: passed.wet && passed.one, wind: passed.breeze })
console.log(
  'Recomputed',
  pairs.length,
  'windows,',
  scoreIndex,
  'scores,',
  binIndex,
  'probability bins,',
  detIndex,
  'event checks, six intervals and every release rule.',
  results.offer,
)
