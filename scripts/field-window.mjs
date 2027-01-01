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
// Human-readable counterpart of the same ledger. A missing measurement
// must remain distinct from zero error, no forecast and a future hour.
const names = {
  temp: 'Air temperature (°C)',
  wind: 'Wind speed (m/s)',
  rain: 'Precipitation (mm in the hour)',
}
const report = [
  '# Forecasts published before the weather',
  '',
  'One forecast issue across eight locations. [Predictions saved before the first target](https://github.com/milimithrandir/luoto-weather/commit/786c3558852bc51fa50dbfbf87ddf193792d6cfd) · [Test rules](../../docs/comparison-plan.md) · [Every scheduled target](fixed-window.csv) · [Observations](measurements.json)',
  '',
  'The window runs from 1 January 2027 at 04:00 UTC through 2 January at 02:00 UTC. Observations retrieved ' +
    current.retrieved.slice(0, 16).replace('T', ' ') +
    ' UTC. Precipitation uses 22 complete intervals per site. The first target seen before the rules were written and the earlier pilot appear only in the [full ledger](paired.csv).',
  '',
  'Numbers are mean absolute errors, so lower is better. Each row uses only hours where all three forecasts and a reading from the designated station are present. FMI is the edited forecast and MET Norway is Locationforecast. Luoto can use both as inputs. Missing forecasts or readings are excluded for every system. A dash means no comparison is available.',
  '',
  '**One episode cannot establish which service is usually better.** Lead times, weather and neighbouring stations are correlated. Some stations are several kilometres from the forecast point.',
  ...columns.flatMap((field) => [
    '',
    '## ' + names[field],
    '',
    '| Station | Checked | Pending | No reading | No forecast | Luoto | FMI | MET Norway |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...[{ station: '**All locations**', ...results.pooled }, ...Object.values(places)].map((place) => {
      const s = place[field]
      const values = systems.map((k) => (s.mae[k] === null ? '–' : s.mae[k].toFixed(3)))
      return (
        '| ' +
        [
          place.station,
          s.n + ' / ' + s.possible,
          s.pending,
          s.missingReading,
          s.missingForecast,
          ...values,
        ].join(' | ') +
        ' |'
      )
    }),
  ]),
  '',
  'Recalculate with `npm run test:field`. See [methods and data sources](../../docs/verification.md#3-forecasts-saved-before-verification) for details.',
  '',
].join('\n')
for (const [file, body] of [
  ['field-results.md', report],
  ['fixed-window.csv', windowLedger],
  ['fixed-window.json', JSON.stringify(results, null, 2) + '\n'],
]) {
  if (process.argv.includes('--write')) await writeFile(path + file, body)
  else assert.equal(await readFile(path + file, 'utf8'), body)
}
console.log('Fixed target counts', results.pooled)
