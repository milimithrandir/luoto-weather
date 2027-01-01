// An add-on evaluated at five minutes to the hour. It has no effect on
// the radar map, standard weather forecast or the published RATE nowcast.
import { HELSINKI } from '../core/types.ts'
import { MIN, HOUR, iso } from '../core/time.ts'
import { isNum } from '../core/math.ts'
import { radarCell, missing, type ScanData } from './radar.ts'
import { nearby, projectedRate, track } from './motion.ts'

export type Listed = { key: string; time: number; modified: number; size: number; tag: string }
export const bucket = 'https://fmi-opendata-radar-geotiff.s3.eu-west-1.amazonaws.com/'
export const prefix = (t: number) => iso(t).slice(0, 10).replaceAll('-', '/') + '/finrad/'
const geometry = { origin: [-208000, 7926000, 0], scale: [1000, -1000, 0] }
const signature =
  /^(\d{4})\/(\d\d)\/(\d\d)\/finrad\/(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)_[a-z0-9_]+_cappi_600_dbzh_finrad_qc\.tif$/

export function scanTime(key: string) {
  const parts = signature.exec(key)
  if (!parts) return
  const [, year, month, day, y, m, d, h, minute] = parts
  if (year !== y || month !== m || day !== d) return
  const t = Date.parse(y + '-' + m + '-' + d + 'T' + h + ':' + minute + ':00Z')
  if (
    !isNum(t) ||
    t % (5 * MIN) !== 0 ||
    !key.startsWith(prefix(t) + iso(t).replaceAll(/\D/g, '').slice(0, 12) + '_')
  )
    return
  return t
}
export function choosePair(items: Listed[], issue: number) {
  if (issue % HOUR !== 55 * MIN) return
  const earlier = new Map(
    items
      .filter((e) => e.time === scanTime(e.key) && e.modified >= e.time && e.modified <= issue)
      .map((e) => [e.time, e]),
  )
  for (const age of [5, 10, 15]) {
    const latest = earlier.get(issue - age * MIN),
      previous = earlier.get(issue - (age + 15) * MIN)
    if (latest && previous) return { latest, previous }
  }
}

// Only the cells needed by the fixed tracker and kernels can affect the
// estimate. The furthest sample is 4 × 30.5 km plus a 16 km footprint.
export const extent = { previous: 86, latest: 139 }
export type Frame = keyof typeof extent
export function crop(which: Frame) {
  const full = { ...geometry, width: 1280, height: 1536, time: 0, key: '', data: new Uint16Array() }
  const { col, row } = radarCell(full, HELSINKI.lat, HELSINKI.lon)
  const r = extent[which],
    width = 2 * r + 1
  const left = col - r,
    top = row - r
  return { left, top, width, window: [left * 4, top * 4, (left + width) * 4, (top + width) * 4] }
}

export function asFrame(which: Frame, entry: Listed, values: Uint16Array): ScanData {
  const { left, top, width } = crop('latest')
  const size = 2 * extent[which] + 1
  if (values.length !== size * size) throw new Error('Unexpected Helsinki radar footprint')
  let data = values
  // The two scans must have the same dimensions for motion tracking. Pad
  // unused older cells with "missing", never zero.
  if (size !== width) {
    data = new Uint16Array(width * width).fill(missing)
    const pad = (width - size) / 2
    for (let j = 0; j < size; j++)
      data.set(values.subarray(j * size, (j + 1) * size), (j + pad) * width + pad)
  }
  return {
    time: entry.time,
    key: entry.key,
    width,
    height: width,
    data,
    scale: geometry.scale,
    origin: [geometry.origin[0] + left * 1000, geometry.origin[1] - top * 1000, 0],
  }
}

const rates = Float64Array.from({ length: 255 }, (_, code) =>
  code === 0 ? 0 : Math.pow(Math.pow(10, (code * 0.5 - 32) / 10) / 223, 1 / 1.53),
)
export function cells(pixels: Uint8Array, width: number) {
  const stride = width * 4
  if (pixels.length !== stride * stride) throw new Error('Incomplete reflectivity grid')
  const data = new Uint16Array(width * width)
  let capped = 0,
    uncovered = 0
  for (let row = 0; row < width; row++) {
    for (let col = 0; col < width; col++) {
      let total = 0
      for (let y = 0; y < 4; y++) {
        const start = (row * 4 + y) * stride + col * 4
        for (let x = 0; x < 4; x++) total += rates[pixels[start + x]] ?? NaN
      }
      const i = row * width + col
      if (!isNum(total)) {
        data[i] = missing
        uncovered++
      } else {
        const rate = Math.round((total * 1000) / 16)
        if (rate >= missing) capped++
        data[i] = Math.min(rate, missing - 1)
      }
    }
  }
  return { data, capped, uncovered }
}

export function firstHour(older: ScanData, latest: ScanData, issue: number) {
  const age = (issue - latest.time) / MIN
  if (issue % HOUR !== 55 * MIN || ![5, 10, 15].includes(age) || latest.time - older.time !== 15 * MIN) return
  const cell = radarCell(latest, HELSINKI.lat, HELSINKI.lon)
  const motion = track(older, latest, cell)
  const still = nearby(latest, cell)
  if (!motion || !isNum(still)) return
  const values: number[] = []
  for (let j = 0; j < 6; j++) {
    const minutes = age + 10 + j * 10
    const rate = projectedRate(latest, cell, motion, Math.min(minutes, 60))
    if (!isNum(rate)) return
    values.push(rate)
  }
  const water = motion.tracked ? values.reduce((a, b) => a + b, 0) / 6 : still
  return { motion, values, water, still }
}
