import assert from 'node:assert/strict'
import test from 'node:test'
import { windowEstimates, windowEvent } from '../src/core/windowRisk.ts'
import { HOUR, MIN } from '../src/core/time.ts'
import { HELSINKI } from '../src/core/types.ts'

const t = Date.UTC(2026, 3, 3, 1)
const keys = ['ifs', 'aifs', 'icon', 'gfs']
const input = () =>
  Object.fromEntries(
    keys.map((name, i) => [
      name,
      Object.fromEntries(
        [0, 1, 2].map((n) => [
          t + n * HOUR,
          { rain: i === 0 ? [0.2, 0.7, 0.1][n] : 0, wind: i === 3 && n === 2 ? 6 : 1 },
        ]),
      ),
    ]),
  )
const params = (level, names = keys) => ({
  names,
  model: [level, 0, 0, 0, 0, 0, 0],
  basic: [level, 0],
  frequency: 0.1,
})
const model = (names = keys) => ({
  anchors: Array.from({ length: 5 }, (_, i) => ({
    wet: params(i, names),
    one: params(i - 1, names),
    breeze: params(2 * i, names),
  })),
})
const calc = (b, at = t - 5 * MIN, fit = model()) => windowEstimates(fit, HELSINKI, b, at, t)

test('An event is defined on a complete individual trajectory before equal family weighting', () => {
  const b = input()
  const v = calc(b)
  assert.equal(v.one.vote, 1 / 6)
  assert.equal(v.wet.vote, 1 / 6)
  assert.equal(v.breeze.vote, 1 / 3)
  assert.equal(v.one.products, 0.25)
  assert.equal(v.wet.model, 0.5)
  assert.ok(windowEvent('one', 1 - 5e-9))
  assert.ok(!windowEvent('one', 1 - 5e-7))
  assert.ok(!windowEvent('breeze', 5.999999999))
  assert.equal(windowEvent('breeze', 6), true)
})

test('One missing sample cannot turn into a dry or calm vote or erase a different field', () => {
  const b = input()
  delete b.icon[t + HOUR].rain
  const v = calc(b)
  assert.equal(v.wet, undefined)
  assert.equal(v.one, undefined)
  assert.equal(v.breeze.vote, 1 / 3)
  delete b.gfs[t].wind
  assert.deepEqual(calc(b), {})
})

test('Both leads must exist and their probabilities are interpolated at the window centre', () => {
  const b = input(),
    at = t - 34.5 * HOUR
  const v = calc(b, at)
  assert.ok(Math.abs(v.wet.model - (0.5 + 1 / (1 + Math.exp(-1))) / 2) < 1e-14)
  const fit = model()
  fit.anchors[1].one.names = ['icon']
  assert.equal(calc(b, at, fit).one, undefined)
  fit.anchors[1].wet.model[0] = -8
  fit.anchors[1].one = params(9)
  const other = calc(b, at, fit)
  assert.equal(other.one.model, other.wet.model)
  assert.equal(other.one.basic, other.wet.basic)
})

test('No forecast for another location, a partial hour, the past or a window past 120 hours', () => {
  const b = input()
  for (const [place, at, start] of [
    [{ ...HELSINKI, lat: HELSINKI.lat + 0.001 }, t - HOUR, t],
    [HELSINKI, t, t],
    [HELSINKI, t - HOUR, t + MIN],
    [HELSINKI, t - 119 * HOUR, t],
  ]) {
    assert.deepEqual(windowEstimates(model(), place, b, at, start), {})
  }
  assert.ok(calc(b, t - 118 * HOUR).breeze)
})
