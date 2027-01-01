import test from 'node:test'
import assert from 'node:assert/strict'
import { raw } from './fixtures.mjs'
import { HELSINKI, cities } from '../src/core/types.ts'
import { HOUR, MIN } from '../src/core/time.ts'
import { parseSmhi, smhiUrl, swedishForecast } from '../src/data/smhi.ts'

const point = () => JSON.parse(raw('smhi'))
const start = Date.parse('2027-01-01T04:00Z')
const at = start + 30 * MIN
test('SMHI keeps valid times, hourly amounts and sparse forecast hours distinct', () => {
  const { reference, created, km, table } = parseSmhi(point(), HELSINKI, at)
  assert.equal(reference, start)
  assert.equal(created, Date.parse('2027-01-01T04:17:36Z'))
  assert.ok(km > 1.1 && km < 1.2)
  assert.deepEqual(table[start], { rain: 0.3 })
  assert.deepEqual(table[start + HOUR], { temp: 4.8, wind: 7.1, rain: 0.3 })
  assert.equal(table[start + 2 * HOUR].rain, 0.2)
  assert.equal(table[start + 56 * HOUR].rain, undefined)
  assert.equal(table[start + 57 * HOUR], undefined)
  assert.ok(Number.isFinite(table[start + 59 * HOUR].temp))
  assert.equal(table[start + 59 * HOUR].rain, undefined)
  const hours = Array.from({ length: 120 }, (_, i) => table[start + (i + 1) * HOUR])
  assert.deepEqual(
    ['temp', 'wind', 'rain'].map((k) => hours.filter((h) => Number.isFinite(h?.[k])).length),
    [67, 67, 55],
  )
})
test('SMHI missing flags, wrongly located data and invalid times do not become forecasts', () => {
  const j = point()
  Object.assign(j.timeSeries[0].data, {
    air_temperature: 9999,
    wind_speed: 0,
    precipitation_amount_mean_deterministic: 9999,
  })
  const { table } = parseSmhi(j, HELSINKI, at)
  assert.equal(table[start + HOUR].temp, undefined)
  assert.equal(table[start + HOUR].wind, 0)
  assert.equal(table[start], undefined)
  assert.throws(() => parseSmhi(point(), HELSINKI, at + 6 * HOUR), /time/)
  assert.throws(() => parseSmhi(point(), HELSINKI, start), /time/)
  assert.throws(() => parseSmhi(point(), cities[3], at), /grid/)
  j.timeSeries[1].time = j.timeSeries[0].time
  assert.throws(() => parseSmhi(j, HELSINKI, at), /axis/)
})
test('SMHI is only requested when needed, shares a pending call and caches failures briefly', async (t) => {
  const url = smhiUrl(HELSINKI)
  assert.match(url, /\/lon\/24\.9384\/lat\/60\.1699\/data\.json\?parameters=/)
  const fetch = t.mock.method(globalThis, 'fetch', async (u, opts) => {
    assert.equal(opts.credentials, 'omit')
    if (u !== url) return new Response('unavailable', { status: 503 })
    return Response.json(point())
  })
  const a = swedishForecast(HELSINKI, at)
  assert.equal(a, swedishForecast(HELSINKI, at + 10 * MIN))
  assert.equal((await a).table[start + HOUR].temp, 4.8)
  const bad = swedishForecast(cities[3], at)
  assert.equal(await bad, undefined)
  assert.equal(bad, swedishForecast(cities[3], at + 9 * MIN))
  assert.notEqual(bad, swedishForecast(cities[3], at + 10 * MIN))
  assert.notEqual(a, swedishForecast(HELSINKI, at + HOUR))
  assert.equal(fetch.mock.callCount(), 4)
})
