// Independent evaluation of the two frozen station corrections. With one
// input, all 15 departures from the median and the spread are exactly zero.
import assert from 'node:assert/strict'
import { isNum, clamp } from '../src/core/math.ts'
import { HOUR, DAY } from '../src/core/time.ts'
import { windowEvent } from '../src/core/windowRisk.ts'

export const events = ['wet', 'one', 'breeze']
export const modes = ['sliding', 'aligned']
export const ready = (v) => [v.temp, v.wind, v.dir, v.rh].every(isNum)
export const field = (event) => (event === 'breeze' ? 'wind' : 'rain')
export const at = (d, h) => d + h * HOUR
export function complete(xs, event) {
  if (xs.length !== 3 || !xs.every(isNum)) return
  return event === 'breeze' ? Math.max(...xs) : xs[0] + xs[1] + xs[2]
}
function angles(t) {
  const day = new Date(t)
  const yearStart = Date.UTC(day.getUTCFullYear(), 0, 1)
  const a = (2 * Math.PI * Math.floor((t - yearStart) / DAY)) / 365.25
  const d = (day.getUTCHours() * Math.PI) / 12
  return { a, d }
}
function terms(row, t) {
  const { a, d } = angles(t)
  const u = Math.sin(d),
    v = Math.cos(d)
  const l = Math.sin(a),
    m = Math.cos(a)
  const p = Math.cos((row.dir * Math.PI) / 180),
    q = Math.sin((row.dir * Math.PI) / 180)
  const f = (row.wind - 4) / 3,
    g = (row.rh - 78) / 20,
    h = (row.temp - 6 + 10 * m + 5 * l) / 8
  const input = [
    1,
    u,
    v,
    l,
    m,
    u * l,
    u * m,
    v * l,
    v * m,
    Math.cos(2 * d),
    Math.sin(2 * a),
    p,
    q,
    p * l,
    p * m,
    q * l,
    q * m,
    p * f,
    q * f,
    p * p,
    p * q,
    f,
    g,
    h,
    f * v,
    g * v,
    f * h,
    p * h,
    g * m,
    g * l,
    0,
  ]
  return [...Array(15).fill(0), ...input.map((z) => clamp(z, -3, 3))]
}
function dot(weights, v) {
  assert.equal(weights.length, v.length)
  return weights.reduce((sum, w, i) => sum + w * v[i], 0)
}
export function localWeather(key, model, row, t) {
  const raw = row[key]
  const status = !isNum(raw)
    ? 'no_forecast'
    : !ready(row)
      ? 'missing_predictor'
      : model.used < 2000
        ? 'few_training_pairs'
        : 'adjusted'
  if (status !== 'adjusted') return { raw, status, local: raw, constant: raw }
  const input = terms(row, t)
  const linear = clamp(dot(model.weights, input), -5, 5)
  let delta = linear
  if (key === 'temp') {
    let tree = model.trees.init
    for (const nodes of model.trees.forest) {
      let i = 0
      while (nodes[i][0] !== -1) {
        const [feature, cut, yes, no] = nodes[i]
        const next = Math.fround(input[feature]) <= cut ? yes : no
        assert.ok(next > i && next < nodes.length)
        i = next
      }
      tree += nodes[i][1]
    }
    delta = (linear + clamp(tree, -5, 5)) * 0.5
  }
  const bound = (v) => (key === 'wind' ? Math.max(v, 0) : v)
  return { raw, status, local: bound(raw + delta), constant: bound(raw + model.median) }
}

export function estimate(event, v, t, model) {
  if (!isNum(v) || !model.weights) return
  const { a, d } = angles(t)
  const value = Math.min(30, v)
  const predictor = event === 'breeze' ? (value - 5) / 3 : Math.log1p(value * 5)
  const x = [1, predictor, Number(windowEvent(event, v)), Math.sin(a), Math.cos(a), Math.sin(d), Math.cos(d)]
  return 1 / (1 + Math.exp(-dot(model.weights, x)))
}

export function localChance(rows, t, models, group) {
  const result = {}
  for (const event of events) {
    const value = complete(
      rows.map((row) => row[field(event)]),
      event,
    )
    result[event + '_value'] = value
    for (const mode of modes)
      result[mode + '_' + event] = estimate(event, value, t, models[mode][event][group])
  }
  for (const mode of modes) {
    const lower = result[mode + '_wet']
    const high = result[mode + '_one']
    result[mode + '_crossing'] = Number(high > lower)
    result[mode + '_one'] = [high, lower].every(isNum) ? Math.min(high, lower) : undefined
  }
  return result
}
