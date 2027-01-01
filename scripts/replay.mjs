import { createInterface } from 'node:readline'
import { writeFile, mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { estimate, grouped, localGrid, trainedNames, wetProbability } from '../src/core/local.ts'
import { isNum, mean, quantile } from '../src/core/math.ts'
import verification from '../src/data/verification.json' with { type: 'json' }

const leads = Array.from({ length: 5 }, () => ({ temp: [], wind: [], rain: [] }))
const inputs = createInterface({ input: process.stdin, crlfDelay: Infinity })
const n = trainedNames.length
let fed = 0
for await (const line of inputs) {
  const [stamp, lead, temp, wind, rain, ...samples] = JSON.parse(line)
  assert.equal(samples.length, n * 5)
  const data = {}
  for (const [i, name] of trainedNames.entries())
    data[name] = {
      temp: samples[i] ?? undefined,
      wind: samples[n + i] ?? undefined,
      dir: samples[n * 2 + i] ?? undefined,
      rh: samples[n * 3 + i] ?? undefined,
      rain: samples[n * 4 + i] ?? undefined,
    }
  const row = localGrid(data, lead)
  const bucket = leads[lead - 1]
  assert.equal(
    [row.temp, row.wind, row.dir, row.rh, row.rain].flat().filter(isNum).length,
    samples.filter(isNum).length,
  )
  for (const field of ['temp', 'wind']) {
    const observed = field === 'temp' ? temp : wind
    if (!isNum(observed)) continue
    const est = estimate(row, stamp, lead, field)
    if (!est) continue
    const direct = row[field],
      avg = mean(direct),
      median = quantile(grouped(direct))
    const error = (value) => (isNum(value) ? Math.abs(value - observed) : undefined)
    const err = error(est.value)
    bucket[field].push({
      stamp,
      observed,
      error: err,
      signed: est.value - observed,
      covered: Number(err <= est.width),
      average: error(avg),
      median: error(median),
      individual: direct.map(error),
    })
  }
  if (isNum(rain)) {
    const proba = wetProbability(row, stamp, lead)
    if (isNum(proba))
      bucket.rain.push({ stamp, brier: (proba / 100 - Number(rain >= 0.1)) ** 2, wet: Number(rain >= 0.1) })
  }
  fed++
}
const rows = [
  'variable,lead_h,matched_hours,luoto_error,model_mean_error,model_family_median_error,bias,rmse,band_coverage,better_than_average_share',
]
const close = (v, expected, note) => {
  if (Math.abs(v - expected) > 0.000011) throw Error(note + ' ' + v + ' vs ' + expected)
}
const rnd = (v) => (isNum(v) ? v.toFixed(5) : '')
const summary = []
for (const [i, lead] of leads.entries()) {
  const entry = { lead: 24 * (i + 1) }
  for (const field of ['temp', 'wind']) {
    const values = lead[field]
    const published = verification[field][i]
    const errors = values.map((v) => v.error)
    const result = {
      n: values.length,
      mae: mean(errors),
      average: mean(values.map((v) => v.average)),
      median: mean(values.map((v) => v.median)),
      bias: mean(values.map((v) => v.signed)),
      rmse: Math.sqrt(mean(errors.map((e) => e ** 2))),
      coverage: mean(values.map((v) => v.covered)),
      better: mean(values.map((v) => Number(v.error < v.average))),
      p90: quantile(errors, 0.9),
      max: Math.max(...errors),
      worst: new Date(values[errors.indexOf(Math.max(...errors))].stamp).toISOString(),
    }
    entry[field] = result
    const ref = published.references,
      tag = field + ' ' + entry.lead
    assert.equal(result.n, published.test.n, tag)
    for (const k of ['mae', 'bias', 'rmse']) close(result[k], published.test[k], tag + ' ' + k)
    close(result.coverage, published.bandCoverage, tag + ' coverage')
    close(result.average, ref.mean.reference.mae, tag + ' mean')
    close(result.median, ref.median.reference.mae, tag + ' family')
    for (const [j, key] of trainedNames.entries()) {
      const match = values.filter((v) => isNum(v.individual[j]))
      if (!ref[key]) {
        assert.equal(match.length, 0)
        continue
      }
      assert.equal(match.length, ref[key].model.n, tag + ' ' + key)
      close(mean(match.map((v) => v.error)), ref[key].model.mae, tag + ' ' + key + ' local')
      close(mean(match.map((v) => v.individual[j])), ref[key].reference.mae, tag + ' ' + key + ' raw')
    }
    rows.push(
      [
        field,
        entry.lead,
        values.length,
        ...['mae', 'average', 'median', 'bias', 'rmse', 'coverage', 'better'].map((key) => rnd(result[key])),
      ].join(','),
    )
  }
  const check = verification.wet[i],
    nWet = lead.rain.filter((v) => v.wet).length
  assert.equal(lead.rain.length, check.n, 'precipitation n at ' + entry.lead)
  assert.equal(nWet, check.wet)
  const brier = mean(lead.rain.map((v) => v.brier))
  close(brier, check.brier, 'precipitation Brier at ' + entry.lead)
  entry.rain = { n: lead.rain.length, brier, wet: nWet }
  summary.push(entry)
  rows.push(['precip_brier', entry.lead, lead.rain.length, rnd(brier), '', '', '', '', '', ''].join(','))
}
const predictions = summary.reduce((sum, v) => sum + v.temp.n + v.wind.n + v.rain.n, 0)
await mkdir('artifacts', { recursive: true })
await writeFile('artifacts/benchmark.csv', rows.join('\n') + '\n')
await writeFile('artifacts/validation.json', JSON.stringify({ fed, predictions, summary }, null, 2) + '\n')
await writeFile(
  'src/data/tails.json',
  JSON.stringify(
    summary.map((v) => {
      const extreme = ({ p90, max, worst }) => ({ p90: +rnd(p90), max: +rnd(max), worst })
      return { lead: v.lead, temp: extreme(v.temp), wind: extreme(v.wind) }
    }),
    null,
    2,
  ) + '\n',
)
console.log(
  'Replayed',
  fed,
  'hour/lead rows and verified',
  predictions,
  'held-out predictions against the frozen results.',
)
