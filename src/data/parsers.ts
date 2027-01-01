import { XMLParser } from 'fast-xml-parser'
import { HOUR, MIN, distance } from '../core/time.ts'
import { airKeys, MODEL_INFO, type AirSample, type AirTable } from '../core/types.ts'
import type {
  AirReading,
  Flash,
  Lightning,
  AlertInfo,
  EnsembleGroup,
  EnsembleKey,
  Fields,
  ForecastTable,
  Members,
  Model,
  Nowcast,
  Observation,
  Place,
  Warning,
} from '../core/types.ts'
import { clean, isNum } from '../core/math.ts'

const xml = new XMLParser({
  ignoreAttributes: false,
  removeNSPrefix: true,
  parseTagValue: false,
  trimValues: true,
  processEntities: false,
})
const arr = <T>(v: T | T[] | undefined): T[] => (v == null ? [] : Array.isArray(v) ? v : [v])
const numbers = (s: unknown) =>
  String(s ?? '')
    .trim()
    .split(/\s+/)
    .map(Number)
const safeText = (s: unknown) =>
  typeof s === 'string'
    ? s
        .replaceAll('&amp;', '&')
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>')
        .replaceAll('&quot;', '"')
        .trim()
    : ''
const validTime = (n: number) => isNum(n) && n > 1.5e12 && n < 4.2e12
function objectXml(s: string) {
  if (/<!DOCTYPE|<!ENTITY/i.test(s) || s.length > 30_000_000) throw Error('Invalid XML document')
  return xml.parse(s)
}

// FMI uses the same WFS MultiPointCoverage grid for air and sea forecasts and gauges.
export function pointCoverage(s: string) {
  const tree = objectXml(s)
  const obs =
    tree.FeatureCollection?.member?.GridSeriesObservation ??
    tree.FeatureCollection?.member?.PointTimeSeriesObservation
  const grid = obs?.result?.MultiPointCoverage
  if (!grid) throw Error('Missing FMI forecast')
  const positions = numbers(grid.domainSet?.SimpleMultiPoint?.positions)
  const data = numbers(grid.rangeSet?.DataBlock?.doubleOrNilReasonTupleList)
  const names: string[] = arr<any>(grid.rangeType?.DataRecord?.field).map((f) => f['@_name'])
  if (
    !names.length ||
    new Set(names).size !== names.length ||
    !positions.length ||
    positions.length % 3 !== 0 ||
    data.length !== (positions.length / 3) * names.length
  )
    throw Error('Incomplete FMI grid')
  const issued = Date.parse(obs.resultTime?.TimeInstant?.timePosition)
  return { positions, data, names, issued: validTime(issued) ? issued : undefined }
}
export function parseFmi(s: string) {
  const { positions, data, names, issued } = pointCoverage(s)
  if (!names.includes('Temperature')) throw Error('Incomplete FMI grid')
  const table: ForecastTable = {}
  for (let i = 0; i < positions.length / 3; i++) {
    const t = positions[i * 3 + 2] * 1000
    if (!validTime(t) || t % HOUR !== 0) continue
    const get = (k: string, lo = 0, hi = 100) => {
      const col = names.indexOf(k)
      return col < 0 ? undefined : clean(data[i * names.length + col], lo, hi)
    }
    const current = (table[t] ??= {})
    Object.assign(current, {
      temp: get('Temperature', -80, 55),
      wind: get('WindSpeedMS'),
      dir: get('WindDirection', 0, 360),
      rh: get('Humidity'),
      cloud: get('TotalCloudCover'),
      pressure: get('Pressure', 850, 1100),
      vis: get('Visibility', 0, 200000),
      fog: get('FogIntensity'),
    })
    const previous = (table[t - HOUR] ??= {})
    Object.assign(previous, {
      rain: get('Precipitation1h', 0, 300),
      pop: get('PoP'),
      gust: get('HourlyMaximumGust') ?? get('WindGust'),
      symbol: get('WeatherSymbol3', 0, 300),
      form: get('PrecipitationForm'),
      thunder: get('ProbabilityThunderstorm'),
    })
  }
  if (!Object.values(table).some((h) => isNum(h.temp))) throw Error('FMI forecast is empty')
  return { table, issued }
}
export function parseStations(input: unknown, place: Place, at: number): Observation[] {
  if (!Array.isArray(input)) throw Error('Missing station readings')
  const result: Observation[] = []
  const stations = new Map<number, Observation['station']>()
  for (const r of input) {
    if (
      !r ||
      !isNum(r.fmisid) ||
      !isNum(r.stationlat) ||
      !isNum(r.stationlon) ||
      !isNum(clean(r.t2m, -70, 55))
    )
      continue
    const time = Date.parse(
      String(r.utctime).replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)$/, '$1-$2-$3T$4:$5:$6Z'),
    )
    if (!validTime(time) || time > at + 2 * MIN || time < at - 7 * 24 * HOUR) continue
    const station = stations.get(r.fmisid) ?? {
      id: r.fmisid,
      name: safeText(r.stationname),
      lat: r.stationlat,
      lon: r.stationlon,
      distance: distance(place, { lat: r.stationlat, lon: r.stationlon }),
    }
    if (station.distance > 55) continue
    stations.set(station.id, station)
    const cover = clean(r.n_man, 0, 8),
      p = clean(r.r_1h, -1, 300)
    result.push({
      time,
      station,
      temp: r.t2m,
      wind: clean(r.ws_10min, 0, 90),
      gust: clean(r.wg_10min, 0, 120),
      dir: clean(r.wd_10min, 0, 360),
      rh: clean(r.rh, 0, 100),
      pressure: clean(r.p_sea, 850, 1100),
      vis: clean(r.vis, 0, 200000),
      cloud: isNum(cover) ? cover * 12.5 : undefined,
      rate: clean(r.ri_10min, 0, 500),
      wawa: clean(r.wawa, 0, 99),
      dew: clean(r.td, -80, 45),
      depth: clean(r.snow_aws, 0, 500),
      previousRain: isNum(p) ? Math.max(0, p) : undefined,
    })
  }
  return result.sort((a, b) => a.time - b.time || a.station.distance - b.station.distance)
}
export function parseMet(json: any) {
  const series = json?.properties?.timeseries
  const issued = Date.parse(json?.properties?.meta?.updated_at)
  if (!Array.isArray(series) || !validTime(issued)) throw Error('Invalid MET forecast')
  const table: ForecastTable = {}
  for (const row of series) {
    const t = Date.parse(row.time),
      s = row.data?.instant?.details,
      h = row.data?.next_1_hours?.details
    if (!validTime(t) || t % HOUR !== 0 || !s) continue
    table[t] = {
      temp: clean(s.air_temperature, -80, 55),
      wind: clean(s.wind_speed, 0, 100),
      gust: clean(s.wind_speed_of_gust, 0, 120),
      dir: clean(s.wind_from_direction, 0, 360),
      rh: clean(s.relative_humidity, 0, 100),
      cloud: clean(s.cloud_area_fraction, 0, 100),
      pressure: clean(s.air_pressure_at_sea_level, 850, 1100),
      low: clean(s.air_temperature_percentile_10, -80, 55),
      high: clean(s.air_temperature_percentile_90, -80, 55),
      rain: clean(h?.precipitation_amount, 0, 300),
      pop: clean(h?.probability_of_precipitation, 0, 100),
      thunder: clean(h?.probability_of_thunder, 0, 100),
    }
    // No distribution of a 6-hour amount across individual hours.
    // Later instantaneous values are compared only at native valid times.
  }
  if (!Object.values(table).some((h) => isNum(h.temp))) throw Error('Empty MET forecast')
  return { table, issued }
}
export function parseNowcast(json: any) {
  const prop = json?.properties
  const issued = Date.parse(prop?.meta?.updated_at)
  const radar = prop?.meta?.radar_coverage
  if (!validTime(issued) || radar !== 'ok' || !Array.isArray(prop?.timeseries))
    throw Error('No current radar coverage')
  const points: Nowcast['points'] = []
  for (const row of prop.timeseries) {
    const time = Date.parse(row.time),
      rate = clean(row.data?.instant?.details?.precipitation_rate, 0, 500)
    if (validTime(time) && isNum(rate)) points.push({ time, rate })
  }
  const h = prop.timeseries[0]?.data?.next_1_hours
  if (!points.length) throw Error('Empty radar forecast')
  const nowcast: Nowcast = {
    radar,
    points,
    amount: clean(h?.details?.precipitation_amount, 0, 300),
    symbol: h?.summary?.symbol_code,
  }
  return { nowcast, issued }
}
function validGrid(h: any) {
  if (
    !Array.isArray(h?.time) ||
    h.time.length < 2 ||
    !h.time.every(
      (v: number, i: number) => validTime(v * 1000) && v % 3600 === 0 && (!i || v - h.time[i - 1] === 3600),
    )
  )
    throw Error('Invalid forecast time axis')
}
export function parseAir(json: any): AirTable {
  const h = json?.hourly
  validGrid(h)
  const table: AirTable = {}
  for (let i = 0; i < h.time.length; i++) {
    const row: AirSample = {}
    for (const k of airKeys) {
      const hi = k === 'uv_index' ? 30 : k === 'european_aqi' ? 1000 : k.endsWith('pollen') ? 1e6 : 10000
      const value = clean(h[k]?.[i], 0, hi)
      if (isNum(value)) row[k] = value
    }
    if (Object.keys(row).length) table[h.time[i] * 1000] = row
  }
  if (!Object.keys(table).length) throw Error('No atmospheric forecasts')
  return table
}
export function parseModels(json: any, keys: readonly Model[]): Members {
  const h = json?.hourly
  validGrid(h)
  const tables: Members = {}
  for (const key of keys) {
    const table: ForecastTable = {}
    const read = (name: string, i: number, lo = 0, hi = 100) => {
      const arr = h[name + '_' + MODEL_INFO[key][0]] ?? (keys.length === 1 ? h[name] : undefined)
      return clean(arr?.[i], lo, hi)
    }
    for (let i = 0; i < h.time.length; i++) {
      const temp = read('temperature_2m', i, -80, 55)
      if (!isNum(temp)) continue
      const x: Fields = {
        temp,
        wind: read('wind_speed_10m', i),
        dir: read('wind_direction_10m', i, 0, 360),
        cloud: read('cloud_cover', i),
        pressure: read('pressure_msl', i, 850, 1100),
        rh: read('relative_humidity_2m', i),
        gust: read('wind_gusts_10m', i + 1, 0, 120),
        rain: read('precipitation', i + 1, 0, 300),
        pop: read('precipitation_probability', i + 1),
        snow: read('snowfall', i + 1, 0, 150),
      }
      table[h.time[i] * 1000] = x
    }
    if (Object.keys(table).length) tables[key] = table
  }
  if (!Object.keys(tables).length) throw Error('No model coverage')
  return tables
}
export function parseEnsemble(json: any, feed: EnsembleKey = 'ensemble'): EnsembleGroup[] {
  const h = json?.hourly
  validGrid(h)
  const systems = new Map<string, EnsembleGroup>()
  for (const [k, data] of Object.entries(h)) {
    const parts = k.match(/^(temperature_2m|precipitation|wind_speed_10m)(?:_member(\d+))?_(.+)$/)
    if (!parts || !Array.isArray(data)) continue
    const [, variable, member, name] = parts
    const system =
      systems.get(name) ?? ({ name, feed, count: 0, temp: {}, rain: {}, wind: {} } as EnsembleGroup)
    const axis = variable === 'temperature_2m' ? 'temp' : variable === 'wind_speed_10m' ? 'wind' : 'rain'
    const idx = +(member ?? 0)
    if (idx > 250) continue
    for (let i = 0; i < Math.min(h.time.length, data.length); i++) {
      const time = h.time[i] * 1000 - (axis === 'rain' ? HOUR : 0)
      const val = axis === 'temp' ? clean(data[i], -80, 55) : clean(data[i], 0, axis === 'rain' ? 300 : 100)
      if (!isNum(val)) continue
      const field = system[axis]!
      ;(field[time] ??= [])[idx] = val
      system.count = Math.max(system.count, idx + 1)
    }
    systems.set(name, system)
  }
  const groups = [...systems.values()].filter((g) => g.count > 1 && Object.keys(g.temp).length)
  if (!groups.length) throw Error('No ensemble members')
  return groups
}

// CAP polygons are latitude,longitude pairs, unlike GeoJSON.
export function insidePolygon(p: Place, polygon: string) {
  const points = polygon
    .trim()
    .split(/\s+/)
    .map((x) => x.split(',').map(Number))
  if (points.length < 3 || points.some((q) => q.length !== 2 || !q.every(isNum))) return false
  let inside = false
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [y1, x1] = points[j],
      [y2, x2] = points[i]
    if (
      Math.abs((p.lat - y1) * (x2 - x1) - (p.lon - x1) * (y2 - y1)) < 1e-10 &&
      p.lon >= Math.min(x1, x2) &&
      p.lon <= Math.max(x1, x2) &&
      p.lat >= Math.min(y1, y2) &&
      p.lat <= Math.max(y1, y2)
    )
      return true
    if (y1 > p.lat !== y2 > p.lat && p.lon < ((x2 - x1) * (p.lat - y1)) / (y2 - y1) + x1) inside = !inside
  }
  return inside
}
function matchArea(p: Place, a: any) {
  if (arr<string>(a?.polygon).some((s) => typeof s === 'string' && insidePolygon(p, s))) return true
  return arr<string>(a?.circle).some((circle) => {
    const [coords, radius] = String(circle).split(/\s+/)
    const [lat, lon] = coords.split(',').map(Number)
    return distance({ lat, lon }, p) <= +radius
  })
}
export function parseWarnings(s: string, p: Place, at: number) {
  const feed = objectXml(s)?.feed
  const issued = Date.parse(feed?.updated)
  if (!validTime(issued) || issued > at + 15 * MIN || issued < at - 24 * HOUR || !s.includes('</feed>'))
    throw Error('Warning feed unavailable or out of date')
  const warnings: Warning[] = []
  for (const entry of arr<any>(feed.entry)) {
    const a = entry.content?.alert
    if (!a) throw Error('Malformed CAP entry')
    if (a.status !== 'Actual' || a.scope !== 'Public' || !['Alert', 'Update'].includes(a.msgType)) continue
    const infos = arr<any>(a.info)
    const en = infos.find((i) => i.language?.startsWith('en')) ?? infos[0]
    const fi = infos.find((i) => i.language?.startsWith('fi')) ?? en
    const start = Date.parse(en?.onset ?? en?.effective ?? a.sent),
      end = Date.parse(en?.expires)
    if (!validTime(start) || !validTime(end)) throw Error('Missing warning dates')
    if (end <= at || start > at + 6 * 24 * HOUR) continue
    const areas = arr<any>(en.area)
    if (!areas.length || areas.some((v) => !v.polygon && !v.circle)) throw Error('Incomplete warning areas')
    const match = areas.findIndex((area) => matchArea(p, area))
    if (match < 0) continue
    const info = (i: any): AlertInfo => ({
      headline: safeText(i.headline),
      description: safeText(i.description),
      instruction: safeText(i.instruction),
      event: safeText(i.event),
      area: safeText(arr<any>(i.area)[match]?.areaDesc),
    })
    warnings.push({ id: a.identifier, start, end, severity: en.severity, en: info(en), fi: info(fi) })
  }
  return { warnings: warnings.sort((a, b) => a.start - b.start), issued }
}

// The FMI lightning stream contains a positive multiplicity on the first
// stroke of each flash, and zero on subsequent strokes. Keep one point per
// flash. A malformed or truncated response must not be interpreted as clear.
export function parseLightning(s: string, place: Place, at: number): Lightning {
  const root = objectXml(s)?.FeatureCollection
  const items = arr<any>(root?.member)
  const through = Math.floor(at / MIN) * MIN
  const from = through - 90 * MIN
  if (
    !root ||
    !s.includes('</wfs:FeatureCollection>') ||
    Number(root['@_numberMatched']) !== items.length ||
    Number(root['@_numberReturned']) !== items.length ||
    !(Date.parse(root['@_timeStamp']) >= through - 10 * MIN)
  )
    throw Error('Incomplete lightning response')
  const flashes: Flash[] = []
  for (const item of items) {
    const row = item?.BsWfsElement
    const n = Number(row?.ParameterValue)
    const time = Date.parse(row?.Time)
    const [lat, lon] = numbers(row?.Location?.Point?.pos)
    if (
      row?.ParameterName !== 'multiplicity' ||
      !Number.isInteger(n) ||
      n < 0 ||
      !validTime(time) ||
      !isNum(clean(lat, -90, 90)) ||
      !isNum(clean(lon, -180, 180))
    )
      throw Error('Missing lightning attributes')
    if (n === 0 || time < from || time > through) continue
    const km = distance(place, { lat, lon })
    if (km <= 60) flashes.push({ time, lat, lon, distance: km })
  }
  return { from, through, flashes: flashes.sort((a, b) => a.time - b.time) }
}

export function recentFlashes(feed: Lightning | undefined, at: number, frame: number) {
  if (
    !feed ||
    at - feed.through > 10 * MIN ||
    feed.through > at + MIN ||
    frame < feed.from + 15 * MIN ||
    frame > feed.through
  )
    return
  return feed.flashes.filter((f) => f.time <= frame && f.time > frame - 15 * MIN)
}

// Use one reporting station and timestamp throughout. The urban network
// reports measured hourly concentrations. It uses a different AQ index
// from CAMS, so only concentrations are shown alongside the model.
export function parseUrbanAir(s: string, place: Place, at: number): AirReading | undefined {
  const root = objectXml(s)?.FeatureCollection
  if (!root || !s.includes('</wfs:FeatureCollection>')) throw Error('Incomplete air observations')
  if (Number(root['@_numberMatched']) === 0 && !root.member) return
  const obs = arr<any>(root.member)[0]?.GridSeriesObservation
  const grid = obs?.result?.MultiPointCoverage
  const points = arr<any>(obs?.featureOfInterest?.SF_SpatialSamplingFeature?.shape?.MultiPoint?.pointMember)
  const stationNames = new Map<string, string>()
  const key = (a: number, b: number) => a.toFixed(5) + ',' + b.toFixed(5)
  for (const item of points) {
    const [lat, lon] = numbers(item.Point?.pos)
    const title = safeText(item.Point?.name)
    if (title && isNum(lat) && isNum(lon)) stationNames.set(key(lat, lon), title)
  }
  const positions = numbers(grid?.domainSet?.SimpleMultiPoint?.positions)
  const data = numbers(grid?.rangeSet?.DataBlock?.doubleOrNilReasonTupleList)
  const names: string[] = arr<any>(grid?.rangeType?.DataRecord?.field).map((f) =>
    String(f['@_name']).toLowerCase(),
  )
  if (
    !points.length ||
    !names.includes('pm25_pt1h_avg') ||
    positions.length % 3 !== 0 ||
    data.length !== (names.length * positions.length) / 3
  )
    throw Error('Unknown air observation layout')
  const candidates: AirReading[] = []
  for (let i = 0; i < positions.length / 3; i++) {
    const lat = positions[i * 3],
      lon = positions[i * 3 + 1],
      time = positions[i * 3 + 2] * 1000
    const station = stationNames.get(key(lat, lon)),
      km = distance(place, { lat, lon })
    if (!station || km > 15 || !validTime(time) || time > at || at - time > 3 * HOUR) continue
    const read = (name: string) => {
      const j = names.indexOf(name + '_pt1h_avg')
      return j < 0 ? undefined : clean(data[i * names.length + j], 0, 10000)
    }
    const values = {
      pm2_5: read('pm25'),
      pm10: read('pm10'),
      nitrogen_dioxide: read('no2'),
      ozone: read('o3'),
    }
    if (!isNum(values.pm2_5) && !isNum(values.pm10)) continue
    candidates.push({ station, distance: km, time, ...values })
  }
  return candidates.sort(
    (a, b) => b.time - a.time || Number(isNum(b.pm2_5)) - Number(isNum(a.pm2_5)) || a.distance - b.distance,
  )[0]
}
