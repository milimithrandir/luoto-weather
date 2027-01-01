// Optional, read-only retrieval from FMI's public S3 archive. A single
// request at a time, with an explicit delay, range checks and local reuse.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { gunzipSync, gzipSync } from 'node:zlib'
import { setTimeout as pause } from 'node:timers/promises'
import { XMLParser } from 'fast-xml-parser'
import { subset } from './radar-crop.mjs'
import { archive, hash } from './evidence.mjs'
import { iso, DAY, HOUR, MIN } from '../src/core/time.ts'
import { bucket, prefix, scanTime, choosePair } from '../src/data/firstHour.ts'

export const dir = 'artifacts/evaluation/helsinki-radar'
export const book = archive(dir)
export const begin = Date.UTC(2025, 11, 26)
export const dates = Array.from({ length: 364 }, (_, i) => begin + i * DAY)
export const cutoffs = (d) => [0, 6, 12, 18].map((h) => d + h * HOUR + 55 * MIN)
export const date = (t) => iso(t).slice(0, 10)
export const folder = 'calibration/cache/helsinki-radar/'
export function locks() {
  book.seal(
    'fixed.sha256',
    'c0fdd80ce9ea17104ea5d4113f79e8d6e36e14fd44ecdb25973b4b8f0b304eeb',
    undefined,
    '.',
  )
  assert.equal(date(dates.at(-1)), '2026-12-24')
}

const xml = new XMLParser({ parseTagValue: false, ignoreAttributes: true, processEntities: false })
const ua = 'Luoto Helsinki research (+https://github.com/milimithrandir/luoto-weather)'
let next = 0,
  traffic = 0
async function get(url, headers = {}) {
  assert.ok(url.startsWith(bucket))
  for (let i = 0; i < 5; i++) {
    await pause(Math.max(0, next - Date.now()))
    try {
      const r = await fetch(url, {
        headers: { ...headers, 'User-Agent': ua },
        credentials: 'omit',
        redirect: 'error',
        signal: AbortSignal.timeout(45000),
      })
      if (!r.ok) {
        await r.body?.cancel()
        if (r.status === 429 || r.status === 503) {
          next = Date.now() + 1000 * Math.max(120, Number(r.headers.get('Retry-After')) || 0)
          if (i < 4) continue
        }
        throw new Error('FMI archive returned ' + r.status + ' for ' + url)
      }
      const bytes = Buffer.from(await r.arrayBuffer())
      traffic += bytes.length
      next = Date.now() + 950
      return { r, bytes }
    } catch (error) {
      if (i === 4) throw error
      console.log('Retry', i + 1, error.message.slice(0, 120))
      next = Math.max(next, Date.now() + 5000 * 2 ** i)
    }
  }
  throw new Error('Unable to retrieve the scan')
}

export function records(text, day) {
  const root = xml.parse(text).ListBucketResult
  assert.equal(root.Name, 'fmi-opendata-radar-geotiff')
  assert.equal(root.Prefix, prefix(day))
  assert.equal(root.IsTruncated, 'false')
  const all = [root.Contents ?? []].flat()
  assert.equal(+root.KeyCount, all.length)
  const choices = new Set(cutoffs(day).flatMap((t) => [5, 10, 15, 20, 25, 30].map((age) => t - age * MIN)))
  const items = []
  for (const v of all) {
    const key = v.Key
    const time = scanTime(key)
    if (!choices.has(time)) continue
    const modified = Date.parse(v.LastModified)
    const size = +v.Size
    const tag = v.ETag.replaceAll('&quot;', '"')
    assert.ok(Number.isInteger(modified) && Number.isInteger(size) && size > 0)
    assert.match(tag, /^"[a-fA-F0-9-]+"$/)
    items.push({ key, time, modified, size, tag })
  }
  assert.equal(new Set(items.map((v) => v.time)).size, items.length)
  if (all.length > 0 && items.length === 0) throw new Error('No matching product in ' + prefix(day))
  return items
}

export const catalogUrl = (d) =>
  bucket + '?' + new URLSearchParams({ 'list-type': '2', prefix: prefix(d), 'max-keys': '1000' })
async function cached(name, download, load) {
  const file = folder + name + '.gz'
  let body
  try {
    body = gunzipSync(await readFile(file))
  } catch (err) {
    if (err.code !== 'ENOENT' || !download) throw err
    body = await load()
    const staging = file + '.part'
    await writeFile(staging, gzipSync(body, { level: 6 }))
    await rename(staging, file)
  }
  return body
}

export async function catalogue(day, download = false) {
  const url = catalogUrl(day)
  const name = date(day) + '-index'
  const bytes = await cached(name, download, async () => {
    const { bytes } = await get(url)
    records(bytes.toString(), day)
    return bytes
  })
  const items = records(bytes.toString(), day)
  return { url, digest: hash(bytes), items }
}

async function part(entry, a, b) {
  const response = await get(bucket + entry.key, {
    Range: 'bytes=' + a + '-' + (b - 1),
    'If-Match': entry.tag,
  })
  const { r, bytes } = response
  assert.equal(r.status, 206)
  assert.equal(r.headers.get('Content-Range'), 'bytes ' + a + '-' + (b - 1) + '/' + entry.size)
  assert.equal(Date.parse(r.headers.get('Last-Modified')), entry.modified)
  assert.equal(r.headers.get('ETag'), entry.tag)
  assert.equal(bytes.length, b - a)
  return bytes
}

export function unpack(bytes) {
  const eol = bytes.indexOf(10)
  assert.ok(eol > 0)
  const meta = JSON.parse(bytes.subarray(0, eol))
  const raw = bytes.subarray(eol + 1)
  assert.equal(raw.length, meta.length * 2)
  assert.equal(meta.sha256, hash(raw))
  const data = new Uint16Array(meta.length)
  for (let i = 0; i < data.length; i++) data[i] = raw.readUInt16LE(i * 2)
  return { meta, data, raw }
}
export async function scan(entry, which, download = false) {
  const name = iso(entry.time).replaceAll(/\D/g, '').slice(0, 12) + '-' + which
  const packed = await cached(name, download, async () => {
    const { data, ...info } = await subset(entry.size, which, (a, b) => part(entry, a, b))
    const raw = Buffer.alloc(data.length * 2)
    for (const [i, x] of data.entries()) raw.writeUInt16LE(x, 2 * i)
    const meta = { entry, which, ...info, length: data.length, sha256: hash(raw) }
    return Buffer.concat([Buffer.from(JSON.stringify(meta) + '\n'), raw])
  })
  const result = unpack(packed)
  assert.deepEqual(result.meta.entry, entry)
  assert.equal(result.meta.which, which)
  return result
}

export async function gather(download, limit = dates.length) {
  locks()
  if (download) await mkdir(folder, { recursive: true })
  let eligible = 0
  for (const [i, d] of dates.slice(0, limit).entries()) {
    const { items } = await catalogue(d, download)
    let found = 0
    for (const issue of cutoffs(d)) {
      const pair = choosePair(items, issue)
      if (!pair) continue
      await scan(pair.previous, 'previous', download)
      await scan(pair.latest, 'latest', download)
      found++
    }
    eligible += found
    console.log(
      i + 1,
      date(d),
      found,
      'pairs',
      eligible,
      'total',
      Math.round((traffic / 1e6) * 10) / 10,
      'MB transferred',
    )
  }
}
if (import.meta.main)
  await gather(process.argv.includes('--download'), process.argv.includes('--first') ? 1 : dates.length)
