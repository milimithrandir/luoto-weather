// See docs/instruments-plan.md. Input rows stay in public order and no
// received forecast or observation is reconstructed from adjacent hours.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { HOUR, MIN, iso } from '../src/core/time.ts'
import sample from '../artifacts/evaluation/stations/sample.json' with { type: 'json' }

export const methods = ['station', 'general', 'luoto', 'fmi', 'met']
export const start = Date.UTC(2027, 0, 1, 6)
const sites = Object.keys(sample.sites)
const end = Date.UTC(2027, 0, 2, 2)
const issueHeader = 'site,fmisid,started,finished,valid,method,' + methods.join(',')
const folder = 'artifacts/evaluation/instruments/'
const digest = (raw) => createHash('sha256').update(raw).digest('hex')
const finite = (x) => Number.isFinite(x)
export function joinInstruments(csv, measurements) {
  const asOf = Date.parse(measurements.retrieved)
  assert.ok(finite(asOf))
  const [header, ...lines] = csv.trimEnd().split('\n')
  assert.equal(header, issueHeader)
  assert.equal(lines.length, 840)
  return lines.map((row, n) => {
    const [site, identifier, started, finished, stamp, method, ...values] = row.split(',')
    const id = Number(identifier)
    assert.equal(values.length, 5)
    assert.equal(site, sites[Math.floor(n / 120)])
    assert.equal(id, sample.sites[site].id)
    const valid = start + (n % 120) * HOUR
    assert.equal(stamp, iso(valid))
    const at = Date.parse(started),
      received = Date.parse(finished)
    assert.ok(at >= start - 50 * MIN && at <= received && received < start)
    assert.ok(['adjusted', 'general', 'missing'].includes(method))
    const predictions = values.map((x) => (x === '' ? null : Number(x)))
    assert.ok(predictions.every((x) => x === null || finite(x)))
    if (at >= start - 10 * MIN || received > start - 10 * MIN) assert.ok(predictions.every((x) => x === null))
    if (method === 'general') assert.equal(predictions[0], predictions[1])
    assert.equal(method === 'missing', predictions[0] === null)
    const observed = measurements.readings[id]?.[stamp]?.temp
    const actual = valid <= asOf && finite(observed) && observed >= -70 && observed <= 55 ? observed : null
    const status =
      valid > asOf
        ? 'pending'
        : !predictions.every(finite)
          ? 'missingForecast'
          : actual === null
            ? 'missingReading'
            : 'matched'
    return { row, site, valid, method, predictions, actual, status }
  })
}
export function summarizeInstruments(records) {
  const matched = records.filter((r) => r.status === 'matched')
  const n = matched.length
  const byMethod = (fn) =>
    Object.fromEntries(
      methods.map((key, i) => [
        key,
        n ? Number((matched.reduce((a, r) => a + fn(r.predictions[i] - r.actual), 0) / n).toFixed(8)) : null,
      ]),
    )
  const counts = Object.fromEntries(
    ['pending', 'missingForecast', 'missingReading'].map((k) => [
      k,
      records.filter((r) => r.status === k).length,
    ]),
  )
  const fallback = matched.filter((r) => r.method === 'general').length
  assert.equal(
    Object.values(counts).reduce((a, b) => a + b, n),
    records.length,
  )
  return {
    possible: records.length,
    n,
    ...counts,
    fallback,
    mae: byMethod(Math.abs),
    bias: byMethod((x) => x),
  }
}
export function stationWindow(rows, until) {
  const selected = rows.filter((r) => r.valid <= until)
  return {
    start: iso(start),
    end: iso(until),
    pooled: summarizeInstruments(selected),
    sites: Object.fromEntries(
      sites.map((key) => [
        key,
        {
          name: sample.sites[key].name,
          id: sample.sites[key].id,
          ...summarizeInstruments(selected.filter((r) => r.site === key)),
        },
      ]),
    ),
  }
}

function display(results) {
  function block({ pooled: p, sites: s, start: first, end: last }) {
    const table = (metric) => {
      function line(name, group) {
        const values = methods.map((k) => group[metric][k]?.toFixed(3).replace('-', '−') ?? '—')
        return '| ' + [name, group.n + ' / ' + group.possible, ...values].join(' | ') + ' |'
      }
      return [
        '| Measurement site | Pairs | Station | General | Luoto | FMI | MET Norway |',
        '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
        line('All sites', p),
        ...Object.values(s).map((site) => line(site.name, site)),
      ].join('\n')
    }
    return [
      first +
        ' through ' +
        last +
        '. ' +
        p.n +
        ' of ' +
        p.possible +
        ' possible station-hours matched. ' +
        p.pending +
        ' pending, ' +
        p.missingReading +
        ' missing observations and ' +
        p.missingForecast +
        ' incomplete forecast sets. The general blend served as fallback in ' +
        p.fallback +
        ' matched station estimates.',
      '### Mean absolute error in °C',
      table('mae'),
      '### Bias in °C',
      'Positive means too warm. Negative means too cold.',
      table('bias'),
    ].join('\n\n')
  }
  return (
    [
      '# One winter forecast at seven instruments',
      'Published for the [preselected times and places](../../../docs/instruments-plan.md). The latest verification file was retrieved at ' +
        results.retrieved +
        '. All forecasts in each row are evaluated on the same station-hours. A dash means no measurements have been paired yet.',
      '**One weather episode cannot identify a reliable winner.** This check overlaps the [eight-place January forecast](../field-results.md). The two experiments must stay separate. The [regional historical test](../../../docs/regional.md) used different dates and model runs.',
      'Station is the extra estimate for the exact instrument. General combines only the model temperatures. Luoto is the main report, which can include both point feeds and observations available at issue time. FMI is the edited forecast. MET Norway is Locationforecast. These point services can differ from forecasts displayed by individual apps.',
      '## Fixed 21-hour window',
      block(results.fixed),
      '## All 120 hours as readings arrive',
      'This separate tally includes the earlier 21 hours. MET Norway publishes fewer time points later in the forecast, so some hours cannot be paired. We keep those rows and never interpolate.',
      block(results.full),
      'See the [original forecasts](forecasts.csv), [paired cases and exclusions](pairs.csv), [site and retrieval records](manifest.json), [machine-readable results](scores.json) and [raw input notes](inputs.md).',
    ].join('\n\n') + '\n'
  )
}

async function main() {
  const raw = await readFile(folder + 'forecasts.csv', 'utf8')
  const manifest = await readFile(folder + 'manifest.json', 'utf8')
  assert.equal(digest(manifest), 'b4f080aa509661145a64de12934fc998d24ef88581ad2e3540a45cb1e8f3ed8c')
  const data = JSON.parse(manifest)
  assert.equal(digest(raw), data.forecasts)
  const measurements = JSON.parse(await readFile(folder + '../measurements.json', 'utf8'))
  const rows = joinInstruments(raw, measurements)
  const results = {
    retrieved: measurements.retrieved,
    fixed: stationWindow(rows, end),
    full: stationWindow(rows, start + 119 * HOUR),
  }
  assert.equal(results.fixed.pooled.possible, 147)
  assert.equal(results.full.pooled.possible, 840)
  const csv =
    [issueHeader + ',status,observed', ...rows.map((r) => [r.row, r.status, r.actual].join(','))].join('\n') +
    '\n'
  for (const [name, content] of [
    ['pairs.csv', csv],
    ['scores.json', JSON.stringify(results, null, 2) + '\n'],
    ['README.md', display(results)],
  ]) {
    if (process.argv.includes('--write')) await writeFile(folder + name, content)
    else assert.equal(await readFile(folder + name, 'utf8'), content)
  }
  console.log(
    'Instrument trial:',
    results.fixed.pooled.n,
    'of 147 matched in the fixed window,',
    results.full.pooled.n,
    'of 840 in total.',
  )
}

if (import.meta.main) await main()
