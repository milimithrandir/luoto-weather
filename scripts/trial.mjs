// An explicit, one-time forecast capture or verification. No scheduled tasks.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { cities, HELSINKI } from '../src/core/types.ts'
import { makeReport } from '../src/core/forecast.ts'
import { HOUR, keyFor, iso, MIN } from '../src/core/time.ts'
import { observationUrl, USER_AGENT } from '../src/data/load.ts'
import { parseStations } from '../src/data/parsers.ts'
import { isNum, mean } from '../src/core/math.ts'

const command = process.argv[2]
const name = process.argv[3] ?? 'trial'
if (!/^[a-z0-9-]+$/.test(name)) throw Error('Use a name with letters, digits and hyphens')
const now = Date.now(),
  folder = 'artifacts/' + name + '/'
const place = process.argv[4] ? cities.find((p) => p.name === process.argv[4]) : HELSINKI
if (!place) throw Error('Unknown city')
const ids = ['luoto', 'fmi', 'met']
const fmt = (x) => (isNum(x) ? Number(x.toFixed(5)) : '')
if (command === 'capture') {
  const raw = await readFile('.cache/' + keyFor(place) + '.json')
  const b = JSON.parse(raw)
  const r = makeReport(b, now)
  if (
    now - b.at > 5 * MIN ||
    now < b.at ||
    !r ||
    r.stale ||
    !r.station ||
    r.station.station.distance > 10 ||
    (place === HELSINKI && r.station.station.id !== 100971) ||
    b.feeds.fmi?.error ||
    b.feeds.met?.error
  )
    throw Error(
      'A fresh local forecast, both external forecasts and a station within 10 km are required for ' +
        place.name,
    )
  const selected = (h) => ({ temp: fmt(h.temp), wind: fmt(h.wind), rain: fmt(h.rain), pop: fmt(h.pop) })
  const rows = r.hours
    .filter(
      (h) => h.time > now && isNum(b.members.fmi?.[h.time]?.temp) && isNum(b.members.met?.[h.time]?.temp),
    )
    .map((h) => ({
      time: h.time,
      luoto: selected(h),
      fmi: selected(b.members.fmi[h.time]),
      met: selected(b.members.met[h.time]),
    }))
  if (!rows.length) throw Error('The forecasts have no matching valid hours')
  const data = { issued: now, fetch: b.at, station: r.station.station, place: r.place, feeds: b.feeds, rows }
  await mkdir(folder, { recursive: true })
  await writeFile(folder + 'issued.json', JSON.stringify(data, null, 2) + '\n', { flag: 'wx' })
  await writeFile(folder + 'input.json.gz', gzipSync(raw), { flag: 'wx' })
  const table = [
    'issued_utc,valid_utc,lead_hours,' +
      ids
        .flatMap((k) => ['temp_c', 'wind_ms', 'precip_mm_next_h', 'pop_pct'].map((s) => k + '_' + s))
        .join(','),
    ...rows.map((v) =>
      [iso(now), iso(v.time), fmt((v.time - now) / HOUR), ...ids.flatMap((k) => Object.values(v[k]))].join(
        ',',
      ),
    ),
  ]
  await writeFile(folder + 'issued.csv', table.join('\n') + '\n', { flag: 'wx' })
  console.log(
    iso(now),
    rows.length,
    'hours captured, first',
    iso(rows[0].time),
    'last',
    iso(rows.at(-1).time),
  )
} else if (command === 'verify') {
  const issued = JSON.parse(await readFile(folder + 'issued.json', 'utf8'))
  const query = observationUrl(issued.place, now, issued.station.id)
  const r = await fetch(query, { signal: AbortSignal.timeout(15000), headers: { 'User-Agent': USER_AGENT } })
  if (!r.ok) throw Error('No matching observations')
  const observations = parseStations(await r.json(), issued.place, now)
  const lookup = new Map(
    observations
      .filter((o) => o.station.id === issued.station.id && o.time <= now && o.time % HOUR === 0)
      .map((o) => [o.time, o]),
  )
  const rows = issued.rows
    .filter((h) => h.time > issued.issued && lookup.has(h.time))
    .map((h) => ({
      ...h,
      measured: {
        temp: lookup.get(h.time).temp,
        wind: lookup.get(h.time).wind,
        rain: lookup.get(h.time + HOUR)?.previousRain,
      },
    }))
  const table = [
    'valid_utc,lead_hours,temp_C,wind_ms,precip_mm_next_h,' +
      ids
        .flatMap((k) => ['temp_c', 'wind_ms', 'precip_mm_next_h', 'pop_pct'].map((s) => k + '_' + s))
        .join(','),
    ...rows.map((v) =>
      [
        iso(v.time),
        fmt((v.time - issued.issued) / HOUR),
        ...Object.values(v.measured),
        ...ids.flatMap((k) => Object.values(v[k])),
      ].join(','),
    ),
  ]
  const score = {}
  for (const field of ['temp', 'wind', 'rain']) {
    const shared = rows.filter((v) => [...ids, 'measured'].every((k) => isNum(v[k]?.[field])))
    score[field] = {
      n: shared.length,
      mae: Object.fromEntries(
        ids.map((k) => [k, fmt(mean(shared.map((v) => Math.abs(v[k][field] - v.measured[field]))))]),
      ),
    }
  }
  if (rows.length) {
    await writeFile(folder + 'observed.csv', table.join('\n') + '\n')
    await writeFile(
      folder + 'scores.json',
      JSON.stringify(
        { issued: iso(issued.issued), retrieved: iso(now), through: iso(rows.at(-1).time), score },
        null,
        2,
      ) + '\n',
    )
  }
  console.log(rows.length, 'matches through', rows.length ? iso(rows.at(-1).time) : '–', score)
} else throw Error('Specify capture or verify')
