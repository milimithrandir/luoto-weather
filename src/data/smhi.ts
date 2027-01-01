// Comparison only. These forecasts must not enter the blend or a replay.
// SMHI SNOW 1g v1, https://opendata.smhi.se/metfcst/snow1gv1/parameters
import { clean, isNum } from '../core/math.ts'
import { atHour, distance, HOUR, MIN } from '../core/time.ts'
import type { ForecastTable, Place } from '../core/types.ts'

const endpoint = 'https://opendata-download-metfcst.smhi.se/api/category/snow1g/version/1/geotype/point'
const params = 'air_temperature,wind_speed,wind_speed_of_gust,precipitation_amount_mean_deterministic'
export function smhiUrl(p: Place) {
  return `${endpoint}/lon/${p.lon.toFixed(4)}/lat/${p.lat.toFixed(4)}/data.json?parameters=${params}`
}
type SnowPoint = {
  geometry: { type: string; coordinates: number[] }
  referenceTime: string
  createdTime: string
  timeSeries: { time: string; intervalParametersStartTime: string; data: Record<string, unknown> }[]
}
export interface SwedishForecast {
  created: number
  reference: number
  km: number
  table: ForecastTable
}

export function parseSmhi(input: SnowPoint, p: Place, at: number): SwedishForecast {
  const [lon, lat] = input.geometry.coordinates
  const km = distance(p, { lon, lat })
  if (input.geometry.type !== 'Point' || !isNum(lon) || !isNum(lat) || !isNum(km) || km > 5)
    throw Error('Outside the SMHI grid')
  const reference = Date.parse(input.referenceTime),
    created = Date.parse(input.createdTime)
  // SNOW can start at :30. Reference time timestamps the model cycle,
  // while all individual valid times still land on the hour.
  if (
    ![reference, created].every((t) => isNum(t) && t <= at + 5 * MIN && at - t < 6 * HOUR) ||
    created < reference
  )
    throw Error('SMHI forecast time is outside the permitted window')
  const table: ForecastTable = {}
  let previous = reference - HOUR
  for (const entry of input.timeSeries) {
    const t = Date.parse(entry.time)
    if (!isNum(t) || t % HOUR || t < reference || t <= previous) throw Error('Unexpected SMHI time axis')
    previous = t
    const f = entry.data
    const temp = clean(f.air_temperature, -70, 55),
      wind = clean(f.wind_speed, 0, 85),
      gust = clean(f.wind_speed_of_gust, 0, 120)
    if (isNum(temp) || isNum(wind)) table[t] = { temp, wind }
    if (isNum(gust)) (table[t] ??= {}).gust = gust
    // Temperature, wind and gusts are stamped at the valid time.
    // The accumulation ends then. A kg/m² equals a millimetre of water.
    const start = Date.parse(entry.intervalParametersStartTime)
    const rain = clean(f.precipitation_amount_mean_deterministic, 0, 250)
    if (t - start === HOUR && isNum(rain)) (table[start] ??= {}).rain = rain
  }
  if (!Object.entries(table).some(([t, row]) => +t > atHour(at) && isNum(row.temp)))
    throw Error('Missing SMHI temperature series')
  return { created, reference, km, table }
}

// The public response specifies an hour of cache lifetime. Reuse an in-flight
// request across tab changes. Keep outages from causing a request every render.
const cache = new Map<string, { at: number; until: number; job: Promise<SwedishForecast | undefined> }>()
export function swedishForecast(place: Place, at: number) {
  const url = smhiUrl(place)
  const hit = cache.get(url)
  if (hit && at < hit.until && at >= hit.at) return hit.job
  const job = fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(9000) })
    .then(async (response) => {
      if (!response.ok) throw Error('SMHI forecast unavailable')
      const point = parseSmhi(await response.json(), place, at)
      const entry = cache.get(url)
      if (entry?.job === job)
        entry.until = Math.min(entry.until, Math.min(point.created, point.reference) + 6 * HOUR)
      return point
    })
    .catch(() => {
      const entry = cache.get(url)
      if (entry?.job === job) entry.until = at + 10 * MIN
      return undefined
    })
  if (cache.size >= 20) cache.delete(cache.keys().next().value!)
  cache.set(url, { at, until: at + HOUR, job })
  return job
}
