// An explicit weather station is a distinct place, even when it is close to
// a town centre. These estimates never replace the general Luoto forecast.
import { makeReport } from '../core/forecast.ts'
import { stationTemperature, type StationModel } from '../core/stationTemperature.ts'
import { atHour, HOUR, keyFor } from '../core/time.ts'
import { models, type Bundle, type Fields, type Members, type Place } from '../core/types.ts'
import parameters from '../../artifacts/evaluation/stations/fit.json' with { type: 'json' }
import results from './regions.json' with { type: 'json' }

const fit: StationModel = parameters
export const pointStations = results.offer
  ? Object.entries(fit.sites).map(([key, { id, name, lat, lon }]) => ({
      key,
      id,
      place: {
        name: key === 'rovaniemi' ? 'Rovaniemi rautatieasema' : name,
        lat,
        lon,
        region: 'FMI · ' + id,
      },
    }))
  : []
export function stationFor(place: Place) {
  return pointStations.find((s) => keyFor(s.place) === keyFor(place))
}

export type PointKey = 'station' | 'general' | 'luoto'
export interface PointRow {
  time: number
  method: 'adjusted' | 'general' | 'missing'
  items: Record<PointKey, Fields>
}

// Keep the general comparison on the same inputs as the archived experiment.
// The live forecast (with point products and observations) is a third line.
export function stationRows(b: Bundle, issued: number, live: { time: number; temp: number }[]): PointRow[] {
  const site = stationFor(b.place)
  if (!site || !Number.isFinite(issued)) return []
  const members: Members = {}
  const start = atHour(issued)
  for (const key of models) {
    const table = b.members[key]
    if (!table) continue
    const entries: Record<number, Fields> = {}
    members[key] = entries
    for (let i = 0; i <= 120; i++) {
      const time = start + i * HOUR
      const temp = table[time]?.temp
      if (temp != null && Number.isFinite(temp) && temp >= -70 && temp <= 55) entries[time] = { temp }
    }
  }
  const base = makeReport({ place: site.place, at: issued, members, feeds: {}, observations: [] }, issued)
  const general = new Map(base?.hours.map((v) => [v.time, v.temp]))
  const main = new Map(live.map((v) => [v.time, v.temp]))
  return Array.from({ length: 120 }, (_, i): PointRow => {
    const time = start + (i + 1) * HOUR
    const value = stationTemperature(fit, site.key, members, time, issued)
    const fallback = general.get(time)
    return {
      time,
      method: value != null ? 'adjusted' : fallback != null ? 'general' : 'missing',
      items: {
        station: { temp: value ?? fallback },
        general: { temp: fallback },
        luoto: { temp: main.get(time) },
      },
    }
  })
}

export function stationCsv(site: number, issued: number, rows: PointRow[]) {
  const date = (v: number) => new Date(v).toISOString()
  return [
    'fmi_station_id,issued_utc,valid_utc,method,station_C,general_C,luoto_C',
    ...rows.map(({ time, method, items }) =>
      [site, date(issued), date(time), method, items.station.temp, items.general.temp, items.luoto.temp].join(
        ',',
      ),
    ),
  ].join('\r\n')
}
