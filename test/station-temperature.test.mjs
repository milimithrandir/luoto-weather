import assert from 'node:assert/strict'
import test from 'node:test'
import { stationTemperature } from '../src/core/stationTemperature.ts'
import { DAY, HOUR } from '../src/core/time.ts'

const t = Date.parse('2026-04-04T12:00Z')
const models = ['ifs', 'aifs', 'gfs', 'icon', 'gem']
function fixture() {
  const fits = Array.from({ length: 5 }, (_, i) => ({
    included: models.map(() => true),
    rows: 2000,
    coef: [0, 0, 0, 0, 0, i, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  }))
  return { models, families: [[0, 1], [2], [3], [4]], sites: { test: { id: 1234, fits } } }
}
const samples = (fields) => Object.fromEntries(fields.map((temp, i) => [models[i], { [t]: { temp } }]))
const members = samples([0, 2, 4, 8, 12])
const predict = (model, issued, inputs = members) => stationTemperature(model, 'test', inputs, t, issued)

test('Station temperature takes the median of family means, then interpolates between lead groups', () => {
  const model = fixture()
  assert.equal(predict(model, t - HOUR), 6)
  assert.equal(predict(model, t - DAY), 6)
  assert.equal(predict(model, t - 1.5 * DAY), 6.5)
  assert.equal(predict(model, t - 5 * DAY), 10)
  assert.equal(predict(model, t - 6 * DAY), 10)
  // The upper shift may never exceed 4°C, even for an extreme coefficient.
  model.sites.test.fits[0].coef[5] = 20
  assert.equal(predict(model, t - HOUR), 10)
  model.sites.test.fits[0].coef[5] = -20
  assert.equal(predict(model, t - HOUR), 2)
})

test('Station temperature refuses unsupported hours, insufficient families or invalid fits', () => {
  const model = fixture()
  assert.equal(predict(model, t), undefined)
  assert.equal(stationTemperature(model, 'unknown', members, t, t - DAY), undefined)
  assert.equal(stationTemperature(model, 'test', members, t + 1, t - DAY), undefined)
  assert.equal(predict(model, t - HOUR, samples([1, 2, 3])), undefined)
  assert.equal(predict(model, t - HOUR, samples([0, 1, 3, 200, NaN])), undefined)
  const short = fixture()
  short.families = [
    [0, 1, 2],
    [3, 4],
  ]
  assert.equal(predict(short, t - DAY), undefined)
  model.sites.test.fits[1].coef = null
  assert.equal(predict(model, t - 1.5 * DAY), undefined)
  assert.equal(predict(model, t - DAY), 6)
  model.sites.test.fits[0].rows = 1999
  assert.equal(predict(model, t - DAY), undefined)
})

test('A station ignores products absent at training time and bounds deviations', () => {
  const model = fixture(),
    fit = model.sites.test.fits[0]
  fit.included[4] = false
  fit.coef[4] = 0.5
  assert.equal(predict(model, t - HOUR), 4)
  fit.coef[2] = 0.25
  assert.equal(predict(model, t - HOUR, samples([0, 2, 54, 8, 12])), 8 + 0.25 * 7)
  assert.equal(predict(model, t - HOUR, samples([0, 2, 54, 8, -40])), 8 + 0.25 * 7)
  fit.included[1] = false
  assert.equal(predict(model, t - HOUR), undefined)
})
