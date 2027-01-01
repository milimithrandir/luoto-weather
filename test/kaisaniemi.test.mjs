import test from 'node:test'
import assert from 'node:assert/strict'
import {
  first,
  last,
  station,
  aggregate,
  align,
  checkReadings,
  endpoint,
  schedule,
} from '../scripts/kaisaniemi.mjs'
import { HOUR, iso } from '../src/core/time.ts'

const observation = (utctime, t2m, ws_10min, r_1h) => ({ fmisid: 100971, utctime, t2m, ws_10min, r_1h })
const readings = () => ({
  requested: iso(first + HOUR),
  retrieved: iso(first + HOUR + 2000),
  url: endpoint(first + HOUR),
  rows: [observation('20270101T040000', 2, 3, 7), observation('20270101T050000', null, 4, -1)],
})
test('Helsinki verification always requests the same thermometer and stops at the fixed endpoint', () => {
  const url = new URL(endpoint(last + 72 * HOUR))
  assert.equal(url.host, 'opendata.fmi.fi')
  assert.deepEqual(url.searchParams.getAll('fmisid'), [String(station)])
  assert.equal(url.searchParams.get('starttime'), '2027-01-01T04:00:00Z')
  assert.equal(url.searchParams.get('endtime'), '2027-01-02T02:00:00Z')
  assert.equal(url.searchParams.get('timestep'), '60')
  assert.equal(url.searchParams.has('latlon'), false)
  assert.throws(() => endpoint(first - 1))
  const targets = schedule()
  assert.equal(targets.length, 68)
  assert.equal(targets.filter((v) => v.key === 'rain').length, 22)
  assert.ok(
    targets.every((v) => v.t >= first && v.end <= last && v.end - v.t === (v.key === 'rain' ? HOUR : 0)),
  )
})
test('The precipitation row uses the following gauge. A missing temperature cannot erase wind.', () => {
  const rows = align(schedule(), readings())
  const m = aggregate(rows)
  assert.equal(rows[2].obs, 0)
  assert.equal(rows[2].status, 'matched')
  assert.equal(rows[3].status, 'missingReading')
  assert.equal(rows[4].obs, 4)
  assert.equal(rows[5].status, 'pending')
  assert.equal(m.temp.n, 1)
  assert.equal(m.temp.missingReading, 1)
  assert.equal(m.temp.pending, 21)
  assert.equal(m.wind.n, 2)
  assert.equal(m.rain.n, 1)
  assert.equal(m.rain.pending, 21)
  assert.equal(m.temp.mae.luoto, 3.03396)
  assert.equal(m.wind.bias.fmi, 3.1)
})
test('Reject duplicate times, different station identifiers, wrong location and future readings', () => {
  for (const last of [
    { fmisid: 100968 },
    { stationlat: 60.33 },
    { utctime: '20270101T040000' },
    { utctime: '20270101T045000' },
    { utctime: '20270101T060000' },
  ]) {
    const r = readings()
    Object.assign(r.rows[1], last)
    assert.throws(() => checkReadings(r))
  }
  const r = readings()
  r.rows[0].t2m = NaN
  r.rows[1].ws_10min = -3
  r.rows[1].r_1h = -1.1
  const a = aggregate(align(schedule(), r))
  assert.equal(a.temp.mae.fmi, null)
  assert.equal(a.wind.n, 1)
  assert.equal(a.rain.n, 0)
})
test('If one forecast is missing, every product loses the same target', () => {
  const targets = schedule()
  targets[1].triple[2] = null
  const m = aggregate(align(targets, readings()))
  assert.equal(m.wind.missingForecast, 1)
  assert.equal(m.wind.n, 1)
  assert.equal(m.wind.mae.luoto, 1.66535)
})
