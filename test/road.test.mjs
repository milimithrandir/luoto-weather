import test from 'node:test'
import assert from 'node:assert/strict'
import { raw } from './fixtures.mjs'
import { roadStations, roadSection, roadReading, roadOutlook, roadWeather } from '../src/data/road.ts'
import { HELSINKI, cities } from '../src/core/types.ts'
import { HOUR, MIN } from '../src/core/time.ts'
const { at, list, sensor, sections, segment } = JSON.parse(raw('roads'))
const options = roadStations(list, HELSINKI)
const link = roadSection(sections, HELSINKI)

test('Only active nearby Fintraffic stations, and only simultaneous road-surface sensors', () => {
  assert.equal(options[0].id, '1002')
  assert.ok(options[0].distance > 2 && options[0].distance < 2.3)
  assert.equal(
    roadStations(
      list,
      cities.find((c) => c.name === 'Oulu'),
    ).length,
    0,
  )
  const changed = structuredClone(list)
  changed.features.find((f) => f.id === 1002).properties.state = 'FAULT_DOUBT'
  assert.equal(roadStations(changed, HELSINKI)[0].id, '1045')
  const result = roadReading(options[0], sensor, at)
  assert.deepEqual(result.sensorValues, [4.1, 4.4])
  assert.equal(result.air, 4.8)
  const other = structuredClone(sensor)
  other.sensorValues.find((v) => v.name === 'TIE_1').measuredTime = new Date(at - MIN).toISOString()
  const second = roadReading(options[0], other, at)
  assert.deepEqual(second.sensorValues, [4.4])
  assert.equal(second.air, undefined)
  assert.equal(roadReading(options[1], sensor, at), undefined)
  assert.equal(roadReading(options[0], sensor, at + 30 * MIN), undefined)
  assert.equal(roadReading(options[0], sensor, at - HOUR), undefined)
})
test('Fintraffic segment projection finds a street even when both endpoints are far away', () => {
  assert.equal(link.id, '00001_001_00000_2_0')
  assert.ok(link.distance < 0.015)
  const through = {
    features: [
      {
        id: link.id,
        properties: { description: 'Example' },
        geometry: {
          type: 'LineString',
          coordinates: [
            [24, HELSINKI.lat],
            [26, HELSINKI.lat],
          ],
        },
      },
    ],
  }
  assert.ok(roadSection(through, HELSINKI).distance < 0.001)
  assert.equal(roadSection(through, cities[3]), undefined)
  through.features[0].id = 'other/path'
  assert.equal(roadSection(through, HELSINKI), undefined)
})
test('Only future road predictions in °C, no zero-hour analysis or stale branch', () => {
  const result = roadOutlook(link, segment, at)
  assert.equal(result.points.length, 4)
  assert.deepEqual(
    result.points.map((p) => p.temp),
    [4.2, 4.2, 4.4, 3.4],
  )
  assert.equal(result.points[0].time, Date.parse('2027-01-01T05:00Z'))
  assert.ok(result.points.every((p) => p.time > at && p.time <= at + 12 * HOUR))
  assert.equal(roadOutlook(link, segment, at + 2 * HOUR), undefined)
  assert.equal(roadOutlook(link, segment, at - HOUR), undefined)
  assert.equal(roadOutlook(link, { ...segment, id: '1' }, at), undefined)
  const broken = structuredClone(segment)
  broken.forecasts[1].roadTemperature = null
  broken.forecasts[2].time = broken.forecasts[3].time
  assert.equal(roadOutlook(link, broken, at).points.length, 2)
})
test('Road data fail independently and a missing measurement remains missing', async () => {
  const observation = await roadWeather(HELSINKI, at, async (path) => {
    if (path === 'stations') return list
    if (path === 'stations/1002/data') return sensor
    throw new Error('Sections unavailable')
  })
  assert.equal(observation.forecast, undefined)
  assert.equal(observation.reading.name, 'kt51 Hki Lapinlahti')
  const prediction = await roadWeather(HELSINKI, at, async (path) => {
    if (path.startsWith('forecast-sections?')) return sections
    if (path.endsWith('/forecasts')) return segment
    throw Error('Station unavailable')
  })
  assert.equal(prediction.reading, undefined)
  assert.equal(prediction.forecast.points.length, 4)
})
