// Run --refresh explicitly to get Helsinki observations. Default is offline.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { USER_AGENT } from '../src/data/load.ts'
import {
  schedule,
  endpoint,
  checkReadings,
  align,
  aggregate,
  data,
  dir,
  products,
  variables,
  first,
  last,
} from './kaisaniemi.mjs'

const refresh = process.argv.includes('--refresh')
const targets = schedule()
const file = dir + 'observations.json'
const old = existsSync(file) ? JSON.parse(await readFile(file)) : null
let capture = old
if (refresh) {
  const requested = new Date().toISOString()
  const url = endpoint(Date.parse(requested))
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT },
    signal: AbortSignal.timeout(20000),
    redirect: 'error',
  })
  assert.ok(res.ok, 'FMI status ' + res.status)
  const rows = await res.json()
  capture = { requested, retrieved: new Date().toISOString(), url, rows }
  const points = checkReadings(capture)
  assert.ok(points.size > 0, 'Missing station history')
  if (old) {
    assert.ok(old.requested <= requested)
    for (const [t, before] of checkReadings(old)) {
      const now = points.get(t)
      assert.ok(now, 'A previously retrieved hour disappeared')
      for (const k of variables)
        if (before[k] !== now[k])
          console.log('Revised', new Date(t).toISOString(), k, before[k], 'to', now[k])
    }
  }
}
const rows = align(targets, capture)
const metrics = aggregate(rows)
const results = {
  issued: data.issued,
  retrieved: capture.retrieved,
  start: new Date(first).toISOString(),
  end: new Date(last).toISOString(),
  station: data.station.name,
  metrics,
  rows,
}
const csv =
  [
    'site,station,variable,target_utc,measured_at_utc,status,luoto,fmi,met_norway,observed',
    ...rows.map((v) =>
      ['helsinki', data.station.id, v.key, v.t, v.end, v.status, ...v.triple, v.obs].join(','),
    ),
  ].join('\n') + '\n'
const fmt = (n) => (n == null ? '—' : n.toFixed(4))
const stamp = (s) => s.slice(0, 16).replace('T', ' ') + ' UTC'
const names = { temp: 'Air temperature (°C)', wind: 'Wind speed (m/s)', rain: 'Precipitation (mm per hour)' }
const report = [
  '# Helsinki forecast issued in advance',
  '',
  'Helsinki Kaisaniemi · FMI 100971 · Forecast saved ' +
    stamp(data.issued) +
    '. Measurements retrieved ' +
    stamp(capture.retrieved) +
    '.',
  '',
  'The original forecasts were [published before the observations](https://github.com/milimithrandir/luoto-weather/tree/786c3558852bc51fa50dbfbf87ddf193792d6cfd/artifacts/evaluation). These are all Helsinki targets from the [fixed schedule](https://github.com/milimithrandir/luoto-weather/blob/03fa982/artifacts/evaluation/fixed-window.csv). The [change of scope](../../../docs/helsinki-scope.md) followed the first two scheduled hours. One winter forecast cannot establish long-term accuracy.',
  '',
  'The table shows mean absolute error. Lower is better. Each hour needs three original forecast values and the same station reading. The references are FMI’s edited forecast and MET Norway’s Locationforecast. Luoto can use both as inputs.',
  '',
  '| Quantity | Matched | Pending | Missing | Luoto | FMI | MET Norway |',
  '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
  ...variables.map((k) => {
    const m = metrics[k]
    return (
      '| ' +
      [
        names[k],
        m.n + ' / ' + m.possible,
        m.pending,
        m.missingReading + m.missingForecast,
        ...products.map((p) => fmt(m.mae[p])),
      ].join(' | ') +
      ' |'
    )
  }),
  '',
  'Temperature and wind cover 1 January 2027 at 04:00 UTC through 2 January at 02:00 UTC. Precipitation covers the next hour and requires a gauge reading at its end. Negative trace or dry codes down to −1 mm are mapped to zero. A missing reading remains missing. The first target at 03:00 UTC and the older pilot are excluded.',
  '',
  '[Original predictions](forecast.csv) · [Raw FMI data](observations.json) · [Hourly values](pairs.csv) · [Scores, signed bias and worst errors](results.json) · [Sources](../../../DATA.md)',
  '',
  'Run `npm run test:helsinki` to verify the result offline. The optional `npm run field:refresh` retrieves readings for Kaisaniemi alone.',
  '',
].join('\n')
const dump = (x) => JSON.stringify(x, null, 2) + '\n'
for (const [name, text] of [
  ['observations.json', dump(capture)],
  ['pairs.csv', csv],
  ['results.json', dump(results)],
  ['README.md', report],
]) {
  if (refresh) await writeFile(dir + name, text)
  else assert.ok(text === (await readFile(dir + name, 'utf8')), 'Helsinki mismatch in ' + name)
}
console.log(capture.retrieved)
console.log(
  report
    .split('\n')
    .filter((l) => l.startsWith('| '))
    .slice(2)
    .join('\n'),
)
