import test from 'node:test'
import assert from 'node:assert/strict'
import { keyFor } from '../src/core/time.ts'
import { prefs, remember, savedBundle } from '../src/data/store.ts'

// Like the browser's Storage: entries are own enumerable properties, methods are not.
class MemoryStorage {
  getItem(k) {
    return Object.hasOwn(this, k) ? this[k] : null
  }
  setItem(k, v) {
    this[k] = String(v)
  }
  removeItem(k) {
    delete this[k]
  }
}

test('Only the ten most recent locations leave any trace in localStorage', async () => {
  // Node has no IndexedDB, so reports use the localStorage fallback.
  globalThis.localStorage = new MemoryStorage()
  const places = Array.from({ length: 12 }, (_, i) => ({
    name: 'Place ' + i,
    region: '',
    lat: 60 + i / 10,
    lon: 25,
  }))
  prefs.set('language', 'fi')
  prefs.set('favorites', [places[0]])
  for (const place of places) {
    prefs.set('history:' + keyFor(place), 1)
    prefs.set('fallback:checks:' + keyFor(place), {})
    await remember({ place, at: 1, feeds: {}, members: {}, observations: [] })
  }
  const stored = Object.keys(localStorage)
  for (const [i, place] of places.entries()) {
    const traces = stored.filter((k) => k.endsWith(':' + keyFor(place)))
    assert.equal(traces.length, i < 2 ? 0 : 3, place.name)
  }
  assert.equal(await savedBundle(places[0]), undefined)
  assert.equal((await savedBundle(places[11])).place.name, 'Place 11')
  assert.equal(prefs.get('language', 'en'), 'fi')
  assert.equal(prefs.get('favorites', []).length, 1)
})
