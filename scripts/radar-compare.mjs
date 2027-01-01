// Compare identical covered pixels against later FMI composites. Keep
// parameter exploration confined to the development dates.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { gzipSync, gunzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { iso, MIN } from '../src/core/time.ts'
import { isNum, mean } from '../src/core/math.ts'
import { radarCell } from '../src/data/radar.ts'
import { track, projectedRate, nearby } from '../src/data/motion.ts'
import { sites, steps, times, savedScan } from './radar-set.mjs'
const check = process.argv.includes('--check'),
  replay = process.argv.includes('--replay')
const part = check ? 'check' : 'development'
const partial = !check && process.argv.includes('--partial')
const explore = !check && process.argv.includes('--explore')
const smoothings = explore ? [0, 0.04, 0.08, 0.12, 0.16, 0.2] : []
const directory = 'artifacts/evaluation/',
  name = directory + 'radar-' + part
async function evaluate() {
  const records = []
  for (const t of times(part)) {
    const input = await Promise.all(
      [t - 15 * MIN, t, ...steps.map((m) => t + m * MIN)].map((v) => savedScan(v)),
    ).catch((e) => {
      if (partial && e.message.startsWith('Missing local scan')) return
      throw e
    })
    if (!input) break
    const [older, current, ...future] = input
    for (const place of sites) {
      const cell = radarCell(current, place.lat, place.lon)
      const motion = track(older, current, cell)
      const persistence = nearby(current, cell)
      if (!motion || !isNum(persistence)) continue
      for (const [i, minutes] of steps.entries()) {
        const next = future[i]
        assert.equal(current.time + minutes * MIN, next.time)
        const seen = nearby(next, radarCell(next, place.lat, place.lon))
        if (!isNum(seen)) continue
        const fixed = projectedRate(current, cell, { ...motion, dx: 0, dy: 0, tracked: true }, minutes)
        const advected = projectedRate(current, cell, motion, minutes)
        // Keep weak-motion cases as persistence. This evaluates the complete
        // rule and prevents easy cases from disappearing from the comparison.
        if (!isNum(advected)) continue
        const experiments = Object.fromEntries(
          smoothings.map((s) => [
            'width' + s,
            projectedRate(current, cell, motion, minutes, s) ?? persistence,
          ]),
        )
        records.push({
          scan: iso(t),
          place: place.name,
          minutes,
          tracked: motion.tracked,
          dx: motion.dx,
          dy: motion.dy,
          correlation: motion.correlation,
          seen,
          persistence,
          smoothed: fixed ?? persistence,
          advected,
          ...experiments,
        })
      }
    }
  }
  return records
}
const round = (x) => (isNum(x) ? Number(x.toFixed(7)) : undefined)
function metrics(records, field) {
  let hits = 0,
    misses = 0,
    falseAlarms = 0
  const errors = records.map((row) => {
    const yes = row.seen >= 0.1,
      predicted = row[field] >= 0.1
    if (yes && predicted) hits++
    else if (yes) misses++
    else if (predicted) falseAlarms++
    return row[field] - row.seen
  })
  return {
    mae: round(mean(errors.map(Math.abs))),
    bias: round(mean(errors)),
    csi: round(hits / (hits + misses + falseAlarms)),
    hits,
    misses,
    falseAlarms,
  }
}
const records = replay
  ? JSON.parse(gunzipSync(await readFile(name + '.json.gz')).toString())
  : await evaluate()
const summary = []
const fields = ['persistence', 'smoothed', 'advected', ...smoothings.map((s) => 'width' + s)]
for (const lead of [...steps, 0]) {
  const set = records.filter((r) => !lead || r.minutes === lead)
  const scores = Object.fromEntries(fields.map((k) => [k, metrics(set, k)]))
  const { persistence, advected } = scores
  const better = advected.mae < persistence.mae && advected.csi > persistence.csi
  summary.push({
    lead,
    n: set.length,
    possible: times(part).length * sites.length * (lead ? 1 : steps.length),
    tracked: set.filter((r) => r.tracked).length,
    better,
    ...scores,
  })
  console.log(
    lead || 'All',
    set.length,
    ...fields.map((k) => k + ' ' + scores[k].mae + ' / ' + scores[k].csi),
  )
}
const passed = summary.at(-1).better && summary.filter((s) => s.lead && s.better).length >= 3
const data = { part, passed, summary }
if (replay) assert.deepEqual(data, JSON.parse(await readFile(name + '.json', 'utf8')))
else if (!partial && !explore) {
  assert.equal(new Set(records.map((r) => r.scan)).size, times(part).length)
  await mkdir(directory, { recursive: true })
  await writeFile(name + '.json.gz', gzipSync(JSON.stringify(records), { level: 9 }))
  await writeFile(name + '.json', JSON.stringify(data, null, 2) + '\n')
}
console.log(part, passed ? 'passed' : 'failed', new Set(records.map((r) => r.scan)).size, 'initiations')
