// Track one local displacement between two FMI radar composites. Distances
// below are in 1 km cells on the native grid. A positive row points south.
import type { Place } from '../core/types.ts'
import { clamp, isNum } from '../core/math.ts'
import { MIN } from '../core/time.ts'
import { missing, radarCell, type ScanData } from './radar.ts'

export type Cell = { col: number; row: number }
export type Motion = { dx: number; dy: number; correlation: number; tracked: boolean }
const lag = 15
const radius = 30
const transform = Float32Array.from({ length: missing }, (_, v) => Math.log1p(0.005 * v))

// Verify and display against a fixed small area around the requested point.
// Missing pixels carry no information about whether the location was dry.
export function nearby(s: ScanData, { col, row }: Cell) {
  if (col < 1 || col >= s.width - 1 || row < 1 || row >= s.height - 1) return
  let sum = 0
  for (let y = row - 1; y <= row + 1; y++)
    for (let x = col - 1; x <= col + 1; x++) {
      const v = s.data[y * s.width + x]
      if (v === missing) return
      sum += v
    }
  return sum / 9000
}
function correlator(older: ScanData, latest: ScanData, cell: Cell, span: number, stride: number) {
  const values: number[] = [],
    indices: number[] = []
  const { width, height } = latest
  for (let y = -span; y <= span; y += stride) {
    const row = cell.row + y
    if (row < radius || row >= height - radius) continue
    for (let x = -span; x <= span; x += stride) {
      const col = cell.col + x
      if (col < radius || col >= width - radius || x * x + y * y > span * span) continue
      const index = row * width + col
      const rate = latest.data[index]
      if (rate === missing) continue
      indices.push(index)
      values.push(transform[rate])
    }
  }
  const minimum = Math.max(80, values.length * 0.75)
  const a = Float32Array.from(values),
    at = Uint32Array.from(indices)
  return (dx: number, dy: number) => {
    if (dx * dx + dy * dy > radius * radius) return -1
    let n = 0,
      s1 = 0,
      s2 = 0,
      v1 = 0,
      v2 = 0,
      both = 0
    const off = dy * width + dx
    for (let i = 0; i < at.length; i++) {
      const before = older.data[at[i] - off]
      if (before === missing) continue
      const b = transform[before],
        value = a[i]
      n++
      s1 += value
      s2 += b
      v1 += value * value
      v2 += b * b
      both += value * b
    }
    const aVar = n * v1 - s1 * s1,
      bVar = n * v2 - s2 * s2
    if (n < minimum || aVar < 0.0004 * n * n || bVar < 0.0004 * n * n) return -1
    return (n * both - s1 * s2) / Math.sqrt(aVar * bVar)
  }
}
function compatible(a: ScanData, b: ScanData) {
  return (
    b.time - a.time === lag * MIN &&
    a.width === b.width &&
    a.height === b.height &&
    [0, 1].every(
      (i) =>
        Math.abs(a.origin[i] - b.origin[i]) < 0.01 &&
        Math.abs(a.scale[i] - b.scale[i]) < 1e-4 &&
        Math.abs(Math.abs(a.scale[i]) - 1000) < 1e-4,
    )
  )
}
export function track(older: ScanData, latest: ScanData, cell: Cell): Motion | undefined {
  if (!compatible(older, latest) || !isNum(nearby(latest, cell)) || !isNum(nearby(older, cell))) return
  const coarse = correlator(older, latest, cell, 56, 4)
  let dx = 0,
    dy = 0,
    best = -1
  for (let j = -radius; j <= radius; j += 2)
    for (let i = -radius; i <= radius; i += 2) {
      const score = coarse(i, j)
      if (score > best) {
        dx = i
        dy = j
        best = score
      }
    }
  if (best < 0.22) return { dx: 0, dy: 0, correlation: Math.max(best, 0), tracked: false }
  const detailed = correlator(older, latest, cell, 36, 2)
  const fine = (x: number, y: number) => {
    const score = detailed(x, y)
    return score < 0 ? coarse(x, y) : 0.7 * score + 0.3 * coarse(x, y)
  }
  const x = dx,
    y = dy
  best = -1
  for (let j = y - 4; j <= y + 4; j++)
    for (let i = x - 4; i <= x + 4; i++) {
      const score = fine(i, j)
      if (score > best) {
        dx = i
        dy = j
        best = score
      }
    }
  if (best < 0.32) return { dx: 0, dy: 0, correlation: Math.max(best, 0), tracked: false }
  function subpixel(a: number, b: number) {
    const curvature = 2 * best - a - b
    return curvature > 1e-6 && a >= 0 && b >= 0 ? clamp((b - a) / (2 * curvature), -0.5, 0.5) : 0
  }
  return {
    dx: dx + subpixel(fine(dx - 1, dy), fine(dx + 1, dy)),
    dy: dy + subpixel(fine(dx, dy - 1), fine(dx, dy + 1)),
    correlation: Math.min(1, best),
    tracked: true,
  }
}

// The upstream sampling area widens with lead because the storm speed
// and direction are imperfectly known. Do not extrapolate uncovered air.
export function projectedRate(latest: ScanData, cell: Cell, motion: Motion, minutes: number, spread = 0.1) {
  if (minutes < 0 || minutes > 60) return
  if (!motion.tracked || minutes === 0) return nearby(latest, cell)
  const x = cell.col - (motion.dx * minutes) / lag,
    y = cell.row - (motion.dy * minutes) / lag
  const col = Math.round(x),
    row = Math.round(y)
  if (!isNum(nearby(latest, { col, row }))) return
  const sigma = Math.hypot(0.85, spread * minutes)
  const reach = Math.ceil(2.5 * sigma)
  let sum = 0,
    mass = 0,
    good = 0
  for (let j = row - reach; j <= row + reach; j++)
    for (let i = col - reach; i <= col + reach; i++) {
      const weight = Math.exp(-((x - i) ** 2 + (y - j) ** 2) / (2 * sigma * sigma))
      mass += weight
      if (j < 0 || j >= latest.height || i < 0 || i >= latest.width) continue
      const value = latest.data[j * latest.width + i]
      if (value === missing) continue
      good += weight
      sum += value * weight
    }
  if (good < mass * 0.85) return
  return sum / good / 1000
}

export function project(older: ScanData, latest: ScanData, place: Pick<Place, 'lat' | 'lon'>) {
  const cell = radarCell(latest, place.lat, place.lon)
  const motion = track(older, latest, cell)
  if (!motion) return
  const points: { time: number; rate: number }[] = []
  for (let minutes = 0; minutes <= 60; minutes += 5) {
    const rate = projectedRate(latest, cell, motion, minutes)
    if (!isNum(rate)) break
    points.push({ time: latest.time + minutes * MIN, rate })
  }
  return { time: latest.time, motion, points }
}
