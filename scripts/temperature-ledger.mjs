// Shared hourly replay for the seven original instruments and the seven
// test towns. The caller supplies only the forecast cycles, sites and fits.
import assert from 'node:assert/strict'
import { HOUR, MIN, iso } from '../src/core/time.ts'
import { isNum, mean } from '../src/core/math.ts'
import { MODEL_INFO, models } from '../src/core/types.ts'
import { parseModels } from '../src/data/parsers.ts'
import { makeReport } from '../src/core/forecast.ts'
import { stationTemperature } from '../src/core/stationTemperature.ts'

export function compareCandidate(expected, actual) {
  const saved = expected.toString().split('\n'),
    fresh = actual.toString().split('\n')
  assert.equal(fresh.length, saved.length)
  assert.equal(saved[0].split(',')[7], 'candidate')
  let n = 0,
    largest = 0
  for (let i = 0; i < saved.length; i++) {
    if (saved[i] === fresh[i]) continue
    const a = saved[i].split(','),
      b = fresh[i].split(',')
    const x = a[7],
      y = b[7]
    assert.ok(i > 0 && x && y && isNum(+x) && isNum(+y), 'Missing station adjustment on row ' + i)
    b[7] = x
    assert.deepEqual(b, a, 'Different non-station field on row ' + i)
    n++
    largest = Math.max(largest, Math.abs(+x - +y))
  }
  console.log(
    'Station estimate replay differences:',
    n,
    'of 45360. Maximum absolute difference in °C:',
    largest,
  )
  assert.ok(largest <= 1e-12, 'Station estimate mismatch in °C: ' + largest)
}
export function temperatureLedger(sample, data, fit) {
  const sites = Object.keys(sample.sites)
  const testOnly = !fit
  assert.equal(sites.length, 7)
  assert.equal(sample.cases.length, 54)
  if (!testOnly) {
    assert.deepEqual(
      Object.keys(data),
      sample.cases.map((d) => d.cutoff.slice(0, 10)),
    )
    assert.equal(fit.start, sample.training_start)
    assert.equal(fit.end, sample.training_end_inclusive)
    assert.deepEqual(fit.models, models)
    assert.deepEqual(Object.keys(fit.sites), sites)
  }
  const rows = [
    [
      'date',
      'site',
      'station',
      'cutoff',
      'valid',
      'hour',
      'fitted',
      'candidate',
      'general',
      'mean',
      ...models,
    ].join(','),
  ]
  const coverage = [['date', 'site', 'station', 'model', 'status', 'available_hours'].join(',')]
  const seen = new Set()
  for (const meta of sample.cases) {
    const key = meta.cutoff.slice(0, 10)
    const entry = data[key]
    if (!entry && testOnly) continue
    const at = Date.parse(meta.cutoff),
      run = Date.parse(meta.model_cycle),
      midnight = Date.parse(meta.met_cycle)
    assert.equal(entry.date, key)
    assert.equal(at, midnight + 55 * MIN)
    assert.equal(run, midnight - 12 * HOUR)
    assert.equal(entry.params.run, iso(run).slice(0, 16))
    assert.equal(Date.parse(meta.first_target), midnight + HOUR)
    assert.equal(Date.parse(meta.last_target), midnight + 120 * HOUR)
    assert.ok(at > Date.parse(sample.training_end_inclusive) + 7 * 24 * HOUR)
    assert.equal(entry.params.models, entry.keys.map((k) => MODEL_INFO[k][0]).join(','))
    assert.deepEqual(entry.sites, sites)
    const requested = [...entry.keys, ...entry.omitted.map((v) => v.key)]
    assert.deepEqual(requested.toSorted(), models.toSorted())
    assert.ok(entry.omitted.every((o) => o.reason.includes('not available')))
    for (const [index, name] of sites.entries()) {
      const place = sample.sites[name]
      const j = entry.body[index]
      assert.equal(j.location_id ?? 0, index)
      assert.equal(+entry.params.latitude.split(',')[index], place.lat)
      assert.equal(+entry.params.longitude.split(',')[index], place.lon)
      if (fit) for (const k of ['id', 'lat', 'lon']) assert.equal(place[k], fit.sites[name][k])
      assert.equal(j.hourly.time.length, 133)
      assert.ok(j.hourly.time.every((v, n) => v * 1000 === run + n * HOUR))
      const members = parseModels(j, entry.keys)
      const counts = Object.fromEntries(models.map((k) => [k, 0]))
      const report = makeReport({ at, place, members, feeds: {}, observations: [] }, at)
      assert.ok(report && !report.stale && !report.station && !report.hours.some((h) => h.localModel))
      const hours = new Map(report.hours.map((h) => [h.time, h.temp]))
      for (let h = 1; h <= 120; h++) {
        const valid = midnight + h * HOUR
        const identifier = name + '-' + valid
        assert.ok(!seen.has(identifier) && valid > at)
        seen.add(identifier)
        const temp = models.map((k) => members[k]?.[valid]?.temp)
        for (const [i, t] of temp.entries()) if (isNum(t)) counts[models[i]]++
        const general = hours.get(valid)
        const point = fit ? stationTemperature(fit, name, members, valid, at) : undefined
        const values = [point ?? general, general, mean(temp), ...temp]
        assert.ok(values.every((x) => x == null || isNum(x)))
        rows.push([key, name, place.id, iso(at), iso(valid), h, +isNum(point), ...values].join(','))
      }
      for (const k of models) {
        const omitted = entry.omitted.some((v) => v.key === k)
        const absent = entry.absent[name].includes(k)
        assert.equal(omitted || absent, !Object.hasOwn(j.hourly, 'temperature_2m_' + MODEL_INFO[k][0]))
        const status = omitted
          ? 'no_run'
          : absent
            ? 'no_field'
            : counts[k] === 120
              ? 'complete'
              : counts[k]
                ? 'partial'
                : 'empty'
        coverage.push([key, name, place.id, k, status, counts[k]].join(','))
      }
    }
  }
  assert.equal(seen.size, Object.keys(data).length * 7 * 120)
  assert.ok(seen.size > 0)
  if (!testOnly) {
    assert.equal(rows.length, 45361)
    assert.equal(coverage.length, 1 + 7 * 54 * 15)
  }
  return { count: seen.size, forecasts: rows.join('\n') + '\n', coverage: coverage.join('\n') + '\n' }
}
