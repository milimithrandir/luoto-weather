import test from 'node:test'
import assert from 'node:assert/strict'
import { localWeather, localChance, complete, estimate } from '../scripts/local-math.mjs'

const when = Date.UTC(2026, 3, 3, 2)
const row = { wind: 7, rain: 0.1, dir: 182, rh: 80, temp: 4 }
function forecast(intercept, other = {}) {
  const weights = Array(46).fill(0)
  weights[15] = intercept
  return { used: 2000, weights, median: -3, ...other }
}
const effect = (x) => ({ weights: [x, 0, 0, 0, 0, 0, 0] })
const models = () =>
  Object.fromEntries(
    ['sliding', 'aligned'].map((m) => [
      m,
      { wet: [effect(0), effect(1)], one: [effect(2), effect(-2)], breeze: [effect(-1), effect(3)] },
    ]),
  )

test('Station adjustment requires four predictors and preserves raw speed on every fallback', () => {
  const solve = (v, model = forecast(-20)) => localWeather('wind', model, v, when)
  assert.deepEqual(solve(row), { raw: 7, constant: 4, local: 2, status: 'adjusted' })
  assert.equal(solve({ ...row, wind: 0.1 }).local, 0)
  assert.equal(solve({ ...row, wind: 0.1 }).constant, 0)
  for (const key of ['temp', 'dir', 'rh']) {
    assert.deepEqual(solve({ ...row, [key]: undefined }), {
      raw: 7,
      constant: 7,
      local: 7,
      status: 'missing_predictor',
    })
  }
  assert.equal(solve({ ...row, wind: undefined }).status, 'no_forecast')
  assert.deepEqual(solve(row, { used: 1999 }), {
    raw: 7,
    constant: 7,
    local: 7,
    status: 'few_training_pairs',
  })
  assert.equal(solve({ ...row, rain: undefined }, forecast(20)).local, 12)
})

test('Station tree uses Float32 inputs for splits and clips the two corrections separately', () => {
  // Predictor 36 is (wind - 4) / 3. The first value lies above the cut in
  // Float64 and exactly on it in Float32. The second lies above it in both.
  const trees = {
    init: 0,
    forest: [
      [
        [36, 1, 1, 2],
        [-1, -3],
        [-1, 20],
      ],
    ],
  }
  const predict = (wind) => localWeather('temp', forecast(20, { trees }), { ...row, wind }, when)
  assert.equal(predict(7.000000001).local, 5)
  assert.equal(predict(7.001).local, 9)
  const bad = {
    init: 0,
    forest: [
      [
        [36, 1, 0, 1],
        [-1, 1],
      ],
    ],
  }
  assert.throws(() => localWeather('temp', forecast(0, { trees: bad }), row, when))
})

test('Accumulate exactly three hours and never copy wind availability to rain', () => {
  assert.equal(complete([0, 0.5, 0.5], 'one'), 1)
  assert.equal(complete([4, 6, 5], 'breeze'), 6)
  assert.equal(complete([4, undefined, 5], 'breeze'), undefined)
  assert.equal(complete([0, 0], 'wet'), undefined)
  const v = localChance([row, { ...row, rain: undefined }, row], when, models(), 0)
  assert.equal(v.sliding_wet, undefined)
  assert.equal(v.aligned_one, undefined)
  assert.equal(v.breeze_value, 7)
  assert.ok(v.sliding_breeze > 0 && v.sliding_breeze < 0.5)
  assert.equal(estimate('breeze', 6, when, { weights: null }), undefined)
})

test('Report both clocks, retain the lead split and constrain nested rain chances', () => {
  const fits = models()
  fits.aligned.one[0] = effect(-0.2)
  const run = (k) => localChance([row, row, row], when, fits, k)
  const first = run(0)
  assert.equal(first.sliding_crossing, 1)
  assert.equal(first.aligned_crossing, 0)
  assert.equal(first.sliding_one, first.sliding_wet)
  assert.ok(first.aligned_one < first.aligned_wet)
  assert.ok(run(1).sliding_one < run(1).sliding_wet)
  assert.ok(run(1).sliding_breeze > first.sliding_breeze)
})
