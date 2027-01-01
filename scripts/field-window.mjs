// An independent pass over the already public forecasts. Pre-specified
// targets are fixed even if more observations are added to the main ledger.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { iso, HOUR } from '../src/core/time.ts'
import { isNum } from '../src/core/math.ts'

const path = 'artifacts/evaluation/'
const json = async (name) => JSON.parse(await readFile(path + name + '.json', 'utf8'))
const forecasts = await readFile(path + 'issued.json')
assert.equal(
  createHash('sha256').update(forecasts).digest('hex'),
  'c8a79c82ea2eb1e39a112f6eb1f425f1457bc10f0c2054463b5bba373b80d315',
)
const { sets } = JSON.parse(forecasts)
const current = await json('measurements')
const received = Date.parse(current.retrieved)
const all = await readFile(path + 'paired.csv', 'utf8')
const begin = Date.parse('2027-01-01T04:00Z')
const end = Date.parse('2027-01-02T02:00Z')
const columns = ['temp', 'wind', 'rain']
const systems = ['luoto', 'fmi', 'met']
const sites = Object.keys(sets).filter((k) => k !== 'pilot')
assert.equal(sites.length, 8)
const cases = []
for (const key of sites) {
  const issued = sets[key]
  const station = issued.station.id
  const readings = current.readings[station]
  assert.ok(Date.parse(issued.issued) < begin && issued.station.distance <= 10)
  for (let t = begin; t <= end; t += HOUR) {
    const row = issued.values.find((v) => Date.parse(v[0]) === t)
    assert.ok(row)
    for (const [i, field] of columns.entries()) {
      const measuredAt = t + (field === 'rain' ? HOUR : 0)
      if (measuredAt > end) continue
      const target = readings[iso(measuredAt)]
      const obs = target?.[field === 'rain' ? 'previousRain' : field]
      const forecast = systems.map((_, j) => row[1 + j * 3 + i])
      let status = 'matched'
      if (measuredAt > received) status = 'pending'
      else if (!forecast.every(isNum)) status = 'missingForecast'
      else if (!isNum(obs)) status = 'missingReading'
      if (status === 'matched') {
        const lead = Number(((t - Date.parse(issued.issued)) / HOUR).toFixed(5))
        assert.ok(
          all.includes([key, station, issued.issued, iso(t), lead, field, obs, ...forecast].join(',') + '\n'),
        )
      }
      cases.push({ key, station, field, t, measuredAt, status, forecast, obs })
    }
  }
}
assert.equal(cases.length, 8 * (23 + 23 + 22))
const fixed = (n) => Number(n.toFixed(7))
function score(rows) {
  const matched = rows.filter((v) => v.status === 'matched')
  const n = matched.length
  const error = (j) =>
    n ? fixed(matched.reduce((a, r) => a + Math.abs(r.obs - r.forecast[j]), 0) / n) : null
  const missingReading = rows.filter((v) => v.status === 'missingReading').length
  const missingForecast = rows.filter((v) => v.status === 'missingForecast').length
  const pending = rows.filter((v) => v.status === 'pending').length
  assert.equal(pending + missingReading + missingForecast + n, rows.length)
  return {
    possible: rows.length,
    n,
    pending,
    missingReading,
    missingForecast,
    mae: Object.fromEntries(systems.map((k, j) => [k, error(j)])),
  }
}
const group = (rows) => Object.fromEntries(columns.map((k) => [k, score(rows.filter((v) => v.field === k))]))
const places = Object.fromEntries(
  sites.map((key) => [
    key,
    {
      name: sets[key].place.name,
      station: sets[key].station.name,
      ...group(cases.filter((v) => v.key === key)),
    },
  ]),
)
const results = {
  start: iso(begin),
  end: iso(end),
  retrieved: current.retrieved,
  pooled: group(cases),
  places,
}
const windowLedger =
  [
    'site,station,variable,target_utc,measured_at_utc,status,luoto,fmi,met_norway,observed',
    ...cases.map((r) =>
      [
        r.key,
        r.station,
        r.field,
        iso(r.t),
        iso(r.measuredAt),
        r.status,
        ...r.forecast,
        r.status === 'matched' ? r.obs : '',
      ].join(','),
    ),
  ].join('\n') + '\n'
for (const [file, body] of [
  ['fixed-window.csv', windowLedger],
  ['fixed-window.json', JSON.stringify(results, null, 2) + '\n'],
]) {
  if (process.argv.includes('--write')) await writeFile(path + file, body)
  else assert.equal(await readFile(path + file, 'utf8'), body)
}
console.log('Fixed target counts', results.pooled)
