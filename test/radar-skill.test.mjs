import test from 'node:test'
import assert from 'node:assert/strict'
import { annualTests, paired } from '../scripts/verify-radar-skill.mjs'
import { archive } from '../scripts/evidence.mjs'
import { HOUR, MIN, iso } from '../src/core/time.ts'

const raw = archive('artifacts/evaluation/helsinki-radar').raw
const samples = raw('draws.bin.gz')
function example() {
  const inputs = [],
    gauge = [],
    model = [],
    log = []
  for (let i = 0; i < 1456; i++) {
    const t = Date.UTC(2025, 11, 26, 1) + i * 6 * HOUR
    const observed = i % 4 === 0 ? 0.1 : 0
    const motion = observed,
      persistence = 0
    const f = {
      date: iso(t).slice(0, 10),
      start: iso(t),
      cutoff: iso(t - 5 * MIN),
      end: iso(t + HOUR),
      status: 'tracked',
      previous: iso(t - 25 * MIN),
      latest: iso(t - 10 * MIN),
      age: '5',
      motion: String(motion),
      persistence: '0',
    }
    inputs.push(f)
    const utctime = iso(t + HOUR)
      .slice(0, 19)
      .replaceAll('-', '')
      .replaceAll(':', '')
    gauge.push({ utctime, fmisid: 100971, stationlat: 60.17523, stationlon: 24.94459, r_1h: observed || -1 })
    const use = i >= 392 && i % 4 === 0
    if (use)
      model.push({ start_utc: f.start, last_observation_utc: f.end, observed, luoto: 0, reference: observed })
    log.push({
      ...f,
      motion,
      persistence,
      observed,
      pair: 'matched',
      luoto: use ? '0' : '',
      nordic: use ? '0.1' : '',
      common: Number(use),
    })
  }
  return [inputs, gauge, model, log]
}

test('the first hour uses end-stamped gauge totals, dry codes and only the 266 overlapping issues', () => {
  const data = example()
  const a = paired(...data)
  assert.equal(a.filter((r) => r.common).length, 266)
  assert.equal(a[0].observed, 0.1)
  assert.equal(a[1].observed, 0)
  assert.equal(a[392].luoto, 0)
  data[2][0].observed = 0.09
  assert.throws(() => paired(...data))
  data[2][0].observed = 0.1
  data[1][0].utctime = data[1][1].utctime
  assert.throws(() => paired(...data))
})

test('fixed weeks preserve the rare-event denominator and prevent wins below 90% coverage', () => {
  const rows = paired(...example())
  const tests = annualTests(rows, samples)
  assert.equal(tests.mae.decision, 'motion')
  assert.equal(tests.csi.decision, 'motion')
  assert.deepEqual(tests.csi.intervals[14], [1, 1])
  assert.ok(Math.abs(tests.mae.gain - 0.025) < 1e-10)
  rows.slice(0, 146).forEach((r) => (r.pair = 'incomplete'))
  assert.equal(annualTests(rows, samples).mae.decision, 'insufficient')
  rows.forEach((r) => Object.assign(r, { pair: 'matched', motion: 0, observed: 0 }))
  const dry = annualTests(rows, samples)
  assert.equal(dry.csi.intervals[7], null)
  assert.equal(dry.csi.gain, null)
  assert.equal(dry.csi.decision, 'inconclusive')
})
