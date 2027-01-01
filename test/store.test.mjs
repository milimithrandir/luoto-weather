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
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: new MemoryStorage() })
  const orphan = '63.1000,29.3000'
  for (const key of ['history:', 'fallback:weather:', 'fallback:checks:', 'fallback:changes:']) {
    prefs.set(key + orphan, 1)
  }
  localStorage.setItem('different-app:history:' + orphan, 'keep')
  prefs.set('fallback:unrelated:' + orphan, 'keep')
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
    prefs.set('fallback:changes:' + keyFor(place), [])
    await remember({ place, at: 1, feeds: {}, members: {}, observations: [] })
  }
  const stored = Object.keys(localStorage)
  for (const [i, place] of places.entries()) {
    const traces = stored.filter((k) => k.endsWith(':' + keyFor(place)))
    assert.equal(traces.length, i < 2 ? 0 : 4, place.name)
  }
  assert.deepEqual(stored.filter((name) => name.endsWith(':' + orphan)).sort(), [
    'different-app:history:' + orphan,
    'luoto:fallback:unrelated:' + orphan,
  ])
  assert.deepEqual(prefs.get('places', []), places.slice(2).reverse().map(keyFor))
  assert.equal(await savedBundle(places[0]), undefined)
  assert.equal((await savedBundle(places[11])).place.name, 'Place 11')
  assert.equal(prefs.get('language', 'en'), 'fi')
  assert.equal(prefs.get('favorites', []).length, 1)
})
