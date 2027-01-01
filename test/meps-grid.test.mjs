import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkPoints, forPoint, hour, identify, iso, raw } from '../scripts/meps-grid.mjs'

const source = JSON.parse(raw('point.json.gz'))
const first = Date.UTC(2027, 0, 1, 1)
const midnight = first - hour
const run = first - 4 * hour
const cutoff = midnight + 55 * 60000
const base = 'https://thredds.met.no/thredds/'
const dir = 'meps25epsarchive/2026/12/31/'
const filename = dir + 'meps_det_sfc_20261231T21Z.ncml'
const url = (k) => base + 'catalog/' + dir + k + 'catalog.xml'
const item = (path, at) => `<dataset urlPath="${path}"><date type="modified">${iso(at)}</date></dataset>`
const cat = (items) => '<catalog><dataset>' + items.join('') + '</dataset></catalog>'
function trial() {
  const steps = Array.from({ length: 48 }, (_, i) =>
    item(
      dir + '21/member_00/meps_sfc_' + String(i + 4).padStart(2, '0') + '_20261231T21Z.nc',
      run + 2 * hour,
    ),
  )
  return {
    run: iso(run),
    catalog: cat([item(filename, cutoff)]),
    members: cat(steps),
    header: source.metadata[iso(run)],
    points: {},
    urls: { catalog: url(''), members: url('21/member_00/'), header: base + 'dodsC/' + filename + '.das' },
  }
}

test('MEPS archive cells reproduce the published interpolation and the 432 native FMI point values', () => {
  assert.equal(checkPoints(), 432)
  const record = source.places.helsinki
  const p = { lat: 60.1699, lon: 24.9384 }
  assert.equal(forPoint(record, p, midnight, first).length, 48)
  assert.throws(() => forPoint(record, p, midnight, first + hour))
  assert.throws(() => forPoint(record, { lat: 60.4518, lon: 22.2666 }, midnight, first))
  assert.throws(() =>
    forPoint(
      {
        ...record,
        grid: record.grid.replace('air_temperature_2m.height1[1]', 'air_temperature_2m.height1[2]'),
      },
      p,
      midnight,
      first,
    ),
  )
})
test('One late or missing MEPS member file invalidates the run even with a timely aggregate', () => {
  const t = trial()
  assert.equal(identify(midnight, t, []).status, 'eligible')
  for (const [k, v, reason] of [
    ['catalog', null, 'missing_cycle'],
    ['members', t.members.replace('_51_', '_52_'), 'missing_step'],
    ['members', t.members.replace(iso(run + 2 * hour), iso(cutoff + 1000)), 'late'],
    ['members', t.members.replace(iso(run + 2 * hour), iso(run - 1000)), 'before_run'],
    ['header', null, 'missing_header'],
  ]) {
    assert.equal(identify(midnight, { ...t, [k]: v }, []).status, reason)
  }
  assert.throws(() =>
    identify(
      midnight,
      { ...t, header: t.header.replace('ensemble_member "00"', 'ensemble_member "01"') },
      [],
    ),
  )
})
