// An independent check of the committed comparison, implemented separately
// from the Python scorer. Inputs are data files only. No live requests.
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import proj4 from 'proj4'
import { DAY, MIN, HOUR, iso } from '../src/core/time.ts'
import { HELSINKI, models } from '../src/core/types.ts'

const dir = 'artifacts/evaluation/archives/'
async function read(name, hash) {
  const bytes = await readFile(dir + name)
  const data = name.endsWith('.gz') ? gunzipSync(bytes) : bytes
  if (hash) assert.equal(createHash('sha256').update(data).digest('hex'), hash)
  return data.toString('utf8')
}
// The generated files have no quoting, embedded separators or multiline fields.
async function csv(name, hash) {
  const [head, ...lines] = (await read(name, hash)).trimEnd().split(/\r?\n/)
  const cols = head.split(',')
  return lines.map((line) => {
    const values = line.split(',')
    assert.ok(!line.includes('"') && values.length === cols.length)
    return Object.fromEntries(cols.map((k, i) => [k, values[i]]))
  })
}
const number = (v) => (v == null || v === '' ? NaN : Number(v))
const close = (actual, expected, tol = 5.1e-8) => {
  if (!Number.isFinite(actual)) assert.ok(expected == null || expected === '' || !Number.isFinite(+expected))
  else
    assert.ok(
      expected != null && expected !== '' && Math.abs(actual - Number(expected)) <= tol,
      'Value ' + actual + ' differs from ' + expected,
    )
}
const stations = await csv(
  'station.csv.gz',
  '7bf462cc06983b6c4fa7eeb68216fc255c77f0b65ed8b97e8fddca614c822ae5',
)
const history = new Map(stations.map((v) => [Date.parse(v.valid), v]))
assert.equal(history.size, 2112)
assert.ok(stations.every((v) => v.station === '100971'))
const predictions = await csv(
  'predictions.csv.gz',
  '083671a2f908ecc275b5a06ea6d65e3b409fd942520d6656686cbd09aa9ae2a7',
)
const first = Date.parse('2026-10-01T00:00Z')
assert.equal(predictions.length, 84 * 120)
const weather = predictions.map((v, i) => {
  const midnight = first + Math.floor(i / 120) * DAY
  const hour = (i % 120) + 1
  const t = midnight + hour * HOUR
  assert.equal(iso(t), v.valid)
  assert.equal(iso(midnight + 55 * MIN), v.cutoff)
  assert.equal(iso(midnight - 12 * HOUR), v.run)
  assert.equal(String(hour), v.hour)
  assert.ok(t > Date.parse(v.cutoff))
  return {
    temp: number(history.get(t)?.temp),
    wind: number(history.get(t)?.wind),
    rain: number(history.get(t + HOUR)?.previous_rain),
  }
})

const raw = JSON.parse(await read('met-nordic.json.gz')).forecasts
const paired = await csv('met-pairs.csv.gz')
const result = JSON.parse(await read('comparison.json'))
const meta = await csv('met-manifest.csv')
assert.equal(paired.length, 84 * 48)
assert.equal(meta.length, 84)
assert.equal(Object.keys(raw).length, 84)
const crs = '+proj=lcc +lat_0=63 +lon_0=15 +lat_1=63 +lat_2=63 +no_defs +R=6371000'
const [cx, cy] = proj4('EPSG:4326', crs, [HELSINKI.lon, HELSINKI.lat])
const metMatches = []
const reasons = {}
for (let day = 0; day < 84; day++) {
  const t0 = first + day * DAY,
    date = iso(t0).slice(0, 10)
  const entry = raw[date],
    { metadata, subset, catalog } = entry
  assert.equal(meta[day].date, date)
  const file = 'met_forecast_1_0km_nordic_' + date.replaceAll('-', '') + 'T00Z.nc'
  const created = Date.parse(metadata?.match(/history "Created (.*?)"/)?.[1] ?? '')
  const absent = typeof catalog === 'string'
  const when = absent ? 'missing_run' : created > t0 + 55 * MIN ? 'late_run' : 'eligible'
  assert.equal(meta[day].status, when)
  const grid = new Map()
  if (absent) {
    assert.ok(!catalog.includes(file) && catalog.includes('met_forecast_'))
  } else {
    assert.ok(metadata.includes('air_temperature_2m') && subset.includes(file))
    assert.ok(created >= t0)
    assert.equal(Date.parse(meta[day].created), created)
    assert.equal(+subset.match(/forecast_reference_time, ([^\n]+)/)[1] * 1000, t0)
    const blocks = subset.replaceAll('\r', '').split(/\n\n+/)
    const list = (name) =>
      blocks
        .find((x) => x.startsWith('air_temperature_2m.' + name + '['))
        .split('\n')[1]
        .split(',')
        .map(Number)
    const x = list('x'),
      y = list('y'),
      times = list('time')
    const nearest = (values, where) =>
      values.map((v) => Math.abs(v - where)).indexOf(Math.min(...values.map((v) => Math.abs(v - where))))
    const i = nearest(x, cx),
      j = nearest(y, cy)
    assert.equal(i, 1)
    assert.equal(j, 1)
    assert.equal(times.length, 49)
    for (const [, step, row, values] of subset.matchAll(/^\[(\d+)\]\[(\d+)\], (.+)$/gm)) {
      if (+row !== j) continue
      const time = times[+step] * 1000
      assert.equal(time, t0 + Number(step) * HOUR)
      const temp = Number(values.split(',')[i]) - 273.15
      assert.ok(!grid.has(time))
      grid.set(time, temp >= -80 && temp <= 55 ? temp : NaN)
    }
    assert.equal(grid.size, 49)
  }
  for (let h = 1; h <= 48; h++) {
    const slot = day * 120 + h - 1
    const a = number(predictions[slot].luoto_temp)
    const b = grid.get(t0 + h * HOUR) ?? NaN
    const o = weather[slot].temp
    const pair = paired[day * 48 + h - 1]
    assert.equal(pair.date, date)
    assert.equal(Date.parse(pair.valid), t0 + h * HOUR)
    assert.equal(+pair.hour, h)
    close(a, pair.luoto_temp)
    close(b, pair.met)
    close(o, pair.temp)
    const reason =
      when !== 'eligible'
        ? when
        : !Number.isFinite(o)
          ? 'missing_temp'
          : !Number.isFinite(a)
            ? 'missing_luoto_temp'
            : !Number.isFinite(b)
              ? 'missing_met'
              : 'eligible'
    assert.equal(reason, pair.reason)
    reasons[reason] = (reasons[reason] ?? 0) + 1
    if (reason !== 'eligible') {
      assert.equal(pair.paired_gain, '')
      continue
    }
    close(Math.abs(a - o), pair.luoto_ae)
    close(Math.abs(b - o), pair.met_ae)
    close(Math.abs(b - o) - Math.abs(a - o), pair.paired_gain)
    metMatches.push({ a: a - o, b: b - o, h, day })
  }
}
assert.deepEqual(reasons, result.reasons)
function checkErrors(rows, summary) {
  const n = rows.length
  assert.equal(n, summary.n)
  for (const [which, column] of [
    ['a', 'luoto'],
    ['b', 'reference'],
  ]) {
    const v = rows.map((r) => r[which])
    close(v.reduce((a, b) => a + Math.abs(b), 0) / n, summary[column].mae)
    close(v.reduce((a, b) => a + b, 0) / n, summary[column].bias)
    close(Math.sqrt(v.reduce((a, b) => a + b * b, 0) / n), summary[column].rmse)
    close(v.filter((x) => Math.abs(x) <= 1).length / n, summary[column].within_one)
    close(Math.max(...v.map(Math.abs)), summary[column].worst)
  }
  close(rows.reduce((g, r) => g + Math.abs(r.b) - Math.abs(r.a), 0) / n, summary.gain)
}
checkErrors(metMatches, result.primary)
checkErrors(
  metMatches.filter((r) => r.h <= 24),
  result.hours_1_24,
)
checkErrors(
  metMatches.filter((r) => r.h > 24),
  result.hours_25_48,
)
const weekly = await csv('met-weeks.csv')
assert.equal(weekly.length, 12)
for (const [i, w] of weekly.entries()) {
  const days = metMatches.filter((r) => Math.floor(r.day / 7) === i)
  assert.equal(days.length, +w.n)
  close(days.reduce((g, r) => g + Math.abs(r.b) - Math.abs(r.a), 0) / days.length, w.gain)
}
const board = await csv('five-days.csv')
const qualifying = models.filter(
  (m) =>
    predictions.filter((x) => Number.isFinite(number(x[m + '_temp']))).length >= 0.9 * predictions.length,
)
assert.deepEqual(result.common_controls, qualifying)
const windows = ['full', 'day_1', 'day_2', 'day_3', 'day_4', 'day_5', 'hour_120']
const ranking = {}
const used = new Set()
for (const variable of ['temp', 'wind', 'rain']) {
  const available = predictions.map((v) =>
    qualifying.every((k) => Number.isFinite(number(v[k + '_' + variable]))),
  )
  for (const [w, window] of windows.entries()) {
    const hours = predictions
      .map((r, i) => i)
      .filter((i) => w === 0 || (w === 6 ? i % 120 === 119 : Math.floor((i % 120) / 24) === w - 1))
    for (const kind of ['common', 'paired']) {
      for (const reference of ['mean', ...(kind === 'paired' ? models : qualifying)]) {
        const row = board.find(
          (v) =>
            v.window === window && v.reference === reference && v.match === kind && v.variable === variable,
        )
        assert.ok(row && !used.has(row))
        used.add(row)
        let n = 0,
          a = 0,
          b = 0
        for (const i of hours) {
          if (kind === 'common' && !available[i]) continue
          const left = number(predictions[i]['luoto_' + variable]),
            right = number(predictions[i][reference + '_' + variable]),
            obs = weather[i][variable]
          if (![obs, left, right].every(Number.isFinite)) continue
          n++
          a += Math.abs(left - obs)
          b += Math.abs(right - obs)
        }
        assert.equal(n, Number(row.n))
        assert.equal(hours.length, Number(row.possible))
        close(a / n, row.luoto_mae)
        close(b / n, row.reference_mae)
        close((b - a) / n, row.gain)
        if (kind === 'common') {
          const summary = (ranking[variable] ??= {})
          const data = (summary[window] ??= { n, errors: { luoto: n ? +row.luoto_mae : null } })
          assert.equal(data.n, n)
          assert.equal(data.errors.luoto, n ? +row.luoto_mae : null)
          data.errors[reference] = n ? +row.reference_mae : null
        }
      }
    }
  }
}
assert.equal(used.size, board.length)
const digest = {
  ranking,
  weekly: weekly.map((w) => ({
    week: +w.week,
    from: w.first,
    to: w.last,
    n: +w.n,
    gain: w.gain ? +w.gain : null,
  })),
}
const summary = 'src/data/peers.json'
if (process.argv.includes('--write'))
  await writeFile(summary, JSON.stringify(digest, null, 2) + '\n', { flag: 'wx' })
else assert.deepEqual(JSON.parse(await readFile(summary, 'utf8')), digest)
console.log(
  'Verified',
  paired.length,
  'Nordic cases,',
  metMatches.length,
  'matched temperatures and',
  board.length,
  'model comparisons directly from the archived rows.',
)

// Separate check of whether the grid is representative of the point API.
// This calculation uses neither station readings nor Luoto forecasts.
const published = await csv('point/values.csv')
let rowIndex = 0,
  live = 0,
  archived = 0
for (const name of (await readdir(dir + 'point')).filter((n) => n.endsWith('.json.gz')).sort()) {
  const source = JSON.parse(await read('point/' + name))
  const target = JSON.parse(source.api)
  assert.deepEqual(target.geometry.coordinates, [HELSINKI.lon, HELSINKI.lat, 40])
  const meta = target.properties.meta
  assert.equal(meta.units.air_temperature, 'celsius')
  const t0 = Math.floor(Date.parse(meta.updated_at) / HOUR) * HOUR
  const tag = iso(t0).slice(0, 13).replaceAll('-', '') + 'Z'
  assert.equal(name, tag + '.json.gz')
  const points = new Map(
    target.properties.timeseries.map((h) => [Date.parse(h.time), h.data.instant.details.air_temperature]),
  )
  assert.ok(source.grids.recent)
  for (const [stream, g] of Object.entries(source.grids)) {
    assert.ok(['recent', 'archive'].includes(stream))
    assert.ok(g.subset.includes('met_forecast_1_0km_nordic_' + tag + '.nc'))
    assert.equal(+g.subset.match(/forecast_reference_time, ([^\n]+)/)[1] * 1000, t0)
    const grid = new Map()
    for (const [, hour, value] of g.subset.matchAll(/^\[(\d+)\]\[1\], [^,]+, ([^\n]+)$/gm)) {
      grid.set(+hour, Number(value) - 273.15)
    }
    assert.equal(grid.size, 49)
    for (let i = 1; i <= 48; i++) {
      const time = t0 + i * HOUR
      const value = grid.get(i),
        api = points.get(time)
      const row = published[rowIndex++]
      assert.equal(row.cycle, tag)
      assert.equal(row.stream, stream)
      assert.equal(+row.hour, i)
      assert.equal(Date.parse(row.valid), time)
      assert.equal(row.updated, meta.updated_at)
      assert.ok(g.metadata.includes('Created ' + row.created))
      close(value, row.nearest_c, 5.1e-7)
      if (!Number.isFinite(api)) {
        assert.equal(row.point_c + row.abs_gap_c + row.agrees_at_one_decimal, '')
        continue
      }
      close(api, row.point_c)
      close(Math.abs(value - api), row.abs_gap_c, 5.1e-7)
      assert.equal(+row.agrees_at_one_decimal, Number(+value.toFixed(1) === api))
      if (stream === 'recent') live++
      else archived++
    }
  }
}
assert.equal(rowIndex, published.length)
assert.ok(live >= 144)
console.log('Verified point service matches against', live, 'recent and', archived, 'archived grid values.')
