import test from 'node:test'
import assert from 'node:assert/strict'
import { bundle, fixtureTime as T } from './fixtures.mjs'
import { HELSINKI, cities } from '../src/core/types.ts'
import {
  HOUR,
  DAY,
  MIN,
  clock,
  localDate,
  midnight,
  solar,
  isDay,
  atHour,
  offset,
  withinFinland,
  keyFor,
} from '../src/core/time.ts'
import { isNum, clean, quantile, weighted, vector, feels, bearing } from '../src/core/math.ts'
import { condition, dayCondition, isWet, observedCondition } from '../src/core/conditions.ts'
import { inputAt, makeReport, ensembleWet, bestWindow, makeDay } from '../src/core/forecast.ts'
import { estimate, localEstimate, localGrid, trainedNames } from '../src/core/local.ts'
import { num, degree, amount, pct, headline } from '../src/ui/format.ts'
import cases from './cases.json' with { type: 'json' }
import fit from '../src/data/fit.json' with { type: 'json' }
import verification from '../src/data/verification.json' with { type: 'json' }

const close = (v, t, m = 0.0001) => assert.ok(isNum(v) && Math.abs(v - t) <= m, `${v} vs ${t} within ${m}`)
const utc = Date.parse
test('Finland local date rolls over independently of the machine time zone', () => {
  assert.equal(clock(utc('2026-12-31T22:00Z')), '00:00')
  assert.equal(localDate(utc('2026-12-31T22:00Z')), '2027-01-01')
  assert.equal(offset(utc('2026-01-07T04:30:12Z')), 120)
  assert.equal(offset(utc('2026-07-07T04:30:59Z')), 180)
  assert.equal(midnight(T), utc('2026-12-30T22:00Z'))
  assert.equal(midnight(T, 1), utc('2026-12-31T22:00Z'))
  assert.equal(midnight(T, -1), utc('2026-12-29T22:00Z'))
})
test('Finland daylight saving days have 23 or 25 real hours without merging duplicates', () => {
  for (const [date, length] of [
    ['2026-03-29T10:00Z', 23],
    ['2026-10-25T10:00Z', 25],
    ['2026-03-30T10:00Z', 24],
  ]) {
    const t = utc(date),
      start = midnight(t),
      end = midnight(t, 1)
    assert.equal((end - start) / HOUR, length)
    assert.equal(clock(start), '00:00')
    assert.equal(clock(end), '00:00')
    const all = Array.from({ length: 26 }, (_, j) => ({
      time: start + j * HOUR,
      temp: j,
      wind: 4,
      rain: 1,
      cloud: 50,
      condition: 'partly',
    }))
    const d = makeDay({ place: HELSINKI }, start, 0, all)
    assert.equal(d.rain, length)
    assert.equal(d.partial, false)
    assert.equal(d.hours.filter((h) => clock(h.time) === '03:00').length, length - 23)
  }
})
test('Helsinki solar times and Lapland polar states', () => {
  const winter = solar(T, HELSINKI)
  assert.ok(winter.minutes >= 352 && winter.minutes <= 364)
  assert.equal(isDay(T, HELSINKI), false)
  assert.equal(isDay(midnight(T) + 12 * HOUR, HELSINKI), true)
  const north = cities.find((p) => p.name === 'Utsjoki')
  assert.equal(solar(utc('2026-06-22T10:00Z'), north).polar, 'up')
  assert.equal(solar(utc('2026-12-22T10:00Z'), north).polar, 'down')
  assert.equal(solar(utc('2026-12-22T10:00Z'), north).minutes, 0)
})
test('Place validation and coordinate keys', () => {
  assert.equal(keyFor(HELSINKI), '60.1699,24.9384')
  assert.ok(cities.every(withinFinland))
  for (const p of [
    null,
    {},
    { ...HELSINKI, lat: '60' },
    { ...HELSINKI, lon: NaN },
    { ...HELSINKI, lat: 50 },
    { ...HELSINKI, name: '' },
  ])
    assert.equal(withinFinland(p), false)
})
test('Physical validation, circular wind averaging, calm and frost handling', () => {
  assert.equal(
    weighted([
      [null, 3],
      [2, 1],
      [9, 0],
    ]),
    2,
  )
  assert.equal(quantile([1, 5, undefined, NaN]), 3)
  assert.equal(clean(null, 0, 10), undefined)
  assert.equal(clean(11, 0, 10), undefined)
  assert.equal(clean(0, 0, 10), 0)
  assert.equal(
    bearing(
      vector([
        [350, 1],
        [10, 1],
      ]),
    ),
    'N',
  )
  assert.equal(
    vector([
      [0, 1],
      [180, 1],
    ]),
    undefined,
  )
  assert.equal(feels(-3, 0), -3)
  assert.ok(feels(-5, 9) < -10)
  assert.equal(feels(10, undefined), undefined)
  assert.ok(feels(29, 1, 92) > 29)
})
test('WMO 4680 separates freezing rain, drizzle, mixed precipitation and showers', () => {
  const o = { temp: 1, cloud: 90, rate: 0, vis: 7500 }
  const known = {
    10: 'mist',
    23: 'overcast',
    30: 'fog',
    43: 'rain',
    44: 'heavy',
    45: 'snow',
    46: 'snowfall',
    47: 'freezing',
    48: 'freezing',
    51: 'drizzle',
    54: 'freezing',
    57: 'drizzle',
    58: 'rain',
    63: 'heavy',
    65: 'freezing',
    67: 'sleet',
    68: 'sleet',
    72: 'snow',
    73: 'snowfall',
    75: 'pellets',
    81: 'drizzle',
    84: 'heavy',
    86: 'snow',
    87: 'snowfall',
    89: 'hail',
    95: 'thunder',
    99: 'tornado',
  }
  for (const [wawa, expected] of Object.entries(known))
    assert.equal(observedCondition({ ...o, wawa: +wawa }, 'unknown'), expected, wawa)
  assert.equal(observedCondition({ ...o, cloud: undefined }, 'partly'), 'partly')
})
test('A dry weather sensor without cloud data overrides a wet forecast, a dry gauge does not', () => {
  const o = { temp: -3, cloud: undefined, wawa: 0, rate: undefined }
  assert.equal(observedCondition(o, 'snow'), 'unknown')
  assert.equal(observedCondition({ ...o, wawa: 23 }, 'drizzle'), 'unknown')
  assert.equal(observedCondition({ ...o, cloud: 95 }, 'snow'), 'overcast')
  assert.equal(observedCondition(o, 'fair'), 'fair')
  assert.equal(observedCondition({ ...o, wawa: 71 }, 'clear'), 'snow')
  // Gauges often read zero during light snow or drizzle.
  assert.equal(observedCondition({ ...o, wawa: undefined, rate: 0 }, 'snow'), 'snow')

  const b = bundle()
  for (const table of Object.values(b.members))
    for (const row of Object.values(table)) Object.assign(row, { rain: 1, pop: 95, cloud: 100 })
  const current = (wawa) => {
    const reading = { wawa, rate: undefined, cloud: undefined, vis: 20000 }
    b.observations = b.observations.map((v) => ({ ...v, ...reading }))
    return makeReport(b, T).current.condition
  }
  assert.ok(isWet(current(undefined)))
  assert.equal(current(0), 'unknown')
})
test('Weather symbols distinguish snow, light rain, sleet, convective and fog conditions', () => {
  const f = { rain: 0.7, cloud: 98, rh: 99 }
  for (const [fields, name] of [
    [{ temp: -4 }, 'snow'],
    [{ temp: -2, rain: 2 }, 'snowfall'],
    [{ temp: 0.6 }, 'sleet'],
    [{ temp: 2, rain: 0.2 }, 'drizzle'],
    [{ temp: 5, rain: 4 }, 'heavy'],
    [{ temp: 2, form: 4 }, 'freezing'],
    [{ thunder: 60 }, 'thunder'],
    [{ temp: 3, rain: 0, vis: 800 }, 'fog'],
  ]) {
    assert.equal(condition({ ...f, ...fields }), name)
  }
  assert.equal(condition({}), 'unknown')
  assert.equal(
    dayCondition([
      { condition: 'clear', cloud: 4, day: true },
      { condition: 'overcast', cloud: 100, day: false },
    ]),
    'clear',
  )
})
test('Daily risk follows trajectories, counts each storm once and weights systems equally', () => {
  const a = { name: 'a', count: 3, rain: { 1: [0.1, 0, 0], 2: [0.4, 0, 0] } }
  const b = { name: 'b', count: 6, rain: { 1: [0, 0, 0, 0, 0, 0], 2: [0.1, 0.1, 0.1, 0.1, 0.1, 0.1] } }
  close(ensembleWet([a], [1, 2]).pop, 100 / 3)
  close(ensembleWet([a, b], [1, 2]).pop, 200 / 3)
  assert.equal(ensembleWet([a, b], [1, 2]).count, 9)
  a.rain[2] = [0, null, 0]
  assert.equal(ensembleWet([a], [1, 2]).pop, undefined)
  assert.equal(ensembleWet([a, b], [1, 2, 3]).pop, undefined)
  assert.equal(ensembleWet(undefined, [1]).count, 0)
})
test('Operational fixture covers each calendar day and every hour through +120', () => {
  const b = bundle(),
    r = makeReport(b, T)
  assert.equal(r.stale, false)
  assert.equal(r.hours.length, 121)
  assert.equal(r.station.station.id, 100971)
  assert.equal(r.current.observed, true)
  close(r.current.temp, 4.7)
  assert.equal(r.current.condition, 'drizzle')
  assert.equal(r.sources.length, 18)
  assert.equal(r.ensembleSize, 212)
  assert.equal(r.warnings.length, 1)
  assert.equal(r.days.length, 5)
  assert.equal(r.days[0].hours.length, 7)
  assert.equal(r.days[1].date, '2027-01-01')
  assert.equal(r.days[4].date, '2027-01-04')
  assert.equal(r.days[0].pop, 100)
  assert.ok(r.days.every((d) => d.popMembers === 212 && !d.partial && d.high >= d.low && d.rain >= 0))
  assert.equal(r.hours[120].time - r.hours[0].time, 120 * HOUR)
  assert.equal(r.hours[0].band, undefined)
  for (const [i, h] of r.hours.entries()) {
    assert.equal(h.time, atHour(T) + i * HOUR)
    assert.ok(h.wind >= 0 && h.rain >= 0 && h.pop >= 0 && h.pop <= 100 && isNum(h.temp))
    assert.ok(h.gust >= h.wind)
    if (i > 0) assert.ok(h.band[0] < h.temp && h.band[1] > h.temp)
  }
})
test('Local adjustment stays near Helsinki and the station correction decays', () => {
  const b = bundle()
  const ref = makeReport(b, T)
  const model = makeReport({ ...b, observations: [] }, T)
  assert.ok(ref.hours[24].localModel)
  assert.notEqual(ref.hours[1].temp, model.hours[1].temp)
  assert.equal(ref.hours[14].temp, model.hours[14].temp)
  assert.equal(model.current.observed, undefined)
  const r = makeReport({ ...b, place: cities[1], observations: [] }, T)
  assert.ok(r.hours.every((h) => !h.localModel))
  const far = structuredClone(b.observations.at(-1))
  far.station.distance = 32
  assert.equal(makeReport({ ...b, observations: [far] }, T).station, undefined)
})
test('Missing hour never becomes a dry forecast and a sparse feed stays visibly limited', () => {
  const b = bundle()
  const key = atHour(T) + 12 * HOUR
  for (const table of Object.values(b.members)) delete table[key]
  delete b.members.met
  const gap = makeReport(b, T)
  assert.ok(gap.days[1].partial)
  assert.equal(gap.days[1].rain, undefined)
  assert.equal(gap.days[1].pop, undefined)
  assert.equal(makeReport({ ...b, members: {} }, T), undefined)
  const partial = makeReport(
    { ...b, members: { fmi: b.members.fmi }, ensemble: undefined, observations: [] },
    T,
  )
  assert.equal(partial.hours[0].count, 1)
  assert.equal(partial.hours[0].agreement, 'limited')
  assert.equal(partial.hours[0].localModel, false)
})
test('Obsolete forecasts are dated and expired warnings and nowcasts are withheld', () => {
  const b = bundle()
  const old = makeReport(b, T + DAY)
  assert.ok(old.stale)
  assert.equal(old.warnings, undefined)
  assert.equal(old.nowcast, undefined)
  const cached = makeReport(b, T + 18 * MIN)
  assert.equal(cached.warnings, undefined)
  assert.equal(cached.nowcast, undefined)
  assert.equal(cached.stale, false)
  assert.equal(makeReport(b, T + 40 * MIN).station, undefined)
})
test('Current precipitation amount shrinks as the first hour elapses', () => {
  const b = bundle()
  const t = atHour(T)
  const start = makeReport({ ...b, at: t, nowcast: undefined, observations: [] }, t)
  const half = makeReport({ ...b, at: t + 30 * MIN, nowcast: undefined, observations: [] }, t + 30 * MIN)
  close(half.hours[0].rain, start.hours[0].rain / 2)
  assert.equal(half.hours[0].pop, start.hours[0].pop)
})
test('Outdoor windows use three contiguous hours and account for wind and darkness', () => {
  const hours = Array.from({ length: 7 }, (_, i) => ({
    time: atHour(T) + i * HOUR,
    day: i > 1,
    wind: 3,
    pop: i < 2 ? 90 : 15,
    rain: i < 2 ? 2 : 0,
  }))
  const choice = bestWindow({ hours }, T)
  assert.equal(choice.start, hours[2].time)
  assert.equal(choice.daylight, 3)
  assert.equal(choice.end - choice.start, 3 * HOUR)
  assert.equal(bestWindow({ hours: [hours[0], hours[2], hours[3]] }, T), undefined)
})
test('All 40 Python reference predictions reproduce in the live JavaScript estimator', () => {
  assert.equal(cases.length, 40)
  for (const c of cases) {
    const r = estimate(c.data, c.time, c.lead, c.field)
    close(r.value, c.expected, 0.0001)
    close(r.width, c.width, 0.0001)
  }
})
test('Lead-specific training coverage, direction stability and interpolation', () => {
  const b = bundle(),
    t = atHour(T) + 48 * HOUR,
    x = inputAt(b, t),
    next = inputAt(b, t + HOUR)
  assert.equal(localGrid(x, 2).temp[trainedNames.indexOf('nordic')], undefined)
  assert.equal(localGrid(x, 4).wind[trainedNames.indexOf('arpege')], undefined)
  for (const metric of ['temp', 'wind', 'width', 'pop']) {
    const a = localEstimate(x, t, 24, next)[metric],
      c = localEstimate(x, t, 48, next)[metric]
    close(localEstimate(x, t, 36, next)[metric], (a + c) / 2)
  }
  assert.equal(localEstimate({ fmi: x.fmi }, t, 36, {}).temp, undefined)
})
test('Frozen fit obeys bounds and held-out comparisons are paired', () => {
  for (const field of ['temp', 'wind']) {
    for (const row of fit[field]) {
      const w = row.weights.slice(0, fit.models.length)
      assert.ok(w.every((n) => n >= 0 && n <= 0.660001))
      assert.ok(w.reduce((s, n) => s + n, 0) <= 1.00001)
      assert.ok(row.band.every((v, i) => v > 0 && (!i || v >= row.band[i - 1])))
    }
    for (const row of verification[field]) {
      assert.ok(row.fitN > 20000 && row.cvN > 5000 && row.test.n > 1300)
      for (const check of Object.values(row.references).filter(Boolean)) {
        assert.equal(check.model.n, check.reference.n)
        close(check.gain, check.reference.mae - check.model.mae, 0.00002)
        assert.ok(check.gain95[0] <= check.gain95[1])
      }
      assert.ok(row.references.mean.gain > 0)
    }
  }
  for (const row of verification.wet) assert.ok(row.brier < row.base && row.brier < row.vote)
})
test('Both languages format minus signs, small amounts and absent data correctly', () => {
  assert.equal(num(-0.12, 'en'), '0')
  assert.equal(degree(-1.3, 'fi', 1), '−1,3°')
  assert.equal(amount(0.01, 'en'), '<0.1 mm')
  assert.equal(amount(undefined, 'fi'), '–')
  assert.equal(pct(0, 'en'), '0%')
  const r = makeReport(bundle(), T)
  assert.match(headline(r.hours, 'en', T), /Rain|rain/)
  assert.match(headline(r.hours, 'fi', T), /Sade|sade/)
})

test('Event shares preserve whole trajectories for totals, freezing and strong wind', async () => {
  const { likelihood, riskTable } = await import('../src/core/scenarios.ts')
  const times = [t0(), t0() + HOUR]
  function t0() {
    return atHour(T)
  }
  const g = {
    name: 'test',
    count: 3,
    rain: { [times[0]]: [0.7, 0.1, 2.4], [times[1]]: [0.4, 0, 2.6] },
    wind: { [times[0]]: [10, 5, 0], [times[1]]: [11, 8, 7] },
    temp: { [times[0]]: [-2, 0, 4], [times[1]]: [2, 1, 1] },
  }
  close(likelihood([g], times, 'one').pop, 200 / 3)
  close(likelihood([g], times, 'one', t0() + 30 * MIN).pop, 100 / 3)
  close(likelihood([g], times, 'five').pop, 100 / 3)
  close(likelihood([g], times, 'burst').pop, 100 / 3)
  close(likelihood([g], times, 'wind').pop, 100 / 3)
  close(likelihood([g], times, 'freeze').pop, 200 / 3)
  assert.equal(likelihood([{ ...g, wind: undefined }], times, 'wind').pop, undefined)
  const b = bundle(),
    r = makeReport(b, T)
  for (const d of r.days) {
    const row = riskTable(b.ensemble, d, r.at)
    assert.equal(row.wet.count, 212)
    assert.equal(row.wet.systems, 6)
    assert.equal(row.wet.pop, d.pop)
    assert.ok(row.five.pop <= row.one.pop)
    assert.equal(row.wind.count, 212)
    assert.equal(row.freeze.count, 212)
  }
})

test('A later forecast cannot masquerade as the current hour when sources have a gap', () => {
  const b = bundle(),
    t = atHour(T)
  for (const table of Object.values(b.members)) delete table[t]
  const stationReport = makeReport(b, T)
  assert.ok(stationReport.current.observed)
  assert.equal(stationReport.current.count, 0)
  assert.equal(stationReport.current.time, t)
  assert.equal(stationReport.current.pop, undefined)
  assert.equal(stationReport.days[0].rain, undefined)
  b.observations = []
  assert.equal(makeReport(b, T), undefined)
})
test('Percentages do not imply unanimous or zero support by rounding near an endpoint', async () => {
  const { chance } = await import('../src/ui/format.ts')
  for (const lang of ['en', 'fi']) {
    assert.equal(chance(0.1, lang), '<1%')
    assert.equal(chance(99.9, lang), '>99%')
    assert.equal(chance(100, lang), '100%')
    assert.equal(chance(0, lang), '0%')
    assert.equal(chance(undefined, lang), '–')
  }
})
test('The five-day narrative compares full days only, honours gaps and gives an actionable time', async () => {
  const { outlook, dailyBrief, wettestPeriod } = await import('../src/ui/outlook.ts')
  const r = makeReport(bundle(), T)
  const days = r.days.map((d, i) => ({ ...d, high: 10 - i, wind: 6, gust: 10, rain: [20, 1, 1, 3, 1][i] }))
  assert.match(outlook(days, 'en'), /Sunday looks wettest.*Gusts could reach 10 m\/s on Friday/)
  assert.match(outlook(days, 'fi'), /sunnuntaina.*Puuskat.*perjantaina/)
  assert.equal(
    outlook(
      days.map((d, i) => ({ ...d, partial: i === 3 })),
      'en',
    ),
    '',
  )
  const d = days[1],
    hours = d.hours.map((h, i) => ({ ...h, rain: i >= 10 && i < 13 ? 0.8 : 0.01 }))
  assert.equal(wettestPeriod(hours, T).from, d.start + 10 * HOUR)
  assert.equal(
    wettestPeriod(
      hours.slice(9, 12).filter((_, i) => i !== 1),
      T,
    ),
    undefined,
  )
  assert.match(dailyBrief({ ...d, hours }, T, 'en'), /10:00–13:00.*2\.4 mm/)
  assert.match(dailyBrief({ ...d, hours }, T, 'fi'), /10:00–13:00.*2,4 mm/)
  assert.equal(dailyBrief({ ...d, partial: true }, T, 'fi'), '')
})

test('Daily ranges follow members across shifted showers and exclude incomplete paths', async () => {
  const { dailyRanges } = await import('../src/core/scenarios.ts')
  const t = atHour(T)
  const d = { hours: [{ time: t }, { time: t + HOUR }] }
  const a = {
    count: 4,
    temp: { [t]: [-2, 5, 0, 100], [t + HOUR]: [2, 0, 5, null] },
    rain: { [t]: [1, 2, 0, 2], [t + HOUR]: [1, 0, 2, undefined] },
    wind: { [t]: [1, 3, 5, 2], [t + HOUR]: [2, 4, 0, 1] },
  }
  const v = dailyRanges([a], d, t)
  assert.deepEqual(v.high, { count: 3, systems: 1, p10: 2, median: 5, p90: 5 })
  assert.deepEqual(v.low, { count: 3, systems: 1, p10: -2, median: 0, p90: 0 })
  assert.deepEqual(v.rain, { count: 3, systems: 1, p10: 2, median: 2, p90: 2 })
  assert.deepEqual(v.wind, { count: 4, systems: 1, p10: 2, median: 2, p90: 5 })
  assert.deepEqual(dailyRanges([a], d, t + 30 * MIN).rain, {
    count: 3,
    systems: 1,
    p10: 1,
    median: 1.5,
    p90: 2,
  })
  assert.equal(dailyRanges([a], { ...d, partial: true }, t).high.count, 0)
  assert.equal(dailyRanges(undefined, d, t).rain.median, undefined)
  a.rain[t + HOUR][0] = NaN
  assert.deepEqual(dailyRanges([a], d, t).rain, { count: 0, systems: 0 })
  assert.equal(dailyRanges([a], d, t).wind.count, 4)
})
test('Each system contributes equal mass to full 25-hour day ranges', async () => {
  const { dailyRanges } = await import('../src/core/scenarios.ts')
  const start = midnight(utc('2026-10-25T10:00Z'))
  const hours = Array.from({ length: 25 }, (_, i) => ({ time: start + i * HOUR }))
  const scenarios = (count, x) => ({
    count,
    rain: Object.fromEntries(hours.map((h) => [h.time, Array(count).fill(x)])),
    temp: {},
  })
  const groups = [scenarios(3, 0), scenarios(3, 1), scenarios(51, 4)]
  const { rain, wind } = dailyRanges(groups, { hours }, start)
  assert.deepEqual(rain, { count: 57, systems: 3, p10: 0, median: 25, p90: 100 })
  assert.deepEqual(wind, { count: 0, systems: 0 })
  const b = bundle(),
    r = makeReport(b, T)
  for (const d of r.days) {
    for (const range of Object.values(dailyRanges(b.ensemble, d, r.at))) {
      assert.equal(range.count, 212)
      assert.equal(range.systems, 6)
      assert.ok(range.p10 <= range.median && range.median <= range.p90)
    }
  }
})

test('Sustained precipitation scale errors are isolated without changing raw data', async () => {
  const { rainOutliers, screenedBundle } = await import('../src/core/quality.ts')
  const b = bundle(),
    t = atHour(T)
  const times = Array.from({ length: 6 }, (_, i) => t + i * HOUR)
  const g = b.ensemble.find((g) => g.name.includes('aifs'))
  assert.deepEqual(makeReport(b, T).omittedRain, [])
  for (const time of times) {
    for (const table of Object.values(b.members)) if (table[time]) table[time].rain = 0
    b.members.aifsmean[time].rain = 80
    g.rain[time] = Array(g.count).fill(70)
  }
  const bad = ['aifsmean', g.name]
  assert.deepEqual(rainOutliers(b, t), bad)
  const filtered = screenedBundle(b, bad)
  assert.equal(filtered.members.aifsmean[t].temp, b.members.aifsmean[t].temp)
  assert.equal(filtered.members.aifsmean[t].rain, undefined)
  assert.equal(filtered.ensemble.find((x) => x.name === g.name).rain[t], undefined)
  assert.equal(b.members.aifsmean[t].rain, 80)
  assert.equal(g.rain[t][0], 70)
  const r = makeReport(b, T),
    cleanReport = makeReport(filtered, T)
  assert.deepEqual(r.omittedRain, bad)
  assert.equal(r.days[0].rain, cleanReport.days[0].rain)
  assert.equal(r.days[0].pop, cleanReport.days[0].pop)
  b.members.fmi[t + HOUR].rain = 16
  assert.deepEqual(rainOutliers(b, t), [])
  b.members.fmi[t + HOUR].rain = 0
  b.members = { aifsmean: b.members.aifsmean, ifs: b.members.ifs, icon: b.members.icon, gfs: b.members.gfs }
  assert.deepEqual(rainOutliers(b, t), [])
})
test('Keep credible isolated cloudbursts, official forecasts and individual extreme simulations', async () => {
  const { rainOutliers } = await import('../src/core/quality.ts')
  const b = bundle(),
    t = atHour(T)
  for (const i of [0, 1, 2, 3, 4, 5]) {
    const time = t + i * HOUR
    b.members.fmi[time].rain = 60
    b.members.aifsmean[time].rain = i === 0 ? 215 : 0
    b.ensemble[0].rain[time][0] = 200
  }
  assert.deepEqual(rainOutliers(b, t), [])
  delete b.members.fmi
  assert.deepEqual(rainOutliers(b, t), [])
})

test('The short summary distinguishes a dry start, early drizzle and later changing phase', () => {
  const t = utc('2027-01-02T03:00Z')
  const rows = Array.from({ length: 10 }, (_, i) => ({
    time: t + i * HOUR,
    temp: 3,
    gust: 7,
    pop: 0,
    rain: 0,
    condition: 'cloudy',
  }))
  for (const i of [3, 4, 5]) Object.assign(rows[i], { pop: 85, rain: 0.5, condition: 'rain' })
  Object.assign(rows[5], { rain: 1.5, condition: 'snow' })
  assert.match(headline(rows, 'en', t), /Rain is likely around 08:00.*drier spell starts around 11:00/)
  Object.assign(rows[1], { condition: 'drizzle', pop: 40, rain: 0.1 })
  assert.match(headline(rows, 'en', t), /Snow looks heaviest around 10:00/)
  assert.match(headline(rows, 'fi', t), /Lumisade.*10:00/)
  Object.assign(rows[8], { condition: 'rain', pop: 90, rain: 0.7 })
  assert.doesNotMatch(headline(rows, 'en', t), /drier spell/)
  const sparse = rows.filter((_, i) => i !== 2)
  assert.doesNotMatch(headline(sparse, 'en', t), /Temperatures stay/)
})

test('Planner uses complete future hours, excludes warning overlaps and respects exact sunrise and sunset', () => {
  const t = utc('2027-01-03T07:00Z')
  const h = Array.from({ length: 6 }, (_, i) => ({
    time: t + i * HOUR,
    day: true,
    wind: 2,
    rain: 0,
    pop: 1,
    condition: 'clear',
  }))
  const day = { sun: { rise: t + 24 * MIN, set: t + 4 * HOUR + 9 * MIN }, hours: h }
  const daylightOnly = true
  assert.equal(bestWindow(day, t, { daylightOnly }).start, t + HOUR)
  assert.equal(bestWindow(day, t + 20 * MIN, { length: 1 }).start, t + HOUR)
  const warnings = [{ start: t + 2 * HOUR, end: t + 3 * HOUR }]
  assert.equal(bestWindow(day, t, { warnings, length: 2 }).end, t + 2 * HOUR)
  assert.equal(bestWindow(day, t, { warnings, length: 3 }).start, t + 3 * HOUR)
  assert.equal(bestWindow(day, t, { warnings, daylightOnly }), undefined)
  assert.equal(bestWindow({ ...day, sun: { polar: 'down' } }, t, { daylightOnly, length: 1 }), undefined)
  for (const v of h) v.condition = 'thunder'
  assert.equal(bestWindow(day, t, { length: 1 }), undefined)
})

test('The most severe warning leads, then the earliest, without reordering the feed', async () => {
  const { bySeverity } = await import('../src/core/warnings.ts')
  const list = [
    { id: 'yellow-now', severity: 'Moderate', start: 1 },
    { id: 'yellow-later', severity: 'Moderate', start: 2 },
    { id: 'orange', severity: 'Severe', start: 3 },
    { id: 'red', severity: 'Extreme', start: 4 },
    { id: 'unknown', severity: 'Unknown', start: 0 },
  ]
  assert.deepEqual(
    bySeverity(list).map((w) => w.id),
    ['red', 'orange', 'yellow-now', 'yellow-later', 'unknown'],
  )
  assert.equal(list[0].id, 'yellow-now')
})

test('Calibrate peaks only with all local hours, preserving individual predictions and winter lows', () => {
  const full = (date, atOffset = 0, index = 1) => {
    const at = midnight(utc(date)) + atOffset,
      start = midnight(at, index),
      end = midnight(at, index + 1)
    const series = Array.from({ length: (end - start) / HOUR }, (_, i) =>
      Object.freeze({
        time: start + i * HOUR,
        temp: 1 + (i % 6),
        wind: 3,
        gust: 7,
        localModel: true,
        localWind: true,
        condition: 'fair',
      }),
    )
    const build = (hs) => makeDay({ place: HELSINKI }, at, index, hs)
    return { day: build(series), series, build }
  }
  const { day, series, build } = full('2026-11-03T11:00Z')
  assert.deepEqual(day.hourlyPeaks, { high: 6, low: 1, wind: 3 })
  close(day.high, 6.42063)
  close(day.wind, 3.73589)
  assert.equal(day.low, 1)
  assert.equal(day.gust, 7)
  const half = full('2026-08-03T11:00Z', 12 * HOUR).day
  close(half.high, 6 + (0.51551 + 0.42063) / 2)
  close(half.low, 1 - (0.56014 + 0.57706) / 2)
  for (const sample of [
    series.slice(1),
    series.with(0, { ...series[0], localModel: false }),
    series.with(0, { ...series[0], observed: true }),
  ]) {
    const raw = build(sample)
    assert.equal(raw.hourlyPeaks, undefined)
    assert.equal(raw.wind, 3)
    assert.equal(raw.high, 6)
  }
  const missingWind = build(series.with(2, { ...series[2], localWind: false }))
  assert.equal(missingWind.wind, 3)
  assert.ok(missingWind.high > 6)
  close(build(series.map((h) => ({ ...h, gust: 3.1 }))).wind, 3.1)
  assert.equal(full('2026-08-03T11:00Z', MIN, 0).day.hourlyPeaks, undefined)
  for (const date of ['2026-03-29T11:00Z', '2026-10-25T11:00Z']) {
    const onSwitch = full(date, 0, 1)
    close(onSwitch.day.high, 6.42063)
  }
})
test('The daily diagnostic retains all baseline scores, including lower-performing leads', async () => {
  const daily = (await import('../src/data/daily.json', { with: { type: 'json' } })).default
  const estimate = (await import('../src/data/adjusted.json', { with: { type: 'json' } })).default
  assert.equal(estimate.cohorts, 84)
  assert.equal(estimate.daily.length, 5)
  for (const [index, entry] of estimate.daily.entries()) {
    const raw = daily.daily[index]
    for (const k of ['low', 'rain']) assert.deepEqual(entry[k], raw[k])
    for (const k of ['high', 'wind']) {
      assert.equal(entry[k].n, raw[k].n)
      assert.deepEqual(entry[k].reference, raw[k].reference)
      assert.ok(entry[k].model.mae < raw[k].model.mae)
    }
  }
  assert.ok(estimate.daily[4].low.model.mae > estimate.daily[4].low.reference.mae)
})

test('Likely freezing rain leads both summaries even when more snow falls at another hour', async () => {
  const { dailyBrief } = await import('../src/ui/outlook.ts')
  const t = utc('2027-01-02T03:00Z')
  const rows = Array.from({ length: 12 }, (_, i) => ({
    time: t + i * HOUR,
    temp: -1,
    gust: 16,
    pop: 80,
    rain: 0.6,
    condition: 'snow',
  }))
  const day = { partial: false, hours: rows }
  assert.doesNotMatch(headline(rows, 'en', t) + dailyBrief(day, t, 'en'), /Freezing rain/)
  for (const i of [6, 7]) Object.assign(rows[i], { condition: 'freezing', rain: 0.2 })
  assert.match(headline(rows, 'en', t), /^Freezing rain is possible around 11:00\. Gusts could reach/)
  assert.match(headline(rows, 'fi', t), /^Jäätävä sade on mahdollista noin klo 11:00\./)
  assert.match(dailyBrief(day, t, 'en'), /^Freezing rain is possible between 11:00 and 13:00\./)
  rows[10].condition = 'freezing'
  assert.match(dailyBrief(day, t, 'en'), /^Freezing rain is possible at times between 11:00 and 16:00\./)
  assert.match(dailyBrief(day, t, 'fi'), /^Jäätävä sade on ajoittain mahdollista klo 11:00–16:00\./)
  // A single event must not be announced twice.
  for (const h of rows) Object.assign(h, { condition: 'freezing', gust: 5 })
  assert.equal(headline(rows, 'en', t + 10 * MIN).match(/Freezing rain/g).length, 1)
  assert.match(headline(rows, 'en', t + 10 * MIN), /^Freezing rain is possible now\./)
})

test('Freezing periods retain gaps, ongoing hours, a midnight finish and repeated Finnish clocks', async () => {
  const { freezingPeriods, iceTimes } = await import('../src/ui/outlook.ts')
  const base = utc('2027-01-01T14:00Z')
  const event = (time) => ({ time, condition: 'freezing' })
  const day = { hours: [0, 1, 2, 4, 7].map((i) => event(base + i * HOUR)) }
  const at = base + HOUR + 32 * MIN
  const windows = freezingPeriods(day, at)
  assert.equal(iceTimes(windows, 'en'), '17:32–19:00, 20:00–21:00, 23:00–24:00')
  assert.equal(iceTimes(windows, 'fi', true), 'ajoittain 17:32–24:00')
  assert.equal(iceTimes(freezingPeriods(day, base + 8 * HOUR), 'en'), '')
  const autumn = utc('2026-10-25T00:00Z')
  assert.equal(iceTimes(freezingPeriods({ hours: [event(autumn)] }, autumn), 'fi'), '03:00 UTC+3–03:00 UTC+2')
  const spring = utc('2026-03-29T00:00Z')
  assert.equal(iceTimes(freezingPeriods({ hours: [event(spring)] }, spring), 'en'), '02:00 UTC+2–04:00 UTC+3')
})

test('The outdoor suggestion cannot span an hour of heavy snow or rain', async () => {
  const { outdoorWindow, noWindow } = await import('../src/core/outdoor.ts')
  const at = utc('2027-01-03T08:00:00Z')
  const day = {
    sun: { polar: 'down' },
    hours: ['snowfall', 'rain', 'heavy', 'snow', 'snow'].map((condition, i) => ({
      time: at + i * HOUR,
      condition,
      rain: 0.2,
      pop: 85,
      wind: 2,
    })),
  }
  const result = outdoorWindow(day, at, { length: 2 })
  assert.equal(result.slot.start, at + 3 * HOUR)
  const none = outdoorWindow(day, at, { length: 3 })
  assert.equal(none.slot, undefined)
  assert.match(noWindow(none.reason, 'fi'), /lumisadetta/)
  assert.equal(outdoorWindow(day, at, { length: 2, daylightOnly: true }).reason, 'dark')
  assert.equal(
    outdoorWindow(day, at, { length: 2, warnings: [{ start: at + 4 * HOUR, end: at + 5 * HOUR }] }).reason,
    'warning',
  )
})

test('The default brief prioritises rain and gust timing and leaves gaps unresolved', async () => {
  const { headline } = await import('../src/ui/format.ts')
  const { outlook } = await import('../src/ui/outlook.ts')
  const t = utc('2027-01-02T03:00Z')
  const hours = Array.from({ length: 12 }, (_, i) => ({
    time: t + i * HOUR,
    temp: 3,
    gust: i === 8 ? 11 : 6,
    rain: i >= 2 ? 0.4 : 0,
    pop: i >= 2 ? 75 : 0,
    condition: i >= 2 ? 'rain' : 'cloudy',
  }))
  assert.match(
    headline(hours, 'en', t),
    /Rain is likely around 07:00.*Gusts could reach 11 m\/s around 13:00/,
  )
  assert.match(headline(hours, 'fi', t), /Sade .*07:00.*Puuskat.*13:00/)
  assert.doesNotMatch(
    headline(
      hours.filter((_, i) => i !== 4),
      'en',
      t,
    ),
    /Gusts/,
  )
  const d = makeReport(bundle(), T).days.map((day, i) => ({
    ...day,
    hours,
    high: 10 - i,
    wind: 6,
    gust: 11,
    rain: [20, 1, 1, 3, 1][i],
  }))
  d[2].hours = [{ ...hours[0], gust: undefined }]
  assert.match(outlook(d, 'en'), /Sunday looks wettest.*Highs fall/)
  assert.doesNotMatch(outlook(d, 'en'), /Gusts/)
})

test('The precipitation total includes the partial first hour once and never skips a missing hour', async () => {
  const { precipitationBy } = await import('../src/ui/outlook.ts')
  const t = utc('2027-01-01T21:00Z')
  const rows = [0.2, 0.3, 0.5, 1.5].map((rain, i) => ({ time: t + i * HOUR, rain }))
  assert.deepEqual(precipitationBy(rows, t + 42 * 60_000), { end: t + 3 * HOUR, total: 1 })
  assert.equal(precipitationBy(rows.slice(1), t).total, undefined)
  assert.equal(precipitationBy([rows[0], ...rows.slice(2)], t).total, undefined)
  assert.equal(precipitationBy([rows[0], { time: t + HOUR }, rows[2]], t).total, undefined)
  assert.equal(
    precipitationBy(
      rows.map((h) => ({ ...h, rain: 0 })),
      t,
    ).total,
    0,
  )
})
