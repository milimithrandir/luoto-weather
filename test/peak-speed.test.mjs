import test from 'node:test'
import assert from 'node:assert/strict'
import { peakSpeed } from '../src/ui/outlook.ts'

test('Peak wind and gust keep separate coverage checks on screen, in the planner and on paper', () => {
  const day = {
    partial: false,
    hours: [
      { wind: 4, gust: 10 },
      { wind: 5, gust: 9 },
    ],
    wind: 6,
    gust: 10,
  }
  assert.equal(peakSpeed(day, 'wind'), 6) // Daily estimate can exceed the hourly maximum.
  assert.equal(peakSpeed(day, 'gust'), 10)
  day.hours[1].gust = undefined
  assert.equal(peakSpeed(day, 'wind'), 6)
  assert.equal(peakSpeed(day, 'gust'), undefined)
  day.hours[1] = { wind: NaN, gust: 8 }
  assert.equal(peakSpeed(day, 'wind'), undefined)
  assert.equal(peakSpeed(day, 'gust'), 10)
  for (const key of ['wind', 'gust']) {
    assert.equal(peakSpeed({ ...day, hours: [] }, key), undefined)
    assert.equal(peakSpeed({ ...day, partial: true }, key), undefined)
    assert.equal(peakSpeed({ ...day, hours: [{ wind: 0, gust: 0 }], wind: 0, gust: 0 }, key), 0)
  }
})
