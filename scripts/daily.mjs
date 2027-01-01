// Compare daily cards derived from one archived 12 UTC cycle per date.
// All measurements, thresholds and lead definitions are fixed before scoring.
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { HELSINKI } from '../src/core/types.ts'
import { parseModels } from '../src/data/parsers.ts'
import { makeReport as productionReport } from '../src/core/forecast.ts'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const development = process.argv.includes('--validation')
async function earlyReport() {
  // Bundle the exact forecast code in isolation with the pre-April fit.
  // Never modify the model used by the app or the final comparison.
  const outfile = resolve('calibration/cache/prior.mjs')
  await build({
    entryPoints: ['src/core/forecast.ts'],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    plugins: [
      {
        name: 'validation',
        setup(builder) {
          builder.onResolve({ filter: /\/fit\.json$/ }, () => ({
            path: resolve('calibration/cache/early.json'),
          }))
        },
      },
    ],
  })
  return (await import(pathToFileURL(outfile))).makeReport
}
const makeReport = development ? await earlyReport() : productionReport
import { clean, isNum, mean, quantile } from '../src/core/math.ts'
import { HOUR, DAY, iso, localDate, midnight } from '../src/core/time.ts'

const zipped = async (file) =>
  JSON.parse(gunzipSync(await readFile('calibration/cache/' + file + '.json.gz')).toString())
const observations = new Map(
  (await zipped('kaisaniemi-2026')).map((v) => {
    assert.equal(v.fmisid, 100971)
    const time = Date.parse(
      v.utctime.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)$/, '$1-$2-$3T$4:$5:$6Z'),
    )
    const vRain = clean(v.r_1h, -1, 300)
    return [
      time,
      {
        temp: clean(v.t2m, -70, 55),
        wind: clean(v.ws_10min, 0, 100),
        rain: isNum(vRain) ? Math.max(0, vRain) : undefined,
      },
    ]
  }),
)
const total = (xs) => xs.reduce((a, b) => a + b, 0)
const aggregate = (xs, op) => (xs.length && xs.every(isNum) ? op(xs) : undefined)
const metrics = ['high', 'low', 'rain', 'wind']
const unit = { high: 'C', low: 'C', rain: 'mm', wind: 'm_s' }
function readings(fields) {
  const temps = fields.map((f) => f.temp)
  return {
    high: aggregate(temps, (x) => Math.max(...x)),
    low: aggregate(temps, (x) => Math.min(...x)),
    rain: aggregate(
      fields.map((f) => f.rain),
      total,
    ),
    wind: aggregate(
      fields.map((f) => f.wind),
      (x) => Math.max(...x),
    ),
  }
}
const every = []
const start = Date.parse(development ? '2026-04-02T12:00Z' : '2026-09-30T12:00Z'),
  last = Date.parse(development ? '2026-09-18T12:00Z' : '2026-12-22T12:00Z')
const partial = process.argv.includes('--partial')
for (let run = start; run <= last; run += DAY) {
  const date = iso(run).slice(0, 10)
  const cycle = await zipped('cycles/' + date).catch((err) => {
    if (partial && err.code === 'ENOENT') return
    throw err
  })
  if (!cycle) break
  assert.equal(cycle.run, iso(run).slice(0, 16))
  const members = parseModels(cycle.body, cycle.keys),
    systems = Object.values(members)
  const at = midnight(run, 1)
  assert.ok(at - run >= 9 * HOUR && at - run <= 10 * HOUR)
  const b = { at, place: HELSINKI, members, feeds: {}, observations: [] }
  const r = makeReport(b, at)
  assert.equal(r.days.length, 5)
  for (const [index, d] of r.days.entries()) {
    const hours = d.hours.map((h) => h.time)
    assert.equal(hours.length, (d.end - d.start) / HOUR)
    assert.ok(hours.length === 24 || hours.length === 25)
    assert.ok(hours.every((t) => localDate(t) === d.date && t >= at))
    assert.ok(!d.partial)
    const actual = readings(
      hours.map((t) => ({ ...observations.get(t), rain: observations.get(t + HOUR)?.rain })),
    )
    const raw = readings(
      hours.map((t) => {
        const average = (k) => mean(systems.map((table) => table[t]?.[k]))
        return { temp: average('temp'), wind: average('wind'), rain: average('rain') }
      }),
    )
    const luoto = readings(d.hours)
    const base = d.hourlyPeaks ?? d
    assert.equal(luoto.high, base.high)
    assert.equal(luoto.low, base.low)
    assert.equal(luoto.rain, d.rain)
    assert.equal(luoto.wind, base.wind)
    const adjusted = { high: d.high, low: d.low, wind: d.wind, rain: d.rain }
    assert.ok(adjusted.high >= luoto.high && adjusted.low <= luoto.low)
    if (!development) assert.equal(adjusted.low, luoto.low)
    every.push({
      init: iso(run),
      date: d.date,
      day: index + 1,
      sourceCount: systems.length,
      hours: hours.length,
      actual,
      raw,
      luoto,
      adjusted,
    })
  }
}
function score(day, metric, estimator) {
  const data = every.filter(
    (r) => r.day === day && [r[estimator], r.raw, r.actual].every((v) => isNum(v[metric])),
  )
  const describe = (id) => {
    const error = data.map((r) => r[id][metric] - r.actual[metric])
    const absolute = error.map((x) => Math.abs(x))
    return {
      mae: mean(absolute),
      bias: mean(error),
      p90: quantile(absolute, 0.9),
      rmse: Math.sqrt(mean(error.map((e) => e * e))),
    }
  }
  return { n: data.length, model: describe(estimator), reference: describe('raw') }
}
const measure = (estimator) =>
  Array.from({ length: 5 }, (_, i) => ({
    day: i + 1,
    ...Object.fromEntries(metrics.map((k) => [k, score(i + 1, k, estimator)])),
  }))
const cohorts = every.length / 5
console.log(
  'Daily verification',
  cohorts,
  'cycles,',
  every.length,
  'days,',
  Math.min(...every.map((r) => r.sourceCount)),
  'to',
  Math.max(...every.map((r) => r.sourceCount)),
  'products',
)
const number = (x) => (isNum(x) ? Number(x.toFixed(5)) : undefined)
for (const id of development ? ['luoto'] : ['luoto', 'adjusted']) {
  const daily = measure(id)
  console.log(id === 'luoto' ? 'Hourly aggregation' : 'Displayed calendar-day values')
  for (const row of daily)
    console.log(
      row.day,
      ...metrics.map(
        (k) => k + '(' + row[k].n + ') ' + number(row[k].model.mae) + ' vs ' + number(row[k].reference.mae),
      ),
    )
  if (!partial) {
    assert.equal(cohorts, (last - start) / DAY + 1)
    assert.equal(every.filter((v) => v.hours === 25).length, development ? 0 : 5)
    assert.equal(every.at(-1).date, development ? '2026-09-23' : '2026-12-27')
    await mkdir('artifacts/evaluation', { recursive: true })
    const keys = ['actual', id, 'raw']
    const name = id === 'luoto' ? 'daily' : 'adjusted'
    const rows = [
      'cycle_utc,valid_date_in_Finland,day_number,forecast_products,hours,' +
        metrics.flatMap((k) => keys.map((s) => s + '_' + k + '_' + unit[k])).join(','),
      ...every.map((r) =>
        [
          r.init,
          r.date,
          r.day,
          r.sourceCount,
          r.hours,
          ...metrics.flatMap((k) => keys.map((s) => number(r[s][k]))),
        ].join(','),
      ),
    ]
    await writeFile(
      development ? 'calibration/cache/development.csv' : 'artifacts/evaluation/' + name + '.csv',
      rows.join('\n') + '\n',
    )
    if (!development)
      await writeFile(
        'src/data/' + name + '.json',
        JSON.stringify({ cohorts, daily }, (k, v) => (isNum(v) ? number(v) : v), 2) + '\n',
      )
  }
}
