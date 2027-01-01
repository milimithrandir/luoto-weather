import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DAY, HOUR } from '../src/core/time.ts'
import { estimateRainRisk, stationRain } from '../src/core/stationRain.ts'

const t = Date.UTC(2026, 3, 7, 23)
const amounts = [0, 0.1, 1, 1.1, 0]
const site = 'a'
function synthetic() {
  const flags = Array.from({ length: 5 }, () => Array(5).fill(true))
  const weights = (size, intercept) => [intercept, ...Array(size - 1).fill(0)]
  // 1 intercept, 1 site, 2 annual, log mean and one threshold.
  // Add median, max, four votes, two daily terms and two features per model for full.
  return {
    keys: [site],
    models: ['ifs', 'aifs', 'gfs', 'icon', 'gem'],
    families: [[0, 1], [2], [3], [4]],
    sites: { a: { base: [0.3, 0.1], masks: flags } },
    leads: Array.from({ length: 5 }, (_, i) => ({
      day: i + 1,
      simple: [weights(6, 0), weights(6, -2)],
      full: [weights(23, i), weights(23, -1)],
    })),
  }
}
test('Both accumulation thresholds include equality, with one vote per family and measured dry hours', () => {
  const model = synthetic()
  const { result, capped } = estimateRainRisk(model, site, amounts, t, t - HOUR)
  assert.deepEqual(result.family, [0.625, 0.5])
  assert.deepEqual(result.all, [0.6, 0.4])
  assert.deepEqual(result.base, [0.3, 0.1])
  assert.equal(result.full[0], 0.5)
  assert.deepEqual(capped, [])
})
test('Risk interpolation uses the interval end, keeps the two thresholds ordered and requires both leads', () => {
  const model = synthetic()
  const issued = t + HOUR - 1.5 * DAY
  const full = estimateRainRisk(model, site, amounts, t, issued).result.full
  assert.ok(Math.abs(full[0] - (0.5 + 1 / (1 + Math.exp(-1))) / 2) < 1e-14)
  model.leads[0].full[1][0] = 10
  const { result, capped } = estimateRainRisk(model, site, amounts, t, t - HOUR)
  assert.deepEqual(capped, ['full'])
  assert.deepEqual(result.full, [0.5, 0.5])
  model.sites.a.masks[1] = [true, true, false, false, true]
  assert.equal(estimateRainRisk(model, site, amounts, t, issued), undefined)
  assert.equal(estimateRainRisk(model, site, [1, 1, 0, -1, 301], t, t - HOUR), undefined)
  assert.equal(estimateRainRisk(model, 'wrong', amounts, t, issued), undefined)
  assert.equal(estimateRainRisk(model, site, amounts, t, t + 1), undefined)
})
test('The app uses the following hour exactly and ignores local point products in this trial', () => {
  const model = synthetic()
  const members = Object.fromEntries(
    model.models.map((key, i) => [key, { [t]: { rain: amounts[i] }, [t + HOUR]: { rain: 99 } }]),
  )
  members.met = { [t]: { rain: 10 } }
  members.fmi = { [t]: { rain: 50 } }
  assert.deepEqual(stationRain(model, site, members, t, t - HOUR).result.family, [0.625, 0.5])
  assert.deepEqual(stationRain(model, site, members, t + HOUR, t - HOUR).result.family, [1, 1])
  delete members.icon
  delete members.gfs
  assert.equal(stationRain(model, site, members, t, t - HOUR), undefined)
})
