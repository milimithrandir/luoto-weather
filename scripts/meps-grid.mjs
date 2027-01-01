// Read the archive independently with proj4 and the app’s actual FMI reader.
import assert from 'node:assert/strict'
import { XMLParser } from 'fast-xml-parser'
import proj4 from 'proj4'
import { archive } from './evidence.mjs'
import { parseFmi } from '../src/data/parsers.ts'

export const { raw, csv, seal } = archive('artifacts/evaluation/meps')
seal('fixed.sha256', '54c47568a0e66fad49c9f1d8d4b6b44c98338da34ba63e106dbcc518c36a8d57', undefined, '.')
export const hour = 3600000
export const day = 24 * hour
export const iso = (t) => new Date(t).toISOString().replace('.000Z', 'Z')
const project = proj4(
  'EPSG:4326',
  '+proj=lcc +lat_1=63.3 +lat_2=63.3 +lat_0=63.3 +lon_0=15 +R=6371000 +units=m +no_defs',
)
const service = 'https://thredds.met.no/thredds/'
const parsed = new XMLParser({ ignoreAttributes: false, removeNSPrefix: true })

export function close(actual, expected, eps = 1e-8) {
  if (actual == null || actual === '') return assert.ok(expected == null || expected === '')
  assert.ok(
    expected !== null &&
      expected !== '' &&
      Number.isFinite(actual) &&
      Math.abs(actual - Number(expected)) <= eps,
    `Expected ${expected}, got ${actual}`,
  )
}

function paths(run) {
  const t = iso(run),
    stamp = t.slice(0, 10).replaceAll('-', '') + 'T' + t.slice(11, 13) + 'Z'
  const prefix = 'meps25epsarchive/' + t.slice(0, 10).replaceAll('-', '/') + '/'
  const members = prefix + t.slice(11, 13) + '/member_00/'
  return { stamp, prefix, members, filename: prefix + 'meps_det_sfc_' + stamp + '.ncml' }
}

export function metadata(text, run) {
  for (const field of [
    'ensemble_member "00"',
    'processing_level "Operational"',
    'standard_parallel 63.3, 63.3',
    'longitude_of_central_meridian 15.0',
    'latitude_of_projection_origin 63.3',
    'earth_radius 6371000.0',
    'time_coverage_start "' + iso(run) + '"',
  ])
    assert.ok(text.includes(field), field)
  assert.match(text, /air_temperature_2m\s*\{[^}]*units "K"/)
  const time = Date.parse(text.match(/String date_created "([^"]+)"/)[1])
  assert.ok(time >= run)
  return time
}

export function readSquare(payload, point, run, first, fields, size) {
  const file = paths(run)
  const xy = project.forward([point.lon, point.lat])
  const i = Math.floor((xy[0] + 1060084.06) / 2500)
  const j = Math.floor((xy[1] + 1332517.9) / 2500)
  const lo = (first - run) / hour,
    hi = lo + size - 1
  const span = `[${lo}:1:${hi}]`,
    box = `[${j}:1:${j + 1}][${i}:1:${i + 1}]`
  const query = [
    'forecast_reference_time',
    `time${span}`,
    `latitude${box}`,
    `longitude${box}`,
    ...fields.map(([name]) => `${name}${span}[0:1:0]${box}`),
  ].join(',')
  assert.equal(decodeURIComponent(payload.url), service + 'dodsC/' + file.filename + '.ascii?' + query)
  if (payload.grid == null) return null
  const text = payload.grid.replaceAll('\r', '')
  assert.ok(text.includes('} ' + file.filename + ';'))
  assert.equal(Number(text.match(/^forecast_reference_time, (.*)$/m)[1]) * 1000, run)
  function rows(key, dim, n) {
    const parts = text.split('\n' + key + dim + '\n')
    assert.equal(parts.length, 2, key)
    const lines = parts[1].split('\n\n')[0].trim().split('\n')
    assert.equal(lines.length, n, key)
    return lines.map((v, k) => {
      const [a, ...b] = v.split(',')
      assert.equal(a, n === 2 ? `[${k}]` : `[${Math.floor(k / 2)}][0][${k % 2}]`)
      assert.equal(b.length, 2)
      return b.map(Number)
    })
  }
  function linear(name, len) {
    const parts = text.split('\n' + name + '[' + len + ']\n')
    assert.equal(parts.length, 2, name)
    const nums = parts[1].split('\n')[0].split(',').map(Number)
    assert.ok(nums.length === len && nums.every(Number.isFinite))
    return nums
  }
  const x = linear('latitude.x', 2),
    y = linear('latitude.y', 2)
  for (const name of ['longitude', ...fields.map(([name]) => name)]) {
    assert.deepEqual(linear(name + '.x', 2), x)
    assert.deepEqual(linear(name + '.y', 2), y)
  }
  const times = Array.from({ length: size }, (_, h) => (first + h * hour) / 1000)
  assert.deepEqual(linear('time', size), times)
  const data = {}
  for (const [name, level, height] of fields) {
    assert.deepEqual(linear(name + '.time', size), times)
    assert.deepEqual(linear(name + '.height' + level, 1), [height])
    data[name] = rows(name + '.' + name, '[' + size + '][1][2][2]', 2 * size)
  }
  const lat = rows('latitude.latitude', '[2][2]', 2)
  const lon = rows('longitude.longitude', '[2][2]', 2)
  for (const b of [0, 1]) {
    close(x[b], (i + b) * 2500 - 1060084.06, 0.5)
    close(y[b], (j + b) * 2500 - 1332517.9, 0.5)
    for (const a of [0, 1]) {
      const [u, v] = project.forward([lon[b][a], lat[b][a]])
      close(x[a], u, 1)
      close(y[b], v, 1)
    }
  }
  const fx = (xy[0] - x[0]) / (x[1] - x[0]),
    fy = (xy[1] - y[0]) / (y[1] - y[0])
  assert.ok([fx, fy].every((v) => v >= 0 && v <= 1))
  const weights = [(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy]
  return { data, weights, closest: Number(fx > 0.5) + 2 * Number(fy > 0.5), times }
}

export function forPoint(payload, point, run, first) {
  const square = readSquare(payload, point, run, first, [['air_temperature_2m', 1, 2]], 48)
  if (!square) return null
  const {
    weights,
    times,
    data: { air_temperature_2m: temps },
  } = square
  return times.map((_, h) => {
    const cells = [...temps[2 * h], ...temps[2 * h + 1]].map((v) => v - 273.15)
    const usable = (t) => Number.isFinite(t) && t >= -80 && t <= 55
    const closest = cells[square.closest]
    const bilinear = cells.every(usable) ? cells.reduce((v, t, k) => v + weights[k] * t, 0) : null
    return { bilinear, nearest: usable(closest) ? closest : null }
  })
}

function dates(xml) {
  const result = new Map()
  function add(tree) {
    if (!tree) return
    if (Array.isArray(tree)) return tree.forEach(add)
    const name = tree['@_urlPath']
    if (name) {
      for (const stamp of [tree.date].flat()) {
        if (stamp?.['@_type'] === 'modified') {
          assert.ok(!result.has(name))
          const v = Date.parse(stamp['#text'])
          assert.ok(Number.isFinite(v))
          result.set(name, v)
        }
      }
    }
    add(tree.dataset)
  }
  if (xml) {
    const { catalog } = parsed.parse(xml)
    assert.ok(catalog)
    add(catalog.dataset)
  }
  return result
}
export function cycleClocks(d, entry, required) {
  assert.ok([48, 49].includes(required))
  const cutoff = d + 55 * 60000,
    run = d - 3 * hour
  const { prefix, filename, stamp, members } = paths(run)
  assert.equal(entry.run, iso(run))
  assert.deepEqual(entry.urls, {
    catalog: service + 'catalog/' + prefix + 'catalog.xml',
    members: service + 'catalog/' + members + 'catalog.xml',
    header: service + 'dodsC/' + filename + '.das',
  })
  const index = dates(entry.catalog),
    files = dates(entry.members)
  const aggregate = index.get(filename)
  const header = entry.header ? metadata(entry.header, run) : null
  const steps = Array.from({ length: required }, (_, i) =>
    files.get(members + 'meps_sfc_' + String(i + 4).padStart(2, '0') + '_' + stamp + '.nc'),
  ).filter(Number.isFinite)
  const checks = [...steps, aggregate, header]
  const status =
    aggregate == null
      ? 'missing_cycle'
      : steps.length !== required
        ? 'missing_step'
        : header == null
          ? 'missing_header'
          : Math.min(...checks) < run
            ? 'before_run'
            : Math.max(...checks) > cutoff
              ? 'late'
              : 'eligible'
  const ts = (v) => (v == null ? '' : iso(v))
  return {
    date: iso(d).slice(0, 10),
    cutoff: iso(cutoff),
    run: iso(run),
    catalog_time: ts(aggregate),
    created: ts(header),
    files: String(steps.length),
    last_modified: steps.length ? ts(Math.max(...steps)) : '',
    status,
  }
}
export function identify(d, entry, locations) {
  const clocks = cycleClocks(d, entry, 48)
  assert.deepEqual(Object.keys(entry.points), clocks.status === 'eligible' ? locations : [])
  return {
    ...clocks,
    points_expected: String(locations.length),
    points_present: String(Object.values(entry.points).filter((p) => p.grid).length),
  }
}

export function checkPoints(site) {
  const source = JSON.parse(raw('point.json.gz')),
    table = csv('point.csv').filter((r) => !site || r.site === site)
  let n = 0
  const first = Date.UTC(2027, 0, 1, 1)
  assert.equal(table.length, site ? 48 : 432)
  assert.equal(Object.keys(source.places).length, 9)
  for (const [key, record] of Object.entries(source.places)) {
    if (site && key !== site) continue
    const fmi = parseFmi(record.xml)
    const run = first - (key === 'helsinki' ? 1 : 4) * hour
    const received = Date.parse(record.xml.match(/\btimeStamp="([^"]+)"/)[1])
    const [lat, lon] = record.xml.split('<gmlcov:positions>')[1].trim().split(/\s+/).slice(0, 2).map(Number)
    const provided = Date.parse(
      record.xml.match(/analysis-time[^>]*>[\s\S]*?<gml:timePosition>([^<]+)<\/gml:timePosition>/)[1],
    )
    assert.equal(provided, run)
    assert.ok(metadata(source.metadata[iso(run)], run) <= received)
    const subset = forPoint(record, { lat, lon }, run, first)
    for (const [h, point] of subset.entries()) {
      const row = table[n++],
        t = first + h * hour
      assert.equal(row.site, key)
      assert.equal(row.run, iso(run))
      assert.equal(row.fmi_served, iso(received))
      assert.equal(row.fmi_result, iso(fmi.issued))
      assert.equal(row.valid, iso(t))
      assert.equal(Number(row.lat), lat)
      assert.equal(Number(row.lon), lon)
      assert.equal(fmi.table[t].temp, Number(row.fmi))
      close(point.bilinear, row.bilinear)
      close(point.nearest, row.nearest)
    }
  }
  assert.equal(n, table.length)
  return n
}
