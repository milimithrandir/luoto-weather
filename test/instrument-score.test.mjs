import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  joinInstruments,
  summarizeInstruments,
  stationWindow,
  start,
  methods,
} from '../scripts/instrument-score.mjs'
import sample from '../artifacts/evaluation/stations/sample.json' with { type: 'json' }
import { iso, HOUR, MIN } from '../src/core/time.ts'

function trial() {
  const csv = ['site,fmisid,started,finished,valid,method,' + methods.join(',')]
  const readings = {}
  for (const [key, site] of Object.entries(sample.sites)) {
    const station = (readings[site.id] = {})
    for (let i = 0; i < 120; i++) {
      const when = iso(start + i * HOUR)
      station[when] = { temp: 0 }
      csv.push(
        [key, site.id, iso(start - 44 * MIN), iso(start - 43 * MIN), when, 'adjusted', 0, -2, 1, -1, 3].join(
          ',',
        ),
      )
    }
  }
  return { csv, measurements: { retrieved: iso(start + 20 * HOUR), readings } }
}

test('All five systems use identical hours and a fixed 21-hour window with no double counting', () => {
  const { csv, measurements } = trial()
  const matched = joinInstruments(csv.join('\n'), measurements)
  const { pooled, sites } = stationWindow(matched, start + 20 * HOUR)
  assert.equal(pooled.n, 147)
  assert.equal(sites.turku.n, 21)
  assert.equal(pooled.fallback, 0)
  assert.deepEqual(pooled.mae, { station: 0, general: 2, luoto: 1, fmi: 1, met: 3 })
  assert.equal(pooled.bias.general, -2)
  assert.equal(pooled.bias.met, 3)
  assert.equal(summarizeInstruments(matched).pending, 693)
  assert.equal(matched[21].actual, null)
  measurements.retrieved = iso(start + 119 * HOUR)
  const full = joinInstruments(csv.join('\n'), measurements)
  assert.equal(summarizeInstruments(full).n, 840)
  assert.deepEqual(stationWindow(full, start + 20 * HOUR).pooled, pooled)
})
test('Station gaps, a zero reading, missing point forecasts and fallbacks remain distinct', () => {
  const { csv, measurements } = trial()
  csv[1] = csv[1].slice(0, -1)
  measurements.readings[sample.sites.turku.id][iso(start + HOUR)].temp = 70
  csv[3] = csv[3].replace('adjusted,0,', 'general,-2,')
  const matched = joinInstruments(csv.join('\n'), measurements)
  assert.equal(matched[0].actual, 0)
  assert.equal(matched[0].status, 'missingForecast')
  assert.equal(matched[1].status, 'missingReading')
  const s = summarizeInstruments(matched)
  assert.equal(s.n, 145)
  assert.equal(s.fallback, 1)
  assert.equal(s.mae.general, 2)
  assert.equal(s.mae.met, 3)
  assert.equal(s.mae.station, Number((2 / 145).toFixed(8)))
  measurements.retrieved = iso(start - MIN)
  const pending = summarizeInstruments(joinInstruments(csv.join('\n'), measurements))
  assert.equal(pending.pending, 840)
  assert.equal(pending.mae.station, null)
})
test('The instrument join rejects station substitution, a duplicate hour and a late issue', () => {
  for (const bad of ['site', 'time', 'receipt', 'method', 'deleted']) {
    const { csv, measurements } = trial()
    if (bad === 'site') csv[1] = csv[1].replace('100949', '101311')
    if (bad === 'time') csv[2] = csv[1]
    if (bad === 'receipt') csv[1] = csv[1].replace(iso(start - 43 * MIN), iso(start))
    if (bad === 'method') csv[1] = csv[1].replace('adjusted', 'general')
    if (bad === 'deleted') csv.pop()
    assert.throws(() => joinInstruments(csv.join('\n'), measurements))
  }
})
