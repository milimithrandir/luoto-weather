import test from 'node:test'
import assert from 'node:assert/strict'
import { bundle, fixtureTime as T, raw, bytes, scans } from './fixtures.mjs'
import { globals, HELSINKI, cities } from '../src/core/types.ts'
import { HOUR, DAY, MIN, atHour, iso } from '../src/core/time.ts'
import { makeReport } from '../src/core/forecast.ts'
import { collect, feedKeys, urls, observationUrl, fill } from '../src/data/load.ts'
import {
  parseFmi,
  parseUrbanAir,
  parseLightning,
  recentFlashes,
  parseMet,
  parseModels,
  parseEnsemble,
  parseStations,
  parseNowcast,
  parseWarnings,
  insidePolygon,
} from '../src/data/parsers.ts'
import { inspectMeta, filterStale } from '../src/data/runs.ts'
import {
  decodeScan,
  parseScans,
  localRate,
  screenPoint,
  tileXY,
  tileLonLat,
  shiftView,
  radarPixels,
} from '../src/data/radar.ts'
import { record, match, scoreSummary, ledgerCsv } from '../src/core/score.ts'

const t = atHour(T)
const empty = () => ({ at: T, place: HELSINKI, feeds: {}, members: {}, observations: [] })
const noMetadata = async () => ({})
const unreachable = async () => {
  throw Error('Network failed')
}
const fromDisk = async (key) => ({ body: raw(key) })
test('Remote endpoints use HTTPS, four-decimal coordinates and the expected units', () => {
  const results = urls(HELSINKI, T)
  assert.deepEqual(Object.keys(results).sort(), [...feedKeys].sort())
  for (const s of Object.values(results)) assert.equal(new URL(s).protocol, 'https:')
  assert.equal(new URL(results.met).search, '?lat=60.1699&lon=24.9384')
  assert.equal(new URL(results.fmi).searchParams.get('latlon'), '60.1699,24.9384')
  assert.equal(new URL(results.globals).searchParams.get('timeformat'), 'unixtime')
  assert.equal(new URL(results.globals).searchParams.get('wind_speed_unit'), 'ms')
  assert.equal(new URL(observationUrl(HELSINKI, T, 100971)).searchParams.get('fmisid'), '100971')
  assert.throws(() => urls({ ...HELSINKI, lat: 0 }, T))
})
test('FMI edited and MEPS forecasts parse with end-stamped precipitation moved to interval start', () => {
  const { table, issued } = parseFmi(raw('fmi'))
  assert.equal(iso(issued), '2026-12-31T14:45:48Z')
  assert.equal(table[t].temp, 4.59)
  assert.equal(table[t].rain, 0.025)
  assert.equal(table[t + HOUR].rain, 0.21)
  assert.ok(Object.keys(parseFmi(raw('meps')).table).length > 45)
  assert.throws(() => parseFmi('<FeatureCollection />'))
  assert.throws(() => parseFmi(raw('fmi').replace('name="Temperature"', 'name="Other"')))
  assert.throws(() => parseFmi('<!DOCTYPE broken>'))
})
test('MET uses native hourly amounts and does not invent later hourly values from 6h totals', () => {
  const json = JSON.parse(raw('met'))
  const { table } = parseMet(json)
  const first = json.properties.timeseries[0]
  assert.equal(table[Date.parse(first.time)].rain, first.data.next_1_hours.details.precipitation_amount)
  const late = json.properties.timeseries.find((s) => !s.data.next_1_hours && s.data.next_6_hours)
  assert.ok(late)
  assert.equal(table[Date.parse(late.time)].rain, undefined)
  assert.throws(() => parseMet({ properties: { timeseries: [] } }))
})
test('Open-Meteo grid quality checks and preceding-hour convention', () => {
  const json = JSON.parse(raw('globals')),
    h = json.hourly
  const grid = parseModels(json, globals)
  assert.equal(Object.keys(grid).length, globals.length)
  for (const i of [1, 11, 45, 105]) {
    const f = grid.ifs[1000 * h.time[i]]
    assert.equal(f.temp, h.temperature_2m_ecmwf_ifs[i])
    assert.equal(f.rain, h.precipitation_ecmwf_ifs[i + 1])
    assert.equal(f.gust, h.wind_gusts_10m_ecmwf_ifs[i + 1])
  }
  h.time[1] += 60
  assert.throws(() => parseModels(json, globals))
  assert.throws(() => parseModels({ hourly: { time: [] } }, globals))
})
test('All ensemble members preserve time indexing, controls and absent values', () => {
  const response = JSON.parse(raw('ensemble')),
    h = response.hourly
  const groups = parseEnsemble(response)
  assert.deepEqual(
    groups.map((x) => x.count),
    [51, 40, 31],
  )
  const e = groups[0]
  const time = h.time[25] * 1000
  assert.equal(e.rain[time][0], h['precipitation_' + e.name][26])
  assert.equal(e.temp[time][1], h['temperature_2m_member01_' + e.name][25])
  assert.equal(e.rain[time][1], h['precipitation_member01_' + e.name][26])
  assert.throws(() => parseEnsemble({ hourly: { time: h.time } }))
})
test('Nearest fresh station is selected and out-of-range values are omitted', () => {
  const data = JSON.parse(raw('obs'))
  const b = empty()
  const at = fill(b, 'obs', raw('obs'))
  assert.equal(b.observations.at(-1).time, at)
  assert.equal(b.observations.at(-1).station.id, 100971)
  assert.ok(b.observations.length > 140)
  const item = data.find((x) => x.fmisid === 100971 && x.t2m != null)
  const row = parseStations([{ ...item, r_1h: -1, rh: 140, n_man: 9, wg_10min: 370 }], HELSINKI, T)[0]
  assert.equal(row.previousRain, 0)
  assert.equal(row.rh, undefined)
  assert.equal(row.cloud, undefined)
  assert.equal(row.gust, undefined)
  assert.equal(parseStations([{ ...item, t2m: 999 }], HELSINKI, T).length, 0)
  assert.equal(
    parseStations(
      [item],
      cities.find((p) => p.name === 'Oulu'),
      T,
    ).length,
    0,
  )
  assert.throws(() => fill(b, 'obs', '[]'))
})
test('Radar guidance requires a fresh issue time and valid coverage', () => {
  const input = JSON.parse(raw('nowcast'))
  assert.ok(parseNowcast(input).nowcast.points.length >= 20)
  input.properties.meta.radar_coverage = 'no_data'
  assert.throws(() => parseNowcast(input))
  assert.throws(() => fill({ ...empty(), at: T + HOUR }, 'nowcast', raw('nowcast')))
})
test('FMI CAP identifies the relevant area, languages and time bounds for Helsinki', () => {
  const a = parseWarnings(raw('alerts'), HELSINKI, T)
  assert.equal(a.warnings.length, 1)
  assert.equal(a.warnings[0].en.event, 'Traffic weather warning')
  assert.equal(a.warnings[0].fi.event, 'Liikennesää')
  assert.equal(a.warnings[0].en.area, 'Uusimaa')
  assert.equal(iso(a.warnings[0].start), '2027-01-02T22:00:00Z')
  assert.throws(() => parseWarnings(raw('alerts'), HELSINKI, T + DAY))
  assert.throws(() => parseWarnings('<feed></feed>', HELSINKI, T))
})
test('Warning polygons handle the border and ignore remote places', () => {
  const polygon = '60,24 61,24 61,25 60,25 60,24'
  assert.ok(insidePolygon(HELSINKI, polygon))
  assert.ok(insidePolygon({ lat: 60, lon: 24.2 }, polygon))
  assert.ok(!insidePolygon(cities[3], polygon))
  assert.ok(!insidePolygon(HELSINKI, 'foo'))
})
test('A complete offline replay of all raw feeds yields the stored forecast', async () => {
  const b = await collect(HELSINKI, T, undefined, fromDisk, undefined, noMetadata)
  assert.equal(Object.keys(b.members).length, 18)
  for (const key of feedKeys) assert.equal(b.feeds[key].error, undefined, key)
  const r = makeReport(b, T),
    ref = makeReport(bundle(), T)
  assert.deepEqual(
    r.days.map((d) => [d.high, d.low, d.rain, d.pop]),
    ref.days.map((d) => [d.high, d.low, d.rain, d.pop]),
  )
})
test('Refresh respects expiry, deduplicates fresh feeds and never reuses a different place', async () => {
  const requests = []
  const loader = async (key) => {
    requests.push(key)
    return { ...(await fromDisk(key)), expires: key === 'met' ? T + 50 * MIN : undefined }
  }
  const b = await collect(HELSINKI, T, undefined, loader, undefined, noMetadata)
  assert.equal(requests.length, feedKeys.length)
  assert.equal(b.feeds.met.next, T + 50 * MIN)
  const next = await collect(HELSINKI, T + MIN, b, loader, undefined, noMetadata)
  assert.equal(requests.length, feedKeys.length)
  assert.ok(next.feeds.fmi.cached)
  const other = await collect(cities[2], T + MIN, b, unreachable, undefined, noMetadata)
  assert.equal(Object.keys(other.members).length, 0)
  assert.equal(other.observations.length, 0)
})
test('Failed feeds never refresh their own timestamp or hide healthy forecast sources', async () => {
  const b = bundle()
  const r1 = await collect(HELSINKI, T + 40 * MIN, b, unreachable, undefined, noMetadata)
  assert.equal(r1.feeds.fmi.at, b.feeds.fmi.at)
  assert.ok(r1.feeds.fmi.cached && r1.feeds.fmi.error)
  assert.equal(r1.warnings, undefined)
  assert.equal(r1.nowcast, undefined)
  assert.ok(makeReport(r1, r1.at).days.length === 5)
  const r2 = await collect(HELSINKI, T + DAY, b, unreachable, undefined, noMetadata)
  assert.equal(Object.keys(r2.members).length, 0)
  const r3 = await collect(HELSINKI, T + DAY + MIN, r2, unreachable, undefined, noMetadata)
  assert.equal(r3.feeds.fmi.cached, false)
  assert.equal(makeReport(r3, r3.at), undefined)
  const partial = await collect(
    HELSINKI,
    T,
    undefined,
    (key) => (key === 'globals' ? fromDisk(key) : unreachable()),
    undefined,
    noMetadata,
  )
  assert.equal(makeReport(partial, T).sources.length, 7)
  assert.equal(partial.feeds.met.error, 'Network failed')
})
test('Stale initialization times exclude individual models and their ensembles', () => {
  const meta = (age) => ({
    last_run_initialisation_time: (T - age) / 1000,
    last_run_availability_time: (T - age + HOUR) / 1000,
    update_interval_seconds: 21600,
  })
  const stale = inspectMeta(meta(3 * DAY), T),
    fresh = inspectMeta(meta(6 * HOUR), T)
  assert.ok(stale.stale)
  assert.equal(fresh.stale, false)
  assert.equal(inspectMeta({}, T).stale, undefined)
  const b = bundle()
  b.runs = { icon: stale, ifs: fresh, ensGfs: stale }
  filterStale(b)
  assert.equal(b.members.icon, undefined)
  assert.ok(b.members.ifs)
  assert.equal(b.ensemble.length, 5)
  assert.ok(!b.ensemble.some((e) => e.name.includes('gefs')))
})
test('Live score record requires forecasts issued before every valid hour', () => {
  const b = bundle(),
    r = makeReport(b, T)
  const score = record({}, b, r, T),
    rows = Object.values(score)
  assert.ok(rows.length > 10)
  assert.ok(
    rows.every(
      (v) =>
        v.issue === T &&
        v.valid > T &&
        v.fmi === b.members.fmi[v.valid].temp &&
        v.precision === 'raw' &&
        v.met === b.members.met[v.valid].temp,
    ),
  )
  assert.equal(Object.keys(record(score, b, r, T)).length, rows.length)
  assert.deepEqual(record({}, b, { ...r, stale: true }, T), {})
  assert.deepEqual(record({}, b, r, T + DAY), {})
  assert.deepEqual(record({}, b, { ...r, place: cities[2] }, T), {})
  assert.deepEqual(record({}, { ...b, members: { ...b.members, met: {} } }, r, T), {})
  const obs = { ...r.station, time: rows[0].valid, temp: 3 }
  assert.equal(scoreSummary(match(score, [obs], T)).scored, 0)
  assert.equal(scoreSummary(match(score, [{ ...obs, station: { id: 5 } }], T + DAY)).scored, 0)
  const checked = match(score, [obs], obs.time + MIN),
    result = scoreSummary(checked, 'temp', obs.time + MIN)
  assert.equal(result.scored, 1)
  assert.equal(result.pending, rows.length - 1)
  assert.equal(result.rows.find((v) => v.n).luoto, Math.abs(rows[0].luoto - 3))
  assert.equal(ledgerCsv(checked).split('\r\n').length, rows.length + 1)
  assert.deepEqual(record(checked, b, r, T + 50 * DAY), {})
})
test('Radar time selection rejects future frames and non-rate products', () => {
  const scan = scans()
  const body =
    ['202612311505', '202612311510', '202612311515', '202612310800']
      .map((s) => '<Key>' + scan.key.replace('202612311505', s) + '</Key>')
      .join('') +
    '<Key>' +
    scan.key.replace('_rate_', '_dbz_') +
    '</Key>'
  assert.deepEqual(
    parseScans(body, scan.time + 6 * MIN).map((s) => s.time),
    [scan.time, scan.time + 5 * MIN],
  )
})
test('FMI GeoTIFF validation, scale, missing cells and projection at Helsinki', async () => {
  const rawData = bytes('rate-202612311505.tif'),
    buf = rawData.buffer.slice(rawData.byteOffset, rawData.byteOffset + rawData.byteLength)
  const f = await decodeScan(buf, scans())
  assert.equal(f.width, 1280)
  assert.equal(f.height, 1536)
  assert.equal(localRate(f, HELSINKI.lat, HELSINKI.lon), 0.014)
  assert.equal(localRate(f, 65, 21), undefined)
  assert.equal(localRate(f, 30, 10), undefined)
  const v = { ...HELSINKI, z: 8, width: 101, height: 101 }
  const px = radarPixels(v, f)
  assert.equal(px[4 * (101 * 50 + 50) + 3], 115)
  await assert.rejects(decodeScan(buf, { ...scans(), time: T }))
})
test('Map coordinate round trip and panning bounds', () => {
  const { lon, lat } = HELSINKI,
    z = 8
  const [x, y] = tileXY(lon, lat, z)
  const [lon2, lat2] = tileLonLat(x, y, z)
  assert.ok(Math.abs(lat - lat2) < 1e-10 && Math.abs(lon - lon2) < 1e-10)
  const v = { lat, lon, z, width: 500, height: 300 }
  assert.deepEqual(screenPoint(v, lat, lon), [250, 150])
  const newView = shiftView(v, 10, -10)
  assert.ok(newView.lat > lat && newView.lon > lon)
  assert.equal(shiftView(v, 1e9, 1e9).lon, 34)
})

test('Map inspection reverses the pixel projection at any zoom', async () => {
  const { mapPoint } = await import('../src/data/radar.ts')
  for (let z = 5; z <= 10; z++) {
    const v = { ...HELSINKI, z, width: 1025, height: 510 }
    for (const [x, y] of [
      [13, 3],
      [32.5, 212.4],
      [512.5, 255],
      [1020, 500],
    ]) {
      const p = mapPoint(v, x, y)
      const [x2, y2] = screenPoint(v, p.lat, p.lon)
      assert.ok(Math.abs(x - x2) < 1e-7 && Math.abs(y - y2) < 1e-7)
    }
  }
})
test('An unavailable supplemental ensemble leaves three base systems intact and vice versa', async () => {
  for (const [skip, n] of [
    ['ensemble', 90],
    ['supplement', 122],
  ]) {
    const b = await collect(
      HELSINKI,
      T,
      undefined,
      (k) => (k === skip ? unreachable() : fromDisk(k)),
      undefined,
      noMetadata,
    )
    const r = makeReport(b, T)
    assert.equal(r.ensembleSize, n)
    assert.equal(r.days[0].popMembers, n)
    assert.equal(b.ensemble.length, 3)
    const cached = await collect(HELSINKI, T + MIN, b, unreachable, undefined, noMetadata)
    assert.equal(cached.ensemble.length, 3)
  }
})
test('Wind scores require a measured speed. Rain scores use the gauge at interval end and only native hourly forecasts.', () => {
  const b = bundle(),
    r = makeReport(b, T)
  const book = record({}, b, r, T),
    rows = Object.values(book)
  const s = rows.find((x) => x.rain && x.wind)
  assert.ok(s && rows.some((x) => x.met && !x.rain))
  const first = { ...r.station, time: s.valid, wind: 4.7, previousRain: 6 }
  const last = { ...r.station, time: s.valid + HOUR, wind: 5.1, previousRain: 0.4 }
  const matched = match(book, [first, last], s.valid + MIN)
  assert.equal(scoreSummary(matched, 'wind', s.valid + MIN).scored, 1)
  assert.equal(scoreSummary(matched, 'rain', s.valid + MIN).scored, 0)
  const final = match(matched, [last], last.time + MIN)
  const result = Object.values(final).find((x) => x.valid === s.valid)
  assert.equal(result.wind.actual, 4.7)
  assert.equal(result.rain.actual, 0.4)
  assert.equal(scoreSummary(final, 'rain', last.time + MIN).scored, 1)
  assert.ok(scoreSummary(final, 'wind', T + 12 * DAY).missed > 0)
  assert.equal(scoreSummary(final, 'wind', T + 12 * DAY).pending, 0)
  const csv = ledgerCsv(final).split('\r\n')
  assert.ok(csv.every((row) => row.split(',').length === 19))
  assert.ok(csv[0].endsWith('forecast_precision,precip_gauge_utc'))
})

test('Atmospheric peaks require a complete local interval and include actual zeros', async () => {
  const { parseAir } = await import('../src/data/parsers.ts')
  const { airSeries } = await import('../src/core/air.ts')
  const air = parseAir(JSON.parse(raw('air')))
  const r = makeReport(bundle(), T)
  const first = airSeries(air, r.days[0], r.at)
  assert.equal(first.series('pollen').max, 0)
  assert.equal(first.series('uv_index').max, 0)
  assert.equal(first.series('european_aqi').count, r.days[0].hours.length)
  const final = airSeries(air, r.days.at(-1), r.at)
  assert.equal(final.series('pollen').max, undefined)
  assert.ok(final.series('pollen').count < 24)
  assert.ok(final.series('pm2_5').max > 0)
  const missing = structuredClone(air)
  delete missing[first.times[0]].european_aqi
  const gap = airSeries(missing, r.days[0], r.at)
  assert.equal(gap.series('european_aqi').max, undefined)
  assert.throws(() => parseAir({ hourly: { time: [1, 3] } }))
})

test('A provider can retire individual models without taking the rest of the group offline', async () => {
  const { UnsupportedProduct } = await import('../src/data/load.ts')
  const seen = []
  const loader = async (key, link) => {
    if (key !== 'regional') throw Error('Network failed')
    const names = new URL(link).searchParams.get('models').split(',')
    seen.push(names)
    if (names.length > 1) throw new UnsupportedProduct(names.at(-1))
    return {
      body: JSON.stringify({
        hourly: { time: [t / 1000, (t + HOUR) / 1000], temperature_2m: [5, 6], precipitation: [0.2, 0.3] },
      }),
    }
  }
  const b = await collect(HELSINKI, T, undefined, loader, undefined, noMetadata)
  assert.deepEqual(
    seen.map((a) => a.length),
    [3, 2, 1],
  )
  assert.equal(b.feeds.regional.partial, true)
  assert.equal(b.feeds.regional.error, undefined)
  assert.deepEqual(Object.keys(b.members), ['nordic'])
  assert.equal(b.members.nordic[t].temp, 5)
  assert.equal(b.members.nordic[t].rain, 0.3)
})
test('Unsupported ensemble IDs are isolated, while generic errors never multiply requests', async () => {
  const { UnsupportedProduct } = await import('../src/data/load.ts')
  const calls = {}
  const loader = async (key, link) => {
    calls[key] = (calls[key] ?? 0) + 1
    if (key !== 'ensemble') throw Error('HTTP 429')
    const names = new URL(link).searchParams.get('models').split(',')
    if (names.length > 1) throw new UnsupportedProduct(names[0])
    const h = { time: [t / 1000, (t + HOUR) / 1000] }
    for (const suffix of ['', '_member01', '_member02']) {
      h['temperature_2m' + suffix] = [5, 6]
      h['precipitation' + suffix] = [0.2, 0.1]
    }
    return { body: JSON.stringify({ hourly: h }) }
  }
  const b = await collect(HELSINKI, T, undefined, loader, undefined, noMetadata)
  assert.equal(b.ensemble[0].name, 'ncep_gefs_seamless')
  assert.equal(b.ensemble[0].count, 3)
  assert.equal(b.feeds.ensemble.partial, true)
  for (const key of feedKeys) assert.equal(calls[key], key === 'ensemble' ? 3 : 1)
})

test('The urban station reports a single timestamp and location, with absent pollutants left blank', () => {
  const text = raw('stationAir')
  const s = parseUrbanAir(text, HELSINKI, T)
  assert.equal(s.station, 'Helsinki Mannerheimintie')
  assert.ok(s.distance < 0.06)
  assert.equal(s.time, atHour(T))
  assert.equal(s.pm2_5, 3.5)
  assert.equal(s.pm10, 5.1)
  assert.equal(s.nitrogen_dioxide, 29.5)
  assert.equal(s.ozone, undefined)
  assert.equal(parseUrbanAir(text, HELSINKI, T + 4 * HOUR), undefined)
  assert.equal(parseUrbanAir(text, cities[3], T), undefined)
  assert.throws(() => parseUrbanAir(text.slice(0, 2000), HELSINKI, T))
})
test('FMI lightning shows recent flashes once and never interprets missing coverage as zero detections', () => {
  const end = Date.parse('2026-07-12T12:05Z')
  const xml = raw('lightning-storm')
  const feed = parseLightning(xml, HELSINKI, end)
  const other = parseLightning(
    xml,
    cities.find((c) => c.name === 'Tampere'),
    end,
  )
  assert.equal(feed.flashes.length, 4)
  assert.equal(other.flashes.length, 104)
  assert.ok(other.flashes.every((f) => f.distance <= 60 && f.time <= end))
  assert.equal(recentFlashes(feed, end, end).length, 4)
  assert.equal(recentFlashes(feed, end, end - 15 * MIN).length, 0)
  assert.equal(recentFlashes(feed, end, end - 80 * MIN), undefined)
  assert.equal(recentFlashes(feed, end + 11 * MIN, end), undefined)
  assert.equal(recentFlashes(feed, end, end + MIN), undefined)
  assert.equal(recentFlashes(undefined, end, end), undefined)
  assert.equal(parseLightning(raw('lightning'), HELSINKI, T).flashes.length, 0)
  assert.throws(() =>
    parseLightning(xml.replace('numberReturned="227"', 'numberReturned="228"'), HELSINKI, end),
  )
  assert.throws(() => parseLightning(xml.slice(0, 1234), HELSINKI, end))
  const repeated = xml.replaceAll(
    /<BsWfs:ParameterValue>\d+<\/BsWfs:ParameterValue>/g,
    '<BsWfs:ParameterValue>0</BsWfs:ParameterValue>',
  )
  assert.equal(parseLightning(repeated, HELSINKI, end).flashes.length, 0)
})

test('Cold model batches retry transient gateway failures once, while rate limits and warm caches do not', async () => {
  const counts = {}
  const loader = async (key) => {
    counts[key] = (counts[key] ?? 0) + 1
    if (key === 'globals' && counts[key] === 1) throw Error('HTTP 502')
    if (key === 'regional') throw Error('HTTP 504')
    if (key === 'ensemble') throw new TypeError('Load failed')
    if (key === 'machine') throw Error('HTTP 429')
    if (key === 'air') throw Error('HTTP 503')
    return fromDisk(key)
  }
  const b = await collect(HELSINKI, T, undefined, loader, undefined, noMetadata)
  assert.equal(counts.globals, 2)
  assert.ok(b.members.gfs)
  assert.equal(counts.regional, 2)
  assert.equal(counts.ensemble, 2)
  assert.equal(counts.machine, 1)
  assert.equal(counts.air, 1)
  let warm = 0
  const next = await collect(
    HELSINKI,
    T + 2 * HOUR,
    b,
    async (key) => {
      if (key === 'globals') {
        warm++
        throw Error('HTTP 503')
      }
      throw Error('HTTP 429')
    },
    undefined,
    noMetadata,
  )
  assert.equal(warm, 1)
  assert.equal(next.feeds.globals.cached, true)
  assert.equal(next.feeds.globals.at, T)
})

test('An expired IFS Europe ensemble gives way to one newer global run, without changing trained inputs', async () => {
  const europe = 'ecmwf_ifs_europe_ensemble',
    worldwide = 'ecmwf_ifs025_ensemble'
  const fresh = { init: T - 9 * HOUR, checked: T, available: T - HOUR, stale: false }
  const stale = { init: T - 24 * HOUR, checked: T, available: T - 18 * HOUR, stale: true }
  const issued = async () => ({ ifsmean: stale, ensIFS: fresh })
  const calls = []
  const loader = async (key, link) => {
    if (key !== 'ensemble') return fromDisk(key)
    const models = new URL(link).searchParams.get('models').split(',')
    calls.push(models)
    const body = raw(key)
    return { body: models.includes('ecmwf_ifs025') ? body.replaceAll(europe, worldwide) : body }
  }
  let b = await collect(HELSINKI, T, undefined, loader, undefined, noMetadata)
  assert.ok(b.ensemble.some((g) => g.name === europe))
  assert.ok(b.members.ifsmean)
  b = await collect(HELSINKI, T + MIN, b, loader, undefined, issued)
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[1], ['ecmwf_ifs025', 'icon_seamless', 'gfs_seamless'])
  assert.equal(b.feeds.ensemble.globalIFS, true)
  assert.ok(b.ensemble.some((g) => g.name === worldwide && g.count === 51))
  assert.ok(!b.ensemble.some((g) => g.name === europe))
  assert.ok(!b.members.ifsmean)
  assert.equal(makeReport(b, T + MIN).ensembleSize, 212)
  b = await collect(HELSINKI, T + 2 * MIN, b, loader, undefined, issued)
  assert.equal(calls.length, 2)
  assert.ok(b.feeds.ensemble.cached)
  // Even if both grids are present they cannot cast two votes.
  const global = b.ensemble.find((g) => g.name === worldwide)
  b.ensemble.push({ ...global, name: europe })
  const both = structuredClone(b)
  filterStale(b)
  assert.equal(b.ensemble.length, 6)
  assert.ok(!b.ensemble.some((g) => g.name === europe))
  both.runs.ifsmean = fresh
  filterStale(both)
  assert.equal(both.ensemble.length, 6)
  assert.ok(!both.ensemble.some((g) => g.name === worldwide))
  const restored = await collect(HELSINKI, T + 3 * MIN, b, loader, undefined, async () => ({
    ifsmean: fresh,
    ensIFS: stale,
  }))
  assert.equal(calls.length, 3)
  assert.ok(calls[2].includes(europe))
  assert.equal(restored.feeds.ensemble.globalIFS, undefined)
  assert.ok(restored.ensemble.some((g) => g.name === europe))
  assert.ok(!restored.ensemble.some((g) => g.name === worldwide))
})

test('Unverified or older IFS alternatives never replace a missing ensemble', async () => {
  const stale = { init: T - 24 * HOUR, checked: T, available: T - 18 * HOUR, stale: true }
  for (const ensIFS of [{ checked: T }, stale, { ...stale, stale: false, init: T - 30 * HOUR }]) {
    let url
    const loader = async (key, link) => {
      if (key === 'ensemble') url = link
      return fromDisk(key)
    }
    const b = await collect(HELSINKI, T, undefined, loader, undefined, async () => ({
      ifsmean: stale,
      ensIFS,
    }))
    assert.ok(url.includes('ecmwf_ifs_europe_ensemble'))
    assert.ok(!b.ensemble.some((g) => g.name.startsWith('ecmwf_ifs')))
    assert.equal(b.feeds.ensemble.partial, true)
  }
})
