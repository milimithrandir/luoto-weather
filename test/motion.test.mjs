import test from 'node:test'
import assert from 'node:assert/strict'
import { MIN } from '../src/core/time.ts'
import { radarCell, missing, decodeScan } from '../src/data/radar.ts'
import { nearby, projectedRate, track, project } from '../src/data/motion.ts'
import { HELSINKI } from '../src/core/types.ts'
import { scans, bytes } from './fixtures.mjs'

const width = 220,
  height = 230,
  cell = { col: 110, row: 115 }
function field(time, dx = 0, dy = 0) {
  const values = new Uint16Array(width * height)
  for (let row = 0; row < height; row++)
    for (let col = 0; col < width; col++) {
      const x = col - cell.col - dx,
        y = row - cell.row - dy
      const peak = (px, py, a, w) => a * Math.exp(-((x - px) ** 2 + (y - py) ** 2) / w)
      values[row * width + col] = Math.round(
        1000 * (peak(-14, 6, 6, 30) + peak(10, 11, 1.1, 120) + peak(14, -25, 2, 70)),
      )
    }
  return { time, data: values, width, height, scale: [1000, -1000, 0], origin: [-208000, 7926000, 0] }
}
test('Cross-correlation recovers storm motion on the projected grid, including its sign', () => {
  const latest = field(15 * MIN)
  const prior = field(0, -7, 3)
  const motion = track(prior, latest, cell)
  assert.ok(motion.tracked)
  assert.ok(Math.abs(motion.dx - 7) < 0.2 && Math.abs(motion.dy + 3) < 0.2)
  assert.ok(motion.correlation > 0.97)
  assert.ok(nearby(latest, cell) < 0.2)
  assert.ok(projectedRate(latest, cell, motion, 30) > 3)
  assert.equal(projectedRate(latest, cell, motion, 0), nearby(latest, cell))
  assert.equal(projectedRate(latest, cell, motion, 65), undefined)
  assert.equal(projectedRate(latest, cell, motion, -5), undefined)
})
test('Dry scenes are untracked, missing radar pixels and incompatible frames cannot become dry weather', () => {
  const current = field(15 * MIN),
    prior = field(0)
  current.data.fill(0)
  prior.data.fill(0)
  const still = track(prior, current, cell)
  assert.equal(still.tracked, false)
  assert.equal(projectedRate(current, cell, still, 30), 0)
  assert.equal(track({ ...prior, time: -5 * MIN }, current, cell), undefined)
  assert.equal(track({ ...prior, scale: [500, -500] }, current, cell), undefined)
  assert.equal(track({ ...prior, origin: [200, 150] }, current, cell), undefined)
  current.data[cell.row * width + cell.col] = missing
  assert.equal(nearby(current, cell), undefined)
  assert.equal(track(prior, current, cell), undefined)
  assert.equal(nearby(current, { row: 0, col: 0 }), undefined)
})
test('A missing upstream swath ends a motion estimate even with a covered destination', () => {
  const motion = { tracked: true, dx: 10, dy: 0, correlation: 0.9 }
  const latest = field(15 * MIN)
  assert.ok(projectedRate(latest, cell, motion, 15) > 0)
  latest.data[cell.row * width + cell.col - 20] = missing
  assert.equal(projectedRate(latest, cell, motion, 30), undefined)
  assert.ok(nearby(latest, cell) > 0)
})
test('FMI scan projection follows real map coordinates and stops at one hour', async () => {
  const raw = bytes('rate-202612311505.tif')
  const latest = await decodeScan(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength), scans())
  const copy = { ...latest, time: latest.time - 15 * MIN }
  const result = project(copy, latest, HELSINKI)
  const at = radarCell(latest, HELSINKI.lat, HELSINKI.lon)
  assert.equal(result.points.length, 13)
  assert.equal(result.points.at(-1).time, latest.time + 60 * MIN)
  assert.equal(result.points[0].rate, nearby(latest, at))
  assert.ok(Math.abs(result.motion.dx) < 0.5 && Math.abs(result.motion.dy) < 0.5)
  assert.equal(project(copy, latest, { lat: 10, lon: 24 }), undefined)
})
