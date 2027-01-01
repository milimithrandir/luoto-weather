// An audit of the published 1 January field test. This intentionally uses
// the production forecast at the exact original issue time, without network
// requests, subsequent observations or a second choice of verification site.
// Run on the tagged source release when the live blend changes.
import { readFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { makeReport } from '../src/core/forecast.ts'
import { isNum } from '../src/core/math.ts'
import { HOUR, iso } from '../src/core/time.ts'

const path = 'artifacts/evaluation/'
const sealed = JSON.parse(await readFile(path + 'issued.json', 'utf8'))
const values = (f) => [f.temp, f.wind, f.rain].map((n) => (isNum(n) ? Number(n.toFixed(5)) : null))
let total = 0,
  matched = 0,
  locations = 0
for (const [name, set] of Object.entries(sealed.sets)) {
  if (name === 'pilot') continue
  assert.match(name, /^[a-z]+$/)
  const b = JSON.parse(gunzipSync(await readFile(path + 'inputs/' + name + '.json.gz')))
  const at = Date.parse(set.issued)
  assert.equal(iso(b.at), set.retrieved)
  assert.ok(b.at <= at && at - b.at < 5 * 60_000)
  assert.deepEqual(set.place, b.place)
  assert.ok(b.observations.every((v) => v.time <= at))
  assert.ok(Object.values(b.feeds).every((f) => f.at <= at))
  const report = makeReport(b, at)
  assert.ok(report && !report.stale)
  assert.deepEqual(report.station.station, set.station)
  const rows = []
  for (const h of report.hours) {
    const t = h.time,
      fmi = b.members.fmi[t],
      met = b.members.met[t]
    if (t <= at || !isNum(fmi?.temp) || !isNum(met?.temp)) continue
    assert.ok(t % HOUR === 0)
    const row = [iso(t), ...values(h), ...values(fmi), ...values(met)]
    matched += row.filter(isNum).length
    rows.push(row)
  }
  assert.deepEqual(rows, set.values, 'Fixed forecasts changed for ' + name)
  total += rows.length
  locations++
}
assert.equal(locations, 8)
console.log(
  'Reproduced',
  total,
  'original forecast hours and',
  matched,
  'non-missing values at',
  locations,
  'locations.',
)
