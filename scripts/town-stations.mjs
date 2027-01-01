// The only observations accessible to station selection are from the half
// hour chosen after all historical target dates in docs/towns-plan.md.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { setTimeout as pause } from 'node:timers/promises'
import { gunzipSync, gzipSync } from 'node:zlib'
import { cities } from '../src/core/types.ts'
import { keyFor, distance } from '../src/core/time.ts'
import { USER_AGENT, apiUrls } from '../src/data/load.ts'
import { selectStation, selectionStatus } from './town-selection.mjs'

const dir = 'artifacts/evaluation/towns/'
const stations = JSON.parse(readFileSync('artifacts/evaluation/stations/sample.json')).sites
const earlier = new Set([100971, ...Object.values(stations).map((s) => s.id)])
const keys = [
  'espoo',
  'vantaa',
  'lahti',
  'jyvaskyla',
  'joensuu',
  'lappeenranta',
  'porvoo',
  'mariehamn',
  'inari',
  'utsjoki',
  'levi',
]
const nameKey = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const places = cities.filter((p) => !['helsinki', ...Object.keys(stations)].includes(nameKey(p.name)))
assert.deepEqual(
  places.map((p) => nameKey(p.name)),
  keys,
)
const cache = 'calibration/cache/towns/selection/'
const download = process.argv.includes('--download')
function request(place) {
  return (
    apiUrls.observations +
    '?' +
    new URLSearchParams({
      producer: 'opendata',
      precision: 'double',
      tz: 'UTC',
      format: 'json',
      latlon: keyFor(place),
      maxdistance: 55000,
      numberofstations: 5,
      starttime: '2027-01-01T04:30:00Z',
      endtime: '2027-01-01T05:00:00Z',
      timestep: 10,
      param: 'utctime,fmisid,stationname,stationlat,stationlon,t2m',
    })
  )
}
if (download) {
  mkdirSync(cache, { recursive: true })
  mkdirSync(dir, { recursive: true })
  const records = {}
  for (const [i, p] of places.entries()) {
    const file = cache + keys[i] + '.json'
    const url = request(p)
    if (!existsSync(file)) {
      await pause(1250)
      const r = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(24000),
      })
      assert.equal(r.status, 200)
      const rows = await r.json()
      selectStation(p, rows)
      writeFileSync(file, JSON.stringify({ url, downloaded: new Date().toISOString(), rows }), { flag: 'wx' })
    }
    records[keys[i]] = JSON.parse(readFileSync(file))
    assert.equal(records[keys[i]].url, url)
  }
  writeFileSync(dir + 'stations.json.gz', gzipSync(JSON.stringify(records)), { flag: 'wx' })
}
const records = JSON.parse(gunzipSync(readFileSync(dir + 'stations.json.gz')))
assert.deepEqual(Object.keys(records), keys)
const used = new Set()
const all = {}
for (const [i, p] of places.entries()) {
  const key = keys[i]
  const { url, rows } = records[key]
  assert.equal(url, request(p))
  const selected = selectStation(p, rows)
  const station = selected ? { ...selected, km: Number(distance(p, selected).toFixed(6)) } : null
  const status = selectionStatus(p, station, earlier, used)
  if (status === 'included') used.add(station.id)
  all[key] = { ...p, status, station }
  console.log(p.name, status, station?.name ?? '—', station?.id ?? '—', station?.km ?? '—', 'km')
}
const str = JSON.stringify(all, null, 2) + '\n'
if (download) writeFileSync(dir + 'sample.json', str, { flag: 'wx' })
assert.equal(str, readFileSync(dir + 'sample.json', 'utf8'))
console.log(used.size, 'stations selected from', keys.length, 'towns')
