import test from 'node:test'
import assert from 'node:assert/strict'
import { evidence, release, score, sites } from '../scripts/town-audit.mjs'
import { limits } from '../scripts/temperature-sources.mjs'
import { archive } from '../scripts/evidence.mjs'

test('Pairwise deletion cannot make a missing competitor look like a perfect zero', () => {
  const s = score(
    [
      { a: 1, b: 2, observed: 2 },
      { a: 1, b: NaN, observed: 1 },
      { a: NaN, b: 2, observed: 7 },
      { a: -10, b: 10, observed: 1e-14 },
      { a: -1, b: 5, observed: 0 },
      { a: 2, b: 2, observed: NaN },
    ],
    'a',
    'b',
  )
  assert.deepEqual(
    [s.possible, s.n, s.wins, s.losses, s.ties, s.missing_forecast, s.missing_ref, s.missing_reading],
    [6, 3, 1, 1, 1, 1, 1, 1],
  )
  assert.ok(Math.abs(s.mae - 4) < 1e-10)
  assert.ok(Math.abs(s.gain - 1) < 1e-10)
  assert.ok(Number.isNaN(score([], 'a', 'b').mae))
})

test('All five tests use paired 99% intervals, count selected hours and include losses', () => {
  const draws = archive('artifacts/evaluation/stations').raw('draws.bin.gz')
  const sample = Array.from({ length: 54 }, (_, i) => [i, 1]).concat([
    [4, 1],
    [4, 1],
    [4, 1],
  ])
  for (const size of [15, 30]) {
    assert.deepEqual(limits(sample, size, draws, 5), [1, 1])
    assert.deepEqual(
      limits(
        sample.map(([i]) => [i, -1]),
        size,
        draws,
        5,
      ),
      [-1, -1],
    )
    assert.ok(limits([[0, 1]], size, draws, 5).every(Number.isNaN))
  }
  const p = { possible: 100, n: 90 }
  const observed = Object.fromEntries(sites.map((k) => [k, { ...p, n: 75 }]))
  const yes = [
    [1, 4],
    [2, 5],
  ]
  assert.equal(evidence(p, observed, yes), 'lower_forecast')
  assert.equal(
    evidence(p, observed, [
      [-1, -0.01],
      [-0.3, -0.05],
    ]),
    'lower_reference',
  )
  assert.equal(
    evidence(p, observed, [
      [0.1, 0.2],
      [-0.01, 0.4],
    ]),
    'inconclusive',
  )
  assert.equal(evidence({ ...p, n: 89 }, observed, yes), 'insufficient_coverage')
  observed.espoo.n--
  assert.equal(evidence(p, observed, yes), 'insufficient_coverage')
})

test('The pooled forecast must clear all three tests and the local guard', () => {
  const good = { mae: 0.98, ref_mae: 1 }
  const row = () => ({
    decision: 'lower_forecast',
    pooled: { ...good },
    sites: Object.fromEntries(sites.map((k) => [k, { ...good }])),
  })
  const r = { pooled_met: row(), pooled_mean: row(), pooled_general: row() }
  assert.deepEqual(release(r), [])
  r.pooled_met.decision = 'inconclusive'
  r.pooled_mean.pooled.mae = 0.981
  r.pooled_general.sites.vantaa.mae = 1.051
  assert.deepEqual(release(r), ['evidence_met', 'gain_mean', 'loss_vantaa'])
})
