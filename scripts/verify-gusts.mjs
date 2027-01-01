// Start from the two sets of raw inputs. Let the app handle end-labelled
// gusts, the temperature screen, provider grouping and lead interpolation.
import assert from 'node:assert/strict'
import { book, train, header, level } from './gust-inputs.mjs'
import { cycles, reconstruct } from './weather-replay.mjs'
import { count, date0, number, close, compare } from './weather-audit.mjs'
import { archive } from './evidence.mjs'
import { parseModels } from '../src/data/parsers.ts'
import { HELSINKI, MODEL_INFO, models } from '../src/core/types.ts'
import { HOUR, DAY, MIN, iso } from '../src/core/time.ts'
import { mean, isNum, quantile, weighted } from '../src/core/math.ts'
import { gustPoint, gustChance } from '../src/core/gust.ts'

const inputs = archive('artifacts/evaluation/rain-wind')
const events = [8, 10, 12, 15, 20]

function membersWithGusts(old, part, i) {
  const day = date0 + i * DAY
  const run = day - 12 * HOUR
  const b = reconstruct(old, i)
  const first = old.original ?? old.additional
  assert.equal(old.day, part.day)
  const omitted = part.omitted.map((v) => v.key)
  assert.equal(new Set(omitted).size, omitted.length)
  assert.deepEqual(
    first.keys.filter((k) => !omitted.includes(k)),
    part.keys,
  )
  assert.equal(part.keys.length + omitted.length, first.keys.length)
  assert.deepEqual(part.params, {
    latitude: String(HELSINKI.lat),
    longitude: String(HELSINKI.lon),
    timeformat: 'unixtime',
    wind_speed_unit: 'ms',
    forecast_hours: '134',
    run: iso(run).slice(0, 16),
    hourly: level,
    models: part.keys.map((k) => MODEL_INFO[k][0]).join(','),
  })
  header(part.body, part.keys, [level], run, 134)
  const hourly = { ...first.body.hourly, ...part.body.hourly }
  const members = parseModels({ hourly }, first.keys)
  for (const m of Object.keys(members)) {
    assert.equal(Object.keys(members[m]).length, Object.keys(b.members[m]).length)
    for (const [t, h] of Object.entries(members[m])) {
      for (const field of ['temp', 'wind', 'dir', 'rh']) assert.equal(h[field], b.members[m][t][field])
    }
  }
  return members
}

function rawGust(members, t, speed, at) {
  const groups = new Map()
  for (const k of models) {
    const value = members[k]?.[t]?.gust
    if (!isNum(value)) continue
    const id = MODEL_INFO[k][2]
    const bucket = groups.get(id) ?? []
    bucket.push(value)
    groups.set(id, bucket)
  }
  const mid = quantile([...groups.values()].map((xs) => mean(xs)))
  const lead = (t - at) / HOUR
  const base = weighted([[mid, lead <= 12 ? 0.3 : lead <= 54 ? 0.39 : 0.57]])
  if (isNum(base)) return Math.max(speed ?? 0, base)
}

export function verifyDay(fit, members, i, reader) {
  const t0 = date0 + i * DAY
  const at = t0 + 55 * MIN
  let n = 0,
    m = 0
  for (let j = 0; j < 120; j++) {
    const index = 120 * i + j
    const v = reader.hourly[index]
    const row = reader.speed[index]
    const t = t0 + (j + 1) * HOUR
    const clock = { date: iso(t0).slice(0, 10), hour: j + 1, valid: iso(t) }
    assert.equal(row.valid, clock.valid)
    const wind = number(row.luoto_wind)
    const original = rawGust(members, t, wind, at)
    const p = gustPoint(fit, HELSINKI, members, at, t, wind)
    const items = Object.fromEntries(models.map((k) => [k, members[k]?.[t]?.gust]))
    compare({ ...clock, wind, ...items, mean: mean(Object.values(items)) }, v)
    const status = !isNum(original) ? 'no_forecast' : p ? 'adjusted' : 'fallback'
    assert.equal(v.status, status)
    if (p) n++
    for (const [k, value] of Object.entries({
      original,
      model: p?.model ?? original,
      basic: p?.basic ?? original,
    })) {
      const actual = number(v[k])
      close(value, actual, 2e-12)
      for (const threshold of events) assert.equal(actual >= threshold, value >= threshold)
    }
    if (j % 3) continue
    const w = reader.probabilities[index / 3]
    compare(clock, w)
    const q = gustChance(fit, HELSINKI, members, at, t)
    if (q) m++
    for (const k of ['model', 'basic', 'vote', 'frequency']) {
      const value = q?.[k]
      close(value, number(w[k]), 2e-12)
      for (const threshold of [0.1, 0.25, 0.5]) assert.equal(number(w[k]) >= threshold, value >= threshold)
    }
  }
  return [n, m]
}

export function verifyForecasts() {
  const fit = train()
  const original = cycles()
  const archiveGusts = JSON.parse(book.raw('cycles.json.gz'))
  assert.equal(archiveGusts.url, 'https://single-runs-api.open-meteo.com/v1/forecast')
  assert.equal(archiveGusts.cycles.length, count)
  const hourly = book.csv('forecasts.csv.gz')
  const probabilities = book.csv('probabilities.csv.gz')
  const speed = inputs.csv('forecasts.csv.gz')
  assert.equal(hourly.length, count * 120)
  assert.equal(speed.length, hourly.length)
  assert.equal(probabilities.length, count * 40)
  let points = 0,
    windows = 0
  for (const [i, part] of archiveGusts.cycles.entries()) {
    const members = membersWithGusts(original[i], part, i)
    const [n, m] = verifyDay(fit, members, i, { hourly, probabilities, speed })
    points += n
    windows += m
  }
  console.log(
    'Replayed',
    hourly.length,
    'gust forecasts and',
    probabilities.length,
    'three-hour windows.',
    points,
    'adjusted,',
    windows,
    'probabilities.',
  )
}
if (import.meta.main) verifyForecasts()
