// Independent of the Python scorer. Start from full-precision frozen predictions,
// original FMI point readings and MET Norway's operational grid responses.
// Rebuild each match and every reported comparison, including losses and gaps.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import proj4 from 'proj4'

const directory = 'artifacts/evaluation/stations/'
async function bytes(name, hash) {
  const b = await readFile(directory + name)
  const data = name.endsWith('.gz') ? gunzipSync(b) : b
  if (hash) assert.equal(createHash('sha256').update(data).digest('hex'), hash, name)
  return data
}
const json = async (name) => JSON.parse(await bytes(name))
async function csv(name) {
  const [header, ...lines] = (await bytes(name)).toString().trimEnd().split(/\r?\n/)
  const fields = header.split(',')
  assert.equal(new Set(fields).size, fields.length)
  return lines.map((line) => {
    const values = line.split(',')
    assert.ok(!line.includes('"') && fields.length === values.length)
    return Object.fromEntries(fields.map((k, i) => [k, values[i]]))
  })
}
const number = (v) => (v == null || v === '' ? NaN : Number(v))
function close(value, expected, tolerance = 5.1e-8) {
  if (!Number.isFinite(value)) {
    assert.ok(expected === null || expected === '', 'Unexpected published value ' + expected)
  } else {
    assert.ok(
      Math.abs(value - number(expected)) <= tolerance,
      'Recomputed ' + value + ', published ' + expected,
    )
  }
}
const hour = 3600000,
  day = 24 * hour
const iso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z')
const first = Date.UTC(2026, 3, 3)
const dates = Array.from({ length: 54 }, (_, i) => iso(first + 5 * i * day).slice(0, 10))
const sample = await json('sample.json')
const sites = ['turku', 'tampere', 'oulu', 'kuopio', 'vaasa', 'rovaniemi', 'kilpisjarvi']
assert.deepEqual(Object.keys(sample.sites), sites)
assert.deepEqual(
  sites.map((s) => sample.sites[s].id),
  [100949, 101311, 108040, 101586, 101485, 101928, 102016],
)
const selection = await bytes(
  'draws.bin.gz',
  'a242ef6d85e51c7d6fb1072a5be4017f2646dd968d55a4055bad4b6d0f016bc7',
)
const repeats = 20_000
assert.equal(selection.length, (18 + 9) * repeats)
const crs = '+proj=lcc +lat_0=63 +lon_0=15 +lat_1=63 +lat_2=63 +no_defs +R=6371000'
const project = ({ lat, lon }) => proj4('EPSG:4326', crs, [lon, lat])

function thermometer(data) {
  assert.deepEqual(Object.keys(data), sites)
  const lookup = new Map()
  for (const site of sites) {
    const station = sample.sites[site]
    assert.equal(data[site].length, 9)
    for (const [i, record] of data[site].entries()) {
      const start = Date.UTC(2026, 3 + i, i === 0 ? 3 : 1)
      const end = i === 8 ? Date.UTC(2026, 11, 29, 23) : Date.UTC(2026, 4 + i, 0, 23)
      const spec = record.params
      assert.equal(record.site, site)
      assert.equal(spec.fmisid, station.id)
      assert.equal(spec.timestep, 60)
      assert.equal(spec.tz, 'UTC')
      assert.equal(spec.starttime, iso(start))
      assert.equal(spec.endtime, iso(end))
      for (const row of record.rows) {
        assert.equal(row.fmisid, station.id)
        assert.match(row.utctime, /^2026\d{4}T\d\d0000$/)
        const t = Date.parse(row.utctime.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)0000$/, '$1-$2-$3T$4:00:00Z'))
        assert.ok(t >= start && t <= end)
        if (row.stationlat != null) close(row.stationlat, station.lat, 0.00005001)
        if (row.stationlon != null) close(row.stationlon, station.lon, 0.00005001)
        const key = site + t
        assert.ok(!lookup.has(key))
        lookup.set(key, Number.isFinite(row.t2m) && row.t2m >= -70 && row.t2m <= 55 ? row.t2m : NaN)
      }
    }
  }
  return lookup
}

function grid(raw, base, site, path) {
  const src = raw.replaceAll('\r\n', '\n')
  assert.ok(src.includes('} ' + path + ';'))
  assert.equal(Number(src.match(/^forecast_reference_time, (.+)$/m)[1]) * 1000, base)
  const after = (field) => src.split('\n' + field + '\n')[1].split('\n\n')[0]
  const axis = Array.from({ length: 49 }, (_, i) => (base + i * hour) / 1000)
  for (const name of ['time', 'air_temperature_2m.time']) {
    assert.deepEqual(
      after(name + '[49]')
        .split(',')
        .map(Number),
      axis,
    )
  }
  const point = (name) => Number(after(name + '.' + name + '[1][1]').split(', ')[1])
  const meta = { lat: point('latitude'), lon: point('longitude'), height: point('altitude') }
  assert.ok(meta.height >= -50 && meta.height <= 1700)
  const centre = project(meta)
  const requested = project(sample.sites[site])
  const coords = ['x', 'y'].map((dim, i) => {
    const value = Number(after('latitude.' + dim + '[1]'))
    for (const k of ['longitude', 'altitude', 'air_temperature_2m'])
      assert.equal(Number(after(k + '.' + dim + '[1]')), value)
    close(value, centre[i], 2)
    close(value, requested[i], 500)
    return value
  })
  const values = after('air_temperature_2m.air_temperature_2m[49][1][1]').split('\n')
  assert.equal(values.length, 49)
  const celsius = values.map((entry, i) => {
    const [label, kelvin] = entry.split(', ')
    assert.equal(label, '[' + i + '][0]')
    const t = Number(kelvin) - 273.15
    return t >= -80 && t <= 55 ? t : NaN
  })
  return { meta, coords, celsius }
}

function nordic(raw, manifest) {
  assert.equal(raw.base, 'https://thredds.met.no/thredds/')
  assert.deepEqual(Object.keys(raw.cycles), dates)
  assert.equal(manifest.length, 54 * 7)
  const lookup = new Map()
  for (const [index, date] of dates.entries()) {
    const rec = raw.cycles[date]
    const path =
      'metpparchive/' +
      date.replaceAll('-', '/') +
      '/met_forecast_1_0km_nordic_' +
      date.replaceAll('-', '') +
      'T00Z.nc'
    const base = Date.parse(date)
    let created,
      status = 'missing'
    if (rec.catalog) {
      assert.ok(rec.catalog.includes('met_forecast_') && !rec.catalog.includes(path))
    } else {
      assert.match(rec.metadata, /String source "meps"/)
      assert.match(rec.metadata, /String grid_mapping_name "lambert_conformal_conic"/)
      assert.match(rec.metadata, /air_temperature_2m\s*\{[^}]*units "K"/)
      created = Date.parse(rec.metadata.match(/String history "Created ([0-9T:Z-]+)"/)[1])
      assert.ok(created >= base)
      status = created <= base + 55 * 60_000 ? 'eligible' : 'late'
      assert.deepEqual(Object.keys(rec.grids), sites)
    }
    for (const [k, site] of sites.entries()) {
      const entry = manifest[index * 7 + k]
      assert.deepEqual([entry.date, entry.site, entry.status, entry.source], [date, site, status, path])
      if (created) assert.equal(Date.parse(entry.created), created)
      else assert.equal(entry.created, '')
      const [x, y] = project(sample.sites[site])
      const i = 1446 + Math.round((x - 548557.8) / 1000),
        j = 832 + Math.round((y + 272322) / 1000)
      assert.deepEqual([+entry.i, +entry.j], [i, j])
      assert.ok(raw.queries[site].endsWith(`air_temperature_2m[0:1:48][${j}:1:${j}][${i}:1:${i}]`))
      const cell = rec.grids && grid(rec.grids[site], base, site, path)
      if (cell) {
        close(cell.coords[0], 548557.8 + (i - 1446) * 1000, 0.3)
        close(cell.coords[1], -272322 + (j - 832) * 1000, 0.3)
      }
      for (const field of ['lat', 'lon', 'height']) close(cell?.meta[field], entry[field])
      lookup.set(date + site, { status, temp: status === 'eligible' ? cell.celsius : [] })
    }
  }
  return lookup
}

const models = [
  'ifs',
  'aifs',
  'icon',
  'gfs',
  'ukmo',
  'gem',
  'jma',
  'arpege',
  'nordic',
  'dmi',
  'knmi',
  'aigfs',
  'aicon',
  'ifsmean',
  'aifsmean',
]
const fields = ['candidate', 'general', 'mean', ...models]
const studies = ['met', 'general', 'mean', ...models]
async function matches() {
  const sources = nordic(await json('met.json.gz'), await csv('met-manifest.csv'))
  const observations = thermometer(await json('observations.json.gz'))
  const input = await csv('forecasts.csv.gz'),
    audit = await csv('pairs.csv.gz')
  assert.equal(input.length, 45360)
  assert.equal(audit.length, input.length)
  const seen = new Set()
  return input.map((v, id) => {
    const site = sites[Math.floor(id / 120) % 7]
    const issue = Math.floor(id / (7 * 120))
    const h = (id % 120) + 1
    const base = first + 5 * day * issue,
      valid = base + h * hour
    const key = site + valid
    assert.ok(!seen.has(key))
    seen.add(key)
    const row = audit[id]
    for (const [name, value] of Object.entries({
      site,
      date: dates[issue],
      station: sample.sites[site].id,
      hour: h,
      valid: iso(valid),
      cutoff: iso(base + 55 * 60_000),
    })) {
      assert.equal(v[name], String(value))
      assert.equal(row[name], String(value))
    }
    assert.equal(+row.issue, issue)
    assert.ok(['0', '1'].includes(v.fitted))
    assert.equal(row.fitted, v.fitted)
    const all = Object.fromEntries(fields.map((k) => [k, number(v[k])]))
    const available = models.map((k) => all[k]).filter(Number.isFinite)
    close(available.reduce((a, b) => a + b, 0) / available.length, v.mean, 1e-10)
    if (+v.fitted) assert.ok(Number.isFinite(all.candidate))
    else assert.equal(v.candidate, v.general)
    const remote = sources.get(v.date + site)
    assert.equal(row.met_status, h <= 48 ? remote.status : 'beyond_48')
    const data = { ...all, observed: observations.get(key) ?? NaN, met: remote.temp[h] ?? NaN }
    for (const k in data) close(data[k], row[k], 1e-9)
    return { site, issue, h, fitted: +v.fitted, ...data }
  })
}
function reason(r, k) {
  if (!Number.isFinite(r.candidate)) return 'missing_candidate'
  if (!Number.isFinite(r[k])) return 'missing_reference'
  if (!Number.isFinite(r.observed)) return 'missing_observation'
  return 'included'
}
function compare(rows, k, expected) {
  const reasons = { included: 0, missing_candidate: 0, missing_reference: 0, missing_observation: 0 }
  const deltas = []
  let fit = 0,
    wins = 0,
    losses = 0
  let sumA = 0,
    sumB = 0,
    sumC = 0,
    biasA = 0,
    biasB = 0,
    sqA = 0,
    sqB = 0,
    maxA = 0,
    maxB = 0
  for (const r of rows) {
    const why = reason(r, k)
    reasons[why]++
    if (why !== 'included') continue
    fit += r.fitted
    const a = r.candidate - r.observed,
      b = r[k] - r.observed
    const x = Math.abs(a),
      y = Math.abs(b)
    sumA += x
    sumB += y
    sumC += Math.abs(r.general - r.observed)
    biasA += a
    biasB += b
    sqA += a * a
    sqB += b * b
    maxA = Math.max(maxA, x)
    maxB = Math.max(maxB, y)
    wins += Number(x < y)
    losses += Number(x > y)
    deltas.push([r.issue, y - x])
  }
  const n = reasons.included
  const metrics = {
    possible: rows.length,
    n,
    fallback: n - fit,
    candidate_mae: sumA / n,
    reference_mae: sumB / n,
    general_mae: sumC / n,
    gain: (sumB - sumA) / n,
    candidate_bias: biasA / n,
    reference_bias: biasB / n,
    candidate_rmse: Math.sqrt(sqA / n),
    reference_rmse: Math.sqrt(sqB / n),
    candidate_worst: n ? maxA : NaN,
    reference_worst: n ? maxB : NaN,
    closer: wins,
    farther: losses,
    ties: n - wins - losses,
  }
  for (const name in metrics) close(metrics[name], expected[name], 5.1e-9)
  return { metrics, reasons, deltas }
}
function limits(items, days) {
  const blocks = 270 / days
  const counts = new Uint32Array(blocks)
  const totals = new Float64Array(blocks)
  for (const [issue, delta] of items) {
    const index = Math.floor((5 * issue) / days)
    counts[index]++
    totals[index] += delta
  }
  const means = new Float64Array(repeats)
  let pos = days === 15 ? 0 : repeats * 18
  for (let r = 0; r < repeats; r++) {
    let n = 0,
      value = 0
    for (let i = 0; i < blocks; i++) {
      const block = selection[pos++]
      assert.ok(block < blocks)
      n += counts[block]
      value += totals[block]
    }
    if (!n) return [NaN, NaN]
    means[r] = value / n
  }
  means.sort()
  return [0.05 / 6, 1 - 0.05 / 6].map((q) => {
    const f = q * (repeats - 1),
      lo = Math.floor(f)
    return means[lo] + (means[lo + 1] - means[lo]) * (f - lo)
  })
}
function primary(rows, report) {
  assert.equal(report.issues, 54)
  assert.equal(report.sites, 7)
  assert.equal(report.possible, 45360)
  assert.equal(report.resamples, repeats)
  close(1 - 0.05 / 3, report.level, 1e-12)
  assert.deepEqual(Object.keys(report.formal), ['met', 'ifs', 'general'])
  let eligible = false
  for (const [k, d] of Object.entries(report.formal)) {
    const last = k === 'met' ? 48 : 120
    assert.equal(d.hours, last)
    const within = rows.filter((v) => v.h <= last)
    const { metrics, reasons, deltas } = compare(within, k, d.pooled)
    assert.deepEqual(reasons, d.reasons)
    assert.deepEqual(Object.keys(d.sites), sites)
    const bySite = sites.map(
      (site) =>
        compare(
          within.filter((v) => v.site === site),
          k,
          d.sites[site],
        ).metrics,
    )
    const bands = [15, 30].map((days) => {
      const result = limits(deltas, days)
      result.forEach((v, i) => close(v, d['interval' + days][i], 5.1e-9))
      return result
    })
    const sufficient = metrics.n >= 0.9 * metrics.possible && bySite.every((v) => v.n >= 0.75 * v.possible)
    const outcome = !sufficient
      ? 'insufficient_coverage'
      : bands.every(([a]) => a > 0)
        ? 'lower_candidate'
        : bands.every(([, b]) => b < 0)
          ? 'lower_reference'
          : 'inconclusive'
    assert.equal(outcome, d.decision)
    if (k === 'general')
      eligible =
        outcome === 'lower_candidate' &&
        metrics.reference_mae > 0 &&
        metrics.candidate_mae <= metrics.reference_mae * 0.98 &&
        bySite.every((v) => v.candidate_mae <= v.reference_mae * 1.05)
    console.log(k, metrics.n, 'matched,', outcome)
  }
  assert.equal(report.adopt_station_estimates, eligible)
}
function descriptive(rows, table) {
  const index = new Map(table.map((r) => [[r.reference, r.window, r.site].join('/'), r]))
  assert.equal(index.size, table.length)
  let verified = 0
  for (const ref of studies) {
    const last = ref === 'met' ? 48 : 120
    const windows = [
      ['all', 1, last],
      ...Array.from({ length: last / 24 }, (_, i) => ['day_' + (i + 1), 1 + i * 24, (i + 1) * 24]),
      ['last_hour', last, last],
    ]
    for (const [label, lo, hi] of windows) {
      const matching = rows.filter((r) => r.h >= lo && r.h <= hi)
      for (const site of ['all', ...sites]) {
        const key = [ref, label, site].join('/')
        const v = index.get(key)
        assert.ok(v, key)
        assert.equal(+v.first, lo)
        assert.equal(+v.last, hi)
        compare(site === 'all' ? matching : matching.filter((r) => r.site === site), ref, v)
        index.delete(key)
        verified++
      }
    }
  }
  assert.equal(index.size, 0)
  assert.equal(verified, 984)
  console.log('Checked', rows.length, 'station-hours and', verified, 'comparisons against original data.')
}
const rows = await matches()
primary(rows, await json('results.json'))
descriptive(rows, await csv('all-references.csv'))
