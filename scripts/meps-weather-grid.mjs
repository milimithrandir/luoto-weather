// Check the same MEPS clocks and 2.5 km Lambert square as the temperature
// comparison. Wind and precipitation require one extra source file.
import assert from 'node:assert/strict'
import { HELSINKI } from '../src/core/types.ts'
import { clean, isNum } from '../src/core/math.ts'
import { parseFmi } from '../src/data/parsers.ts'
import { archive } from './evidence.mjs'
import { cycleClocks, raw, readSquare, metadata, hour, day, iso } from './meps-grid.mjs'
import { compare, count, date0 } from './weather-audit.mjs'

const wind = 'wind_speed',
  rain = 'precipitation_amount_acc',
  x = 'x_wind_10m',
  y = 'y_wind_10m'
const fields = [
  [wind, 6, 10],
  [rain, 0, 0],
  [x, 6, 10],
  [y, 6, 10],
]
export const reader = archive('artifacts/evaluation/meps-weather')
reader.seal(
  'extraction.sha256',
  '6cc4551f286bc7eb54aebdc7d36ae528c3384c590699f543207ca190b11e3edb',
  undefined,
  '.',
)
reader.seal(
  'fixed.sha256',
  '988c99775bc7234b44f92edfb85c1a813d4e19d779e1575f84de708fe33cb27a',
  undefined,
  '.',
)

export function checkUnits(header, run) {
  const created = metadata(header, run)
  assert.ok(header.includes('String grid_mapping_name "lambert_conformal_conic"'))
  assert.ok(header.includes('String units "seconds since 1970-01-01 00:00:00 +00:00"'))
  for (const [name, standard] of [
    [wind, wind],
    [rain, 'precipitation_amount'],
    [x, 'x_wind'],
    [y, 'y_wind'],
  ]) {
    const section = header.match(new RegExp('^\\s*' + name + '\\s*\\{([^}]*)\\}', 'm'))?.[1]
    assert.ok(section?.includes('String standard_name "' + standard + '"'), name)
    assert.ok(section.includes('String units "' + (name === rain ? 'kg/m^2' : 'm/s') + '"'))
    if (name === rain) assert.ok(section.includes('long_name "Accumulated total precipitation"'))
  }
  return created
}

export function weatherSquare(point, run, first) {
  const { data, weights, closest } = readSquare(point, HELSINKI, run, first, fields, 49)
  let negative = 0
  const cells = (k, i) => [...data[k][2 * i], ...data[k][2 * i + 1]]
  const blend = (v) => (v.every(isNum) ? v.reduce((sum, z, i) => sum + z * weights[i], 0) : undefined)
  const accumulation = (z) => isNum(z) && z >= 0 && z < 1e10
  const values = Array.from({ length: 48 }, (_, h) => {
    const speeds = cells(wind, h).map((v) => clean(v, 0, 100))
    const after = cells(rain, h + 1)
    const amounts = cells(rain, h).map((v, i) => {
      if (!accumulation(v) || !accumulation(after[i])) return
      if (after[i] >= v) return after[i] - v
      negative++
    })
    const u = cells(x, h),
      v = cells(y, h)
    const valid = u.every((q, i) => Math.hypot(q, v[i]) <= 100)
    return {
      wind: blend(speeds),
      rain: blend(amounts),
      nearest_wind: speeds[closest],
      nearest_rain: amounts[closest],
      vector_wind: valid ? Math.hypot(blend(u), blend(v)) : undefined,
    }
  })
  return { values, negative }
}

export function alignment() {
  const source = JSON.parse(raw('point.json.gz'))
  const xml = source.places.helsinki.xml
  const run = Date.UTC(2027, 0, 1)
  const { issued, table } = parseFmi(xml)
  const { values, negative } = weatherSquare(JSON.parse(reader.raw('point.json.gz')), run, run + hour)
  const [lat, lon] = xml.split('<gmlcov:positions>')[1].trim().split(/\s+/).slice(0, 2).map(Number)
  assert.equal(lat, HELSINKI.lat)
  assert.equal(lon, HELSINKI.lon)
  assert.equal(
    Date.parse(xml.match(/analysis-time[^>]*>[\s\S]*?<gml:timePosition>([^<]+)<\/gml:timePosition>/)[1]),
    run,
  )
  const received = Date.parse(xml.match(/\btimeStamp="([^"]+)"/)[1])
  assert.ok(issued <= received && checkUnits(source.metadata[iso(run)], run) <= issued)
  const file = reader.csv('point.csv')
  assert.equal(file.length, 48)
  for (const [i, row] of values.entries()) {
    const t = run + (i + 1) * hour
    compare({ valid: iso(t), fmi_wind: table[t].wind, fmi_rain: table[t].rain, ...row }, file[i])
  }
  assert.equal(negative, 2)
  assert.equal(values.filter((v) => isNum(v.rain)).length, 47)
  assert.equal(values.filter((v) => isNum(v.wind)).length, 48)
  return values
}

export function mepsPoints() {
  const old = JSON.parse(raw('archive.json.gz'))
  const data = JSON.parse(reader.raw('archive.json.gz'))
  const manifest = reader.csv('manifest.csv')
  assert.equal(manifest.length, count)
  assert.equal(Object.keys(data).length, count)
  let reused = 0
  const result = manifest.map((item, i) => {
    const d = date0 + i * day
    const here = data[iso(d).slice(0, 10)]
    const state = cycleClocks(d, here, 49)
    if (old[state.date]) {
      for (const field of ['run', 'urls', 'header', 'members', 'catalog'])
        assert.deepEqual(here[field], old[state.date][field])
      reused++
    }
    const run = d - 3 * hour
    if (here.header) checkUnits(here.header, run)
    assert.equal('point' in here, state.status === 'eligible')
    const { negative, values } = here.point
      ? weatherSquare(here.point, run, d + hour)
      : { negative: 0, values: Array.from({ length: 48 }, () => ({})) }
    const result = {
      ...state,
      negative,
      wind: values.filter((v) => isNum(v.wind)).length,
      rain: values.filter((v) => isNum(v.rain)).length,
    }
    compare(result, item)
    return { result, values }
  })
  assert.equal(reused, 84)
  return result
}

if (import.meta.main) {
  console.log(
    'Reconstructed',
    alignment().length,
    'FMI Helsinki model targets from raw XML, beside 48 winds and 47 rain amounts from the control grid.',
  )
}
