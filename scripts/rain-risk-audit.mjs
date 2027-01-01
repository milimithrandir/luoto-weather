// Intentionally independent of the forecast code and the Python scorer.
// The verifier deals only in reported UTC end hours and archived probabilities.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { join } from 'node:path'

export const dir = 'artifacts/evaluation/rain-risk'
export const sites = ['turku', 'oulu', 'kuopio', 'vaasa', 'kilpisjarvi', 'helsinki']
const ids = {
  turku: 100949,
  tampere: 101311,
  oulu: 108040,
  kuopio: 101586,
  vaasa: 101485,
  rovaniemi: 101928,
  kilpisjarvi: 102016,
  helsinki: 100971,
}
export const systems = ['full', 'simple', 'family', 'all', 'base']
export const levels = { '01': 0.1, 10: 1 }
export const edges = [0, 0.01, 0.05, 0.1, 0.2, 0.4, 0.6, 0.8, 1]
export const cutoffs = [0.1, 0.25, 0.5]
const hour = 3600000
const zero = Date.UTC(2026, 3, 3)
const iso = (t) => new Date(t).toISOString().replace('.000Z', 'Z')
const fields = [
  'issue',
  'site',
  'id',
  'cutoff',
  'start',
  'end',
  'hour',
  'products',
  'capped_full',
  'capped_simple',
  ...systems.flatMap((s) => [s + '_01', s + '_10']),
]
export const hash = (data) => createHash('sha256').update(data).digest('hex')

export function raw(name) {
  const source = readFileSync(join(dir, name))
  return name.endsWith('.gz') ? gunzipSync(source) : source
}
export function csv(name) {
  // These ledgers contain only identifiers, timestamps and numbers.
  const [header, ...body] = raw(name).toString().trimEnd().split('\n')
  const cols = header.split(',')
  assert.equal(new Set(cols).size, cols.length)
  return body.map((text) => {
    const v = text.split(',')
    assert.equal(v.length, cols.length, name)
    assert.ok(!text.includes('"'))
    return Object.fromEntries(cols.map((k, j) => [k, v[j]]))
  })
}
export function seal(name, expected, files) {
  const bytes = raw(name)
  assert.equal(hash(bytes), expected, name)
  const rows = bytes
    .toString()
    .trimEnd()
    .split('\n')
    .map((l) => l.split('  '))
  assert.deepEqual(
    rows.map((x) => x[1]),
    files,
  )
  for (const [checksum, path] of rows) assert.equal(hash(readFileSync(join(dir, path))), checksum, path)
}
export function compare(actual, expected, key = 'value') {
  if (typeof expected === 'number') {
    assert.ok(
      Number.isFinite(actual) && Math.abs(actual - expected) < 1e-12,
      `${key} (${actual} vs ${expected})`,
    )
  } else if (expected && typeof expected === 'object') {
    assert.equal(Array.isArray(actual), Array.isArray(expected), key)
    assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), key)
    for (const [k, v] of Object.entries(expected)) compare(actual[k], v, key + '.' + k)
  } else assert.equal(actual, expected, key)
}

export function gauge(v) {
  return Number.isFinite(v) && v >= -1 && v <= 300 ? Math.max(0, v) : null
}
export function gaugeTable(months, site, train) {
  const start = train ? Date.UTC(2025, 0, 1) : zero
  const stop = train ? Date.UTC(2026, 2, 26) : Date.UTC(2026, 11, 30)
  const table = new Map()
  let cursor = start
  for (const month of months) {
    const t = new Date(cursor)
    const end = Math.min(stop, Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 1))
    assert.ok(cursor < stop)
    assert.equal(month.site, site)
    assert.deepEqual(month.params, {
      producer: 'opendata',
      precision: 'double',
      tz: 'UTC',
      format: 'json',
      fmisid: ids[site],
      timestep: 60,
      starttime: iso(cursor),
      endtime: iso(end - hour),
      param: 'utctime,fmisid,stationlat,stationlon,r_1h',
    })
    for (const row of month.rows) {
      assert.equal(row.fmisid, ids[site])
      assert.match(row.utctime, /^\d{8}T\d{2}0000$/)
      const time = Date.parse(row.utctime.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)0000$/, '$1-$2-$3T$4:00:00Z'))
      assert.ok(time >= cursor && time < end)
      assert.ok(!table.has(time))
      table.set(time, gauge(row.r_1h))
    }
    cursor = end
  }
  assert.equal(cursor, stop)
  return table
}
export function trainingSites() {
  const source = JSON.parse(raw('training-gauges.json.gz'))
  assert.deepEqual(Object.keys(source), Object.keys(ids))
  const included = {}
  for (const [site, months] of Object.entries(source)) {
    const observed = Array.from(gaugeTable(months, site, true).values()).filter(Number.isFinite)
    if (observed.length >= 0.75 * 10776)
      included[site] = {
        measured: observed.length,
        base: [0.1, 1].map((t) => observed.filter((v) => v >= t).length / observed.length),
      }
  }
  assert.deepEqual(Object.keys(included), sites)
  return included
}
export function number(cell) {
  if (cell === '') return null
  assert.ok(typeof cell === 'string' && cell.trim() === cell && Number.isFinite(Number(cell)))
  return Number(cell)
}
export function matchForecast(row, i, tables) {
  const block = Math.floor(i / 720),
    site = sites[Math.floor(i / 120) % 6],
    lead = (i % 120) + 1
  const midnight = zero + 120 * block * hour,
    end = midnight + (lead + 1) * hour
  assert.ok(block >= 0 && block < 54)
  assert.deepEqual(Object.keys(row), fields)
  assert.equal(row.site, site)
  assert.equal(row.id, String(ids[site]))
  assert.equal(row.issue, String(block))
  assert.equal(row.hour, String(lead))
  assert.equal(row.cutoff, iso(midnight + 55 * 60000))
  assert.equal(row.start, iso(end - hour))
  assert.equal(row.end, iso(end))
  const count = number(row.products)
  assert.ok(Number.isInteger(count) && count >= 0 && count <= 13)
  const have = row.full_01 !== ''
  if (have) assert.ok(count >= 4)
  for (const k of ['capped_full', 'capped_simple'])
    assert.ok(have ? ['0', '1'].includes(row[k]) : row[k] === '')
  const p = {}
  for (const k of systems) {
    const t0 = number(row[k + '_01'])
    const t1 = number(row[k + '_10'])
    assert.ok(
      have ? t0 !== null && t1 !== null && t0 <= 1 && t0 >= t1 && t1 >= 0 : t0 === null && t1 === null,
    )
    p[k] = { '01': t0, 10: t1 }
  }
  const observed = tables[site].get(end) ?? null
  const status = !have ? 'missing_forecast' : observed === null ? 'missing_reading' : 'matched'
  return {
    site,
    block,
    day: Math.ceil(lead / 24),
    p,
    observed,
    status,
    full: Number(row.capped_full),
    simple: Number(row.capped_simple),
  }
}

export function summary(data, level) {
  const threshold = levels[level]
  const n = data.length
  const forecasts = data.filter((row) => row.status !== 'missing_forecast')
  const matches = forecasts.filter((row) => row.status === 'matched')
  const average = (v) => (matches.length ? v / matches.length : null)
  const mean = {},
    brier = {},
    bins = {},
    decisions = {}
  const events = matches.filter((r) => r.observed >= threshold).length
  for (const key of systems) {
    const b = edges
      .slice(1)
      .map((_, i) => ({ lo: edges[i], hi: edges[i + 1], n: 0, events: 0, mean_predicted: 0 }))
    const a = cutoffs.map((cutoff) => ({ cutoff, hits: 0, misses: 0, false_alarms: 0, correct_below: 0 }))
    let probability = 0,
      loss = 0
    for (const row of matches) {
      const p = row.p[key][level],
        y = Number(row.observed >= threshold)
      probability += p
      loss += (p - y) ** 2
      const cell = b.find((x) => p < x.hi) ?? b.at(-1)
      cell.n++
      cell.events += y
      cell.mean_predicted += p
      for (const rule of a) {
        if (p >= rule.cutoff) rule[y ? 'hits' : 'false_alarms']++
        else rule[y ? 'misses' : 'correct_below']++
      }
    }
    for (const v of b) v.mean_predicted = v.n ? v.mean_predicted / v.n : null
    mean[key] = average(probability)
    brier[key] = average(loss)
    bins[key] = b
    decisions[key] = a
  }
  const score = {
    possible: n,
    n: matches.length,
    events,
    missing_forecast: n - forecasts.length,
    missing_reading: forecasts.length - matches.length,
    rate: average(events),
    gain: matches.length ? brier.family - brier.full : null,
    brier,
    mean,
  }
  return { score, bins, decisions }
}
export function interval(rows, level, blockSize, draws) {
  const count = 54 / blockSize
  assert.ok([3, 6].includes(blockSize))
  assert.equal(draws.length, 540000)
  const sums = Array(count).fill(0)
  const ns = Array(count).fill(0)
  for (const row of rows) {
    if (row.status !== 'matched') continue
    const ix = Math.floor(row.block / blockSize)
    const y = Number(row.observed >= levels[level])
    sums[ix] += (row.p.family[level] - y) ** 2 - (row.p.full[level] - y) ** 2
    ns[ix]++
  }
  const values = []
  let pos = blockSize === 3 ? 0 : 360000
  for (let i = 0; i < 20000; i++) {
    let total = 0,
      n = 0
    for (let b = 0; b < count; b++) {
      const index = draws[pos++]
      assert.ok(index < count)
      total += sums[index]
      n += ns[index]
    }
    if (!n) return [null, null]
    values.push(total / n)
  }
  values.sort((a, b) => a - b)
  return [0.0125, 0.9875].map((q) => {
    const rank = q * (values.length - 1)
    const lo = Math.floor(rank)
    return values[lo] + (rank - lo) * (values[lo + 1] - values[lo])
  })
}
export function rules(pooled, stations, limits) {
  const coverage =
    pooled.n >= 0.9 * pooled.possible && Object.values(stations).every((s) => s.n >= 0.75 * s.possible)
  const decision = !coverage
    ? 'insufficient_coverage'
    : limits.every((b) => b[0] > 0)
      ? 'lower_fitted'
      : limits.every((b) => b[1] < 0)
        ? 'lower_family'
        : 'inconclusive'
  const failures = decision === 'lower_fitted' ? [] : ['evidence']
  const { full, family, base, simple } = pooled.brier
  if (full == null) return { decision, failures: [...failures, 'missing'] }
  if (family <= 0 || full > family * 0.98) failures.push('gain')
  if (full >= base) failures.push('frequency')
  if (full > simple) failures.push('simpler')
  for (const [key, value] of Object.entries(stations)) {
    if (value.brier.full === null || value.brier.full > value.brier.family * 1.05)
      failures.push('site_' + key)
  }
  return { decision, failures }
}

function equalRows(rows, expected, label) {
  assert.equal(rows.length, expected.length, label)
  for (const [i, r] of rows.entries()) {
    const parsed = Object.fromEntries(
      Object.entries(r).map(([k, v]) => [k, k === 'scope' || k === 'day' || k === 'system' ? v : number(v)]),
    )
    compare(parsed, expected[i], label + ' ' + i)
  }
}
function flatten(method, items) {
  return Object.fromEntries(Object.entries(items).map(([k, v]) => [method + '_' + k, v]))
}
export function checkResults(pairs, draws, results, stats, reliability, detections) {
  assert.equal(pairs.length, 38880)
  const regions = { regional: pairs.filter((r) => r.site !== 'helsinki') }
  for (const key of sites) regions[key] = pairs.filter((r) => r.site === key)
  assert.equal(regions.regional.length, 32400)
  const capped = {}
  for (const [key, rows] of Object.entries(regions)) {
    if (key !== 'regional') assert.equal(rows.length, 6480)
    capped[key] = { full: rows.filter((r) => r.full).length, simple: rows.filter((r) => r.simple).length }
  }
  const scores = [],
    bins = [],
    alerts = []
  const formal = {}
  for (const level of ['01', '10']) {
    const threshold = levels[level]
    const all = {}
    for (const [scope, group] of Object.entries(regions)) {
      all[scope] = {}
      for (const day of ['all', '1', '2', '3', '4', '5']) {
        const rows = day === 'all' ? group : group.filter((r) => r.day === Number(day))
        const data = summary(rows, level)
        const { brier, mean, ...metrics } = data.score
        all[scope][day] = data.score
        const base = { threshold_mm: threshold, scope, day }
        scores.push({ ...base, ...metrics, ...flatten('brier', brier), ...flatten('mean', mean) })
        for (const system of systems) {
          for (const cell of data.bins[system]) bins.push({ ...base, system, ...cell })
          for (const cell of data.decisions[system]) alerts.push({ ...base, system, ...cell })
        }
      }
    }
    const { all: pooled, ...by_day } = all.regional
    const stations = Object.fromEntries(sites.slice(0, -1).map((s) => [s, all[s].all]))
    const interval15 = interval(regions.regional, level, 3, draws)
    const interval30 = interval(regions.regional, level, 6, draws)
    formal[level] = {
      threshold,
      pooled,
      sites: stations,
      helsinki: all.helsinki.all,
      by_day,
      interval15,
      interval30,
      ...rules(pooled, stations, [interval15, interval30]),
    }
  }
  equalRows(stats, scores, 'scores')
  equalRows(reliability, bins, 'reliability')
  equalRows(detections, alerts, 'decisions')
  const offer = Object.values(formal).every((r) => !r.failures.length)
  const offer_helsinki =
    offer && Object.values(formal).every((r) => r.helsinki.gain != null && r.helsinki.gain >= 0)
  compare(results, { primary_sites: sites.slice(0, -1), offer, offer_helsinki, formal, capped }, 'study')
  return { offer, offer_helsinki }
}
