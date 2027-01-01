// Reconstruct the frozen model-only forecasts. This step reads no evaluation
// observations. A missing input is never supplied by a more recent run.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { build } from 'esbuild'
import { archive } from './evidence.mjs'
import { HELSINKI, MODEL_INFO, models } from '../src/core/types.ts'
import { mean, isNum } from '../src/core/math.ts'
import { DAY, HOUR, MIN, iso } from '../src/core/time.ts'
import { screenedBundle } from '../src/core/quality.ts'
import { parseModels } from '../src/data/parsers.ts'

export const dir = 'artifacts/evaluation/rain-wind/'
export const start = Date.UTC(2026, 3, 3)
export const fields = ['wind', 'rain']
const { raw, seal } = archive(dir)
const lock = '10d739ce00875bd4088b907a2fd8a47d43f520eb6ebdd3996a5acb76e188bc78'
const fiveFields = 'temperature_2m,wind_speed_10m,precipitation,relative_humidity_2m,wind_direction_10m'
const types = {
  temperature_2m: '°C',
  wind_speed_10m: 'm/s',
  relative_humidity_2m: '%',
  wind_direction_10m: '°',
  precipitation: 'mm',
}

async function isolated(fitted, other = 0) {
  // Temperature and probability outputs are discarded. Their stubs never
  // load parameters fitted to later months. An optional second run perturbs
  // those parameters and checks all frozen wind and precipitation estimates.
  const fit = {
    ...fitted,
    temp: fitted.wind.map((row) => ({ ...row, weights: row.weights.map(() => other) })),
    wet: fitted.wind.map(() => Array(9 + models.length).fill(other)),
  }
  let intercepted = 0
  const bundle = await build({
    entryPoints: ['src/core/forecast.ts'],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    plugins: [
      {
        name: 'march-wind',
        setup(builder) {
          builder.onLoad({ filter: /[/\\]data[/\\]fit\.json$/ }, () => {
            intercepted++
            return { contents: JSON.stringify(fit), loader: 'json' }
          })
        },
      },
    ],
  })
  assert.equal(intercepted, 1)
  assert.equal(bundle.outputFiles.length, 1)
  return (
    await import(
      'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
    )
  ).makeReport
}

function checkBody(piece, run, hours, fields) {
  const { body, keys } = piece
  assert.ok(keys.length >= 6 && new Set(keys).size === keys.length && keys.every((k) => models.includes(k)))
  assert.equal(body.utc_offset_seconds, 0)
  assert.ok(Math.abs(body.latitude - HELSINKI.lat) < 0.35 && Math.abs(body.longitude - HELSINKI.lon) < 0.45)
  const h = body.hourly
  const units = Object.fromEntries(
    keys.flatMap((k) => fields.split(',').map((field) => [field + '_' + MODEL_INFO[k][0], types[field]])),
  )
  units.time = 'unixtime'
  assert.deepEqual(Object.keys(body.hourly_units).sort(), Object.keys(h).sort())
  assert.equal(h.time.length, hours)
  for (const [key, column] of Object.entries(h)) {
    assert.equal(column.length, hours)
    assert.ok(
      Object.hasOwn(units, key) &&
        (body.hourly_units[key] === units[key] ||
          (body.hourly_units[key] === 'undefined' && column.every((v) => v === null))),
      key,
    )
  }
  assert.ok(h.time.every((t, i) => t * 1000 === run + i * HOUR))
}

export function reconstruct(cycle, index) {
  const day = start + index * DAY
  const run = day - 12 * HOUR
  const at = day + 55 * MIN
  assert.equal(iso(day).slice(0, 10), cycle.day)
  const { original: base, additional: extra } = cycle
  const known = cycle.day <= '2026-09-19' || (cycle.day >= '2026-10-01' && cycle.day <= '2026-12-23')
  assert.equal(Boolean(base), known)
  const p = extra.params
  assert.deepEqual(p, {
    latitude: String(HELSINKI.lat),
    longitude: String(HELSINKI.lon),
    timeformat: 'unixtime',
    wind_speed_unit: 'ms',
    forecast_hours: '134',
    run: iso(run).slice(0, 16),
    hourly: known ? 'precipitation' : fiveFields,
    models: extra.keys.map((k) => MODEL_INFO[k][0]).join(','),
  })
  const excluded = extra.omissions.map((x) => x.key)
  const keys = base?.keys ?? models
  assert.deepEqual(
    keys.filter((k) => !excluded.includes(k)),
    extra.keys,
  )
  assert.equal(keys.length - extra.keys.length, excluded.length)
  checkBody(extra, run, 134, p.hourly)
  let body = extra.body
  const changes = {}
  if (base) {
    assert.equal(base.run, p.run)
    assert.equal(base.fields, fiveFields)
    checkBody(base, run, 133, base.fields)
    const previous = base.body.hourly
    const latest = extra.body.hourly
    const hourly = { ...previous, time: latest.time }
    // Only the previously absent final precipitation hour is appended.
    // Even a revised identical-cycle response cannot overwrite the first 133 hours.
    for (const k of keys) {
      const key = 'precipitation_' + MODEL_INFO[k][0]
      const a = previous[key] ?? Array(133).fill(null),
        b = latest[key] ?? Array(134).fill(null)
      const delta = a.flatMap((x, i) => (x === b[i] ? [] : [i]))
      if (delta.length) changes[key] = delta
      hourly[key] = [...a, b[133]]
    }
    body = { ...base.body, hourly }
  }
  assert.deepEqual(changes, cycle.differences)
  const members = parseModels(body, keys)
  return { at, place: HELSINKI, members, feeds: {}, observations: [] }
}

export function cycles() {
  seal('fixed.sha256', lock, undefined, '.')
  const history = JSON.parse(raw('cycles.json.gz'))
  assert.equal(history.length, 266)
  assert.equal(history.filter((item) => item.original).length, 254)
  return history
}

export async function replay(history, other = 0) {
  const model = JSON.parse(await readFile(dir + 'frozen-wind.json'))
  assert.equal(model.start, '2024-01-01T00:00:00Z')
  assert.equal(model.end, '2026-03-25T23:00:00Z')
  assert.equal(model.hours, 19560)
  assert.deepEqual(model.fit.models, models)
  assert.equal(model.fit.wind.length, 5)
  assert.ok(
    model.fit.wind.every((r) => r.weights.length === 46 && r.weights.every(isNum) && r.trees === null),
  )
  const report = await isolated(model.fit, other)
  const systems = ['luoto', 'mean', ...models]
  const out = [
    ['day', 'run', 'cutoff', 'valid', 'hour', ...systems.flatMap((s) => fields.map((f) => s + '_' + f))].join(
      ',',
    ),
  ]
  const log = ['date,requested,available,omissions,screened_rain,changed_overlap_values']
  for (const [i, cycle] of history.entries()) {
    const midnight = start + i * DAY
    const b = reconstruct(cycle, i)
    const r = report(b, b.at)
    assert.ok(r && !r.stale && !r.station && !r.nowcast)
    const { members } = screenedBundle(b, r.omittedRain)
    const product = new Map(r.hours.map((h) => [h.time, h]))
    const logRow = [
      cycle.day,
      (cycle.original ?? cycle.additional).keys.join('|'),
      Object.keys(members).join('|'),
      cycle.additional.omissions.map((o) => o.key).join('|'),
      r.omittedRain.join('|'),
      Object.values(cycle.differences).flat().length,
    ]
    log.push(logRow.join(','))
    for (let hour = 1; hour <= 120; hour++) {
      const t = midnight + hour * HOUR
      const values = systems.flatMap((name) =>
        fields.map((k) => {
          if (name === 'luoto') return product.get(t)?.[k]
          if (name === 'mean') return mean(models.map((m) => members[m]?.[t]?.[k]))
          return members[name]?.[t]?.[k]
        }),
      )
      assert.ok(t > b.at && values.every((x) => x === undefined || (isNum(x) && x >= 0)))
      out.push([cycle.day, iso(midnight - 12 * HOUR), iso(b.at), iso(t), hour, ...values].join(','))
    }
  }
  return { out, log }
}

if (import.meta.main) {
  const write = process.argv.includes('--write')
  const history = cycles()
  const { out, log } = await replay(history)
  assert.equal(out.length, 31921)
  assert.equal(log.length, 267)
  if (process.argv.includes('--isolation')) {
    const another = await replay(history, 0.3)
    assert.deepEqual(another.out, out)
    assert.deepEqual(another.log, log)
    console.log('Both fields unchanged after perturbing the unrelated fit stubs.')
  }
  for (const [name, lines] of [
    ['forecasts.csv.gz', out],
    ['availability.csv', log],
  ]) {
    const value = Buffer.from(lines.join('\n') + '\n')
    if (write) await writeFile(dir + name, name.endsWith('.gz') ? gzipSync(value) : value, { flag: 'wx' })
    assert.ok(value.equals(raw(name)), 'Different archive replay in ' + name)
  }
  console.log(
    'Verified',
    history.length,
    'Helsinki issues and',
    out.length - 1,
    'forecast hours with their component products.',
  )
}
