import test from 'node:test'
import assert from 'node:assert/strict'
import { gustPoint, gustChance, gustPointAt, gustChanceAt } from '../src/core/gust.ts'
import { HELSINKI } from '../src/core/types.ts'
import { HOUR, MIN } from '../src/core/time.ts'

const midnight = Date.UTC(2026, 3, 3)
const issued = midnight + 55 * MIN
const start = midnight + HOUR
const names = ['icon', 'gfs', 'ukmo']
function layers() {
  return {
    anchors: Array.from({ length: 5 }, (_, i) => {
      const weights = Array(47).fill(0)
      weights[15] = i
      return {
        point: { names, weights, constant: -1 },
        window: { names, weights: [0, 0, 1, 0, 0, 0, 0], basic: [0, 1], frequency: 0.1 * (i + 1) },
      }
    }),
  }
}
function sample(t = start) {
  return Object.fromEntries(
    names.map((k, r) => [
      k,
      Object.fromEntries(
        [0, 1, 2].map((i) => [t + i * HOUR, { wind: 4, dir: 133, rh: 67, temp: 5, gust: [8, 10, 12][r] }]),
      ),
    ]),
  )
}

test('A 3-hour gust vote requires all hours for each contributing model', () => {
  const first = layers().anchors[0].window
  const fields = sample()
  const read = () => gustChanceAt(first, fields, start)
  assert.equal(read().vote, 2 / 3)
  assert.equal(read().basic, 0.5)
  fields.icon[start + HOUR].gust = 10
  assert.equal(read().vote, 1)
  fields.icon[start + 2 * HOUR].gust = undefined
  assert.equal(read(), undefined)
  assert.equal(gustPointAt(layers().anchors[0].point, fields, start, 1).model, 10)
})
test('An extra forecast from one provider does not count as another provider', () => {
  const first = layers().anchors[0].window
  const fields = sample()
  fields.aicon = fields.icon
  first.names = [...names, 'aicon']
  assert.equal(gustChanceAt(first, fields, start).vote, 2 / 3)
  delete fields.gfs
  assert.equal(gustChanceAt(first, fields, start), undefined)
})
test('The hourly gust follows its own midpoint and can never fall below the sustained wind', () => {
  const fit = layers()
  const t = midnight + 25 * HOUR
  const fields = sample(t)
  const run = (wind) => gustPoint(fit, HELSINKI, fields, issued, t, wind)
  assert.ok(Math.abs(run(7).model - 10 - 35 / 1440) < 1e-12)
  assert.deepEqual(run(16), { model: 16, basic: 16 })
  fit.anchors[1].point.weights = null
  assert.equal(run(9), undefined)
  fit.anchors[0].point.weights[15] = -100
  assert.deepEqual(gustPoint(fit, HELSINKI, sample(), issued, start, 3), { model: 5, basic: 9 })
})
test('No interpolation across missing hours or outside the city and valid forecast range', () => {
  const fit = layers()
  const run = (t, place = HELSINKI) => gustChance(fit, place, sample(t), issued, t)
  assert.ok(run(midnight + 118 * HOUR))
  assert.equal(run(midnight + 119 * HOUR), undefined)
  assert.equal(run(midnight), undefined)
  assert.equal(run(start, { ...HELSINKI, lon: 24.935 }), undefined)
  assert.equal(run(start + MIN), undefined)
  assert.ok(Math.abs(run(midnight + 24 * HOUR).frequency - 0.1 * (1 + 35 / 1440)) < 1e-12)
  fit.anchors[1].window.basic = null
  assert.equal(run(midnight + 24 * HOUR), undefined)
  assert.ok(run(midnight + 23 * HOUR))
})
test('Covariates have to be present for speed, but never determine the chance of a gust', () => {
  const fit = layers()
  const fields = sample()
  for (const k of names) delete fields[k][start].dir
  assert.equal(gustPoint(fit, HELSINKI, fields, issued, start, 2), undefined)
  assert.ok(gustChance(fit, HELSINKI, fields, issued, start))
})
