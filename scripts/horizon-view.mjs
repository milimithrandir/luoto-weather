// Small, reproducible display data. Preserve full precision in the
// checked-in tables, including the all-zero diagnostic and every loss.
import { readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { MODEL_INFO } from '../src/core/types.ts'
import { archive } from './evidence.mjs'
import { close } from './weather-audit.mjs'
const folder = archive('artifacts/evaluation/rain-wind')
const output = 'src/data/horizon.json'
const table = folder.csv('diagnostics.csv')
const checks = JSON.parse(folder.raw('five-days.json'))
let used = 0
const result = {}
for (const key of ['rain', 'wind']) {
  const levels = key === 'wind' ? [4, 6, 8] : [0.1, 1]
  const views = ['all', '1', '2', '3', '4', '5'].map((day) => {
    const { possible, n, ranked, mae } = checks[key][day]
    assert.equal(possible, day === 'all' ? 31920 : 6384)
    assert.ok(ranked.includes('luoto') && ranked.includes('mean') && !ranked.includes('zero'))
    assert.deepEqual(ranked.slice().sort(), Object.keys(mae).sort())
    const totals = []
    const rows = [...ranked, 'zero'].map((name) => {
      assert.ok(['luoto', 'mean', 'zero'].includes(name) || Object.hasOwn(MODEL_INFO, name))
      const data = table.filter(
        (item) => item.variable === key && item.lead_day === day && item.name === name,
      )
      used += data.length
      assert.equal(data.length, levels.length)
      const first = data[0]
      if (name !== 'zero') assert.equal(+first.mae, mae[name])
      const calls = levels.map((level, j) => {
        const r = data.find((item) => +item.threshold === level)
        assert.equal(+r.n, n)
        for (const metric of ['mae', 'rmse', 'bias']) assert.equal(r[metric], first[metric])
        const hits = +r.hits,
          misses = +r.misses,
          falseAlarms = +r.false_alarms
        if (name === 'zero') assert.equal(hits + falseAlarms, 0)
        assert.equal(hits + misses + falseAlarms + Number(r.below), n)
        totals[j] ??= hits + misses
        assert.ok(totals[j] > 0)
        assert.equal(hits + misses, totals[j])
        close(hits / (hits + misses + falseAlarms), +r.csi)
        return { hits, misses, falseAlarms }
      })
      return { name, mae: +first.mae, rmse: +first.rmse, calls }
    })
    return { n, possible, rows }
  })
  result[key] = { levels, views }
}
assert.equal(used, table.length)
if (process.argv.includes('--write')) await writeFile(output, JSON.stringify(result) + '\n')
assert.deepEqual(JSON.parse(await readFile(output, 'utf8')), result)
console.log('Verified all', used, 'product and threshold rows in the five-day Helsinki comparison.')
