import test from 'node:test'
import assert from 'node:assert/strict'
import { gauges, gaugeFor, parseCoast, seaOutlook, coastalData, coastURL } from '../src/data/coast.ts'
import { HOUR, MIN, midnight } from '../src/core/time.ts'
import { HELSINKI, cities } from '../src/core/types.ts'
import { raw } from './fixtures.mjs'

const station = gaugeFor(HELSINKI)
const place = (name) => cities.find((c) => c.name === name)
const at = Date.parse('2027-01-01T03:27Z')
const reading = parseCoast(raw('tideGauge'), station, 'reading')
const prediction = parseCoast(raw('seaLevel'), station, 'prediction')
const data = { station, reading, prediction }

test('Sea reports use one nearby named gauge for observations and predictions', async () => {
  assert.equal(gauges.length, 14)
  assert.equal(station.id, 132310)
  assert.equal(station.name, 'Helsinki Kaivopuisto')
  assert.ok(station.distance > 2 && station.distance < 2.1)
  assert.equal(gaugeFor(place('Oulu')).id, 134248)
  assert.equal(gaugeFor(place('Turku')).id, 134225)
  assert.equal(gaugeFor(place('Espoo')).id, 132310)
  let calls = 0
  assert.equal(
    await coastalData(place('Kuopio'), at, async () => {
      calls++
      return reading
    }),
    undefined,
  )
  assert.equal(calls, 0)
  for (const product of ['reading', 'prediction']) {
    const q = new URL(coastURL(station, product, at)).searchParams
    assert.equal(q.get('fmisid'), '132310')
    assert.equal(q.get('timestep'), product === 'reading' ? '5' : '60')
  }
  assert.throws(() => parseCoast(raw('seaLevel'), gaugeFor(place('Turku')), 'prediction'))
  assert.throws(() => parseCoast(raw('seaLevel'), station, 'reading'))
  assert.throws(() => parseCoast(raw('fmi'), station, 'prediction'))
})

test('FMI gauge mm and forecast cm both display in cm, in their original reference systems', () => {
  const n = seaOutlook(data, at, 'n2000')
  const m = seaOutlook(data, at, 'mw')
  assert.equal(n.current.level, 44.8)
  assert.equal(m.current.level, 23.6)
  assert.equal(n.current.water, 2.9)
  assert.ok(n.current.observed && n.history.every((v) => v.time <= at))
  assert.equal(n.history.length, 13)
  assert.equal(n.forecast.length, 110)
  assert.equal(n.forecast[0].level, 47.1)
  assert.equal(m.forecast[0].level, 26)
  assert.ok(n.forecast.every((v) => !v.observed && v.time > at && v.time < midnight(at, 5)))
  assert.equal(n.peak.level, 59.1)
  assert.equal(m.peak.level, 38)
  assert.equal(m.low.level, 26)
  assert.equal(m.peak.time, Date.parse('2027-01-02T01:00Z'))
  assert.equal(n.issued, Date.parse('2026-12-31T22:28:02Z'))
})

test('Sea reports preserve gaps and withhold the 24-hour extremes unless every hour exists', () => {
  const p = { ...prediction, points: prediction.points.filter((_, i) => i !== 4) }
  const out = seaOutlook({ ...data, prediction: p }, at, 'n2000')
  assert.equal(out.forecast.length, 109)
  assert.equal(out.peak, undefined)
  assert.equal(out.low, undefined)
  const missingWater = { ...reading, points: reading.points.map((r) => ({ ...r, water: undefined })) }
  assert.equal(seaOutlook({ ...data, reading: missingWater }, at, 'n2000').current.water, undefined)
  const later = seaOutlook(data, at + 21 * MIN, 'mw')
  assert.equal(later.current, undefined)
  assert.equal(later.history.length, 0)
  assert.ok(later.forecast.length > 0)
  assert.equal(seaOutlook(data, at + 18 * HOUR, 'mw').forecast.length, 0)
  assert.equal(seaOutlook(data, at - 8 * HOUR, 'mw').forecast.length, 0)
})

test('An unavailable coastal source leaves the other source usable', async () => {
  for (const down of ['reading', 'prediction']) {
    const one = await coastalData(HELSINKI, at, async (g, product) => {
      if (product === down) throw Error('Missing product')
      return data[product]
    })
    const view = seaOutlook(one, at, 'n2000')
    assert.equal(!!view.current, down === 'prediction')
    assert.equal(!!view.forecast.length, down === 'reading')
  }
})
