import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { test } from 'node:test'
import { cities, HELSINKI } from '../src/core/types.ts'
import { atHour, HOUR } from '../src/core/time.ts'
import { parseModels } from '../src/data/parsers.ts'
import { pointStations, stationFor, stationRows, stationCsv } from '../src/data/pointStations.ts'
import sample from '../artifacts/evaluation/stations/sample.json' with { type: 'json' }

test('The adjustment is confined to the seven instrument positions', () => {
  assert.equal(pointStations.length, 7)
  for (const p of cities) assert.equal(stationFor(p), undefined)
  for (const { place, id } of pointStations) {
    assert.equal(stationFor({ ...place, name: 'a different label' }).id, id)
    assert.equal(stationFor({ ...place, lat: place.lat + 0.0001 }), undefined)
  }
  assert.deepEqual(stationRows({ place: HELSINKI, members: {} }, 0, []), [])
})

test('Station chart and CSV reproduce all 45,360 sealed temperatures with live services excluded from both historical series', () => {
  const unzip = (name) =>
    gunzipSync(readFileSync('artifacts/evaluation/stations/' + name + '.gz')).toString('utf8')
  const cycles = JSON.parse(unzip('cycles.json'))
  const recorded = unzip('forecasts.csv').trimEnd().split('\n').slice(1)
  let i = 0
  for (const { cutoff } of sample.cases) {
    const at = Date.parse(cutoff)
    const d = cycles[cutoff.slice(0, 10)]
    for (const [index, key] of d.sites.entries()) {
      const { id, place } = pointStations.find((s) => s.key === key)
      const members = parseModels(d.body[index], d.keys)
      const start = atHour(at) + HOUR
      members.met = { [start]: { temp: 51 } }
      members.fmi = { [start]: { temp: 52 } }
      members.meps = { [start]: { temp: 53 } }
      const rows = stationRows({ place, members, observations: [{ time: at, temp: 54 }] }, at, [
        { time: start, temp: 49 },
      ])
      const csv = stationCsv(id, at, rows).split('\r\n').slice(1)
      assert.equal(csv.length, 120)
      assert.equal(rows[0].items.luoto.temp, 49)
      for (const [j, row] of rows.entries()) {
        const [, , site, , valid, , used, a, g] = recorded[i++].split(',')
        assert.equal(Number(site), id)
        assert.equal(row.time, Date.parse(valid))
        assert.equal(row.method, used === '1' ? 'adjusted' : 'general')
        const cols = csv[j].split(',')
        assert.equal(Number(cols[0]), id)
        assert.equal(Date.parse(cols[1]), at)
        assert.equal(Date.parse(cols[2]), row.time)
        assert.ok(Math.abs(Number(cols[4]) - Number(a)) <= 1e-11)
        assert.ok(Math.abs(Number(cols[5]) - Number(g)) <= 1e-11)
      }
    }
  }
  assert.equal(i, 45360)
})

test('Missing grid inputs preserve baseline fallbacks and missing values in exports', () => {
  const { place, id } = pointStations[0]
  const at = Date.parse('2027-01-01T04:35Z'),
    start = atHour(at)
  const table = { [start]: { temp: 1 }, [start + HOUR]: { temp: 0 } }
  const rows = stationRows({ place, members: { ifs: table, icon: table, met: table } }, at, [])
  assert.equal(rows[0].method, 'general')
  assert.equal(rows[0].items.station.temp, 0)
  assert.equal(rows[1].method, 'missing')
  assert.equal(rows[1].items.station.temp, undefined)
  const csv = stationCsv(id, at, rows).split('\r\n')
  assert.ok(csv[1].endsWith(',general,0,0,'))
  assert.ok(csv[2].endsWith(',missing,,,'))
})
