// Separate station training windows for the 84- and 266-date comparisons.
import assert from 'node:assert/strict'
import { archive } from './evidence.mjs'
import { number } from './weather-audit.mjs'
import { HOUR, iso } from '../src/core/time.ts'
import { clean, isNum } from '../src/core/math.ts'

export const book = archive('artifacts/evaluation/local-baseline')
export const begin = Date.UTC(2024, 0, 1)
export const limits = {
  temp: Date.UTC(2026, 8, 24),
  wind: Date.UTC(2026, 2, 26),
  rain: Date.UTC(2026, 2, 26),
}

export function verifyInputs() {
  book.seal(
    'training.sha256',
    '7045066a0b2bf3c3c1f4a9df374ebe40b02a8c411bc095ccbdb6f39950cd03eb',
    undefined,
    '.',
  )
  book.seal(
    'fixed.sha256',
    '20caccf5848e2d5832206ff3484ff1ae2ba8ec8c5257cb3b5b2df96bab42281a',
    undefined,
    '.',
  )
  const rows = book.csv('training.csv.gz')
  assert.equal(rows.length, (limits.temp - begin) / HOUR)
  const totals = { temp: 0, wind: 0, rain: 0 }
  const station = new Map()
  rows.forEach((v, i) => {
    const t = begin + i * HOUR
    assert.equal(v.utc, iso(t))
    assert.equal(v.station, '100971')
    const record = {}
    for (const [key, lo, hi] of [
      ['temp', -70, 55],
      ['wind', 0, 100],
      ['rain', 0, 300],
    ]) {
      const x = number(v[key])
      if (t >= limits[key]) assert.equal(v[key], '')
      assert.equal(clean(x, lo, hi), x)
      if (isNum(x)) totals[key]++
      record[key] = x
    }
    station.set(t, record)
  })
  assert.deepEqual(totals, { temp: 23926, wind: 19448, rain: 19556 })
  return station
}
if (import.meta.main)
  console.log('Verified', verifyInputs().size, 'Helsinki training timestamps and separate cutoffs.')
