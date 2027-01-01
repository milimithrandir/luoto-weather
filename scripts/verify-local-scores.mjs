// Compare every locally adjusted estimate against the exact first replay
// and validate the point and event summaries from the matched rows.
import assert from 'node:assert/strict'
import { book } from './local-inputs.mjs'
import { events, modes } from './local-math.mjs'
import { mean, isNum, quantile } from '../src/core/math.ts'
import { models, MODEL_INFO } from '../src/core/types.ts'
import { archive } from './evidence.mjs'
import { number, compare, count, close, detections, pairedBlocks, checkBlocks } from './weather-audit.mjs'

const earlier = archive('artifacts/evaluation/archives')
const hourly = archive('artifacts/evaluation/rain-wind')
const windows = archive('artifacts/evaluation/windows')
const draws = archive('artifacts/evaluation/meps').raw('draws.bin.gz')
const each = (n, fn) => Array.from({ length: n }, (_, i) => fn(i))
const sum = (xs) => xs.reduce((a, b) => a + b, 0)
const finite = (xs) => xs.every(isNum)

function general(v) {
  const grouped = new Map()
  for (const model of models) {
    const x = number(v[model + '_temp'])
    if (!isNum(x)) continue
    const key = MODEL_INFO[model][2]
    const family = grouped.get(key) ?? []
    family.push(x)
    grouped.set(key, family)
  }
  return quantile([...grouped.values()].map((xs) => mean(xs)))
}

export function originals(windStudy = hourly) {
  const station = new Map(earlier.csv('station.csv.gz').map((v) => [v.valid, number(v.temp)]))
  const temp = earlier.csv('predictions.csv.gz').filter((v) => +v.hour <= 48)
  const first = earlier.csv('met-pairs.csv.gz')
  const data = temp.map((v, i) => {
    const m = first[i]
    assert.equal(v.valid, m.valid)
    const point = {
      date: m.date,
      hour: +v.hour,
      valid: v.valid,
      luoto: number(v.luoto_temp),
      observed: station.get(v.valid),
      general: general(v),
      matched: Number(m.reason === 'eligible'),
    }
    assert.equal(point.matched, Number(finite([point.luoto, point.observed, number(m.met)])))
    const raw = number(m.met)
    return { ...point, raw }
  })
  assert.equal(data.filter((v) => v.matched).length, 3884)
  return {
    temp: data,
    wind: windStudy
      .csv('pairs.csv.gz')
      .filter((v) => v.variable === 'wind' && v.hours === '1')
      .map((v) => ({
        date: v.date,
        hour: +v.hour,
        valid: v.start_utc,
        luoto: number(v.luoto),
        observed: number(v.observed),
        raw: number(v.reference),
        matched: Number(v.status === 'matched'),
      })),
    windows: windows.csv('pairs.csv.gz').filter((v) => +v.hour <= 46),
  }
}

function temperatureBlocks(days) {
  assert.equal(days.length, 84)
  let pos = 0
  const result = {}
  for (const length of [7, 14]) {
    const groups = each(84 / length, (i) => days.slice(i * length, (i + 1) * length).flat())
    const totals = groups.map(sum)
    const changes = []
    for (let i = 0; i < 10000; i++) {
      let loss = 0,
        n = 0
      for (let j = 0; j < groups.length; j++) {
        const k = draws[pos++]
        assert.ok(k < groups.length)
        loss += totals[k]
        n += groups[k].length
      }
      if (n > 0) changes.push(loss / n)
    }
    result[length] = changes.length === 10000 ? [quantile(changes, 0.025), quantile(changes, 0.975)] : null
  }
  assert.equal(pos, draws.length)
  return result
}

function errors(values) {
  const misses = values.map(Math.abs)
  return {
    mae: mean(misses),
    bias: mean(values),
    median: quantile(misses),
    rmse: values.length ? Math.sqrt(mean(values.map((v) => v * v))) : null,
    worst: values.length ? Math.max(...misses) : null,
  }
}
function verifyBlock(rows, ours, ref, target) {
  const valid = rows.filter((v) => v.matched)
  const left = valid.map((v) => v[ours] - v.observed)
  const right = valid.map((v) => v[ref] - v.observed)
  assert.ok(finite(left) && finite(right))
  const changes = left.map((v, i) => Math.abs(right[i]) - Math.abs(v))
  if (target) {
    compare(
      {
        possible: rows.length,
        n: valid.length,
        gain: mean(changes),
        wins: changes.filter((v) => v > 0).length,
        ties: changes.filter((v) => v === 0).length,
        losses: changes.filter((v) => v < 0).length,
      },
      target,
    )
    compare(errors(left), target.luoto)
    compare(errors(right), target.reference)
  }
  return {
    changes,
    forecast_mae: mean(left.map(Math.abs)),
    reference_mae: mean(right.map(Math.abs)),
    gain: mean(changes),
    n: valid.length,
  }
}
function better(coverage, ci) {
  if (!coverage) return 'insufficient'
  if ([7, 14].every((k) => ci[k]?.[0] > 0)) return 'lower_luoto'
  if ([7, 14].every((k) => ci[k]?.[1] < 0)) return 'lower_reference'
  return 'inconclusive'
}

function comparison(key, rows, ours, ref, summary, weeks) {
  verifyBlock(rows, ours, ref, summary)
  for (const i of [0, 1])
    verifyBlock(
      rows.filter((v) => Math.floor((v.hour - 1) / 24) === i),
      ours,
      ref,
      summary.leads[i],
    )
  const days = each(rows.length / 48, (d) => verifyBlock(rows.slice(d * 48, d * 48 + 48), ours, ref).changes)
  const bins = { missing: 0, wins: 0, ties: 0, losses: 0 }
  for (const deltas of days) {
    const gain = sum(deltas)
    bins[!deltas.length ? 'missing' : Math.abs(gain) < 1e-12 ? 'ties' : gain > 0 ? 'wins' : 'losses']++
  }
  assert.deepEqual(summary.dates, bins)
  const ci = key === 'temp' ? temperatureBlocks(days) : pairedBlocks(days, 2)
  for (const w of [7, 14]) {
    if (!ci[w]) assert.equal(summary.intervals[w], null)
    else ci[w].forEach((value, i) => close(value, summary.intervals[w][i]))
  }
  for (let w = 0; w < days.length; w += 7) {
    const group = rows.slice(w * 48, (w + 7) * 48)
    const { forecast_mae, reference_mae, gain, n } = verifyBlock(group, ours, ref)
    compare(
      {
        field: key,
        forecast: ours,
        reference: ref,
        week: w / 7 + 1,
        first: group[0].date,
        forecast_mae,
        reference_mae,
        gain,
        n,
      },
      weeks.shift(),
    )
  }
  if (key === 'wind') {
    const pairs = rows.filter((r) => r.matched)
    for (const level of [4, 6, 8]) {
      const happened = pairs.map((r) => r.observed >= level)
      for (const name of [ours, ref])
        compare(
          detections(
            happened,
            pairs.map((r) => r[name] >= level),
          ),
          summary.events[level][name === ours ? 'luoto' : 'reference'],
        )
    }
  }
}

function verifyPoint(key, reader, primary, summary, models, weeks) {
  const rows = reader.csv(key + '-pairs.csv.gz')
  const predictions = reader.csv(key + '-predictions.csv.gz')
  assert.equal(rows.length, primary.length)
  assert.equal(rows.length, predictions.length)
  const values = rows.map((v, i) => {
    const { raw, ...expected } = primary[i]
    compare(expected, v)
    // The original human-readable temperature pair sheet used 10 significant
    // digits. The underlying data and all inputs to the score keep full precision.
    close(raw, number(v.raw), key === 'temp' ? 1e-7 : 1e-10)
    const p = predictions[i]
    compare({ date: p.date, hour: p.hour, valid: p.valid, status: p.status }, v)
    for (const k of ['constant', 'raw', 'local']) close(number(p[k]), number(v[k]), 1e-10)
    return {
      ...expected,
      status: p.status,
      constant: number(v.constant),
      raw: number(v.raw),
      local: number(v.local),
    }
  })
  const used = values.filter((x) => x.matched)
  assert.equal(summary.n, used.length)
  assert.equal(summary.possible, values.length)
  const fallbacks = {}
  for (const v of used) if (v.status !== 'adjusted') fallbacks[v.status] = (fallbacks[v.status] ?? 0) + 1
  assert.deepEqual(summary.fallbacks, fallbacks)
  for (const i of [0, 1]) {
    const fit = models[key][i]
    const part = used.filter((v) => Math.floor((v.hour - 1) / 24) === i)
    const adjusted = part.filter((v) => v.status === 'adjusted').length
    assert.deepEqual(summary.coverage[i], {
      lead: i + 1,
      matched: part.length,
      adjusted,
      fallback: part.length - adjusted,
      trained: fit.used,
      scheduled: fit.possible,
    })
  }
  for (const name of key === 'temp' ? ['luoto', 'general'] : ['luoto'])
    for (const ref of ['raw', 'constant', 'local'])
      comparison(key, values, name, ref, summary.comparisons[name + '_vs_' + ref], weeks)
  const ok =
    summary.coverage.every((x) => x.trained / x.scheduled >= 0.75 && x.adjusted / x.matched >= 0.9) &&
    summary.n / summary.possible >= 0.9
  assert.equal(summary.decision, better(ok, summary.comparisons.luoto_vs_local.intervals))
}

const loss = (p, y) => (p - y) ** 2
function metric(xs, key) {
  const y = xs.map((v) => v.observed)
  return {
    n: xs.length,
    events: sum(y),
    rate: mean(y),
    probability: mean(xs.map((v) => v[key])),
    brier: mean(xs.map((v) => loss(v[key], v.observed))),
  }
}

function verifyWindows(reader, original, result) {
  const predictions = reader.csv('window-predictions.csv.gz')
  const pairs = reader.csv('window-pairs.csv.gz')
  assert.equal(predictions.length, count * 16)
  assert.equal(original.length, predictions.length)
  let index = 0
  for (const mode of modes)
    for (const event of events) {
      const summary = result[mode][event]
      const rows = original.map((v, i) => {
        const p = predictions[i]
        assert.equal(p.valid, v.valid)
        const luoto = number(v[event + '_model']),
          observed = number(v[event + '_event']),
          reference = number(p[mode + '_' + event])
        const row = {
          date: v.date,
          hour: +v.hour,
          valid: p.valid,
          fit: mode,
          event,
          luoto,
          observed,
          reference,
          matched: Number(finite([luoto, observed, reference])),
        }
        compare(row, pairs[index++])
        return row
      })
      const matches = rows.filter((x) => x.matched)
      assert.equal(summary.distinct_windows, new Set(matches.map((v) => v.valid)).size)
      for (const name of ['luoto', 'reference']) {
        compare(metric(matches, name), summary[name])
        for (const g of [0, 1])
          compare(
            metric(
              matches.filter((v) => Math.floor((v.hour - 1) / 24) === g),
              name,
            ),
            summary.by_lead[g][name],
          )
      }
      const deltas = each(count, (d) =>
        rows
          .slice(16 * d, 16 * d + 16)
          .filter((r) => r.matched)
          .map((r) => loss(r.reference, r.observed) - loss(r.luoto, r.observed)),
      )
      checkBlocks(deltas, 3, rows.length, summary)
    }
  assert.equal(index, pairs.length)
}

export function checkScores(reader, initial) {
  const result = JSON.parse(reader.raw('results.json'))
  const models = JSON.parse(reader.raw('coefficients.json'))
  const weeks = reader.csv('weeks.csv')
  for (const key of ['temp', 'wind']) verifyPoint(key, reader, initial[key], result[key], models, weeks)
  assert.equal(weeks.length, 0)
  verifyWindows(reader, initial.windows, result.windows)
  console.log(
    'Verified nine station comparisons, 186 weekly rows and all six probability comparisons including event counts and intervals.',
  )
}

if (import.meta.main) checkScores(book, originals())
