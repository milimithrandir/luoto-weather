// Independent station and grid readers for the two geographical studies.
import assert from 'node:assert/strict'
import proj4 from 'proj4'
export const number = (v) => (v == null || v === '' ? NaN : Number(v))
export function close(value, expected, tolerance = 5.1e-8) {
  if (!Number.isFinite(value)) {
    assert.ok(expected === null || expected === '', 'Unexpected published value ' + expected)
  } else {
    assert.ok(
      Math.abs(value - number(expected)) <= tolerance,
      'Recomputed ' + value + ', published ' + expected,
    )
  }
}
export const hour = 3600000,
  day = 24 * hour
export const iso = (ms) => new Date(ms).toISOString().replace('.000Z', 'Z')
export const first = Date.UTC(2026, 3, 3)
export const dates = Array.from({ length: 54 }, (_, i) => iso(first + 5 * i * day).slice(0, 10))
const crs = '+proj=lcc +lat_0=63 +lon_0=15 +lat_1=63 +lat_2=63 +no_defs +R=6371000'
const project = ({ lat, lon }) => proj4('EPSG:4326', crs, [lon, lat])

export function thermometer(data, stations, onPosition) {
  const sites = Object.keys(stations)
  assert.deepEqual(Object.keys(data), sites)
  const lookup = new Map()
  for (const site of sites) {
    const station = stations[site]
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
        if (onPosition) onPosition(site, row, t)
        else {
          if (row.stationlat != null) close(row.stationlat, station.lat, 0.00005001)
          if (row.stationlon != null) close(row.stationlon, station.lon, 0.00005001)
        }
        const key = site + t
        assert.ok(!lookup.has(key))
        lookup.set(key, Number.isFinite(row.t2m) && row.t2m >= -70 && row.t2m <= 55 ? row.t2m : NaN)
      }
    }
  }
  return lookup
}

export function nordicCell(raw, base, pointLocation, path) {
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
  const requested = project(pointLocation)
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

export function nordic(raw, manifest, locations) {
  const sites = Object.keys(locations)
  assert.equal(sites.length, 7)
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
      const [x, y] = project(locations[site])
      const i = 1446 + Math.round((x - 548557.8) / 1000),
        j = 832 + Math.round((y + 272322) / 1000)
      assert.deepEqual([+entry.i, +entry.j], [i, j])
      assert.ok(raw.queries[site].endsWith(`air_temperature_2m[0:1:48][${j}:1:${j}][${i}:1:${i}]`))
      const cell = rec.grids && nordicCell(rec.grids[site], base, locations[site], path)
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

export function limits(items, days, selection, comparisons) {
  const repeats = 20000
  assert.equal(selection.length, (18 + 9) * repeats)
  assert.ok([15, 30].includes(days) && Number.isInteger(comparisons) && comparisons > 0)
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
  return [0.05 / (2 * comparisons), 1 - 0.05 / (2 * comparisons)].map((q) => {
    const f = q * (repeats - 1),
      lo = Math.floor(f)
    return means[lo] + (means[lo + 1] - means[lo]) * (f - lo)
  })
}
