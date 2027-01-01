import assert from 'node:assert/strict'
import { dates, close, limits } from './temperature-sources.mjs'
export const dir = 'artifacts/evaluation/towns/'
export const sites = ['espoo', 'vantaa', 'lahti', 'joensuu', 'lappeenranta', 'porvoo', 'mariehamn']
export const tests = [
  ['general', 'met'],
  ['general', 'mean'],
  ['pooled', 'met'],
  ['pooled', 'mean'],
  ['pooled', 'general'],
  ['general', 'ifs'],
  ['pooled', 'ifs'],
]

export function score(rows, forecast, ref) {
  const stats = {
    possible: rows.length,
    n: 0,
    missing_forecast: 0,
    missing_ref: 0,
    missing_reading: 0,
    mae: 0,
    ref_mae: 0,
    gain: 0,
    bias: 0,
    ref_bias: 0,
    worst: 0,
    ref_worst: 0,
    wins: 0,
    losses: 0,
    ties: 0,
  }
  for (const row of rows) {
    const x = row[forecast],
      y = row[ref],
      obs = row.observed
    if (!Number.isFinite(x)) stats.missing_forecast++
    else if (!Number.isFinite(y)) stats.missing_ref++
    else if (!Number.isFinite(obs)) stats.missing_reading++
    else {
      const a = x - obs,
        b = y - obs
      const c = Math.abs(a),
        d = Math.abs(b)
      stats.n++
      stats.mae += c
      stats.ref_mae += d
      stats.gain += d - c
      stats.bias += a
      stats.ref_bias += b
      stats.worst = Math.max(stats.worst, c)
      stats.ref_worst = Math.max(stats.ref_worst, d)
      if (Math.abs(d - c) <= 1e-10) stats.ties++
      else if (c < d) stats.wins++
      else stats.losses++
    }
  }
  for (const k of ['mae', 'ref_mae', 'gain', 'bias', 'ref_bias']) stats[k] /= stats.n
  if (!stats.n) stats.worst = stats.ref_worst = NaN
  return stats
}

export function evidence(pooled, stations, intervals) {
  const locations = Object.values(stations)
  if (
    !pooled.possible ||
    pooled.n / pooled.possible < 0.9 ||
    locations.length < 6 ||
    locations.some((s) => !s.possible || s.n / s.possible < 0.75)
  )
    return 'insufficient_coverage'
  assert.equal(intervals.length, 2)
  if (intervals.every((v) => v[0] > 0)) return 'lower_forecast'
  if (intervals.every((v) => v[1] < 0)) return 'lower_reference'
  return 'inconclusive'
}

export function release(results) {
  const failures = []
  for (const name of ['met', 'mean', 'general']) {
    const { pooled, sites, decision } = results['pooled_' + name]
    if (decision !== 'lower_forecast') failures.push('evidence_' + name)
    if (name !== 'met' && !(pooled.ref_mae > 0 && pooled.mae <= pooled.ref_mae * 0.98))
      failures.push('gain_' + name)
    if (name === 'general') {
      for (const [key, s] of Object.entries(sites))
        if (!(s.mae <= 1.05 * s.ref_mae)) failures.push('loss_' + key)
    }
  }
  return failures
}

function check(values, entry, extra = []) {
  const expected = Object.keys(values).concat(extra).sort()
  assert.deepEqual(Object.keys(entry).sort(), expected)
  for (const [k, v] of Object.entries(values)) {
    if (['mae', 'ref_mae', 'bias', 'ref_bias', 'gain', 'worst', 'ref_worst'].includes(k))
      close(v, entry[k], 6e-10)
    else assert.equal(String(entry[k]), String(v), k)
  }
}

export function checkTownResults(rows, report, table, datesTable, draws) {
  const results = {}
  const tally = rows.filter((v) => !v.fitted).length
  assert.equal(tally, report.fallbacks)
  let index = 0,
    di = 0
  for (const [forecast, ref] of tests) {
    const tag = forecast + '_' + ref
    const limit = ref === 'met' ? 48 : 120
    const data = rows.filter((v) => v.hour <= limit)
    const registered = ref !== 'ifs'
    const t = report.tests[tag]
    assert.equal(t.forecast, forecast)
    assert.equal(t.reference, ref)
    assert.equal(t.hours, limit)
    assert.equal(t.primary, registered)
    assert.deepEqual(Object.keys(t.sites), sites)
    assert.equal(data.length, limit * 54 * 7)
    for (const [i, date] of dates.entries()) {
      const row = datesTable[di++]
      assert.deepEqual([row.test, row.date], [tag, date])
      check(
        score(
          data.filter((v) => v.issue === i),
          forecast,
          ref,
        ),
        row,
        ['test', 'date'],
      )
    }
    const windows = limit === 48 ? ['full', '1', '2'] : ['full', '1', '2', '3', '4', '5', 'first48']
    const stats = {}
    for (const window of windows) {
      const targets = data.filter(
        (v) =>
          window === 'full' ||
          (window === 'first48' ? v.hour <= 48 : Math.ceil(v.hour / 24) === Number(window)),
      )
      for (const location of ['all', ...sites]) {
        const sample = location === 'all' ? targets : targets.filter((v) => v.site === location)
        const row = table[index++]
        assert.deepEqual(
          [row.test, row.forecast, row.reference, row.window, row.site],
          [tag, forecast, ref, window, location],
        )
        const s = score(sample, forecast, ref)
        check(s, row, ['test', 'forecast', 'reference', 'window', 'site'])
        if (window === 'full') {
          stats[location] = s
          check(s, location === 'all' ? t.pooled : t.sites[location])
        }
      }
    }
    const { all, ...locations } = stats
    const diffs = data.flatMap((v) => {
      const d = Math.abs(v[ref] - v.observed) - Math.abs(v[forecast] - v.observed)
      return Number.isFinite(d) ? [[v.issue, d]] : []
    })
    assert.equal(diffs.length, all.n)
    const intervals = registered ? [15, 30].map((days) => limits(diffs, days, draws, 5)) : []
    assert.equal(t.intervals.length, intervals.length)
    for (const [i, pair] of intervals.entries()) {
      assert.equal(t.intervals[i].length, 2)
      for (const [j, v] of pair.entries()) close(v, t.intervals[i][j], 6e-10)
    }
    const decision = registered ? evidence(all, locations, intervals) : 'descriptive'
    assert.equal(t.decision, decision)
    results[tag] = { pooled: all, sites: locations, decision }
  }
  assert.equal(index, table.length)
  assert.equal(di, datesTable.length)
  assert.deepEqual(Object.keys(results), Object.keys(report.tests))
  const failures = release(results)
  assert.deepEqual(report.failures, failures)
  assert.equal(report.offer, failures.length === 0)
  return results
}
