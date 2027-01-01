// Optional manual evaluation data. Respect the rolling lifetime of the FMI
// S3 bucket. Use a local file once fetched, never poll for missing old scans.
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { cities } from '../src/core/types.ts'
import { iso, MIN, HOUR } from '../src/core/time.ts'
import { decodeScan, listScans } from '../src/data/radar.ts'
import { setTimeout as pause } from 'node:timers/promises'
import { pathToFileURL } from 'node:url'

const chosen = [
  'Helsinki',
  'Turku',
  'Tampere',
  'Joensuu',
  'Vaasa',
  'Kuopio',
  'Jyväskylä',
  'Oulu',
  'Rovaniemi',
  'Kilpisjärvi',
  'Utsjoki',
  'Lappeenranta',
  'Mariehamn',
  'Levi',
]
export const sites = chosen.map((name) => cities.find((p) => p.name === name))
export const steps = [15, 30, 45, 60]
export const times = (part = 'all') => {
  const starts = []
  for (let time = Date.UTC(2026, 11, 17, 3); time < Date.UTC(2027, 0, 1); time += 6 * HOUR) {
    const split = time < Date.UTC(2026, 11, 26) ? 'development' : 'check'
    if (part === 'all' || split === part) starts.push(time)
  }
  return starts
}
export const radarCache = 'calibration/cache/radar'
const keyFor = (time) => {
  const name = iso(time).replace(/\D/g, '').slice(0, 12)
  const day = iso(time).slice(0, 10).replaceAll('-', '/')
  return day + '/finradfast/' + name + '_composite_cappi_600_rate_finradfast_qc.tif'
}
export async function savedScan(time, download = false) {
  const file = radarCache + '/' + time + '.tif'
  const parse = (bytes) =>
    decodeScan(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), {
      time,
      key: keyFor(time),
    })
  const cache = await readFile(file).catch((e) => {
    if (e.code !== 'ENOENT') throw e
  })
  if (cache) return download ? undefined : await parse(cache)
  if (!download) throw Error('Missing local scan ' + iso(time))
  const url = 'https://fmi-opendata-radar-geotiff.s3.eu-west-1.amazonaws.com/'
  const get = (key) => fetch(url + key, { signal: AbortSignal.timeout(20000), credentials: 'omit' })
  let res = await get(keyFor(time))
  if (!res.ok && [403, 404].includes(res.status)) {
    const frames = await listScans(time)
    const scan = frames.find((f) => f.time === time)
    if (!scan || scan.key === keyFor(time)) return false
    res = await get(scan.key)
  }
  if (!res.ok) throw Error('Radar archive returned HTTP ' + res.status + ' for ' + iso(time))
  const bytes = new Uint8Array(await res.arrayBuffer())
  await parse(bytes)
  await writeFile(file, bytes, { flag: 'wx' })
  return true
}

async function download() {
  await mkdir(radarCache, { recursive: true })
  const all = times().flatMap((time) => [-15, 0, ...steps].map((step) => time + step * MIN))
  let stored = 0,
    missing = 0
  for (const time of all) {
    let ok
    for (let i = 0; i < 3; i++) {
      try {
        ok = await savedScan(time, true)
        break
      } catch (e) {
        if (i === 2 || e.message.includes('HTTP 429') || e.message.includes('out of date')) throw e
        await pause(2500 * (i + 1))
      }
    }
    if (ok === undefined) continue
    if (!ok) {
      console.log('Missing', iso(time))
      missing++
    } else if (++stored % 12 === 0) console.log(iso(time), 'Retrieved', stored, 'scans')
    await pause(180)
  }
  console.log(all.length, 'requested,', stored, 'added,', missing, 'missing')
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await download()
