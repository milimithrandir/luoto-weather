// Compare the pre-published, byte-locked forecasts across JS engines. Only
// Luoto's calculated wind speed uses transcendental functions here. Keep
// its final few floating-point bits portable without permitting a different
// threshold classification, filling a gap or changing another field.
import assert from 'node:assert/strict'
import { archive } from './evidence.mjs'
import { dir, cycles, replay } from './weather-replay.mjs'

const { raw, seal } = archive(dir)
seal('predictions.sha256', 'ff2cdc2429392434dcf6d48c49447919db1c1e62925815973d583e125c3bd749', undefined, '.')
const { out, log } = await replay(cycles())
assert.equal(out.length, 31921)
assert.equal(log.length, 267)
assert.equal(log.join('\n') + '\n', raw('availability.csv').toString())
const frozen = raw('forecasts.csv.gz').toString().split('\n')
assert.equal(frozen.pop(), '')
assert.equal(out.length, frozen.length)
assert.equal(out[0], frozen[0])
const column = out[0].split(',').indexOf('luoto_wind')
assert.equal(column, 5)
let n = 0,
  max = 0
for (let i = 1; i < out.length; i++) {
  if (out[i] === frozen[i]) continue
  const a = out[i].split(','),
    b = frozen[i].split(',')
  const x = a.splice(column, 1)[0],
    y = b.splice(column, 1)[0]
  assert.deepEqual(a, b, 'Changed metadata, source or precipitation on row ' + i)
  const gap = Math.abs(Number(x) - Number(y))
  assert.ok(x && y && Number(x) >= 0 && Number(y) >= 0 && gap <= 2e-12, [i, x, y, gap].join(' '))
  for (const threshold of [4, 6, 8]) assert.equal(+x >= threshold, +y >= threshold)
  n++
  max = Math.max(max, gap)
}
console.log(
  'Replayed 31,920 Helsinki hours. Differences in floating-point wind speed:',
  n,
  'maximum',
  max,
  'm/s.',
)
