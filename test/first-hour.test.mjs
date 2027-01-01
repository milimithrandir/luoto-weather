import test from 'node:test'
import assert from 'node:assert/strict'
import { asFrame, cells, choosePair, crop, firstHour, prefix, scanTime } from '../src/data/firstHour.ts'
import { missing, radarCell } from '../src/data/radar.ts'
import { track, projectedRate } from '../src/data/motion.ts'
import { HELSINKI } from '../src/core/types.ts'
import { HOUR, MIN, iso } from '../src/core/time.ts'
import { locks, records, cutoffs, dates } from '../scripts/radar-collect.mjs'

const issue = cutoffs(dates[0])[0]
function entry(lag, delay = 3) {
  const time = issue - lag * MIN
  const key =
    prefix(time) + iso(time).replaceAll(/\D/g, '').slice(0, 12) + '_finland_cappi_600_dbzh_finrad_qc.tif'
  return { key, time, modified: time + delay * MIN, tag: '"abcd"', size: 100000 }
}
test('A complete year, four UTC cutoffs and one 15-minute pair with no late publication', () => {
  locks()
  assert.equal(dates.length, 364)
  assert.equal(dates.flatMap(cutoffs).length, 1456)
  assert.equal(cutoffs(dates.at(-1)).at(-1), Date.UTC(2026, 11, 24, 18, 55))
  assert.equal(choosePair([entry(5), entry(20)], issue).latest.time, issue - 5 * MIN)
  const list = [entry(5, 6), entry(20), entry(10, 10), entry(25), entry(15), entry(30)]
  assert.equal(choosePair(list, issue).latest.time, issue - 10 * MIN)
  list[3].modified = issue + 1
  assert.equal(choosePair(list, issue).latest.time, issue - 15 * MIN)
  assert.equal(choosePair(list.slice(0, 5), issue), undefined)
  assert.equal(choosePair(list, issue + MIN), undefined)
  assert.equal(choosePair([entry(5, -1), entry(20)], issue), undefined)
})
test('Unexpected products and malformed timestamps cannot enter the history', () => {
  const first = entry(5)
  assert.equal(scanTime(first.key), first.time)
  for (const bad of ['_acrr1h_', '_rate_'])
    assert.equal(scanTime(first.key.replace('_dbzh_', bad)), undefined)
  assert.equal(scanTime(first.key.replace('finrad/', 'finradfast/')), undefined)
  assert.equal(scanTime(first.key.replace('12/26', '12/25')), undefined)
  assert.equal(scanTime(first.key.replace('0050', '0051')), undefined)
  const xml = `<ListBucketResult><Name>fmi-opendata-radar-geotiff</Name><Prefix>${prefix(issue)}</Prefix>
 <IsTruncated>false</IsTruncated><KeyCount>1</KeyCount><Contents><Key>${first.key}</Key>
 <LastModified>${iso(first.modified)}</LastModified><Size>100000</Size><ETag>&quot;abcd&quot;</ETag>
 </Contents></ListBucketResult>`
  assert.deepEqual(records(xml, dates[0]), [first])
  assert.throws(() => records(xml.replace('false', 'true'), dates[0]))
})
test('Average liquid rates, not dBZ, and distinguish zero, missing and saturated pixels', () => {
  const input = new Uint8Array(64)
  const result = () => cells(input, 2)
  input[0] = 110
  input[4] = 255
  input[32] = 254
  const r = result()
  const rate = Math.pow(Math.pow(10, 23 / 10) / 223, 1 / 1.53)
  assert.deepEqual([...r.data], [Math.round((rate * 1000) / 16), missing, missing - 1, 0])
  assert.equal(r.capped, 1)
  assert.equal(r.uncovered, 1)
  assert.throws(() => cells(input.slice(1), 2))
})

function picture(which, move = 0) {
  const { width } = crop(which)
  const values = new Uint16Array(width * width)
  const mid = (width - 1) / 2
  if (move !== null)
    for (let y = -mid; y <= mid; y++)
      for (let x = -mid; x <= mid; x++) {
        const water =
          2.2 * Math.exp(-((x + 10 - move) ** 2 + (y - 2) ** 2) / 35) +
          1.2 * Math.exp(-((x - 8 - move) ** 2 + (y + 5) ** 2) / 15)
        values[(y + mid) * width + mid + x] = Math.round(1000 * water)
      }
  return asFrame(which, entry(which === 'previous' ? 25 : 10), values)
}
test('The older footprint covers every possible tracker offset without treating padding as dry', () => {
  const a = picture('previous', -5)
  const b = picture('latest', 0)
  assert.equal(a.data[0], missing)
  const pos = radarCell(b, HELSINKI.lat, HELSINKI.lon)
  assert.deepEqual(pos, { row: 139, col: 139 })
  assert.deepEqual(radarCell(a, HELSINKI.lat, HELSINKI.lon), pos)
  const values = firstHour(a, b, issue)
  const motion = track(a, b, pos)
  assert.ok(values.motion.tracked && Math.abs(motion.dx - 5) < 0.5)
  assert.deepEqual(
    values.values,
    [20, 30, 40, 50, 60, 60].map((m) => projectedRate(b, pos, motion, m)),
  )
  assert.equal(values.water, values.values.reduce((a, b) => a + b) / 6)
  assert.equal(firstHour(a, b, issue + HOUR), undefined)
  a.data[pos.row * a.width + pos.col] = missing
  assert.equal(firstHour(a, b, issue), undefined)
})
test('Measured dry scenes remain in a rain study and fall back to persistence', () => {
  const a = picture('previous', null),
    b = picture('latest', null)
  const value = firstHour(a, b, issue)
  assert.ok(!value.motion.tracked)
  assert.deepEqual([value.water, value.still], [0, 0])
})
