// Read the native forecast archive and original clocks in chronological order.
// The Python side fits coefficients. This program recomputes training sets,
// gap counts, medians, every lookup, tree branch, forecast and fallback.
import assert from 'node:assert/strict'
import { HOUR, DAY, iso } from '../src/core/time.ts'
import { isNum, quantile } from '../src/core/math.ts'
import { windowEvent } from '../src/core/windowRisk.ts'
import { close, compare, count, date0 } from './weather-audit.mjs'
import { points } from './nordic-point.mjs'
import { begin, limits, verifyInputs, book } from './local-inputs.mjs'
import { complete, events, field, localChance, localWeather, modes, ready } from './local-math.mjs'

const start = begin - 2 * DAY
const allDates = 825 + count
const october = Date.UTC(2026, 9, 1)
const empty = () => ({ n: 0, counts: {}, offsets: [], yes: 0 })
const add = (m, key) => {
  m[key] = (m[key] ?? 0) + 1
}

function inspectModels(data, months, observed, models) {
  const counters = {},
    gaps = {}
  const record = (series, group, t, stage, usable, truth) => {
    const key = series + '-' + (group + 1)
    const row = (counters[key] ??= empty())
    const month = iso(t).slice(0, 7)
    const state =
      stage !== 'eligible'
        ? stage
        : !usable
          ? 'missing_predictor'
          : !isNum(truth)
            ? 'missing_reading'
            : 'used'
    row.n++
    add(row.counts, state)
    add(gaps, [series, group + 1, month, state].join(','))
    if (state === 'used') return row
  }
  for (const [i, cycle] of data.entries()) {
    const d = start + i * DAY
    assert.equal(cycle.result.date, iso(d).slice(0, 10))
    assert.equal(cycle.values.length, 48)
    if (d >= limits.temp) continue
    const stage = cycle.result.status
    for (const [j, row] of cycle.values.entries()) {
      const t = d + (j + 1) * HOUR,
        group = Math.floor(j / 24)
      if (t < begin) continue
      for (const key of ['temp', 'wind']) {
        if (t >= limits[key]) continue
        const truth = observed.get(t)[key]
        const sample = record(key, group, t, stage, ready(row), truth)
        if (sample) sample.offsets.push(truth - row[key])
      }
      if (j % 24 >= 22 || t + 3 * HOUR >= limits.wind) continue
      for (const event of events) {
        const k = field(event)
        const valid = complete(
          cycle.values.slice(j, j + 3).map((v) => v[k]),
          event,
        )
        const truth = complete(
          [0, 1, 2].map((h) => observed.get(t + (h + Number(k === 'rain')) * HOUR)[k]),
          event,
        )
        for (const mode of modes) {
          if (mode === 'aligned' && j % 3 !== 0) continue
          const sample = record(mode + '_' + event, group, t, stage, isNum(valid), truth)
          if (sample && windowEvent(event, truth)) sample.yes++
        }
      }
    }
  }
  assert.equal(months.length, Object.keys(gaps).length)
  for (const row of months) {
    const key = [row.series, row.group, row.month, row.status].join(',')
    assert.equal(gaps[key], +row.n, key)
    delete gaps[key]
  }
  assert.deepEqual(gaps, {})
  assert.equal(Object.keys(counters).length, 16)
  for (const [key, info] of Object.entries(counters)) {
    const [series, id] = key.split('-')
    const [kind, event] = series.split('_')
    const fit = (event ? models[kind][event] : models[kind])[id - 1]
    assert.equal(fit.possible, info.n)
    assert.equal(fit.used, info.counts.used ?? 0)
    assert.deepEqual(fit.counts, info.counts)
    if (event) {
      assert.equal(info.n, kind === 'sliding' ? 17928 : 6519)
      assert.equal(fit.events, info.yes)
      if (fit.events > 0 && fit.events < fit.used) assert.equal(fit.weights.length, 7)
      else assert.equal(fit.weights, null)
    } else {
      assert.equal(info.n, (limits[series] - begin) / HOUR)
      assert.equal(info.offsets.length, fit.used)
      if (fit.used < 2000) {
        assert.equal(fit.weights, null)
        assert.equal(fit.median, null)
      } else {
        close(quantile(info.offsets), fit.median)
        assert.equal(fit.weights.length, 46)
        assert.ok(fit.weights.slice(0, 15).every((v) => v === 0))
        assert.equal(fit.weights.at(-1), 0)
        if (kind === 'temp') assert.equal(fit.trees.forest.length, 60)
        else assert.equal(fit.trees, null)
      }
    }
  }
}

export function verifyModels(reader, data, observed) {
  assert.equal(data.length, allDates)
  const models = JSON.parse(reader.raw('coefficients.json'))
  inspectModels(data, reader.csv('training-counts.csv'), observed, models)
  const temp = reader.csv('temp-predictions.csv.gz')
  const wind = reader.csv('wind-predictions.csv.gz')
  const windows = reader.csv('window-predictions.csv.gz')
  assert.equal(temp.length, 84 * 48)
  assert.equal(wind.length, count * 48)
  assert.equal(windows.length, count * 16)
  for (const [i, cycle] of data.entries()) {
    const d = start + i * DAY
    if (d < date0) continue
    for (const [j, v] of cycle.values.entries()) {
      const t = d + (j + 1) * HOUR
      const tag = { date: iso(d).slice(0, 10), hour: j + 1, valid: iso(t) }
      const group = Math.floor(j / 24)
      const idx = ((d - date0) / DAY) * 48 + j
      compare({ ...tag, ...localWeather('wind', models.wind[group], v, t) }, wind[idx])
      if (d >= october && d < october + 84 * DAY) {
        const id = ((d - october) / DAY) * 48 + j
        compare({ ...tag, ...localWeather('temp', models.temp[group], v, t) }, temp[id])
      }
      if (j % 3 === 0)
        compare({ ...tag, ...localChance(cycle.values.slice(j, j + 3), t, models, group) }, windows[idx / 3])
    }
  }
  console.log(
    'Verified 16 local training samples, all monthly gaps, 4,032 temperatures, 12,768 winds and both sets of 4,256 three-hour forecasts.',
  )
  return { models, temp, wind, windows }
}
if (import.meta.main) verifyModels(book, [...points('history'), ...points('weather')], verifyInputs())
