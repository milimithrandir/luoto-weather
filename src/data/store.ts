import type { Bundle, Place, Report } from '../core/types.ts'
import { keepForecasts, type PreviousForecast } from '../core/changes.ts'
import type { Ledger } from '../core/score.ts'
import { match, record, needsReading } from '../core/score.ts'
import { HOUR, keyFor } from '../core/time.ts'
import { observationUrl } from './load.ts'
import { parseStations } from './parsers.ts'

export const prefs = {
  get<T>(name: string, defaultValue: T): T {
    try {
      const item = localStorage.getItem('luoto:' + name)
      return item ? JSON.parse(item) : defaultValue
    } catch {
      return defaultValue
    }
  },
  set<T>(name: string, value: T) {
    try {
      localStorage.setItem('luoto:' + name, JSON.stringify(value))
      return true
    } catch {
      return false
    }
  },
}
let opened: Promise<IDBDatabase> | undefined
function db() {
  return (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('luoto-weather-v1', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('reports')
    req.onerror = () => reject(req.error)
    req.onsuccess = () => resolve(req.result)
  }))
}
async function load<T>(key: string): Promise<T | undefined> {
  try {
    const database = await db()
    return await new Promise<T | undefined>((resolve, reject) => {
      const req = database.transaction('reports', 'readonly').objectStore('reports').get(key)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  } catch {
    return prefs.get<T | undefined>('fallback:' + key, undefined)
  }
}
async function save(key: string, value: unknown) {
  try {
    const database = await db()
    await new Promise<void>((resolve, reject) => {
      const tx = database.transaction('reports', 'readwrite')
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
      tx.objectStore('reports').put(value, key)
    })
    return true
  } catch {
    return prefs.set('fallback:' + key, value)
  }
}
export async function savedBundle(p: Place) {
  const cached = await load<Bundle>('weather:' + keyFor(p))
  if (cached?.feeds && cached.members && cached.observations && keyFor(p) === keyFor(cached.place))
    return cached
}
// Older installs can have reports that are no longer in the recent-places list.
// Collect only our location-specific cache keys. Saved favorites and settings survive.
const placeKey = /^luoto:(?:history|fallback:(?:weather|checks|changes)):(.+)$/
function prunePrefs(kept: string[]) {
  try {
    for (const name of Object.keys(localStorage)) {
      const place = name.match(placeKey)?.[1]
      if (place && !kept.includes(place)) localStorage.removeItem(name)
    }
  } catch {}
}
export async function remember(b: Bundle) {
  // Keep the ten most recent locations; do not retain a location trail forever.
  const key = keyFor(b.place)
  const list = prefs.get<string[]>('places', [])
  const order = [key, ...(Array.isArray(list) ? list.filter((k) => typeof k === 'string' && k !== key) : [])]
  const kept = order.slice(0, 10)
  prunePrefs(kept)
  prefs.set('places', kept)
  for (const stale of order.slice(10)) {
    const ids = ['weather:', 'checks:', 'changes:'].map((prefix) => prefix + stale)
    try {
      const data = await db()
      const tx = data.transaction('reports', 'readwrite').objectStore('reports')
      for (const id of ids) tx.delete(id)
    } catch {}
  }
  return save('weather:' + key, b)
}
export async function earlier(place: Place): Promise<PreviousForecast[]> {
  const entries = await load<PreviousForecast[]>('changes:' + keyFor(place))
  return Array.isArray(entries)
    ? entries.filter((v) => v && Array.isArray(v.hours) && v.days && v.place === keyFor(place))
    : []
}
export async function saveComparison(r: Report) {
  const previous = await earlier(r.place)
  if (r.stale) return { list: previous, stored: true }
  const list = keepForecasts(previous, r)
  const same = list.length === previous.length && list[0]?.at === previous[0]?.at
  const stored = same || (await save('changes:' + keyFor(r.place), list))
  return { list, stored }
}
export async function ledger(place: Place): Promise<Ledger> {
  return (await load<Ledger>('checks:' + keyFor(place))) ?? {}
}
export async function logAndVerify(b: Bundle, r: Report, now: number) {
  const key = keyFor(b.place)
  const previous = await ledger(b.place)
  let book = match(record(previous, b, r, now), b.observations, now)
  const id = r.station?.station.id
  const mayRecover = Object.values(book).some((s) => s.station === id && needsReading(s, now))
  const stamp = 'history:' + key
  if (id && mayRecover && now - prefs.get(stamp, 0) > 3 * HOUR) {
    try {
      const res = await fetch(observationUrl(b.place, now, id), {
        signal: AbortSignal.timeout(6000),
        credentials: 'omit',
      })
      if (res.ok) book = match(book, parseStations(await res.json(), b.place, now), now)
    } catch {}
    prefs.set(stamp, now)
  }
  const stored = await save('checks:' + key, book)
  return { book, stored }
}
