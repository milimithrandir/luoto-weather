// Read the original 1 km point subsets independently of the Python code.
import assert from 'node:assert/strict'
import proj4 from 'proj4'
import { archive } from './evidence.mjs'
import { date0, count, close, compare, number } from './weather-audit.mjs'
import { HOUR, DAY, MIN, iso } from '../src/core/time.ts'
import { HELSINKI } from '../src/core/types.ts'
import { clean, isNum } from '../src/core/math.ts'

const { raw, csv, seal } = archive('artifacts/evaluation/local-baseline')
const projection = proj4(
  'EPSG:4326',
  '+proj=lcc +lat_1=63 +lat_2=63 +lat_0=63 +lon_0=15 +R=6371000 +units=m +no_defs',
)
const centre = projection.forward([HELSINKI.lon, HELSINKI.lat])
const dimensions = ['latitude', 'longitude', 'altitude']
const fields = {
  temp: ['air_temperature_2m', 'K', -80, 55],
  wind: ['wind_speed_10m', 'm/s', 0, 90],
  dir: ['wind_direction_10m', 'degree', 0, 360],
  rh: ['relative_humidity_2m', '1', 0, 100],
  rain: ['precipitation_amount', 'kg/m^2', 0, 1e10],
}

export function readPoint(day, item) {
  const date = iso(day).slice(0, 10)
  const path =
    'metpparchive/' +
    date.replaceAll('-', '/') +
    '/met_forecast_1_0km_nordic_' +
    date.replaceAll('-', '') +
    'T00Z.nc'
  const result = {
    date,
    status: 'eligible',
    created: '',
    x_index: null,
    y_index: null,
    latitude: null,
    longitude: null,
    height: null,
    complete: 0,
    winds: 0,
    amounts: 0,
  }
  const values = Array.from({ length: 48 }, () => ({}))
  const { metadata: header, catalog } = item
  if (catalog) {
    assert.ok(!header && !catalog.includes(path) && catalog.includes('met_forecast_'))
    result.status = 'missing_run'
  } else {
    assert.ok(header.includes('String source "meps"'))
    assert.ok(header.includes('String grid_mapping_name "lambert_conformal_conic"'))
    const stamp = header.match(/String history "Created ([0-9T:Z-]+)"/)?.[1]
    if (!stamp) result.status = 'no_timestamp'
    else {
      const t = Date.parse(stamp)
      assert.ok(isNum(t))
      result.created = iso(t).slice(0, 19) + '+00:00'
      if (t < day || t > day + 55 * MIN) result.status = 'late_or_invalid'
    }
  }
  if (result.status !== 'eligible') {
    assert.equal(item.subset, undefined)
    return { result, values }
  }
  for (const key of [
    'standard_parallel 63.0, 63.0',
    'longitude_of_central_meridian 15.0',
    'latitude_of_projection_origin 63.0',
    'earth_radius 6371000.0',
  ])
    assert.ok(header.includes(key), key)
  const section = (name) => header.match(new RegExp('^\\s*' + name + '\\s*\\{([^}]*)\\}', 'm'))?.[1]
  for (const name of ['time', 'forecast_reference_time'])
    assert.ok(section(name).includes('units "seconds since 1970-01-01 00:00:00 +00:00"'))
  const [ix, iy] = item.index
  assert.ok(Number.isInteger(ix) && Number.isInteger(iy) && ix >= 0 && iy >= 0)
  if (day >= date0) assert.deepEqual(item.index, [1446, 832])
  const box = `[${iy}:1:${iy}][${ix}:1:${ix}]`
  const query = ['forecast_reference_time', 'time[0:1:49]', ...dimensions.map((k) => k + box)]
  const s = item.subset.replaceAll('\r', '')
  assert.ok(s.includes('} ' + path + ';'))
  assert.equal(Number(s.match(/^forecast_reference_time, (.+)$/m)[1]) * 1000, day)
  function lines(name, n) {
    const parts = s.split('\n' + name + '\n')
    assert.equal(parts.length, 2, name)
    const rows = parts[1].split('\n\n')[0].trim().split('\n')
    assert.equal(rows.length, n, name)
    return rows
  }
  function vector(k, n) {
    const row = lines(k + '[' + n + ']', 1)[0]
      .split(',')
      .map(Number)
    assert.ok(row.length === n && row.every(isNum))
    return row
  }
  const times = Array.from({ length: 50 }, (_, i) => (day + i * HOUR) / 1000)
  assert.deepEqual(vector('time', 50), times)
  const x = vector('latitude.x', 1)[0],
    y = vector('latitude.y', 1)[0]
  function geometry(k) {
    assert.equal(vector(k + '.x', 1)[0], x)
    assert.equal(vector(k + '.y', 1)[0], y)
  }
  const [lat, lon, height] = dimensions.map((k) => {
    geometry(k)
    const v = lines(k + '.' + k + '[1][1]', 1)[0].split(', ')
    assert.equal(v[0], '[0]')
    return Number(v[1])
  })
  const position = projection.forward([lon, lat])
  close(x, position[0], 2)
  close(y, position[1], 2)
  close(x, centre[0], 500)
  close(y, centre[1], 500)
  if (day >= date0) {
    close(x, 548557.8, 0.2)
    close(y, -272322, 0.2)
  }
  assert.ok(height > -50 && height < 250)
  Object.assign(result, { x_index: ix, y_index: iy, latitude: lat, longitude: lon, height })
  for (const [key, [name, unit, low, high]] of Object.entries(fields)) {
    const meta = section(name)
    if (!meta) {
      assert.notEqual(key, 'temp')
      continue
    }
    assert.ok(meta.includes('units "' + unit + '"'), name)
    if (key === 'dir') assert.ok(meta.includes('standard_name "wind_from_direction"'))
    query.push(name + '[0:1:49]' + box)
    geometry(name)
    assert.deepEqual(vector(name + '.time', 50), times)
    const cells = lines(name + '.' + name + '[50][1][1]', 50)
    cells.forEach((v, i) => {
      const parts = v.split(', ')
      assert.equal(parts.length, 2)
      assert.equal(parts[0], '[' + i + '][0]')
      const z = Number(parts[1])
      const target = i - (key === 'rain' ? 2 : 1)
      if (target >= 0 && target < 48) {
        const adjusted = key === 'temp' ? z - 273.15 : key === 'rh' ? 100 * z : z
        values[target][key] = adjusted < 1e10 ? clean(adjusted, low, high) : undefined
      }
    })
  }
  assert.equal(item.query, query.join(','))
  result.complete = values.filter((r) => [r.temp, r.wind, r.dir, r.rh].every(isNum)).length
  result.winds = values.filter((r) => isNum(r.wind)).length
  result.amounts = values.filter((r) => isNum(r.rain)).length
  return { result, values }
}

export function points(kind) {
  assert.ok(['history', 'weather'].includes(kind))
  seal('fixed.sha256', '20caccf5848e2d5832206ff3484ff1ae2ba8ec8c5257cb3b5b2df96bab42281a', undefined, '.')
  const book = JSON.parse(raw(kind + '.json.gz'))
  assert.equal(book.base, 'https://thredds.met.no/thredds/')
  assert.equal(book.provider, 'MET Norway')
  const dates = Object.keys(book.forecasts)
  const receipts = csv(kind + '.csv')
  assert.equal(dates.length, kind === 'weather' ? count : 825)
  assert.equal(dates.length, receipts.length)
  const origin = kind === 'weather' ? date0 : date0 - dates.length * DAY
  const archiveRows = dates.map((d, i) => {
    const at = origin + i * DAY
    assert.equal(d, iso(at).slice(0, 10))
    const entry = readPoint(at, book.forecasts[d])
    compare(entry.result, receipts[i])
    return entry
  })
  if (kind === 'weather') {
    const prior = archive('artifacts/evaluation/archives/elements').csv('pairs.csv.gz')
    assert.equal(prior.length, 84 * 48 * 3)
    const seen = new Set()
    for (const r of prior) {
      const day = Date.parse(r.date + 'T00:00:00Z')
      const i = (day - origin) / DAY
      assert.ok(day >= Date.UTC(2026, 9, 1) && day <= Date.UTC(2026, 11, 23))
      assert.ok(['temp', 'wind', 'rain'].includes(r.variable) && +r.hour >= 1 && +r.hour <= 48)
      seen.add([r.date, r.hour, r.variable].join(' '))
      assert.equal(archiveRows[i].result.status, r.status)
      close(archiveRows[i].values[r.hour - 1][r.variable], number(r.met), 1e-8)
    }
    assert.equal(seen.size, prior.length)
  }
  return archiveRows
}
