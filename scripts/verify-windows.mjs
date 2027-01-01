// Check the Python calculations against the ordinary TypeScript model reader
// starting from the model archives, without using any station outcomes.
import assert from 'node:assert/strict'
import { archive } from './evidence.mjs'
import { cycles, reconstruct } from './weather-replay.mjs'
import { HOUR, DAY, iso } from '../src/core/time.ts'
import { MODEL_INFO, models, HELSINKI } from '../src/core/types.ts'
import { rainOutliers, screenedBundle } from '../src/core/quality.ts'
import { windowEstimates, windowEvents } from '../src/core/windowRisk.ts'

const { csv, raw, seal } = archive('artifacts/evaluation/windows')
seal('fixed.sha256', '757dbde83a56fe8a39c5f3aa65fe555d227b9e362e142efc78884b2d69ac2d3f', undefined, '.')
const fit = JSON.parse(raw('coefficients.json'))
const rows = csv('probabilities.csv.gz')
assert.equal(rows.length, 10640)
assert.equal(fit.starts, 19557)
assert.equal(fit.anchors.length, 5)
assert.equal(fit.start, '2024-01-01T00:00:00Z')
assert.equal(fit.end, '2026-03-25T23:00:00Z')
assert.deepEqual(fit.products, models.slice(0, 13))
assert.deepEqual([...fit.families.flat()].sort(), [...fit.products].sort())
assert.equal(new Set(fit.families.map((f) => MODEL_INFO[f[0]][2])).size, fit.families.length)
for (const names of fit.families) assert.equal(new Set(names.map((k) => MODEL_INFO[k][2])).size, 1)
for (const [i, layer] of fit.anchors.entries())
  for (const k of windowEvents) {
    const entry = layer[k]
    assert.ok(entry.n <= fit.starts && entry.n > 0)
    assert.equal(entry.frequency, entry.cases / entry.n)
    assert.equal(entry.model.length, 7)
    assert.equal(entry.basic.length, 2)
    assert.deepEqual(
      entry.names,
      fit.products.filter(
        (key, j) =>
          entry.available[j] >= 0.2 * fit.starts &&
          !(i >= 1 && ['nordic', 'dmi', 'knmi'].includes(key)) &&
          !(i >= 3 && key === 'arpege'),
      ),
    )
  }
let seen = 0,
  total = 0,
  max = 0
for (const [i, item] of cycles().entries()) {
  const day = Date.UTC(2026, 3, 3) + i * DAY
  const b = reconstruct(item, i)
  const clean = screenedBundle(b, rainOutliers(b, day))
  for (let hour = 1; hour <= 118; hour += 3) {
    const t = day + hour * HOUR,
      row = rows[seen++]
    assert.equal(row.valid, iso(t))
    assert.equal(row.date, iso(day).slice(0, 10))
    assert.equal(+row.hour, hour)
    const output = windowEstimates(fit, HELSINKI, clean.members, b.at, t)
    for (const event of windowEvents)
      for (const method of ['model', 'basic', 'vote', 'frequency', 'products']) {
        const value = output[event]?.[method],
          stored = row[event + '_' + method]
        if (stored === '') assert.equal(value, undefined)
        else {
          assert.ok(value >= 0 && value <= 1)
          const diff = Math.abs(value - Number(stored))
          assert.ok(diff <= 2e-12, [row.date, row.hour, event, method, value, stored].join(' '))
          max = Math.max(max, diff)
          total++
        }
      }
  }
}
assert.equal(seen, rows.length)
console.log(
  'Verified',
  total,
  'individual probabilities across',
  seen,
  'Helsinki windows, maximum difference',
  max,
)
