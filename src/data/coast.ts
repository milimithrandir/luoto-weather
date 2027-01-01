// FMI's 14 mareographs, from the station identifiers and coordinates in
// fmi::observations::mareograph::instant on 1 January 2027. Both requests
// use the same station. An inland place will not produce a marine request.
import { clean, isNum } from '../core/math.ts'
import { atHour, distance, HOUR, MIN, iso, midnight } from '../core/time.ts'
import type { Place } from '../core/types.ts'
import { pointCoverage } from './parsers.ts'
import { apiUrls } from './load.ts'

export const gauges = [
  { id: 100539, name: 'Kemi Ajos', lat: 65.67337, lon: 24.51526 },
  { id: 100540, name: 'Raahe Lapaluoto', lat: 64.6663, lon: 24.40708 },
  { id: 100669, name: 'Porvoo Emäsalo Vaarlahti', lat: 60.20579, lon: 25.62509 },
  { id: 132310, name: 'Helsinki Kaivopuisto', lat: 60.15363, lon: 24.95622 },
  { id: 134223, name: 'Vaasa Vaskiluoto', lat: 63.0815, lon: 21.57118 },
  { id: 134224, name: 'Rauma Petäjäs', lat: 61.1339, lon: 21.44263 },
  { id: 134225, name: 'Turku Ruissalo Saaronniemi', lat: 60.42828, lon: 22.10053 },
  { id: 134248, name: 'Oulu Toppila', lat: 65.0403, lon: 25.4182 },
  { id: 134250, name: 'Pietarsaari Leppäluoto', lat: 63.70857, lon: 22.68958 },
  { id: 134251, name: 'Kaskinen Ådskär', lat: 62.34395, lon: 21.21483 },
  { id: 134252, name: 'Föglö Degerby', lat: 60.03188, lon: 20.38482 },
  { id: 134253, name: 'Hanko Pikku Kolalahti', lat: 59.82287, lon: 22.97658 },
  { id: 134254, name: 'Hamina Pitäjänsaari', lat: 60.56277, lon: 27.1792 },
  { id: 134266, name: 'Pori Mäntyluoto Kallo', lat: 61.59438, lon: 21.46343 },
]

type Gauge = (typeof gauges)[number]
type Product = 'reading' | 'prediction'
export type Datum = 'n2000' | 'mw'
export type SeaSample = {
  time: number
  n2000?: number
  mw?: number
  water?: number
}
export type Series = { issued: number; points: SeaSample[] }
export type SeaData = { station: Gauge & { distance: number }; reading?: Series; prediction?: Series }

export function gaugeFor(place: Place) {
  return gauges
    .map((station) => ({ ...station, distance: distance(station, place) }))
    .filter((site) => site.distance <= 25)
    .sort((a, b) => a.distance - b.distance)[0] as SeaData['station'] | undefined
}
export function coastURL(station: Gauge, product: Product, at: number) {
  const reading = product === 'reading'
  const start = atHour(at) - (reading ? 12 * HOUR : 0)
  const end = reading ? Math.floor(at / (5 * MIN)) * 5 * MIN : atHour(at) + 120 * HOUR
  const type = reading ? 'observations::mareograph::instant' : 'forecast::sealevel::point'
  const query = new URLSearchParams({
    service: 'WFS',
    version: '2.0.0',
    request: 'getFeature',
    storedquery_id: 'fmi::' + type + '::multipointcoverage',
    fmisid: String(station.id),
    starttime: iso(start),
    endtime: iso(end),
    timestep: reading ? '5' : '60',
  })
  return apiUrls.wfs + '?' + query.toString()
}

export function parseCoast(text: string, station: Gauge, product: Product): Series {
  const { positions, names, issued, data } = pointCoverage(text)
  const reading = product === 'reading'
  const colN = names.indexOf(reading ? 'WLEVN2K_PT1S_INSTANT' : 'SeaLevelN2000')
  const colM = names.indexOf(reading ? 'WATLEV' : 'SeaLevel')
  const colT = names.indexOf('TW')
  if (!issued || (colN < 0 && colM < 0)) throw Error('Missing FMI sea levels')
  const times = new Map<number, SeaSample>()
  // Observations are supplied in mm. Forecast heights are already in cm.
  // Never infer one reference level from the other. The difference depends
  // on both the station and the year.
  const scale = reading ? 10 : 1
  for (let i = 0; i < positions.length / 3; i++) {
    const [lat, lon, t] = positions.slice(i * 3, i * 3 + 3)
    const time = t * 1000
    const km = distance({ lat, lon }, station)
    if (!isNum(km) || km > 0.15 || !isNum(time) || time % (reading ? MIN : HOUR) !== 0) continue
    const field = (col: number) =>
      col < 0 ? undefined : clean(data[i * names.length + col] / scale, -350, 450)
    const mw = field(colM),
      n2000 = field(colN)
    if (!isNum(mw) && !isNum(n2000)) continue
    const water = reading && colT >= 0 ? clean(data[i * names.length + colT], -3, 40) : undefined
    times.set(time, { time, mw, n2000, water })
  }
  if (!times.size) throw Error('No matching sea level location or dates')
  return { issued, points: [...times.values()].sort((a, b) => a.time - b.time) }
}

type Fetcher = (station: Gauge, product: Product, at: number) => Promise<Series>
const cache = new Map<string, { at: number; job: Promise<Series> }>()
const request: Fetcher = (station, product, at) => {
  const key = station.id + product
  const hit = cache.get(key)
  const life = (product === 'reading' ? 5 : 60) * MIN
  if (hit && at >= hit.at && at - hit.at < life) return hit.job
  const job = fetch(coastURL(station, product, at), {
    credentials: 'omit',
    signal: AbortSignal.timeout(8000),
  })
    .then(async (response) => {
      if (!response.ok) throw Error('Sea level feed unavailable')
      return parseCoast(await response.text(), station, product)
    })
    .catch((error) => {
      if (cache.get(key)?.job === job) cache.delete(key)
      throw error
    })
  cache.set(key, { at, job })
  return job
}
export async function coastalData(
  place: Place,
  at: number,
  loader: Fetcher = request,
): Promise<SeaData | undefined> {
  const station = gaugeFor(place)
  if (!station) return
  const [reading, prediction] = await Promise.all(
    (['reading', 'prediction'] as const).map(async (product) => {
      try {
        return await loader(station, product, at)
      } catch {
        return undefined
      }
    }),
  )
  return { station, reading, prediction }
}

export type SeaPoint = { time: number; level: number; water?: number; observed: boolean }
export function seaOutlook(data: SeaData, at: number, datum: Datum) {
  // Recheck freshness on every render, including after the computer wakes.
  const { reading, prediction } = data
  const end = midnight(at, 5)
  function select(set: Series | undefined, observed: boolean) {
    if (!set || set.issued > at + MIN || at - set.issued > (observed ? 20 * MIN : 18 * HOUR)) return []
    const points: SeaPoint[] = []
    for (const s of set.points) {
      const level = s[datum]
      if (!isNum(level)) continue
      if (observed ? s.time > at || s.time < at - 12 * HOUR : s.time <= at || s.time >= end) continue
      points.push({ time: s.time, level, observed, water: s.water })
    }
    return points
  }
  const obs = select(reading, true)
  const last = obs.at(-1)
  const current = last && at - last.time <= 20 * MIN ? last : undefined
  // Hourly points keep keyboard travel through the time series short.
  const history = current ? obs.filter((v) => v.time % HOUR === 0 || v === current) : []
  const forecast = select(prediction, false)
  const upcoming = forecast.filter((v) => v.time <= at + 24 * HOUR)
  const complete = upcoming.length === 24 && upcoming.every((v, i) => v.time === atHour(at) + (i + 1) * HOUR)
  const peak = complete ? upcoming.reduce((a, b) => (a.level >= b.level ? a : b)) : undefined
  const low = complete ? upcoming.reduce((a, b) => (a.level <= b.level ? a : b)) : undefined
  return { current, history, forecast, peak, low, issued: forecast.length ? prediction?.issued : undefined }
}
