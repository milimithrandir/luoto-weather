import { fromArrayBuffer } from 'geotiff'
import proj4 from 'proj4'
import { MIN } from '../core/time.ts'
import { clamp } from '../core/math.ts'

const bucket = 'https://fmi-opendata-radar-geotiff.s3.eu-west-1.amazonaws.com/'
export const targetProjection = '+proj=utm +zone=35 +ellps=GRS80 +units=m +no_defs'
const projection = proj4('EPSG:4326', targetProjection)
export type Scan = { time: number; key: string }
export type ScanData = Scan & {
  origin: number[]
  scale: number[]
  width: number
  height: number
  data: Uint16Array
}
export const missing = 65535
export const interval = 5 * MIN
export const scaleColors = ['#42b7d1', '#238be6', '#2562d6', '#4745cb', '#8f3bc1', '#e44485', '#ff9442']
export const rateLevels = [0.01, 0.1, 0.25, 0.5, 1, 2.5, 5]
const rgba = scaleColors.map((c, i) => [
  +('0x' + c.slice(1, 3)),
  +('0x' + c.slice(3, 5)),
  +('0x' + c.slice(5, 7)),
  [115, 148, 174, 188, 197, 201, 214][i],
])
const stamp = (time: number) => new Date(time).toISOString().replace(/\D/g, '').slice(0, 12)
const dayPrefix = (time: number) =>
  new Date(time).toISOString().slice(0, 10).replaceAll('-', '/') + '/finradfast/'
const listings = new Map<number, Promise<Scan[]>>()
const frames = new Map<string, Promise<ScanData>>()
export function parseScans(text: string, now: number) {
  const values = text.matchAll(
    /<Key>(\d{4}\/\d{2}\/\d{2}\/finradfast\/(\d{12})_[a-z0-9_]*_rate_finradfast_qc\.tif)<\/Key>/g,
  )
  const out: Scan[] = []
  for (const [, key, raw] of values) {
    const time = Date.parse(raw.replace(/^(\d{4})(\d\d)(\d\d)(\d\d)(\d\d)$/, '$1-$2-$3T$4:$5:00Z'))
    if (time >= now - 90 * MIN && time <= now && stamp(time) === raw) out.push({ key, time })
  }
  return out.sort((a, b) => a.time - b.time)
}
export async function listScans(now = Date.now()) {
  const tick = Math.floor(now / interval)
  if (listings.has(tick)) return listings.get(tick)!
  const start = now - 90 * MIN
  const days = Array.from(new Set([dayPrefix(start), dayPrefix(now)]))
  const promise = Promise.allSettled(
    days.map(async (prefix) => {
      const params = new URLSearchParams({
        'list-type': '2',
        prefix,
        'start-after': prefix + (prefix === dayPrefix(start) ? stamp(start) : ''),
      })
      const response = await fetch(bucket + '?' + params, {
        signal: AbortSignal.timeout(8000),
        credentials: 'omit',
      })
      if (!response.ok) throw Error('FMI radar index')
      return parseScans(await response.text(), now)
    }),
  ).then((results) => {
    const scans = results
      .flatMap((r) => (r.status === 'fulfilled' ? r.value : []))
      .sort((a, b) => a.time - b.time)
    if (!scans.length || now - scans[scans.length - 1].time > 25 * MIN) throw Error('Radar is out of date')
    return scans.slice(-13)
  })
  listings.clear()
  listings.set(tick, promise)
  try {
    return await promise
  } catch (e) {
    listings.delete(tick)
    throw e
  }
}
export async function decodeScan(buffer: ArrayBuffer, scan: Scan): Promise<ScanData> {
  const tiff = await fromArrayBuffer(buffer)
  const im = await tiff.getImage()
  const meta = await im.getGDALMetadata()
  const width = im.getWidth(),
    height = im.getHeight()
  if (
    im.getGeoKeys()?.ProjectedCSTypeGeoKey !== 3067 ||
    meta?.dataset1_data1_what_quantity !== 'RATE' ||
    width * height > 6_000_000 ||
    meta?.Timestamp !== stamp(scan.time) ||
    im.getSamplesPerPixel() !== 1
  )
    throw Error('Unknown FMI radar format')
  const gain = Number(meta.dataset1_data1_what_gain),
    offset = Number(meta.dataset1_data1_what_offset)
  const nodata = im.getGDALNoData(),
    scale = im.getResolution(),
    origin = im.getOrigin()
  if (!Number.isFinite(gain) || gain <= 0 || !Number.isFinite(offset) || scale[0] <= 0 || scale[1] >= 0)
    throw Error('Bad radar scale')
  const raw = await im.readRasters({ interleave: true })
  const data = new Uint16Array(width * height)
  for (let i = 0; i < data.length; i++) {
    const v = raw[i]
    data[i] =
      v === nodata || !Number.isFinite(v)
        ? missing
        : clamp(Math.round((v * gain + offset) * 1000), 0, missing - 1)
  }
  return { ...scan, width, height, data, origin, scale }
}
export async function readScan(scan: Scan): Promise<ScanData> {
  if (frames.has(scan.key)) return frames.get(scan.key)!
  const job = fetch(bucket + scan.key, { signal: AbortSignal.timeout(12000), credentials: 'omit' }).then(
    async (r) => {
      if (!r.ok) throw Error('Missing radar frame')
      return decodeScan(await r.arrayBuffer(), scan)
    },
  )
  frames.set(scan.key, job)
  while (frames.size > 15) frames.delete(frames.keys().next().value!)
  try {
    return await job
  } catch (e) {
    frames.delete(scan.key)
    throw e
  }
}
export function radarCell(s: ScanData, lat: number, lon: number) {
  const [x, y] = projection.forward([lon, lat])
  const col = Math.floor((x - s.origin[0]) / s.scale[0]),
    row = Math.floor((y - s.origin[1]) / s.scale[1])
  return { col, row }
}
export function localRate(s: ScanData, lat: number, lon: number) {
  const { col, row } = radarCell(s, lat, lon)
  if (row < 0 || row >= s.height || col < 0 || col >= s.width) return
  const v = s.data[row * s.width + col]
  return v === missing ? undefined : v / 1000
}
export type Viewport = { lat: number; lon: number; z: number; width: number; height: number }
export function tileXY(lon: number, lat: number, z: number) {
  const n = 2 ** z
  return [((180 + lon) / 360) * n, ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n]
}
export function tileLonLat(x: number, y: number, z: number) {
  return [(x / 2 ** z) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI]
}
export const TILE = 512
export function screenPoint(v: Viewport, lat: number, lon: number) {
  const [x, y] = tileXY(v.lon, v.lat, v.z),
    [a, b] = tileXY(lon, lat, v.z)
  return [v.width / 2 + (a - x) * TILE, v.height / 2 + (b - y) * TILE]
}
export function mapPoint(v: Viewport, x: number, y: number) {
  const [tileX, tileY] = tileXY(v.lon, v.lat, v.z)
  const [lon, lat] = tileLonLat(tileX + (x - v.width / 2) / TILE, tileY + (y - v.height / 2) / TILE, v.z)
  return { lat, lon }
}
export function shiftView(v: Viewport, dx: number, dy: number) {
  const [x, y] = tileXY(v.lon, v.lat, v.z)
  const [lon, lat] = tileLonLat(x + dx / TILE, y + dy / TILE, v.z)
  return { ...v, lon: clamp(lon, 16, 34), lat: clamp(lat, 58, 71) }
}

// Reproject the Web Mercator canvas to Finland's TM35FIN grid. Interpolate
// short control-mesh intervals in projected metres; preserve native missing cells.
export function radarPixels(v: Viewport, scan: ScanData) {
  const w = Math.round(v.width),
    h = Math.round(v.height)
  const [x, y] = tileXY(v.lon, v.lat, v.z)
  const px = new Uint8ClampedArray(w * h * 4)
  const stride = 12
  const row = (j: number) =>
    Array.from({ length: Math.ceil(w / stride) + 1 }, (_, i) => {
      const coords = tileLonLat(x + (i * stride + 0.5 - w / 2) / TILE, y + (j + 0.5 - h / 2) / TILE, v.z)
      const [e, n] = projection.forward(coords)
      return [(e - scan.origin[0]) / scan.scale[0], (n - scan.origin[1]) / scan.scale[1]]
    })
  let top = row(0),
    bottom = row(stride)
  for (let j = 0; j < h; j++) {
    if (j && j % stride === 0) {
      top = bottom
      bottom = row(j + stride)
    }
    const fy = (j % stride) / stride
    for (let i = 0; i < w; i++) {
      const k = Math.floor(i / stride),
        fx = (i % stride) / stride
      const u = top[k][0] * (1 - fx) + top[k + 1][0] * fx
      const a = top[k][1] * (1 - fx) + top[k + 1][1] * fx
      const col = Math.floor(u * (1 - fy) + (bottom[k][0] * (1 - fx) + bottom[k + 1][0] * fx) * fy)
      const r = Math.floor(a * (1 - fy) + (bottom[k][1] * (1 - fx) + bottom[k + 1][1] * fx) * fy)
      const value =
        col < 0 || r < 0 || col >= scan.width || r >= scan.height ? missing : scan.data[r * scan.width + col]
      const pos = 4 * (j * w + i)
      if (value === missing) {
        px[pos] = 87
        px[pos + 1] = 101
        px[pos + 2] = 122
        px[pos + 3] = (j + i) % 9 < 2 ? 95 : 30
      } else if (value >= 10) {
        let level = 0
        while (level < rateLevels.length - 1 && value >= 1000 * rateLevels[level + 1]) level++
        px.set(rgba[level], pos)
      }
    }
  }
  return px
}
