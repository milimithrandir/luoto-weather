// Feed the small interactive report exclusively from the verified ledgers.
import { readFile, writeFile } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { archive } from './evidence.mjs'
import { windowEvents } from '../src/core/windowRisk.ts'
const out = 'src/data/windowChecks.json'
const { csv, raw } = archive('artifacts/evaluation/windows')
const checks = JSON.parse(raw('results.json'))
const tables = csv('scores.csv')
const detects = csv('detection.csv')
const methods = ['model', 'vote', 'basic']
const levels = [10, 25, 50]
const view = {}
for (const event of windowEvents) {
  const summary = checks.tests[event]
  const scores = Array.from({ length: 6 }, (_, i) => {
    const rows = tables.filter((r) => r.day === (i ? String(i) : 'all') && r.event === event)
    assert.equal(rows.length, 5)
    assert.equal(new Set(rows.map((r) => r.n)).size, 1)
    return { n: +rows[0].n, brier: methods.map((key) => +rows.find((r) => r.method === key).brier) }
  })
  assert.equal(scores[0].n, summary.n)
  assert.deepEqual(
    scores[0].brier,
    methods.map((m) => summary.scores[m].brier),
  )
  const calls = levels.map((level) =>
    methods.map((key) => {
      const row = detects.find(
        (r) => r.method === key && r.event === event && r.day === 'all' && +r.cutoff === level / 100,
      )
      assert.equal(+row.hits + +row.misses, summary.scores.model.events)
      return { hits: +row.hits, misses: +row.misses, falseAlarms: +row.false_alarms }
    }),
  )
  view[event] = { scores, calls }
}
const result = { methods, levels, view }
if (process.argv.includes('--write')) await writeFile(out, JSON.stringify(result) + '\n')
assert.deepEqual(JSON.parse(await readFile(out)), result)
console.log('Verified the comparison display for all three events, methods and detection thresholds.')
