// Check the follow-up from the public forecast extracts and original readings.
// No calculation or intermediate files from the Python implementation are used
// as inputs to a statistic. Compare every result after recomputing it.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'

const path = 'artifacts/evaluation/archives/'
const extra = 'elements/'
async function read(name, hash) {
  const b = await readFile(path + name)
  const data = name.endsWith('.gz') ? gunzipSync(b) : b
  if (hash) assert.equal(createHash('sha256').update(data).digest('hex'), hash)
  return data
}
const json = async (name) => JSON.parse(await read(name))
async function csv(name, hash) {
  const [header, ...lines] = (await read(name, hash)).toString().trimEnd().split(/\r?\n/)
  const cols = header.split(',')
  return lines.map((line) => {
    const v = line.split(',')
    assert.ok(!line.includes('"') && cols.length === v.length)
    return Object.fromEntries(cols.map((k, i) => [k, v[i]]))
  })
}
const HOUR = 3600000,
  DAY = 24 * HOUR
const first = Date.UTC(2026, 9, 1)
const valid = (v) => (v == null || v === '' ? NaN : Number(v))
function same(v, expected) {
  if (!Number.isFinite(v)) assert.ok(expected === '' || expected === null)
  else assert.ok(Math.abs(v - valid(expected)) <= 5.1e-9, v + ' vs ' + expected)
}
function values(raw, stamp, name, meta) {
  assert.match(meta, /wind_speed_10m\s*\{[^}]*units "m\/s"/)
  assert.match(meta, /precipitation_amount\s*\{[^}]*units "kg\/m\^2"/)
  const text = raw.replaceAll('\r', '')
  assert.ok(text.includes(name))
  assert.equal(Number(text.match(/forecast_reference_time, ([^\n]+)/)[1]) * 1000, stamp)
  const after = (s) => text.split('\n' + s + '\n')[1].split('\n\n')[0]
  const axis = Array.from({ length: 50 }, (_, i) => (stamp + i * HOUR) / 1000)
  assert.deepEqual(after('time[50]').split(',').map(Number), axis)
  for (const [k, v] of [
    ['latitude', 60.16982],
    ['longitude', 24.945423],
    ['altitude', 27],
  ]) {
    assert.ok(Math.abs(Number(after(k + '.' + k + '[1][1]').split(', ')[1]) - v) < 0.00001)
  }
  function cells(k) {
    assert.ok(Math.abs(Number(after(k + '.x[1]')) - 548557.8) < 0.2)
    assert.ok(Math.abs(Number(after(k + '.y[1]')) + 272322) < 0.2)
    assert.deepEqual(
      after(k + '.time[50]')
        .split(',')
        .map(Number),
      axis,
    )
    const series = after(k + '.' + k + '[50][1][1]').split('\n')
    assert.equal(series.length, 50)
    return series.map((line, i) => {
      const [tag, v] = line.split(', ')
      assert.equal(tag, '[' + i + '][0]')
      return +v >= 0 && +v < 1e10 ? Number(v) : NaN
    })
  }
  // Match to the beginning of each accumulation rather than subtracting
  // adjacent values. The native grid supplies single-hour totals.
  return { wind: cells('wind_speed_10m').slice(1, 49), rain: cells('precipitation_amount').slice(2, 50) }
}

async function points() {
  const given = await csv(extra + 'point-values.csv')
  const temperatures = await csv('point/values.csv')
  const files = (await readdir(path + 'point')).filter((x) => x.endsWith('.json.gz')).sort()
  const streams = {}
  let pos = 0
  for (const name of files) {
    const stamp = name.slice(0, -8)
    const src = await json('point/' + name)
    const via = await json(extra + 'point/' + name)
    const api = JSON.parse(src.api).properties
    const t0 = Math.floor(Date.parse(api.meta.updated_at) / HOUR) * HOUR
    assert.deepEqual(Object.keys(src.grids), Object.keys(via.values))
    const times = new Map(api.timeseries.map((row) => [Date.parse(row.time), row.data]))
    for (const [k, g] of Object.entries(src.grids)) {
      const grid = values(via.values[k], t0, g.url.split('dodsC/')[1], g.metadata)
      const stats = (streams[k] ??= { wind: 0, rain: 0, temp: 0, n: 0, events: 0 })
      for (let i = 0; i < 48; i++) {
        const t = t0 + (i + 1) * HOUR
        const data = times.get(t)
        const v = given[pos],
          r = temperatures[pos++]
        assert.equal(v.cycle, stamp)
        assert.equal(v.cycle, r.cycle)
        assert.equal(v.source, k)
        assert.equal(r.stream, k)
        assert.equal(+v.hour, i + 1)
        assert.equal(Date.parse(v.valid), t)
        stats.n++
        stats.temp += Number(r.agrees_at_one_decimal)
        for (const [field, point] of [
          ['wind', data.instant.details.wind_speed],
          ['rain', data.next_1_hours.details.precipitation_amount],
        ]) {
          const n = grid[field][i]
          same(n, v[field + '_grid'])
          same(point, v[field + '_api'])
          const matched = Number(Math.abs(point - n) <= 0.050001)
          assert.equal(matched, Number(v[field + '_agrees']))
          stats[field] += matched
          if (field === 'rain' && point >= 0.1 !== n >= 0.1) stats.events++
        }
      }
    }
  }
  assert.equal(pos, given.length)
  assert.equal(pos, temperatures.length)
  const dest = 'src/data/pointAgreement.json'
  const result = JSON.stringify(streams, null, 2) + '\n'
  if (process.argv.includes('--update-points')) await writeFile(dest, result)
  else assert.equal(await readFile(dest, 'utf8'), result)
  console.log('Checked point forecasts and native weather grids', streams)
}

const draws = await read(
  extra + 'draws.bin.gz',
  'c83660d05231da298c8aa091f84d360fd6acf1967c429639dea65d6ed81f457d',
)
assert.equal(draws.length, 180000)
function interval(rows, width) {
  const n = 84 / width
  const sums = new Float64Array(n),
    counts = new Uint32Array(n)
  for (const v of rows) {
    const i = Math.floor(v.day / width)
    counts[i]++
    sums[i] += v.gain
  }
  const scores = new Float64Array(10000)
  let pos = width === 7 ? 0 : 120000
  for (let i = 0; i < 10000; i++) {
    let total = 0,
      size = 0
    for (let b = 0; b < n; b++) {
      const index = draws[pos++]
      assert.ok(index < n)
      total += sums[index]
      size += counts[index]
    }
    assert.ok(size)
    scores[i] = total / size
  }
  scores.sort()
  return [0.05 / 6, 1 - 0.05 / 6].map((q) => {
    const j = q * (scores.length - 1)
    const a = Math.floor(j)
    return scores[a] + (j - a) * (scores[a + 1] - scores[a])
  })
}
function stats(cases, field, expected, primary = false) {
  const paired = cases.filter((x) => x.reason === 'eligible')
  const n = paired.length
  assert.ok(n > 0)
  assert.equal(n, expected.n)
  assert.equal(cases.length, expected.possible)
  assert.equal(new Set(paired.map((x) => x.t)).size, expected.distinct_hours)
  assert.equal(new Set(paired.map((x) => x.day)).size, expected.issues)
  assert.equal(paired.filter((v) => v.gain > 0).length, expected.closer)
  assert.equal(paired.filter((v) => v.gain < 0).length, expected.farther)
  assert.equal(paired.filter((v) => v.gain === 0).length, expected.ties)
  const avg = (fn) => paired.reduce((s, v) => s + fn(v), 0) / n
  same(
    avg((v) => v.gain),
    expected.gain,
  )
  for (const name of ['luoto', 'met']) {
    const err = (v) => v[name] - v.observed
    same(avg(err), expected[name].bias)
    same(
      avg((v) => Math.abs(err(v))),
      expected[name].mae,
    )
    same(Math.sqrt(avg((v) => err(v) ** 2)), expected[name].rmse)
    if (field !== 'rain') continue
    for (const label of ['0.1', '1.0']) {
      const counts = [0, 0, 0, 0]
      for (const row of paired) counts[2 * Number(row.observed >= +label) + Number(row[name] >= +label)]++
      const [below, false_alarms, misses, hits] = counts
      const { csi, ...published } = expected.events[label][name]
      assert.deepEqual({ hits, misses, false_alarms, below }, published)
      same(hits / (n - below), csi)
    }
  }
  if (primary) {
    const reasons = {}
    for (const x of cases) reasons[x.reason] = (reasons[x.reason] ?? 0) + 1
    assert.deepEqual(reasons, expected.counts)
    const bounds = [7, 14].map((width) => {
      const v = interval(paired, width)
      v.forEach((value, i) => same(value, expected['ci' + width][i]))
      return v
    })
    const decision =
      n < 0.9 * cases.length
        ? 'insufficient_coverage'
        : bounds.every(([a]) => a > 0)
          ? 'lower_luoto'
          : bounds.every(([, b]) => b < 0)
            ? 'lower_met'
            : 'unresolved'
    assert.equal(decision, expected.decision)
  }
}

async function replay() {
  const raw = await json('met-nordic.json.gz')
  const more = await json(extra + 'met-elements.json.gz')
  const published = await json(extra + 'results.json')
  const ledger = await csv(extra + 'pairs.csv.gz')
  const weekly = await csv(extra + 'weeks.csv')
  const predicted = await csv(
    'predictions.csv.gz',
    '083671a2f908ecc275b5a06ea6d65e3b409fd942520d6656686cbd09aa9ae2a7',
  )
  const truth = await csv(
    'station.csv.gz',
    '7bf462cc06983b6c4fa7eeb68216fc255c77f0b65ed8b97e8fddca614c822ae5',
  )
  const obs = new Map(truth.map((r) => [Date.parse(r.valid), r]))
  assert.ok(truth.every((r) => r.station === '100971'))
  assert.equal(ledger.length, 3 * 4032)
  assert.equal(weekly.length, 36)
  const fields = ['temp', 'wind', 'rain']
  const all = { temp: [], wind: [], rain: [] }
  for (let day = 0; day < 84; day++) {
    const t0 = first + day * DAY,
      date = new Date(t0).toISOString().slice(0, 10)
    const source = raw.forecasts[date]
    const added = more.cycles[date]
    const temp = []
    const created = Date.parse(source.metadata?.match(/history "Created (.+?)"/)?.[1] ?? '')
    const status = source.catalog ? 'missing_run' : created > t0 + 55 * 60000 ? 'late_run' : 'eligible'
    const filename =
      'metpparchive/' +
      date.replaceAll('-', '/') +
      '/met_forecast_1_0km_nordic_' +
      date.replaceAll('-', '') +
      'T00Z.nc'
    let grid = { temp, wind: [], rain: [] }
    if (source.catalog) {
      assert.equal(added, null)
      assert.ok(!source.catalog.includes(filename))
    } else {
      assert.ok(created >= t0)
      for (const [, h, val] of source.subset.matchAll(/^\[(\d+)\]\[1\], [^,]+, ([^\n]+)$/gm)) {
        if (+h === 0) continue
        const c = Number(val) - 273.15
        temp[+h - 1] = c >= -80 && c <= 55 ? c : NaN
      }
      assert.equal(temp.length, 48)
      grid = { temp, ...values(added, t0, filename, source.metadata) }
    }
    for (let i = 0; i < 48; i++) {
      const n = day * 48 + i,
        h = i + 1,
        t = t0 + h * HOUR
      const input = predicted[day * 120 + i]
      assert.equal(Date.parse(input.valid), t)
      for (const [j, key] of fields.entries()) {
        const row = ledger[j * 4032 + n]
        const luoto = valid(input['luoto_' + key])
        const met = grid[key][i] ?? NaN
        const measured = t + (key === 'rain' ? HOUR : 0)
        const observed = valid(obs.get(measured)?.[key === 'rain' ? 'previous_rain' : key])
        assert.equal(row.date, date)
        assert.equal(row.variable, key)
        assert.equal(row.status, status)
        assert.equal(+row.hour, h)
        assert.equal(+row.issue, day)
        assert.equal(+row.week, Math.floor(day / 7) + 1)
        assert.equal(Date.parse(row.cutoff), t0 + 55 * 60_000)
        assert.equal(Date.parse(row.run), t0 - 12 * HOUR)
        assert.equal(Date.parse(row.created), created)
        assert.equal(Date.parse(row.valid), t)
        assert.equal(Date.parse(row.measured), measured)
        let reason = status
        for (const [k, v] of Object.entries({ observed, luoto, met })) {
          same(v, row[k])
          if (reason === 'eligible' && (!Number.isFinite(v) || (key !== 'temp' && v < 0)))
            reason = 'missing_' + k
        }
        const gain = reason === 'eligible' ? Math.abs(met - observed) - Math.abs(luoto - observed) : NaN
        same(gain, row.gain)
        assert.equal(reason, row.reason)
        all[key].push({ day, h, t, n, luoto, met, observed, gain, reason })
      }
    }
  }
  for (const [j, key] of fields.entries()) {
    const rows = all[key],
      target = published[key]
    stats(rows, key, target.all, true)
    stats(
      rows.filter((x) => x.h <= 24),
      key,
      target.first,
    )
    stats(
      rows.filter((x) => x.h > 24),
      key,
      target.second,
    )
    stats(
      rows.filter((x) => fields.every((k) => all[k][x.n].reason === 'eligible')),
      key,
      target.shared,
    )
    for (let w = 0; w < 12; w++) {
      const line = weekly[j * 12 + w]
      assert.equal(line.variable, key)
      assert.equal(+line.week, w + 1)
      assert.equal(Date.parse(line.start), first + w * 7 * DAY)
      assert.equal(Date.parse(line.end), first + (w * 7 + 6) * DAY)
      const cases = rows.filter((v) => Math.floor(v.day / 7) === w && v.reason === 'eligible')
      assert.equal(+line.n, cases.length)
      for (const field of ['luoto', 'met', 'gain']) {
        const sum = cases.reduce(
          (a, x) => a + (field === 'gain' ? x.gain : Math.abs(x[field] - x.observed)),
          0,
        )
        same(sum / cases.length, line[field])
      }
    }
    console.log(key, target.all.n, 'matched hours,', target.all.decision)
  }
}
await points()
if (!process.argv.includes('--points-only')) await replay()
