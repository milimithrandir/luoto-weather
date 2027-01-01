// Start from the archive and the planned sample. Keep the 7/14-day
// samples anchored to all 266 issues even for a sparse intersection.
import assert from 'node:assert/strict'
import { isNum } from '../src/core/math.ts'
import { alignment, mepsPoints, reader } from './meps-weather-grid.mjs'
import { points } from './nordic-point.mjs'
import { verifyHits } from './verify-hits.mjs'
import { evaluateRows, pairedWindows, sourceForecasts, verifyComparison } from './verify-weather.mjs'
import { compare, checkBlocks, count, gauge, tags } from './weather-audit.mjs'

function check(table, rows, key, common) {
  const summary = evaluateRows(rows, key, 1)
  compare(summary.fields, table)
  compare(summary.dayCount, table.dates)
  for (const [method, details] of Object.entries(summary.errors)) compare(details, table[method])
  for (const [level, entries] of Object.entries(summary.events))
    for (const [k, v] of Object.entries(entries)) compare(v, table.events[level][k])
  if (common)
    checkBlocks(
      rows.map((day) => day.map((h) => h.gain).filter(isNum)),
      4,
      48 * count,
      table,
    )
}

function intersection(rows, mask) {
  return rows.map((day, i) => day.map((v, j) => (isNum(mask[i][j].gain) ? v : { ...v, gain: undefined })))
}

export function additional(result, grid, other, ours, reading) {
  assert.equal(result.station, 100971)
  assert.equal(
    result.negative_increments,
    grid.reduce((a, x) => a + x.result.negative, 0),
  )
  assert.deepEqual(Object.keys(result.sensitivity).sort(), ['nearest_rain', 'nearest_wind', 'vector_wind'])
  for (const key of tags) {
    const paired = (ref) => pairedWindows(key, 1, ours, ref, reading)
    const main = paired(grid)
    const nordic = paired(other)
    const alt = key === 'wind' ? ['nearest_wind', 'vector_wind'] : ['nearest_rain']
    for (const name of alt) {
      const adjusted = grid.map(({ result, values }) => ({
        result,
        values: values.map((row) => ({ [key]: row[name] })),
      }))
      check(result.sensitivity[name], intersection(paired(adjusted), main), key, false)
    }
    const common = result.common[key]
    check(common.meps, intersection(main, nordic), key, true)
    check(common.nordic, intersection(nordic, main), key, true)
    assert.equal(common.meps.n, common.nordic.n)
    assert.deepEqual(common.meps.luoto, common.nordic.luoto)
  }
  console.log(
    'Recomputed three extraction sensitivities and four shared-hour comparisons with eight intervals.',
  )
}

if (import.meta.main) {
  alignment()
  const grid = mepsPoints(),
    ours = sourceForecasts(),
    reading = gauge()
  verifyComparison(reader, 'HARMONIE MEPS', grid, ours, reading)
  verifyHits(reader, 'HARMONIE MEPS')
  additional(JSON.parse(reader.raw('additional.json')), grid, points('weather'), ours, reading)
}
