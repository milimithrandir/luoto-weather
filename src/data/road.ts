// Fintraffic provides two distinct products. Never treat a segment
// forecast or its 0 h analysis as a measurement from a physical sensor.
import { clean, isNum } from '../core/math.ts'
import { HOUR, MIN, distance } from '../core/time.ts'
import type { Place } from '../core/types.ts'

type Coordinates = Pick<Place, 'lat' | 'lon'>
type Link = { id: string; name: string; distance: number }
type Position = [number, number, ...number[]]
type Location = {
  id: number | string
  properties: { name?: string; description?: string; collectionStatus?: string; state?: string | null }
  geometry: { type: string; coordinates: unknown }
}
type Geo = { features?: Location[] }
type Reading = {
  id: number
  stationId: number
  name: string
  unit: string
  value: number
  measuredTime: string
}
type Observation = { id: number; sensorValues?: Reading[] }
type Forecast = { time: string; type: string; roadTemperature?: number; roadCondition?: string }
type Section = { id: string; dataUpdatedTime: string; forecasts?: Forecast[] }
export type RoadObservation = Link & { time: number; sensorValues: number[]; air?: number }
export type RoadForecast = Link & {
  updated: number
  points: { time: number; temp: number; condition?: string }[]
}
type Loader = (path: string, ttl: number) => Promise<unknown>

const api = 'https://tie.digitraffic.fi/api/weather/v2/'
const cached = new Map<string, { expires: number; data: Promise<unknown> }>()
export const roadRequest: Loader = (path, ttl) => {
  const prior = cached.get(path)
  if (prior && prior.expires > Date.now()) return prior.data
  const data = fetch(api + path, {
    credentials: 'omit',
    signal: AbortSignal.timeout(8000),
    headers: { 'Digitraffic-User': 'milimithrandir/LuotoWeather 1.0' },
  }).then((response) => {
    if (!response.ok) throw Error('Road weather unavailable')
    return response.json()
  })
  // Cache metadata for half a day. Short-lived failures are shared too.
  const entry = { data, expires: Date.now() + ttl }
  data.catch(() => {
    entry.expires = Date.now() + MIN
  })
  cached.set(path, entry)
  if (cached.size > 40) cached.delete(cached.keys().next().value!)
  return data
}

const isCoordinate = (pos: unknown): pos is Position =>
  Array.isArray(pos) && isNum(pos[0]) && Math.abs(pos[0]) <= 180 && isNum(pos[1]) && Math.abs(pos[1]) <= 90

export function roadStations(input: Geo, p: Coordinates): Link[] {
  return (input.features ?? [])
    .flatMap(({ geometry: g, id, properties: m }) => {
      if (
        !g ||
        g.type !== 'Point' ||
        !isCoordinate(g.coordinates) ||
        !Number.isSafeInteger(id) ||
        m?.collectionStatus !== 'GATHERING' ||
        !m.name ||
        /test|testi|koeasema/i.test(m.name) ||
        (m.state && !['OK', 'OK_FAULT_DOUBT_CANCELLED', 'REPAIR_MAINTENANCE_DONE'].includes(m.state))
      )
        return []
      const [lon, lat] = g.coordinates
      const km = distance(p, { lat, lon })
      return km <= 15 ? [{ id: String(id), name: m.name.replaceAll('_', ' '), distance: km }] : []
    })
    .sort((a, b) => a.distance - b.distance)
}

export function roadReading(source: Link, data: Observation, at: number): RoadObservation | undefined {
  if (String(data?.id) !== source.id || !Array.isArray(data.sensorValues)) return
  const readings = data.sensorValues
    .flatMap((s) => {
      if (s.stationId !== data.id || s.unit !== '°C') return []
      const key = (
        { 1: 'ILMA', 3: 'TIE_1', 5: 'TIE_2', 101: 'TIE_3', 111: 'TIE_4' } as Record<number, string>
      )[s.id]
      const time = Date.parse(s.measuredTime),
        value = clean(s.value, -65, 85)
      if (!key || s.name !== key || !isNum(value) || !isNum(time) || time > at + MIN || at - time > 20 * MIN)
        return []
      return [{ time, value, air: s.id === 1, key }]
    })
    .sort((a, b) => b.time - a.time)
  const time = readings.find((v) => !v.air)?.time
  if (!time) return
  // Only compare sensors sampled at the same instant.
  const simultaneous = readings.filter((v) => v.time === time)
  const sensorValues = Array.from(
    new Map(simultaneous.filter((v) => !v.air).map((v) => [v.key, v.value])).values(),
  ).sort((a, b) => a - b)
  return { ...source, time, sensorValues, air: simultaneous.find((v) => v.air)?.value }
}

// Use the nearest point along each polyline, including between its vertices.
// The local plane locates the projection. Final distances are great-circle.
function lineDistance(line: unknown, p: Coordinates) {
  if (!Array.isArray(line)) return Infinity
  const scale = Math.cos((p.lat * Math.PI) / 180)
  let min = Infinity
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1],
      b = line[i]
    if (!isCoordinate(a) || !isCoordinate(b)) continue
    const dx = (b[0] - a[0]) * scale,
      dy = b[1] - a[1]
    const ratio = ((p.lon - a[0]) * scale * dx + (p.lat - a[1]) * dy) / (dx * dx + dy * dy || 1)
    const t = Math.max(0, Math.min(1, ratio))
    min = Math.min(min, distance(p, { lat: a[1] + t * dy, lon: a[0] + t * (b[0] - a[0]) }))
  }
  return min
}
export function roadSection(data: Geo, p: Coordinates): Link | undefined {
  return (data.features ?? [])
    .flatMap(({ geometry: g, id, properties: m }) => {
      if (!g || !m?.description || typeof id !== 'string' || !/^\d{5}_\d{3}_\d{5}_\d_\d$/.test(id)) return []
      const paths =
        g.type === 'LineString'
          ? [g.coordinates]
          : g.type === 'MultiLineString' && Array.isArray(g.coordinates)
            ? g.coordinates
            : []
      const km = paths.reduce<number>((d, line) => Math.min(d, lineDistance(line, p)), Infinity)
      return km <= 5 ? [{ name: m.description, id, distance: km }] : []
    })
    .sort((a, b) => a.distance - b.distance)[0]
}
export function roadOutlook(section: Link, body: Section, at: number): RoadForecast | undefined {
  if (body?.id !== section.id || !Array.isArray(body.forecasts)) return
  const updated = Date.parse(body.dataUpdatedTime)
  if (!isNum(updated) || updated > at + MIN || at - updated > 90 * MIN) return
  const points = body.forecasts
    .flatMap((v) => {
      const temp = clean(v.roadTemperature, -65, 85)
      const time = Date.parse(v.time)
      if (!isNum(time) || time <= at || time > at + 12 * HOUR || v.type !== 'FORECAST' || !isNum(temp))
        return []
      return [{ time, temp, condition: v.roadCondition }]
    })
    .sort((a, b) => a.time - b.time)
  if (points.length)
    return {
      ...section,
      updated,
      points: points.filter((v, i) => !i || points[i - 1].time !== v.time).slice(0, 4),
    }
}
export async function roadWeather(place: Place, at: number, read: Loader = roadRequest) {
  const stationTask = async () => {
    const options = roadStations((await read('stations', 12 * HOUR)) as Geo, place)
    for (const candidate of options.slice(0, 2)) {
      try {
        const body = (await read('stations/' + candidate.id + '/data', 5 * MIN)) as Observation
        const reading = roadReading(candidate, body, at)
        if (reading) return reading
      } catch {
        /* A second independent station can still be reporting. */
      }
    }
  }
  const linkTask = async () => {
    const { lat, lon } = place,
      x = 0.046 / Math.cos((lat * Math.PI) / 180),
      y = 0.046
    const area =
      'xMin=' +
      (lon - x).toFixed(4) +
      '&yMin=' +
      (lat - y).toFixed(4) +
      '&xMax=' +
      (lon + x).toFixed(4) +
      '&yMax=' +
      (lat + y).toFixed(4)
    const section = roadSection((await read('forecast-sections?' + area, 12 * HOUR)) as Geo, place)
    if (!section) return
    const data = (await read('forecast-sections/' + section.id + '/forecasts', 5 * MIN)) as Section
    return roadOutlook(section, data, at)
  }
  const [reading, forecast] = await Promise.all([
    stationTask().catch(() => undefined),
    linkTask().catch(() => undefined),
  ])
  return { reading, forecast }
}
