// Static archive retrieval. Cache each exact initialisation, including any
// products explicitly missing from that cycle. One request at a time.
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { setTimeout as pause } from 'node:timers/promises'
import { HELSINKI, MODEL_INFO, models } from '../src/core/types.ts'
import { domains } from '../src/data/runs.ts'
import { USER_AGENT } from '../src/data/load.ts'
import { DAY, HOUR, iso } from '../src/core/time.ts'
import { parseModels } from '../src/data/parsers.ts'

const folder = 'calibration/cache/cycles'
const validation = process.argv.includes('--validation')
const start = Date.parse(validation ? '2026-04-02T12:00Z' : '2026-09-30T12:00Z'),
  last = Date.parse(validation ? '2026-09-18T12:00Z' : '2026-12-22T12:00Z')
const app = 'https://single-runs-api.open-meteo.com/v1/forecast'
await mkdir(folder, { recursive: true })
let cost = 0,
  skipped = 0
for (let t = start; t <= last; t += DAY) {
  const run = iso(t).slice(0, 16),
    file = folder + '/' + run.slice(0, 10) + '.json.gz'
  try {
    await readFile(file)
    skipped++
    continue
  } catch (e) {
    if (e.code !== 'ENOENT') throw e
  }
  const link = new URL(app)
  // Skip series known to have no archival coverage in the earlier cycles.
  // Leave the discontinued early precipitation-mean field out of validation.
  let available = validation
      ? models.filter((k) => k !== 'aicon' && k !== 'aifsmean' && (k !== 'ifsmean' || run >= '2026-04-30'))
      : [...models],
    transient = 0
  while (true) {
    const params = {
      latitude: HELSINKI.lat,
      longitude: HELSINKI.lon,
      run,
      forecast_hours: 133,
      timeformat: 'unixtime',
      wind_speed_unit: 'ms',
      hourly: 'temperature_2m,wind_speed_10m,precipitation,relative_humidity_2m,wind_direction_10m',
      models: available.map((k) => MODEL_INFO[k][0]).join(','),
    }
    link.search = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]))
    const result = await fetch(link, {
      signal: AbortSignal.timeout(60000),
      headers: { 'User-Agent': USER_AGENT },
    }).catch(() => undefined)
    if (!result || [502, 503, 504, 429].includes(result.status)) {
      if (++transient > 4) throw Error('Archive unavailable for ' + run)
      console.warn('Transient archive error for', run, result?.status ?? 'timeout')
      await pause(result?.status === 429 ? 65000 : transient * 3500)
      continue
    }
    const body = await result.json()
    const units = Number(result.headers.get('x-ratelimit-cost') ?? 10)
    cost += units
    const delay = Math.max(450, units * 180)
    if (result.ok) {
      const h = body.hourly,
        tables = parseModels(body, available)
      if (h.time[0] * 1000 !== t || h.time.at(-1) * 1000 < t + 130 * HOUR || Object.keys(tables).length < 6)
        throw Error('Short or incorrect run ' + run)
      const entry = { run, keys: available, fields: params.hourly, body }
      await writeFile(file, gzipSync(JSON.stringify(entry)), { flag: 'wx' })
      console.log(
        run,
        available.length,
        'requested,',
        Object.keys(tables).length,
        'present. Cost so far',
        cost.toFixed(1),
      )
      await pause(delay)
      break
    }
    const omit = body.reason?.match(/not available\. Model: ([a-z0-9_]+), run:/)?.[1]
    const alternate = {
      jma: 'jma_',
      icon: 'dwd_icon_',
      arpege: 'meteofrance_',
      gfs: 'ncep_gfs',
      ukmo: 'ukmo_global_',
      gem: 'cmc_gem_',
    }
    const missing = available.find(
      (k) =>
        MODEL_INFO[k][0] === omit || domains[k] === omit || (alternate[k] && omit?.startsWith(alternate[k])),
    )
    if (!missing || available.length <= 6) throw Error(String(body.reason ?? result.status))
    available = available.filter((k) => k !== missing)
    await pause(delay)
  }
}
console.log((last - start) / DAY + 1, 'fixed initialisations, of which', skipped, 'were already cached.')
