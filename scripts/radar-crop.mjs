// Read ranges covering just the tile rows needed for Helsinki.
// All offsets and lengths are verified before any image data are read.
import assert from 'node:assert/strict'
import { fromArrayBuffer } from 'geotiff'
import { cells, crop } from '../src/data/firstHour.ts'
import { hash } from './evidence.mjs'

async function open(bytes) {
  const tiff = await fromArrayBuffer(bytes)
  const image = await tiff.getImage()
  const properties = await image.getGDALMetadata(0)
  const meta = await image.getGDALMetadata()
  assert.equal(image.getGeoKeys().ProjectedCSTypeGeoKey, 3067)
  assert.equal(image.getGeoKeys().GTRasterTypeGeoKey, 1)
  assert.equal(image.getSamplesPerPixel(), 1)
  assert.equal(image.getWidth(), 5120)
  assert.equal(image.getHeight(), 6144)
  assert.deepEqual(image.getOrigin().slice(0, 2), [-208000, 7926000])
  assert.deepEqual(image.getResolution().slice(0, 2), [250, -250])
  assert.match(meta.UNITS, /^DBZH(?: |$)/)
  assert.equal(Number(properties.OFFSET), -32)
  assert.equal(Number(properties.SCALE), 0.5)
  assert.equal(image.getGDALNoData(), 255)
  return image
}

export async function fullCrop(bytes, which) {
  const image = await open(bytes)
  const { width, window } = crop(which)
  const pixels = await image.readRasters({ window, interleave: true })
  assert.ok(pixels instanceof Uint8Array)
  return { ...cells(pixels, width), digest: hash(pixels), tile: image.getTileWidth() }
}

export async function ranges(bytes, which) {
  const image = await open(bytes)
  const cols = image.getTileWidth(),
    rows = image.getTileHeight()
  assert.ok([256, 512].includes(cols) && rows === cols)
  const directory = image.getFileDirectory()
  const offsets = await directory.loadValue('TileOffsets')
  const lengths = await directory.loadValue('TileByteCounts')
  assert.equal(offsets.length, (5120 / cols) * (6144 / rows))
  assert.equal(offsets.length, lengths.length)
  const [x0, y0, x1, y1] = crop(which).window
  const needed = []
  for (let j = Math.floor(y0 / rows); j < Math.ceil(y1 / rows); j++) {
    for (let i = Math.floor(x0 / cols); i < Math.ceil(x1 / cols); i++) {
      const n = j * (5120 / cols) + i
      const start = offsets[n],
        len = lengths[n]
      // Empty tiles without pixel bytes are not silently taken as dry.
      assert.ok(
        Number.isInteger(start) &&
          Number.isInteger(len) &&
          len > 0 &&
          start > 0 &&
          start + len <= bytes.byteLength,
      )
      needed.push([start, start + len])
    }
  }
  // Joining short gaps avoids extra archive requests. Include at most
  // 96 KiB of intervening bytes and never decode unrelated pixels.
  const groups = []
  let allowance = 96 * 1024
  for (const [a, b] of needed.sort((v, w) => v[0] - w[0])) {
    const last = groups.at(-1)
    const between = last ? Math.max(0, a - last[1]) : Infinity
    if (between <= Math.min(64 * 1024, allowance)) {
      last[1] = Math.max(last[1], b)
      allowance -= between
    } else groups.push([a, b])
  }
  return groups
}

export async function subset(size, which, read) {
  assert.ok(Number.isInteger(size) && size > 16384 && size <= 50000000)
  const buffer = new ArrayBuffer(size)
  const bytes = new Uint8Array(buffer)
  const pieces = []
  async function add(a, b) {
    const block = await read(a, b)
    assert.equal(block.length, b - a)
    bytes.set(block, a)
    pieces.push([a, b, hash(block)])
  }
  // Both known IFD layouts keep their directory and tile indices here.
  const prefix = 16384
  await add(0, prefix)
  const blocks = await ranges(buffer, which)
  for (const [start, end] of blocks) if (end > prefix) await add(Math.max(start, prefix), end)
  const values = await fullCrop(buffer, which)
  return { ...values, pieces }
}
