import assert from 'node:assert/strict'
import test from 'node:test'
import { alignment, checkUnits, reader, weatherSquare } from '../scripts/meps-weather-grid.mjs'
import { cycleClocks, raw, iso, hour } from '../scripts/meps-grid.mjs'

const run = Date.UTC(2027, 0, 1)
const first = run + hour
const file = JSON.parse(reader.raw('point.json.gz'))
const header = JSON.parse(raw('point.json.gz')).metadata[iso(run)]

test('The Helsinki point matches FMI at the end of the gauge interval, with no silent negative corrections', () => {
  const results = alignment()
  assert.equal(results.length, 48)
  assert.equal(results[23].rain, undefined)
  assert.ok(results[23].wind > 0)
  assert.ok(results.some((v) => Math.abs(v.nearest_wind - v.wind) > 0.2))
  assert.ok(results.some((v) => Math.abs(v.vector_wind - v.wind) > 0.0001))
  assert.throws(() => weatherSquare(file, run, first + hour))
  assert.throws(() =>
    weatherSquare(
      { ...file, grid: file.grid.replace('wind_speed.height6[1]', 'wind_speed.height1[1]') },
      run,
      first,
    ),
  )
  assert.throws(() =>
    weatherSquare(
      {
        ...file,
        grid: file.grid.replace('precipitation_amount_acc.time[49]', 'precipitation_amount_acc.time[48]'),
      },
      run,
      first,
    ),
  )
  assert.throws(() => checkUnits(header.replaceAll('"kg/m^2"', '"mm/h"'), run))
})

test('All 49 file timestamps must precede the cutoff or equal it, even for an issued 48-hour wind series', () => {
  const t = Date.UTC(2026, 9, 2)
  const data = JSON.parse(raw('archive.json.gz'))['2026-10-02']
  assert.equal(cycleClocks(t, data, 49).status, 'eligible')
  const altered = { ...data, members: data.members.replaceAll('meps_sfc_52_', 'absent_') }
  assert.equal(cycleClocks(t, altered, 48).status, 'eligible')
  assert.equal(cycleClocks(t, altered, 49).status, 'missing_step')
  const latest = (stamp) => ({
    ...data,
    members: data.members.replace(
      /(urlPath="[^"]+\/meps_sfc_52_[^"]+"[^>]*>[\s\S]*?<date type="modified">)[^<]+/,
      '$1' + stamp,
    ),
  })
  const limit = t + 55 * 60000
  assert.equal(cycleClocks(t, latest(iso(limit)), 49).status, 'eligible')
  assert.equal(cycleClocks(t, latest(iso(limit + 1)), 49).status, 'late')
})
