import test from 'node:test'
import assert from 'node:assert/strict'
import { station, lock } from '../scripts/gust-inputs.mjs'
import { gates } from '../scripts/verify-gust-scores.mjs'
import { iso, MIN, HOUR } from '../src/core/time.ts'

const t = Date.UTC(2026, 3, 3, 1)
const group = () => ({
  url: 'https://opendata.fmi.fi/timeseries',
  params: {
    producer: 'opendata',
    precision: 'double',
    tz: 'UTC',
    format: 'json',
    fmisid: 100971,
    timestep: 10,
    starttime: iso(t + 10 * MIN),
    endtime: iso(t + 3 * HOUR),
    param: 'utctime,fmisid,stationlat,stationlon,wg_10min',
  },
  rows: Array.from({ length: 18 }, (_, j) => ({
    utctime: iso(t + (j + 1) * 10 * MIN)
      .replaceAll('-', '')
      .replaceAll(':', '')
      .replace('Z', ''),
    fmisid: 100971,
    stationlat: 60.17523,
    stationlon: 24.94459,
    wg_10min: j === 5 ? 17 : 5,
  })),
})
test('Station maxima include the hour endpoint and never turn a gap into a calm report', () => {
  lock()
  const data = group()
  const read = () => station([data], t, t + 3 * HOUR)
  assert.equal(read()(t), 17)
  assert.equal(read()(t + HOUR), 5)
  assert.equal(read()(t, 3), 17)
  data.rows[14].wg_10min = null
  assert.equal(read()(t, 3), undefined)
  assert.equal(read()(t), 17)
  data.rows.push(data.rows[0])
  assert.throws(read)
})
test('One hour supplied by another station, outside the interval or on the wrong clock is rejected', () => {
  for (const edit of [
    { fmisid: 100970 },
    { utctime: '20260403T010000' },
    { utctime: '20260403T014500' },
    { stationlon: 24.4 },
  ]) {
    const data = group()
    Object.assign(data.rows[0], edit)
    assert.throws(() => station([data], t, t + 3 * HOUR))
  }
})
test('A more accurate peak speed cannot qualify by missing extra strong gusts', () => {
  const scores = (mae, hits) => ({
    mae,
    rmse: mae,
    detections: { 10: { csi: 0.25 }, 15: { hits, misses: 10 - hits } },
  })
  const row = { n: 100, adjusted: 99, model: scores(1, 2), original: scores(1.3, 3), basic: scores(1.1, 3) }
  const summary = { decision: 'lower_luoto', by_day: Array.from({ length: 6 }, () => structuredClone(row)) }
  assert.deepEqual(
    Object.entries(gates(summary, true)).filter(([, v]) => !v),
    [['recall15', false]],
  )
  summary.by_day[0].model = scores(1, 3)
  assert.ok(Object.values(gates(summary, true)).every(Boolean))
  summary.by_day[2].adjusted = 89
  assert.equal(gates(summary, true).adjusted, false)
})
