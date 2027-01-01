import assert from 'node:assert/strict'
import test from 'node:test'
import { HOUR } from '../src/core/time.ts'
import { comparisonRanges, peakIndex, hourSteps } from '../src/ui/comparisonWindow.ts'

test('First highest hour in the chosen range, with separate missingness for each wind series', () => {
  const rows = Array.from({ length: 120 }, (_, i) => ({
    time: Date.UTC(2026, 9, 24, 18) + i * HOUR,
    items: {
      luoto: {
        temp: -3 - i,
        rain: i === 32 || i === 44 ? 2 : 0,
        wind: i === 50 ? 9 : 2,
        gust: i === 8 || i === 10 ? 22 : 8,
      },
    },
  }))
  assert.equal(peakIndex(rows, 'temp'), 0)
  assert.equal(peakIndex(rows.slice(0, 24), 'rain'), undefined)
  assert.equal(peakIndex(rows.slice(0, 48), 'rain'), 32)
  assert.equal(peakIndex(rows, 'wind'), 50)
  assert.equal(peakIndex(rows, 'gust'), 8)
  rows[80].items.luoto.gust = undefined
  assert.equal(peakIndex(rows, 'gust'), undefined)
  assert.equal(peakIndex(rows, 'wind'), 50)
  rows[18].time += HOUR
  assert.equal(peakIndex(rows, 'wind'), undefined)
  assert.equal(peakIndex([], 'rain'), undefined)
})
test('Mobile and desktop hour labels provide at least four visible ticks for each range', () => {
  for (const hours of comparisonRanges) {
    for (const width of [245, 315, 375, 668, 920, 1200]) {
      const ticks = hourSteps(hours, width)
      assert.ok(ticks.length >= 4)
      assert.equal(ticks[0], 0)
      assert.ok(ticks.at(-1) < hours)
      assert.ok(((width - 48) * ticks[1]) / (hours - 1) > 46)
    }
  }
})
