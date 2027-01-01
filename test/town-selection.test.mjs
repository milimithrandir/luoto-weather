import test from 'node:test'
import assert from 'node:assert/strict'
import { selectStation, selectionStatus } from '../scripts/town-selection.mjs'
const p = { lat: 60, lon: 24 }
function sample(fmisid, stationlat, utctime = '20270101T043000', t2m = 0) {
  return { fmisid, utctime, stationname: 'Example', stationlon: 24, stationlat, t2m }
}
test('Town station selection ignores temperature beyond availability and uses the latest valid position', () => {
  const rows = [
    sample(3, 60.04, '20270101T050000', -70),
    sample(3, 60),
    sample(1, 60.01, undefined, null),
    sample(2, 60.03, undefined, 55),
  ]
  assert.equal(selectStation(p, rows).id, 2)
  assert.equal(selectStation(p, rows.reverse()).id, 2)
  assert.equal(selectStation(p, [sample(1, 60, undefined, -71), sample(3, 60, undefined, 56)]), null)
  assert.equal(selectStation(p, [sample(3, 60.01), sample(1, 60.01)]).id, 1)
  assert.throws(() => selectStation(p, [sample(3, 60, '20260403T010000')]))
  assert.throws(() => selectStation(p, [sample(1, 60), sample(1, 60)]))
})
test('Keep all town exclusions even with another nearby option', () => {
  const check = (...a) => selectionStatus(p, selectStation(p, a), new Set([3]), new Set([2]))
  assert.equal(check(), 'no_station')
  assert.equal(check(sample(3, 60), sample(1, 60.01)), 'earlier')
  assert.equal(check(sample(2, 60), sample(1, 60.01)), 'duplicate')
  assert.equal(check(sample(1, 60.09)), 'too_far')
  assert.equal(check(sample(1, 60.089)), 'included')
})
