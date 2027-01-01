// One prospectively issued forecast at each of seven instrument positions.
// No verification data is read here. See docs/instruments-plan.md.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, mkdir, writeFile, access } from 'node:fs/promises'
import { gzipSync, gunzipSync } from 'node:zlib'
import { setTimeout as delay } from 'node:timers/promises'
import { pointStations, stationRows } from '../src/data/pointStations.ts'
import { makeReport } from '../src/core/forecast.ts'
import { iso, HOUR, MIN } from '../src/core/time.ts'
import { collect, request, urls } from '../src/data/load.ts'
import { parseFmi, parseMet } from '../src/data/parsers.ts'
import sample from '../artifacts/evaluation/stations/sample.json' with { type: 'json' }

const initial = Date.UTC(2027, 0, 1, 6)
const folder = 'artifacts/evaluation/instruments/'
const first = initial - 50 * MIN,
  last = initial - 10 * MIN
const providers = ['fmi', 'met']
const sha = (raw) => createHash('sha256').update(raw).digest('hex')
const file = (key) => folder + key + '.json.gz'
const exists = async (path) => {
  try {
    await access(path)
    return true
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return false
  }
}
const stored = async (key) => JSON.parse(gunzipSync(await readFile(file(key))))
const systemNames = ['station', 'general', 'luoto', 'fmi', 'met']
const header = ['site', 'fmisid', 'started', 'finished', 'valid', 'method', ...systemNames].join(',')
const columns = (items) => items.map((x) => (Number.isFinite(x) ? x : ''))
const json = (value) => JSON.stringify(value, null, 2) + '\n'

async function capture() {
  assert.ok(Date.now() >= first && Date.now() < last, 'Outside collection window')
  assert.ok(!(await exists(folder + 'forecasts.csv')), 'Already sealed')
  await mkdir(folder, { recursive: true })
  for (const { place, key } of pointStations) {
    if (await exists(file(key))) continue
    const at = Date.now(),
      point = {}
    // Transient failures in point feeds remain missing. The normal application
    // loader supplies the same gridded model input and expiry logic as in Luoto.
    const loader = async (k, link, p, signal) => {
      const start = Date.now()
      const response = await request(k, link, p, signal)
      if (providers.includes(k)) {
        assert.ok(!point[k])
        point[k] = { url: link, start, end: Date.now(), body: response.body }
      }
      return response
    }
    let bundle
    if (at < last) {
      try {
        bundle = await collect(place, at, undefined, loader)
      } catch (err) {
        console.warn(key, 'Collection failed', err.message)
      }
    }
    const finished = Date.now()
    const result = { at, finished, point, bundle }
    await writeFile(file(key), gzipSync(JSON.stringify(result), { level: 9 }), { flag: 'wx' })
    console.log(key, iso(at), iso(finished), Object.keys(bundle?.members ?? {}).length, 'products')
    if (key !== pointStations.at(-1).key) await delay(8000)
  }
}

function unpack(source, site) {
  const { at, finished, point, bundle } = source
  const { key, id, place } = site
  assert.ok(at >= first && finished >= at && finished < initial)
  const expected = sample.sites[key]
  for (const k of ['lat', 'lon']) assert.equal(place[k], expected[k])
  assert.equal(id, expected.id)
  const eligible = at < last && finished <= last && !!bundle
  const summary = {
    site: key,
    id,
    lat: place.lat,
    lon: place.lon,
    started: iso(at),
    finished: iso(finished),
    eligible,
    station_used: null,
    forecasts: {},
    adjusted: 0,
    fallback: 0,
    missing: 0,
  }
  const out = []
  let rows = []
  if (eligible) {
    assert.equal(bundle.at, at)
    assert.deepEqual(bundle.place, place)
    const report = makeReport(bundle, finished)
    assert.ok(!report?.stale)
    summary.station_used = report?.station?.station.id ?? null
    if (bundle.observations?.length) assert.ok(bundle.observations.every((v) => v.time <= finished + MIN))
    for (const k of providers) {
      const feed = bundle.feeds[k]
      assert.ok(!feed.cached)
      if (feed.error) {
        assert.ok(!bundle.members[k])
        summary.forecasts[k] = { error: feed.error }
        continue
      }
      const raw = point[k]
      assert.equal(raw.url, urls(place, at)[k])
      assert.ok(at <= raw.start && raw.start <= raw.end && raw.end <= finished)
      const parsed = k === 'met' ? parseMet(JSON.parse(raw.body)) : parseFmi(raw.body)
      assert.equal(parsed.issued, feed.issued)
      assert.ok(!parsed.issued || parsed.issued <= finished)
      assert.deepEqual(JSON.parse(JSON.stringify(parsed.table)), bundle.members[k])
      summary.forecasts[k] = { retrieved: iso(raw.end), issued: parsed.issued ? iso(parsed.issued) : null }
    }
    rows = stationRows(bundle, at, report?.hours ?? [])
    assert.equal(rows.length, 120)
  }
  for (let n = 0; n < 120; n++) {
    const t = initial + n * HOUR
    const r = rows[n]
    if (r) assert.equal(r.time, t)
    if (r?.method === 'adjusted') summary.adjusted++
    else if (r?.method === 'general') summary.fallback++
    else summary.missing++
    const values = [
      r?.items.station.temp,
      r?.items.general.temp,
      r?.items.luoto.temp,
      ...providers.map((k) => (eligible ? bundle.members[k]?.[t]?.temp : undefined)),
    ]
    out.push([key, id, iso(at), iso(finished), iso(t), r?.method ?? 'missing', ...columns(values)].join(','))
  }
  return { summary, out }
}

async function generate(write) {
  const csv = [header],
    manifest = []
  for (const s of pointStations) {
    const data = await stored(s.key)
    const { summary, out } = unpack(data, s)
    manifest.push({ ...summary, sha256: sha(await readFile(file(s.key))) })
    csv.push(...out)
  }
  assert.equal(csv.length, 841)
  const dest = folder + 'forecasts.csv',
    meta = folder + 'manifest.json'
  if (write) {
    assert.ok(Date.now() < initial)
    assert.ok(!(await exists(dest)) && !(await exists(meta)))
    const raw = csv.join('\n') + '\n'
    await writeFile(dest, raw, { flag: 'wx' })
    await writeFile(meta, json({ forecasts: sha(raw), sites: manifest }), { flag: 'wx' })
  } else {
    const m = JSON.parse(await readFile(meta))
    const sealed = await readFile(dest, 'utf8')
    assert.equal(sha(sealed), m.forecasts)
    assert.deepEqual(manifest, m.sites)
    const issued = sealed.trimEnd().split('\n')
    assert.equal(issued.length, csv.length)
    let largest = 0
    for (const [i, row] of issued.entries()) {
      if (row === csv[i]) continue
      const a = row.split(','),
        b = csv[i].split(',')
      // Allow only differences at floating point precision in derived temperatures.
      for (const j of [6, 7, 8]) {
        if (a[j] === b[j]) continue
        assert.ok(i && a[j] && b[j])
        largest = Math.max(largest, Math.abs(Number(a[j]) - Number(b[j])))
        b[j] = a[j]
      }
      assert.deepEqual(b, a)
    }
    assert.ok(largest <= 1e-12)
    console.log('Largest absolute numerical difference:', largest)
  }
  console.log(write ? 'Sealed' : 'Checked', csv.length - 1, 'station targets in original order.')
}

assert.deepEqual(
  pointStations.map((s) => s.key),
  Object.keys(sample.sites),
)
const mode = process.argv[2] ?? 'check'
assert.ok(['capture', 'check', 'seal'].includes(mode))
if (mode === 'capture') await capture()
else await generate(mode === 'seal')
