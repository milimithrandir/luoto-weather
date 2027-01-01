import assert from 'node:assert/strict'
import { distance } from '../src/core/time.ts'

export function selectStation(p, rows) {
  const seen = new Set(),
    candidates = new Map()
  assert.ok(Array.isArray(rows))
  for (const o of rows) {
    const { fmisid: id, utctime: t, t2m, stationname: name, stationlat: lat, stationlon: lon } = o
    assert.match(t, /^20270101T(?:04[345]0|0500)00$/)
    assert.ok(Number.isInteger(id) && id > 0)
    assert.ok(!seen.has(id + ' ' + t))
    seen.add(id + ' ' + t)
    if (!Number.isFinite(t2m) || t2m < -70 || t2m > 55) continue
    assert.ok(
      Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180,
    )
    assert.ok(typeof name === 'string' && name.length)
    const prev = candidates.get(id)
    if (!prev || prev.t < t) candidates.set(id, { id, t, name, lat, lon })
  }
  assert.ok(candidates.size <= 5)
  return [...candidates.values()].sort((a, b) => distance(p, a) - distance(p, b) || a.id - b.id)[0] ?? null
}
export function selectionStatus(town, station, earlier, used) {
  if (!station) return 'no_station'
  if (distance(town, station) > 10) return 'too_far'
  if (earlier.has(station.id)) return 'earlier'
  if (used.has(station.id)) return 'duplicate'
  return 'included'
}
