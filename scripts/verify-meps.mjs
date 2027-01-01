// Start with the control member's original coordinates, times and forecast files.
// Recompute the fixed comparisons including all gaps, losses and paired intervals.
import assert from 'node:assert/strict'
import { checkPoints, close, csv, day, forPoint, hour, identify, iso, raw } from './meps-grid.mjs'
const nPoints = checkPoints()
const { sites } = JSON.parse(raw('../stations/sample.json'))
const labels = Object.keys(sites)
const locations = { helsinki: { id: 100971, lat: 60.1699, lon: 24.9384 }, ...sites }
const times = (lo, n, step) => Array.from({ length: n }, (_, i) => lo + i * step * day)
const helsinki = times(Date.UTC(2026, 9, 1), 84, 1)
const regional = times(Date.UTC(2026, 3, 3), 54, 5)
const groups = { helsinki, regional }
const all = [...new Set([...helsinki, ...regional])].sort((a, b) => a - b)
const members = (t) => [
  ...(helsinki.includes(t) ? ['helsinki'] : []),
  ...(regional.includes(t) ? labels : []),
]
const dayKey = (t) => iso(t).slice(0, 10)
const num = (x) => (x === '' || x == null ? null : Number(x))
const rounded = (x) => (x == null ? null : Math.round(x * 1e9) / 1e9)
const archive = JSON.parse(raw('archive.json.gz'))
const manifest = csv('manifest.csv')
assert.equal(all.length, 122)
assert.deepEqual(Object.keys(archive), all.map(dayKey))
assert.equal(manifest.length, all.length)
const info = new Map()
for (const [i, t] of all.entries()) {
  const entry = archive[dayKey(t)]
  const expected = members(t)
  const check = identify(t, entry, expected)
  assert.deepEqual(check, manifest[i])
  for (const key of expected) {
    const data = entry.points[key]
    const rows = data ? forPoint(data, locations[key], t - 3 * hour, t + hour) : null
    info.set(dayKey(t) + key, { rows, status: check.status })
  }
}
assert.equal(info.size, 462)
const pairs = csv('pairs.csv.gz')
assert.equal(pairs.length, 22176)
const station = new Map(
  csv('../archives/station.csv.gz').map((r) => {
    assert.equal(r.station, '100971')
    return [r.valid, num(r.temp)]
  }),
)
const values = csv('scores.csv')
const issues = csv('by-date.csv')
const results = JSON.parse(raw('results.json'))
let pairIndex = 0,
  scoreIndex = 0,
  dateIndex = 0

function cases(group) {
  const first = group === 'helsinki'
  const source = csv(first ? '../archives/predictions.csv.gz' : '../stations/forecasts.csv.gz')
  const history = csv(first ? '../archives/met-pairs.csv.gz' : '../stations/pairs.csv.gz').filter(
    (r) => Number(r.hour) <= 48,
  )
  const hours = source.filter((r) => Number(r.hour) <= 48)
  assert.equal(hours.length, first ? 4032 : 18144)
  assert.equal(hours.length, history.length)
  return hours.map((r, i) => {
    const site = first ? 'helsinki' : labels[Math.floor(i / 48) % 7]
    const issue = Math.floor(i / (first ? 48 : 48 * 7))
    const midnight = groups[group][issue]
    const forecastHour = (i % 48) + 1
    const valid = iso(midnight + forecastHour * hour)
    assert.equal(r.valid, valid)
    assert.equal(r.cutoff, iso(midnight + 55 * 60000))
    assert.equal(r.hour, String(forecastHour))
    if (first) assert.equal(r.run, iso(midnight - 12 * hour))
    else {
      assert.equal(r.site, site)
      assert.equal(Number(r.station), sites[site].id)
    }
    const before = history[i],
      p = pairs[pairIndex++]
    assert.equal(before.cutoff, r.cutoff)
    assert.equal(before.valid, r.valid)
    if (!first) assert.equal(before.site, site)
    assert.equal(p.group, group)
    assert.equal(p.site, site)
    assert.equal(p.station, String(locations[site].id))
    assert.equal(p.issue, String(issue))
    assert.equal(p.meps_run, iso(midnight - 3 * hour))
    for (const k of ['cutoff', 'valid', 'hour']) assert.equal(p[k], r[k])
    const cell = info.get(dayKey(midnight) + site)
    const grid = cell.rows?.[i % 48]
    const observed = first ? (station.get(valid) ?? null) : num(before.observed)
    const nordic = (first ? before.status : before.met_status) === 'eligible' ? num(before.met) : null
    const luoto = first ? num(r.luoto_temp) : num(r.candidate)
    const general = first ? null : num(r.general)
    const fields = {
      luoto,
      general,
      observed,
      met_nordic: nordic,
      bilinear: grid?.bilinear ?? null,
      nearest: grid?.nearest ?? null,
    }
    for (const [k, v] of Object.entries(fields)) {
      if (k === 'bilinear' || k === 'nearest') close(v, p[k])
      else assert.equal(v, num(p[k]))
    }
    const status =
      cell.status !== 'eligible'
        ? cell.status
        : !grid
          ? 'missing_grid'
          : grid.bilinear == null
            ? 'missing_corner'
            : luoto == null
              ? 'missing_luoto'
              : observed == null
                ? 'missing_observation'
                : 'matched'
    assert.equal(p.status, status)
    // Use the canonical checked decimal values for threshold-boundary rounding.
    return {
      ...fields,
      bilinear: num(p.bilinear),
      nearest: num(p.nearest),
      status,
      issue,
      forecastHour,
      site,
    }
  })
}
function equal(actual, expected, key) {
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), key)
  for (const [k, v] of Object.entries(actual)) {
    if (typeof v === 'number' || v === null) close(v, expected[k], 1.2e-9)
    else assert.equal(v, expected[k], key + '/' + k)
  }
}
function stats(rows, variant = 'bilinear') {
  const subset = rows.filter((x) => x.status === 'matched' && (variant !== 'shared' || x.met_nordic != null))
  const output = { possible: rows.length, n: subset.length }
  const keys = ['luoto', 'meps', 'general', 'nordic']
  const total = { luoto: 0, meps: 0, general: 0, nordic: 0 },
    bias = { ...total },
    peak = { ...total },
    n = { ...total }
  let wins = 0,
    losses = 0
  for (const row of subset) {
    const forecast = {
      luoto: row.luoto,
      meps: row[variant === 'nearest' ? 'nearest' : 'bilinear'],
      general: row.general,
      nordic: variant === 'shared' ? row.met_nordic : null,
    }
    const errors = {}
    for (const key of keys) {
      const x = forecast[key]
      if (x == null) continue
      const value = variant === 'tenth' ? (Math.sign(x) * Math.round(Math.abs(x) * 10)) / 10 : x
      const e = value - row.observed
      n[key]++
      total[key] += Math.abs(e)
      bias[key] += e
      peak[key] = Math.max(peak[key], Math.abs(e))
      errors[key] = Math.abs(e)
    }
    const delta = errors.meps - errors.luoto
    wins += Number(delta > 1e-10)
    losses += Number(delta < -1e-10)
  }
  for (const k of keys) {
    assert.ok(!n[k] || n[k] === subset.length)
    output[k + '_mae'] = n[k] ? total[k] / n[k] : null
    output[k + '_bias'] = n[k] ? bias[k] / n[k] : null
    output[k + '_worst'] = n[k] ? peak[k] : null
  }
  output.gain = subset.length ? output.meps_mae - output.luoto_mae : null
  output.closer = wins
  output.farther = losses
  output.ties = subset.length - wins - losses
  return output
}

function limits(group, rows, scale) {
  const city = group === 'helsinki',
    count = groups[group].length / scale
  const indices = raw(city ? 'draws.bin.gz' : '../stations/draws.bin.gz')
  const n = city ? 10000 : 20000
  assert.equal(indices.length, city ? 180000 : 540000)
  let index = scale === (city ? 7 : 3) ? 0 : n * count * 2
  const block = Array.from({ length: count }, () => ({ size: 0, sum: 0 }))
  for (const x of rows) {
    if (x.status !== 'matched') continue
    const b = block[Math.floor(x.issue / scale)]
    b.size++
    b.sum += Math.abs(x.bilinear - x.observed) - Math.abs(x.luoto - x.observed)
  }
  const distribution = []
  for (let i = 0; i < n; i++) {
    let total = 0,
      size = 0
    for (let j = 0; j < count; j++) {
      const b = block[indices[index++]]
      total += b.sum
      size += b.size
    }
    if (!size) return [null, null]
    distribution.push(total / size)
  }
  distribution.sort((a, b) => a - b)
  return [0.0125, 0.9875].map((q) => {
    const rank = q * (n - 1)
    const left = Math.floor(rank)
    return distribution[left] + (rank - left) * (distribution[left + 1] - distribution[left])
  })
}

for (const group of Object.keys(groups)) {
  const table = cases(group),
    summary = results[group]
  const dates = { possible: groups[group].length, matched: 0, lower_luoto: 0, lower_meps: 0, ties: 0 }
  for (const [issue, t] of groups[group].entries()) {
    const entry = stats(table.filter((r) => r.issue === issue))
    equal({ group, issue, date: dayKey(t), ...entry }, issues[dateIndex++], 'by-date')
    if (!entry.n) continue
    dates.matched++
    const delta = rounded(entry.gain)
    dates[delta > 0 ? 'lower_luoto' : delta < 0 ? 'lower_meps' : 'ties']++
  }
  assert.deepEqual(dates, summary.dates)
  const counts = {}
  for (const r of table) counts[r.status] = (counts[r.status] ?? 0) + 1
  assert.deepEqual(counts, summary.statuses)
  const locations = group === 'helsinki' ? ['helsinki'] : labels
  let adequate = true
  for (const site of ['all', ...locations]) {
    const scope = site === 'all' ? table : table.filter((r) => r.site === site)
    const result = stats(scope)
    if (result.n < result.possible * (site === 'all' ? 0.9 : 0.75)) adequate = false
    if (site === 'all') equal(result, summary.primary, group)
    for (const [first, last] of [
      [1, 48],
      [1, 24],
      [25, 48],
    ]) {
      const rows = scope.filter((r) => r.forecastHour >= first && r.forecastHour <= last)
      for (const variant of ['bilinear', 'nearest', 'tenth', 'shared']) {
        equal(
          { group, site, first, last, variant, ...stats(rows, variant) },
          values[scoreIndex++],
          group + '/' + site + '/' + variant,
        )
      }
    }
  }
  const scales = group === 'helsinki' ? [7, 14] : [3, 6]
  const intervals = scales.map((scale) => limits(group, table, scale))
  for (const [i, pair] of intervals.entries()) {
    for (const [j, value] of pair.entries()) close(value, summary.intervals[i][j], 0.51e-9)
  }
  const decision = !adequate
    ? 'insufficient_coverage'
    : intervals.every(([a]) => rounded(a) > 0)
      ? 'lower_luoto'
      : intervals.every(([, b]) => rounded(b) < 0)
        ? 'lower_meps'
        : 'inconclusive'
  assert.equal(summary.decision, decision)
}
assert.equal(dateIndex, issues.length)
assert.equal(scoreIndex, values.length)
assert.equal(pairIndex, pairs.length)
console.log(
  'Verified',
  nPoints,
  'FMI model values,',
  manifest.length,
  'control members,',
  pairIndex,
  'targets,',
  scoreIndex,
  'comparisons and',
  dateIndex,
  'issue scores.',
)
