// Public, compact replay of the archived reflectivity comparison. The
// collector never sees any observations, and this calculation is offline.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { gzipSync, gunzipSync } from 'node:zlib'
import { join } from 'node:path'
import { archive, hash } from './evidence.mjs'
import { compare, close, number } from './weather-audit.mjs'
import { date, folder, dir, catalogUrl, records, cutoffs, dates, locks, scan } from './radar-collect.mjs'
import { asFrame, choosePair, crop, firstHour, scanTime } from '../src/data/firstHour.ts'
import { missing } from '../src/data/radar.ts'
import { MIN, iso } from '../src/core/time.ts'

const daysPerPart = 28
const name = (d, part) => 'cells/' + date(d) + '.' + part + '.gz'
const labels = [
  'date',
  'cutoff',
  'start',
  'end',
  'status',
  'age',
  'previous',
  'latest',
  'dx',
  'dy',
  'correlation',
  'r05',
  'r15',
  'r25',
  'r35',
  'r45',
  'r55',
  'motion',
  'persistence',
]

async function save(directory, file, bytes) {
  const target = join(directory, file)
  const content = file.endsWith('.gz') ? gzipSync(bytes, { level: 9 }) : bytes
  try {
    await writeFile(target, content, { flag: 'wx' })
  } catch (e) {
    if (e.code !== 'EEXIST') throw e
    assert.ok(archive(directory).raw(file).equals(bytes), 'Changed evidence in ' + file)
  }
}

// Each file contains 28 successive dates. Save the exact candidate
// timestamps and object versions. If any candidate was absent, include
// the entire day's catalogue response so a gap can be checked offline.
export async function pack(directory, period) {
  const index = [],
    blocks = []
  for (const day of period) {
    const bytes = gunzipSync(await readFile(folder + date(day) + '-index.gz'))
    const items = records(bytes.toString(), day)
    const metadata = { day: date(day), url: catalogUrl(day), items }
    if (items.length !== 24) metadata.source = bytes.toString()
    metadata.frames = []
    for (const issue of cutoffs(day)) {
      const pair = choosePair(items, issue)
      if (!pair) continue
      for (const key of ['previous', 'latest']) {
        const { meta, raw } = await scan(pair[key], key)
        const { length, capped, uncovered, sha256, digest, tile } = meta
        metadata.frames.push({ time: meta.entry.time, key, length, capped, uncovered, sha256, digest, tile })
        blocks.push(raw)
      }
    }
    index.push(metadata)
  }
  await mkdir(join(directory, 'cells'), { recursive: true })
  await save(directory, name(period[0], 'json'), Buffer.from(JSON.stringify(index) + '\n'))
  await save(directory, name(period[0], 'u16'), Buffer.concat(blocks))
}

function validate(list, d) {
  assert.equal(list.day, date(d))
  assert.equal(list.url, catalogUrl(d))
  const candidates = new Set(cutoffs(d).flatMap((t) => [5, 10, 15, 20, 25, 30].map((v) => t - v * MIN)))
  for (const { time, modified, key, size, tag } of list.items) {
    assert.ok(candidates.delete(time))
    assert.ok(Number.isInteger(modified) && Number.isInteger(size) && size > 0)
    assert.match(tag, /^"[a-fA-F0-9-]+"$/)
    assert.equal(scanTime(key), time)
  }
  if (candidates.size) assert.deepEqual(records(list.source, d), list.items)
}
export function forecasts(reader, period) {
  const index = JSON.parse(reader.raw(name(period[0], 'json')))
  const content = reader.raw(name(period[0], 'u16'))
  assert.equal(index.length, period.length)
  const out = []
  let pos = 0
  for (const [j, day] of period.entries()) {
    const item = index[j]
    validate(item, day)
    function restore(which, entry) {
      const f = item.frames.shift()
      const n = crop(which).width ** 2
      assert.equal(f.time, entry.time)
      assert.equal(f.key, which)
      assert.equal(f.length, n)
      assert.match(f.digest, /^[0-9a-f]{64}$/)
      assert.ok([256, 512].includes(f.tile))
      const raw = content.subarray(pos, pos + 2 * n)
      assert.equal(hash(raw), f.sha256)
      pos += 2 * n
      const data = new Uint16Array(n)
      let uncovered = 0,
        atLimit = 0
      for (let i = 0; i < n; i++) {
        data[i] = raw.readUInt16LE(i * 2)
        uncovered += Number(data[i] === missing)
        atLimit += Number(data[i] === missing - 1)
      }
      assert.equal(f.uncovered, uncovered)
      assert.ok(f.capped >= 0 && f.capped <= atLimit)
      return asFrame(which, entry, data)
    }
    for (const t of cutoffs(day)) {
      const pair = choosePair(item.items, t)
      const row = {
        date: date(day),
        cutoff: iso(t),
        start: iso(t + 5 * MIN),
        end: iso(t + 65 * MIN),
        status: 'no_pair',
      }
      if (pair) {
        const before = restore('previous', pair.previous)
        const now = restore('latest', pair.latest)
        Object.assign(row, {
          previous: iso(before.time),
          latest: iso(now.time),
          age: (t - now.time) / MIN,
          status: 'incomplete',
        })
        const result = firstHour(before, now, t)
        if (result) {
          const { tracked, dx, dy, correlation } = result.motion
          Object.assign(row, {
            dx,
            dy,
            correlation,
            status: tracked ? 'tracked' : 'unresolved',
            motion: result.water,
            persistence: result.still,
          })
          for (const [k, value] of result.values.entries()) row[labels[k + 11]] = value
        }
      }
      out.push(row)
    }
    assert.equal(item.frames.length, 0)
  }
  assert.equal(pos, content.length)
  return out
}

export async function run(directory, all, assemble = false, write = false) {
  locks()
  const reader = archive(directory)
  const rows = []
  for (let i = 0; i < all.length; i += daysPerPart) {
    const period = all.slice(i, i + daysPerPart)
    if (assemble) await pack(directory, period)
    rows.push(...forecasts(reader, period))
  }
  const file = 'forecasts.csv'
  if (write) {
    const text = [labels.join(','), ...rows.map((v) => labels.map((k) => v[k]).join(','))].join('\n') + '\n'
    await save(directory, file, Buffer.from(text))
  }
  const published = reader.csv(file)
  assert.equal(published.length, 4 * all.length)
  for (const [i, row] of rows.entries()) {
    const v = published[i]
    assert.deepEqual(Object.keys(v), labels)
    compare(
      {
        date: row.date,
        cutoff: row.cutoff,
        start: row.start,
        end: row.end,
        status: row.status,
        previous: row.previous ?? '',
        latest: row.latest ?? '',
      },
      v,
    )
    for (const key of ['age', ...labels.slice(8)]) {
      const x = number(v[key])
      close(x, row[key], 1e-10)
      if (key === 'motion' || key === 'persistence')
        for (const level of [0.1, 1]) assert.equal(x >= level, row[key] >= level)
    }
  }
  console.log('Reconstructed', rows.length, 'advance Helsinki radar estimates, including unavailable cases.')
}
if (import.meta.main)
  await run(dir, dates, process.argv.includes('--assemble'), process.argv.includes('--write'))
