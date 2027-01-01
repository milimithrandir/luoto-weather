// Check end times and training coverage independently of the Python fit.
import assert from 'node:assert/strict'
import { archive } from './evidence.mjs'
import { close } from './weather-audit.mjs'
import { HOUR, MIN, iso } from '../src/core/time.ts'
import { models, MODEL_INFO, HELSINKI } from '../src/core/types.ts'
import { clean, isNum, mean, quantile } from '../src/core/math.ts'

export const book = archive('artifacts/evaluation/gusts')
export const prior = models.slice(0, 13)
const codes = prior.map((k) => MODEL_INFO[k][0]).join(',')
const start = Date.UTC(2024, 0, 1)
const end = Date.UTC(2026, 2, 25, 23)
const ten = 10 * MIN
const meteo = 'https://previous-runs-api.open-meteo.com/v1/forecast'
export const level = 'wind_gusts_10m'
const rows = (n, f) => Array.from({ length: n }, (_, i) => f(i))
const stamp = (t) => iso(t).slice(0, 10)
const monthEnd = (t) => {
  const d = new Date(t)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)
}
export function lock() {
  book.seal(
    'fixed.sha256',
    '9abbfac714221de8475ceb3da3e1c1546209c5b49ffd7119de0ce694ebae831f',
    undefined,
    '.',
  )
}
export function station(parts, begin, last) {
  const map = new Map()
  let target = begin
  for (const { url, params, rows } of parts) {
    assert.equal(url, 'https://opendata.fmi.fi/timeseries')
    const stop = Math.min(last, monthEnd(target))
    assert.ok(stop > target)
    assert.deepEqual(params, {
      producer: 'opendata',
      precision: 'double',
      tz: 'UTC',
      format: 'json',
      fmisid: 100971,
      timestep: 10,
      starttime: iso(target + ten),
      endtime: iso(stop),
      param: 'utctime,fmisid,stationlat,stationlon,wg_10min',
    })
    for (const v of rows) {
      const t = Date.parse(
        v.utctime.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)$/, '$1-$2-$3T$4:$5:$6Z'),
      )
      assert.ok(t > target && t <= stop && t % ten === 0 && !map.has(t))
      assert.equal(v.fmisid, 100971)
      close(v.stationlat, 60.17523, 0.00005)
      close(v.stationlon, 24.94459, 0.00005)
      map.set(t, clean(v.wg_10min, 0, 120))
    }
    target = stop
  }
  assert.equal(target, last)
  return (t, width = 1) => {
    assert.ok(t >= begin && t % HOUR === 0 && t + width * HOUR <= last)
    const v = rows(6 * width, (i) => map.get(t + (i + 1) * ten))
    if (v.every(isNum)) return Math.max(...v)
  }
}

export function header(body, keys, fields, t, n) {
  assert.equal(body.utc_offset_seconds, 0)
  close(body.latitude, HELSINKI.lat, 0.35)
  close(body.longitude, HELSINKI.lon, 0.45)
  const names = new Set(fields.flatMap((field) => keys.map((key) => field + '_' + MODEL_INFO[key][0])))
  const { hourly: h, hourly_units: units } = body
  assert.deepEqual(
    h.time,
    rows(n, (i) => (t + i * HOUR) / 1000),
  )
  assert.equal(units.time, 'unixtime')
  assert.deepEqual(Object.keys(h).sort(), Object.keys(units).sort())
  for (const [k, v] of Object.entries(h)) {
    if (k === 'time') continue
    assert.ok(names.has(k))
    assert.equal(v.length, n)
    assert.ok(v.every((x) => x === null || isNum(x)))
    assert.ok(units[k] === 'm/s' || (units[k] === 'undefined' && v.every((x) => x === null)))
  }
}
function history(parts) {
  const fields = rows(5, (i) => level + '_previous_day' + (i + 1))
  const grid = fields.map(() => [])
  let t = start
  for (const { params, url, body } of parts) {
    const until = Math.min(end + HOUR, monthEnd(t))
    const n = (until - t) / HOUR
    assert.ok(n > 0)
    assert.equal(url, meteo)
    assert.deepEqual(params, {
      latitude: String(HELSINKI.lat),
      longitude: String(HELSINKI.lon),
      timeformat: 'unixtime',
      wind_speed_unit: 'ms',
      start_date: stamp(t),
      end_date: stamp(until - HOUR),
      models: codes,
      hourly: fields.join(','),
    })
    header(body, prior, fields, t, n)
    for (const [j, key] of fields.entries()) {
      const series = prior.map((m) => body.hourly[key + '_' + MODEL_INFO[m][0]])
      for (let i = 0; i < n; i++)
        if (t + i * HOUR > start) grid[j].push(series.map((v) => clean(v?.[i], 0, 120)))
    }
    t = until
  }
  assert.equal(t, end + HOUR)
  return grid
}
function eligible(k, lead) {
  return !((lead >= 2 && ['nordic', 'dmi', 'knmi'].includes(k)) || (lead >= 4 && k === 'arpege'))
}
function verifyFit(grid, label, fit, lead, width) {
  const hours = grid.length + 1 - width
  assert.equal(fit.scheduled, hours)
  const gaps = new Set(width === 1 ? Object.values(fit.gaps).flat() : [])
  for (const i of gaps) assert.ok(Number.isInteger(i) && i >= 0 && i < hours)
  const totals = prior.map(() => 0)
  const residuals = []
  let available = 0,
    hits = 0
  for (let i = 0; i < hours; i++) {
    const providers = new Map()
    for (const [j, k] of prior.entries()) {
      const x = grid[i][j]
      if (!isNum(x)) continue
      const peak = width === 1 ? x : Math.max(x, grid[i + 1][j], grid[i + 2][j])
      if (!isNum(peak)) continue
      totals[j]++
      if (!fit.names.includes(k)) continue
      const key = MODEL_INFO[k][2]
      const v = providers.get(key) ?? []
      v.push(peak)
      providers.set(key, v)
    }
    if (providers.size < 3 || gaps.has(i)) continue
    available++
    const obs = label(start + i * HOUR, width)
    if (!isNum(obs)) continue
    residuals.push(obs - quantile([...providers.values()].map((xs) => mean(xs))))
    hits += Number(obs >= 10)
  }
  const n = residuals.length
  assert.deepEqual(fit.counts, totals)
  assert.deepEqual(
    fit.names,
    prior.filter((k, i) => eligible(k, lead) && totals[i] * 5 >= hours),
  )
  assert.equal(fit.inputs, available)
  assert.equal(fit.n, n)
  if (width === 1) {
    close(fit.constant, n >= 2000 ? quantile(residuals) : undefined)
    assert.equal(fit.penalty, lead <= 3 ? 300 : 1200)
    assert.equal(fit.scale, lead <= 3 ? 0.85 : 1.1)
    if (n < 2000) assert.equal(fit.weights, null)
    else {
      assert.equal(fit.weights.length, 47)
      const w = fit.weights.slice(0, 15)
      assert.ok(w.every((v) => v >= 0 && v <= 0.66) && w.reduce((a, b) => a + b, 0) <= 1.00000001)
    }
  } else {
    assert.equal(fit.events, hits)
    close(fit.frequency, n ? hits / n : undefined)
    if (n < 2000 || hits === 0 || hits === n) assert.deepEqual([fit.weights, fit.basic], [null, null])
    else assert.deepEqual([fit.weights.length, fit.basic.length], [7, 2])
  }
}
export function train() {
  lock()
  const label = station(JSON.parse(book.raw('training.json.gz')), start, end)
  const fits = JSON.parse(book.raw('coefficients.json'))
  const data = history(JSON.parse(book.raw('previous.json.gz')))
  assert.equal(fits.start, iso(start))
  assert.equal(fits.last_end, iso(end))
  assert.equal(fits.station, 100971)
  assert.deepEqual(fits.products, models)
  assert.deepEqual(fits.groups.flat().sort(), models.toSorted())
  assert.equal(new Set(fits.groups.map((g) => MODEL_INFO[g[0]][2])).size, fits.groups.length)
  for (const group of fits.groups) assert.equal(new Set(group.map((m) => MODEL_INFO[m][2])).size, 1)
  assert.equal(fits.anchors.length, 5)
  for (const [j, v] of fits.anchors.entries()) {
    assert.equal(data[j].length, 19559)
    assert.equal(v.hours, 24 * (j + 1))
    verifyFit(data[j], label, v.point, j + 1, 1)
    verifyFit(data[j], label, v.window, j + 1, 3)
  }
  console.log('Verified six-sample gust maxima and all ten training sample counts at five leads.')
  return fits
}
if (import.meta.main) train()
