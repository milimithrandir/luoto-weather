import assert from 'node:assert/strict'
import test from 'node:test'
import { HOUR } from '../src/core/time.ts'
import { bestWindow } from '../src/core/forecast.ts'
import { outdoorWindow, gustLimit, hasLimits, initialPlan } from '../src/core/outdoor.ts'

const t = Date.parse('2026-10-10T09:00:00Z')
function dayAt(items, at = t) {
  return {
    sun: { polar: 'up' },
    hours: items.map((item, i) => ({
      time: at + i * HOUR,
      day: true,
      condition: 'fair',
      wind: 3,
      gust: 5,
      pop: 20,
      rain: 0,
      ...item,
    })),
  }
}

test('Personal limits test the period sum and peak speeds before ranking, with strict cutoffs', () => {
  const day = dayAt([{ rain: 0.05 }, { rain: 0.05 }, {}, { rain: 0.04 }, { wind: 5 }, { wind: 6 }])
  const pick = (options) => outdoorWindow(day, t, { ...initialPlan, ...options })
  assert.equal(pick({ rain: 0.08 }).slot.start, t + 2 * HOUR)
  assert.equal(pick({ rain: 0.1, wind: 5 }).slot.start, t + HOUR)
  assert.equal(pick({ rain: 0.09, wind: 5 }).reason, 'limits')
  assert.equal(pick({ gust: 5 }).reason, 'limits')
  assert.equal(
    outdoorWindow(dayAt([{ rain: 0.7 }, { rain: 0.2 }, { rain: 0.1 }]), t, { rain: 1 }).reason,
    'limits',
  )
  assert.equal(pick({ wind: 3 }).reason, 'limits')
  assert.equal(pick({ length: 1, wind: 4, rain: 0.01 }).slot.start, t + 2 * HOUR)
  assert.equal(hasLimits(initialPlan), false)
  assert.equal(hasLimits({ ...initialPlan, rain: 0.1 }), true)
})

test('Known gusts apply every hour, and a requested gust ceiling requires complete data', () => {
  const day = dayAt([{ gust: 6 }, { gust: undefined }, { gust: 10 }, { gust: 5 }])
  assert.equal(outdoorWindow(day, t, {}).slot.gust, undefined)
  assert.equal(outdoorWindow(day, t, { gust: 12 }).reason, 'limits')
  assert.equal(outdoorWindow(day, t, { length: 2, gust: 12 }).slot.gust, 10)
  assert.equal(outdoorWindow(day, t, { length: 2, gust: 10 }).reason, 'limits')
  assert.equal(
    outdoorWindow(day, t, { length: 1, gust: 10, warnings: [{ start: t, end: t + HOUR }] }).slot.start,
    t + 3 * HOUR,
  )
})

test('The seasonal wind rule changes at midnight Helsinki time and leaves real gaps', () => {
  const may = Date.parse('2026-04-30T21:00:00Z')
  const nov = Date.parse('2026-10-31T22:00:00Z')
  assert.deepEqual([may - 1, may, nov - 1, nov].map(gustLimit), [20, 15, 15, 20])
  for (const [at, v] of [
    [may, 15],
    [nov, 20],
  ]) {
    for (const field of ['gust', 'wind']) {
      const day = dayAt([{}, { [field]: v }, {}, {}], at)
      assert.equal(outdoorWindow(day, at, {}).reason, 'wind')
      assert.equal(outdoorWindow(day, at, { length: 2 }).slot.start, at + 2 * HOUR)
      assert.equal(
        outdoorWindow(day, at, { length: 2, warnings: [{ start: at + 2.5 * HOUR, end: at + 4 * HOUR }] })
          .slot,
        undefined,
      )
      day.hours[1][field] -= 0.01
      assert.equal(outdoorWindow(day, at, {}).slot.start, at)
    }
  }
})

test('Warnings, gaps and frozen precipitation remain exclusions even with permissive limits', () => {
  const day = dayAt([{}, { condition: 'freezing' }, { rain: undefined }, {}, {}, {}])
  assert.equal(outdoorWindow(day, t, { rain: 2, wind: 10, gust: 15 }).slot.start, t + 3 * HOUR)
  const warning = { start: t + 5.25 * HOUR, end: t + 7 * HOUR }
  assert.equal(outdoorWindow(day, t, { warnings: [warning] }).reason, 'warning')
  assert.equal(
    outdoorWindow(day, t, { warnings: [{ start: t + 6 * HOUR, end: t + 7 * HOUR }] }).slot.start,
    t + 3 * HOUR,
  )
})

test('With no new exclusions the original ranking and a stable tie break are preserved', () => {
  const day = dayAt([{}, {}, { wind: 3.9 }, { gust: 7 }, {}, {}, {}])
  for (const length of [1, 2, 3]) {
    const old = bestWindow(day, t, { length })
    const next = outdoorWindow(day, t, { length }).slot
    assert.deepEqual({ ...next, gust: undefined }, { ...old, gust: undefined })
  }
})
