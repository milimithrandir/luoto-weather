// An explicit field test. Commit the predictions before scoring them.
// The first Helsinki run predates the full FMI refit. Never pool its scores
// with the new run or count overlapping valid hours twice in a cohort.
import assert from 'node:assert/strict'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { observationUrl, USER_AGENT } from '../src/data/load.ts'
import { HOUR, iso } from '../src/core/time.ts'
import { clean, isNum, mean } from '../src/core/math.ts'

const dir = 'artifacts/evaluation/'
const fields = ['temp', 'wind', 'rain']
const systems = ['luoto', 'fmi', 'met']
const decimal = (n) => (isNum(n) ? Number(n.toFixed(5)) : null)
const cohortIds = ['helsinki', 'turku', 'tampere', 'oulu', 'kuopio', 'vaasa', 'rovaniemi', 'kilpisjarvi']
const path = dir + 'issued.json'
const read = async (s) => JSON.parse(await readFile(s, 'utf8'))
const format = (data) => JSON.stringify(data, null, 2) + '\n'
const source = (k) => (k === 'pilot' ? 'trial' : 'trial-jan-' + k)
const runNames = ['pilot', ...cohortIds]
if (process.argv[2] === 'seal') {
  const sets = {}
  for (const name of runNames) {
    const row = await read('artifacts/' + source(name) + '/issued.json')
    const { issued, fetch, station, place, rows } = row
    assert.ok(
      issued >= fetch && station.distance <= 10 && rows.every((h) => h.time > issued && h.time % HOUR === 0),
    )
    assert.equal(new Set(rows.map((v) => v.time)).size, rows.length)
    const values = rows.map((h) => [
      iso(h.time),
      ...systems.flatMap((s) => fields.map((k) => decimal(h[s][k]))),
    ])
    sets[name] = { issued: iso(issued), retrieved: iso(fetch), place, station, values }
  }
  await mkdir(dir, { recursive: true })
  const columns = [
    'valid_utc',
    ...systems.flatMap((s) => ['temp_c', 'wind_ms', 'precip_mm_next_h'].map((k) => s + '_' + k)),
  ]
  await writeFile(path, format({ columns, sets }), { flag: 'wx' })
  console.log('Fixed', Object.keys(sets).length, 'issued forecast sets in ' + path)
} else {
  const { sets } = await read(path)
  const latest = Date.now()
  // Keep the five-day check reproducible even after the live six-day
  // window has rolled past these observations. The pilot shares a site
  // with Helsinki so cover all samples in one query per station.
  const end = Math.min(
    latest,
    Math.max(...Object.values(sets).map((s) => Date.parse(s.values.at(-1)[0]))) + HOUR,
  )
  const file = dir + 'measurements.json'
  const download = process.argv[2] === 'verify'
  const data = download ? { retrieved: iso(latest), readings: {} } : await read(file)
  const retrieved = Date.parse(data.retrieved)
  const rows = []
  for (const key of runNames) {
    const { place, station, issued, values } = sets[key]
    assert.ok(station.distance <= 10)
    if (download && !data.readings[station.id]) {
      const res = await fetch(observationUrl(place, end, station.id), {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(16000),
      })
      if (!res.ok) throw Error('Station lookup failed for ' + station.id)
      // Missing temperature cannot erase a measured wind or rain total.
      const readings = await res.json()
      const onTime = readings.flatMap((v) => {
        const time = Date.parse(
          String(v.utctime).replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)$/, '$1-$2-$3T$4:$5:$6Z'),
        )
        if (
          v.fmisid !== station.id ||
          !Number.isFinite(time) ||
          time % HOUR !== 0 ||
          time < Date.parse(issued) ||
          time > end
        )
          return []
        const temp = clean(v.t2m, -70, 55),
          wind = clean(v.ws_10min, 0, 90),
          amount = clean(v.r_1h, -1, 300)
        const previousRain = isNum(amount) ? Math.max(0, amount) : undefined
        return [temp, wind, previousRain].some(isNum) ? [{ time, temp, wind, previousRain }] : []
      })
      if (!onTime.length)
        throw Error('No matching station history for ' + key + '. Use replay for existing observations.')
      data.readings[station.id] = Object.fromEntries(
        onTime.map((v) => [iso(v.time), { temp: v.temp, wind: v.wind, previousRain: v.previousRain }]),
      )
    }
    const lookup = data.readings[station.id]
    for (const [stamp, ...valuesAtTime] of values) {
      const t = Date.parse(stamp)
      assert.ok(t > Date.parse(issued))
      const obs = lookup[stamp]
      if (t > retrieved) continue
      const measured = [
        obs?.temp,
        obs?.wind,
        t + HOUR <= retrieved ? lookup[iso(t + HOUR)]?.previousRain : undefined,
      ]
      for (const [i, field] of fields.entries()) {
        const triple = systems.map((_, j) => valuesAtTime[fields.length * j + i])
        if (!isNum(measured[i]) || !triple.every(isNum)) continue
        rows.push({
          key,
          station: station.id,
          issued,
          stamp,
          lead: decimal((t - Date.parse(issued)) / HOUR),
          field,
          observed: measured[i],
          triple,
        })
      }
    }
  }
  function metrics(selected) {
    return Object.fromEntries(
      fields.map((field) => {
        const sample = selected.filter((v) => v.field === field)
        return [
          field,
          {
            n: sample.length,
            mae: Object.fromEntries(
              systems.map((k, i) => [
                k,
                decimal(mean(sample.map((r) => Math.abs(r.observed - r.triple[i])))),
              ]),
            ),
          },
        ]
      }),
    )
  }
  const scores = Object.fromEntries(runNames.map((key) => [key, metrics(rows.filter((r) => r.key === key))]))
  const january = rows.filter((v) => v.key !== 'pilot')
  const pooled = metrics(january)
  const leads = [0, 6, 12, 24, 48, 72, 96, 120]
  const byLead = leads.slice(1).map((through, i) => ({
    above: leads[i],
    through,
    ...metrics(january.filter((v) => v.lead > leads[i] && v.lead <= through)),
  }))
  for (const field of fields)
    assert.equal(
      byLead.reduce((sum, g) => sum + g[field].n, 0),
      pooled[field].n,
    )
  const results = { retrieved: data.retrieved, scores, pooled, byLead }
  const csv =
    [
      'cohort,station_id,issued_utc,valid_utc,lead_hours,field,observed,luoto,fmi,met_norway',
      ...rows.map((v) =>
        [v.key, v.station, v.issued, v.stamp, v.lead, v.field, v.observed, ...v.triple].join(','),
      ),
    ].join('\n') + '\n'
  if (download) {
    await writeFile(file, format(data))
    await writeFile(dir + 'field.json', format(results))
    await writeFile(dir + 'paired.csv', csv)
  } else {
    assert.deepEqual(results, await read(dir + 'field.json'))
    assert.equal(csv, await readFile(dir + 'paired.csv', 'utf8'))
  }
  console.log(download ? 'Measured' : 'Reproduced', rows.length, 'matches. January places combined', pooled)
  console.log('Helsinki', scores.helsinki, 'Earlier Helsinki pilot', scores.pilot)
}
