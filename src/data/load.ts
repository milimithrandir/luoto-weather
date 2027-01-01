import { inspectRuns, filterStale } from './runs.ts'
import type { Bundle, FeedKey, Lang, Model, Place, Receipt } from '../core/types.ts'
import {
  airKeys,
  HELSINKI,
  MODEL_INFO,
  cities,
  globals,
  machine,
  regional,
  ensembleLists,
  groups,
} from '../core/types.ts'
import { atHour, DAY, HOUR, iso, keyFor, MIN, withinFinland } from '../core/time.ts'
import { isNum } from '../core/math.ts'
import {
  parseAir,
  parseUrbanAir,
  parseLightning,
  parseEnsemble,
  parseFmi,
  parseMet,
  parseModels,
  parseNowcast,
  parseStations,
  parseWarnings,
} from './parsers.ts'

export const USER_AGENT = 'LuotoWeather/1.0 (+https://github.com/milimithrandir/luoto-weather)'
export const apiUrls = {
  met: 'https://api.met.no/weatherapi/locationforecast/2.0/complete',
  nowcast: 'https://api.met.no/weatherapi/nowcast/2.0/complete',
  alerts: 'https://alerts.fmi.fi/cap/feed/atom_en-GB.xml',
  wfs: 'https://opendata.fmi.fi/wfs',
  observations: 'https://opendata.fmi.fi/timeseries',
  forecast: 'https://api.open-meteo.com/v1/forecast',
  ensemble: 'https://ensemble-api.open-meteo.com/v1/ensemble',
  air: 'https://air-quality-api.open-meteo.com/v1/air-quality',
  search: 'https://geocoding-api.open-meteo.com/v1/search',
}
function url(base: string, args: Record<string, string | number>) {
  const u = new URL(base)
  for (const [k, v] of Object.entries(args)) u.searchParams.set(k, String(v))
  return u.toString()
}
const fieldNames =
  'temperature_2m,wind_speed_10m,precipitation,precipitation_probability,cloud_cover,wind_gusts_10m,wind_direction_10m,snowfall,relative_humidity_2m,pressure_msl'
export const directions = (p: Place) => ({ lat: p.lat.toFixed(4), lon: p.lon.toFixed(4) })
export function observationUrl(p: Place, at: number, historyStation?: number) {
  const baseTime = Math.floor(at / (10 * MIN)) * 10 * MIN
  const main = { producer: 'opendata', precision: 'double', tz: 'UTC', format: 'json' }
  return historyStation
    ? url(apiUrls.observations, {
        ...main,
        fmisid: historyStation,
        starttime: iso(atHour(at) - 6 * DAY),
        endtime: iso(atHour(at)),
        timestep: 60,
        param: 'utctime,fmisid,stationname,stationlat,stationlon,t2m,ws_10min,r_1h',
      })
    : url(apiUrls.observations, {
        ...main,
        latlon: keyFor(p),
        maxdistance: 55000,
        numberofstations: 5,
        starttime: iso(atHour(at) - 25 * HOUR),
        endtime: iso(baseTime),
        timestep: 10,
        param:
          'utctime,fmisid,stationname,stationlat,stationlon,t2m,ws_10min,r_1h,rh,p_sea,vis,n_man,wawa,ri_10min,wd_10min,wg_10min,td,snow_aws',
      })
}
export function urls(place: Place, at: number): Record<FeedKey, string> {
  if (!withinFinland(place)) throw Error('Invalid location')
  const latlon = keyFor(place)
  function box(km: number) {
    const dy = (km + 1) / 110,
      dx = dy / Math.cos(((place.lat + dy) * Math.PI) / 180)
    return [place.lon - dx, place.lat - dy, place.lon + dx, place.lat + dy].map((v) => v.toFixed(4)).join(',')
  }
  const pointObservations = { service: 'WFS', version: '2.0.0', request: 'getFeature' }
  const through = Math.floor(at / MIN) * MIN
  const fmi = {
    service: 'WFS',
    version: '2.0.0',
    request: 'getFeature',
    latlon,
    timestep: 60,
    starttime: iso(atHour(at) - 3 * HOUR),
    endtime: iso(atHour(at) + 126 * HOUR),
  }
  const base = 'Temperature,WindSpeedMS,WindDirection,Humidity,TotalCloudCover,Pressure,Precipitation1h'
  const om = {
    latitude: place.lat.toFixed(4),
    longitude: place.lon.toFixed(4),
    timeformat: 'unixtime',
    wind_speed_unit: 'ms',
    past_hours: 4,
    forecast_hours: 130,
  }
  function modelUrl(list: readonly Model[]) {
    return url(apiUrls.forecast, {
      ...om,
      models: list.map((m) => MODEL_INFO[m][0]).join(','),
      hourly: fieldNames,
    })
  }
  return {
    obs: observationUrl(place, at),
    lightning: url(apiUrls.wfs, {
      ...pointObservations,
      storedquery_id: 'fmi::observations::lightning::simple',
      parameters: 'multiplicity',
      starttime: iso(through - 90 * MIN),
      endtime: iso(through),
      bbox: box(60),
    }),
    stationAir: url(apiUrls.wfs, {
      ...pointObservations,
      storedquery_id: 'urban::observations::airquality::hourly::multipointcoverage',
      parameters: 'PM25_PT1H_avg,PM10_PT1H_avg,NO2_PT1H_avg,O3_PT1H_avg',
      starttime: iso(atHour(at) - 3 * HOUR),
      endtime: iso(atHour(at)),
      timestep: 60,
      bbox: box(15),
    }),
    air: url(apiUrls.air, {
      latitude: om.latitude,
      longitude: om.longitude,
      timeformat: 'unixtime',
      forecast_days: 7,
      hourly: airKeys.join(','),
    }),
    fmi: url(apiUrls.wfs, {
      ...fmi,
      storedquery_id: 'fmi::forecast::edited::weather::scandinavia::point::multipointcoverage',
      parameters:
        base + ',PoP,HourlyMaximumGust,WeatherSymbol3,PrecipitationForm,ProbabilityThunderstorm,FogIntensity',
    }),
    meps: url(apiUrls.wfs, {
      ...fmi,
      storedquery_id: 'fmi::forecast::meps::surface::point::multipointcoverage',
      parameters: base + ',WindGust,Visibility',
    }),
    met: url(apiUrls.met, directions(place)),
    nowcast: url(apiUrls.nowcast, directions(place)),
    globals: modelUrl(globals),
    regional: modelUrl(regional),
    machine: modelUrl(machine),
    ensemble: url(apiUrls.ensemble, {
      ...om,
      hourly: 'temperature_2m,precipitation,wind_speed_10m',
      models: ensembleLists.ensemble.join(','),
    }),
    supplement: url(apiUrls.ensemble, {
      ...om,
      hourly: 'temperature_2m,precipitation,wind_speed_10m',
      models: ensembleLists.supplement.join(','),
    }),
    alerts: apiUrls.alerts,
  }
}
export const refreshMins: Record<FeedKey, number> = {
  obs: 5,
  lightning: 5,
  stationAir: 30,
  fmi: 30,
  meps: 60,
  met: 30,
  nowcast: 5,
  globals: 60,
  regional: 45,
  machine: 120,
  ensemble: 150,
  supplement: 180,
  air: 180,
  alerts: 10,
}
const usefulMins: Record<FeedKey, number> = {
  obs: 75,
  lightning: 10,
  stationAir: 120,
  fmi: 420,
  meps: 360,
  met: 360,
  nowcast: 12,
  globals: 720,
  regional: 360,
  machine: 720,
  ensemble: 720,
  supplement: 720,
  air: 720,
  alerts: 15,
}
export const feedKeys = Object.keys(refreshMins) as FeedKey[]
type TextResponse = { body: string; expires?: number }
type NativeHandler = {
  postMessage: (input: { key: FeedKey; lat: string; lon: string }) => Promise<TextResponse>
}
declare global {
  interface Window {
    webkit?: {
      messageHandlers?: { weather?: NativeHandler; printReport?: { postMessage: (body: null) => void } }
    }
    __snapshot?: Bundle
  }
}
export const nativeBridge = () =>
  typeof window === 'undefined' ? undefined : window.webkit?.messageHandlers?.weather
export const isStandalone = () =>
  typeof window !== 'undefined' &&
  !nativeBridge() &&
  (location.protocol === 'file:' || location.origin === 'null')
export type Loader = (key: FeedKey, url: string, p: Place, signal: AbortSignal) => Promise<TextResponse>
export const request: Loader = async (key, link, place, signal) => {
  const bridge = nativeBridge()
  if (key === 'alerts' || key === 'met' || key === 'nowcast') {
    if (bridge) return await bridge.postMessage({ key, ...directions(place) })
    if (typeof window !== 'undefined' && (isStandalone() || key === 'alerts')) throw Error('native')
  }
  const headers: Record<string, string> = typeof window === 'undefined' ? { 'User-Agent': USER_AGENT } : {}
  const response = await fetch(link, { signal, headers, credentials: 'omit' })
  if (!response.ok) {
    if (response.status === 400 && isModelBatch(key)) {
      const message = (await response.text()).slice(0, 2000)
      const names = new URL(link).searchParams.get('models')?.split(',') ?? []
      const words = new Set(message.split(/[^A-Za-z0-9_]+/))
      const rejected = names.filter((name) => words.has(name))
      if (rejected.length === 1) throw new UnsupportedProduct(rejected[0])
    }
    throw Error('HTTP ' + response.status)
  }
  return {
    body: await response.text(),
    expires: Date.parse(response.headers.get('expires') ?? '') || undefined,
  }
}

export class UnsupportedProduct extends Error {
  product: string
  constructor(product: string) {
    super('Requested forecast product unavailable')
    this.product = product
  }
}
function isModelBatch(k: FeedKey) {
  return k === 'globals' || k === 'machine' || k === 'regional' || k === 'ensemble' || k === 'supplement'
}
// If a provider explicitly rejects one identifier, repeat the same query
// without that product. A single retry can recover a temporary gateway error
// on a cold model request. Do not retry rate limits, timeouts or invalid data.
async function loadGroup(
  loader: Loader,
  key: FeedKey,
  link: string,
  place: Place,
  signal: AbortSignal,
  retry: boolean,
) {
  const u = new URL(link)
  const models = u.searchParams.get('models')?.split(',') ?? []
  const requested = models.length
  while (!signal.aborted) {
    try {
      const payload = await loader(key, u.toString(), place, signal)
      const partial = models.length < requested
      if (partial && models.length === 1) {
        // Multi-model results have suffixes. A one-product response does not.
        const body = JSON.parse(payload.body)
        const aliases: Record<string, string> = {
          ecmwf_ifs025: 'ecmwf_ifs025_ensemble',
          icon_seamless: 'icon_seamless_eps',
          gfs_seamless: 'ncep_gefs_seamless',
        }
        const name =
          key === 'ensemble' || key === 'supplement' ? (aliases[models[0]] ?? models[0]) : models[0]
        if (body?.hourly) {
          body.hourly = Object.fromEntries(
            Object.entries(body.hourly).map(([field, v]) => [
              field === 'time' || field.endsWith('_' + name) ? field : field + '_' + name,
              v,
            ]),
          )
          return { ...payload, body: JSON.stringify(body), partial }
        }
      }
      return { ...payload, partial }
    } catch (error) {
      if (
        retry &&
        isModelBatch(key) &&
        !signal.aborted &&
        error instanceof Error &&
        (/^HTTP 50[234]$/.test(error.message) ||
          (error instanceof TypeError &&
            /^(Load failed|failed to fetch|fetch failed|networkerror when attempting to fetch resource\.)$/i.test(
              error.message,
            ))) &&
        (typeof navigator === 'undefined' || navigator.onLine !== false)
      ) {
        retry = false
        await new Promise((resolve) => setTimeout(resolve, 450))
        continue
      }
      if (
        !isModelBatch(key) ||
        !(error instanceof UnsupportedProduct) ||
        models.length < 2 ||
        !models.includes(error.product)
      )
        throw error
      models.splice(models.indexOf(error.product), 1)
      u.searchParams.set('models', models.join(','))
    }
  }
  throw Error('timeout')
}

function copyFeed(target: Bundle, old: Bundle, key: FeedKey) {
  if (key === 'obs') target.observations = old.observations
  else if (key === 'air') target.air = old.air
  else if (key === 'lightning') target.lightning = old.lightning
  else if (key === 'stationAir') target.stationAir = old.stationAir
  else if (key === 'alerts') target.warnings = old.warnings
  else if (key === 'ensemble' || key === 'supplement') {
    const prior = (old.ensemble ?? []).filter((s) => (s.feed ?? 'ensemble') === key)
    if (prior.length) target.ensemble = [...(target.ensemble ?? []), ...prior]
  } else if (key === 'nowcast') target.nowcast = old.nowcast
  else for (const s of groups[key]) if (old.members[s]) target.members[s] = old.members[s]
}
export function fill(bundle: Bundle, key: FeedKey, body: string): number | undefined {
  const { place, at } = bundle
  if (key === 'lightning') {
    bundle.lightning = parseLightning(body, place, at)
    return bundle.lightning.through
  }
  if (key === 'stationAir') {
    bundle.stationAir = parseUrbanAir(body, place, at)
    return bundle.stationAir?.time
  }
  if (key === 'air') {
    const table = parseAir(JSON.parse(body))
    if (!Object.keys(table).some((t) => +t >= atHour(at))) throw Error('No recent atmospheric forecasts')
    bundle.air = table
    return
  }
  if (key === 'obs') {
    const readings = parseStations(JSON.parse(body), place, at)
    if (!readings.length) throw Error('No local observations')
    const mostRecent = readings[readings.length - 1].time
    const relevant = readings.filter((x) => x.time >= mostRecent - 30 * MIN)
    const station = relevant.sort((a, b) => a.station.distance - b.station.distance || b.time - a.time)[0]
      .station
    const selected = readings.filter((r) => r.station.id === station.id)
    bundle.observations = selected
    return selected[selected.length - 1].time
  }
  if (key === 'alerts') {
    const { warnings, issued } = parseWarnings(body, place, at)
    bundle.warnings = warnings
    return issued
  }
  if (key === 'ensemble' || key === 'supplement') {
    const parsed = parseEnsemble(JSON.parse(body), key)
    bundle.ensemble = [...(bundle.ensemble ?? []), ...parsed]
    return
  }
  if (key === 'nowcast') {
    const { nowcast, issued } = parseNowcast(JSON.parse(body))
    if (at - issued > 15 * MIN || issued > at + 5 * MIN) throw Error('Outdated radar forecast')
    bundle.nowcast = nowcast
    return issued
  }
  if (key === 'fmi' || key === 'meps' || key === 'met') {
    const { table, issued } = key === 'met' ? parseMet(JSON.parse(body)) : parseFmi(body)
    if (isNum(issued) && (at - issued > 18 * HOUR || issued > at + 10 * MIN)) throw Error('Stale forecast')
    if (!Object.entries(table).some(([t, h]) => +t >= at && isNum(h.temp)))
      throw Error('No forecast coverage')
    bundle.members[key] = table
    return issued
  }
  Object.assign(bundle.members, parseModels(JSON.parse(body), groups[key]))
}
// A failed source cannot erase healthy ones. Expired nowcasts and CAP records
// are withheld, even when a longer range forecast is available offline.
export async function collect(
  place: Place,
  at: number,
  old?: Bundle,
  loader: Loader = request,
  externalSignal?: AbortSignal,
  runLookup = inspectRuns,
): Promise<Bundle> {
  if (old && keyFor(old.place) !== keyFor(place)) old = undefined
  const links = urls(place, at)
  const out: Bundle = { place, at, feeds: {}, members: {}, observations: [] }
  const runs = runLookup(at, old?.runs, externalSignal)
  await Promise.all(
    feedKeys.map(async (key) => {
      const stamp = old?.feeds[key]
      const age = stamp ? at - stamp.at : Infinity
      // IFS Europe runs at 00 and 06 UTC only. The global 0.25° ensemble
      // also has 12 and 18 UTC cycles. Swap only with a verified newer run.
      const meta = key === 'ensemble' ? await runs : undefined
      const globalIFS = !!(
        meta?.ifsmean?.stale &&
        meta.ifsmean.init &&
        meta.ensIFS?.stale === false &&
        meta.ensIFS.init &&
        meta.ensIFS.init > meta.ifsmean.init
      )
      const changeGrid =
        !stamp?.error &&
        ((globalIFS && !stamp?.globalIFS) ||
          (stamp?.globalIFS && meta?.ensIFS?.stale && meta.ifsmean?.stale === false))
      if (
        !changeGrid &&
        old &&
        stamp &&
        age >= 0 &&
        stamp.next &&
        at < stamp.next &&
        age < usefulMins[key] * MIN &&
        !(stamp.error === 'native' && nativeBridge())
      ) {
        copyFeed(out, old, key)
        out.feeds[key] = { ...stamp, cached: !stamp.error || !!stamp.cached }
        return
      }
      const timer = AbortSignal.timeout(key === 'ensemble' || key === 'supplement' ? 12000 : 9000)
      const signal = externalSignal ? AbortSignal.any([externalSignal, timer]) : timer
      try {
        const usable = stamp && (!stamp.error || stamp.cached) && age >= 0 && age < usefulMins[key] * MIN
        const link = globalIFS ? links[key].replace('ecmwf_ifs_europe_ensemble', 'ecmwf_ifs025') : links[key]
        const payload = await loadGroup(loader, key, link, place, signal, !usable)
        if (signal.aborted) throw Error('timeout')
        const issued = fill(out, key, payload.body)
        const next = Math.max(
          at + refreshMins[key] * MIN,
          key === 'met' || key === 'nowcast' ? (payload.expires ?? 0) : 0,
        )
        out.feeds[key] = {
          at,
          issued,
          next,
          ...(globalIFS ? { globalIFS } : {}),
          ...(payload.partial ? { partial: true } : {}),
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'unavailable'
        const keep =
          old &&
          stamp &&
          (!stamp.error || stamp.cached) &&
          age >= 0 &&
          age < usefulMins[key] * MIN &&
          key !== 'alerts' &&
          key !== 'lightning' &&
          key !== 'nowcast'
        if (keep && old) copyFeed(out, old, key)
        const state: Receipt = keep ? { ...stamp, cached: true } : { at }
        out.feeds[key] = { ...state, error: message, next: at + (message === 'native' ? 60 : 3) * MIN }
      }
    }),
  )
  out.ensemble?.sort((a, b) => a.name.localeCompare(b.name))
  out.runs = await runs
  filterStale(out)
  for (const key of ['globals', 'regional', 'machine', 'ensemble', 'supplement'] as const) {
    const stamp = out.feeds[key]
    if (!stamp || stamp.error) continue
    stamp.partial =
      key === 'ensemble' || key === 'supplement'
        ? (out.ensemble?.filter((g) => g.feed === key).length ?? 0) < ensembleLists[key].length
        : groups[key].some((id) => !out.members[id])
  }
  return out
}

export async function findPlaces(name: string, lang: Lang, signal: AbortSignal) {
  const link = url(apiUrls.search, {
    name: name.trim(),
    count: 15,
    language: lang,
    countryCode: 'FI',
    format: 'json',
  })
  const result = await fetch(link, { signal, credentials: 'omit' })
  if (!result.ok) throw Error('Search unavailable')
  const { results } = await result.json()
  return arrResults(results)
}
function arrResults(results: any): Place[] {
  if (!Array.isArray(results)) return []
  const candidates: Place[] = results
    .filter((v: any) => v.country_code === 'FI')
    .map((v: any) => ({
      name: v.name,
      region: v.admin1 ?? v.admin3 ?? 'Finland',
      lat: +Number(v.latitude).toFixed(4),
      lon: +Number(v.longitude).toFixed(4),
    }))
    .filter(withinFinland)
  return candidates.map(
    (c) =>
      cities.find(
        (c0) => c0.name === c.name && Math.abs(c0.lat - c.lat) < 0.06 && Math.abs(c0.lon - c.lon) < 0.06,
      ) ?? (c.name === 'Helsingfors' ? HELSINKI : c),
  )
}
