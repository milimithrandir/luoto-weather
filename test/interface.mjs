import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { launch, url } from './browser.mjs'
import verification from '../src/data/verification.json' with { type: 'json' }
import gustData from '../artifacts/evaluation/gusts/results.json' with { type: 'json' }
import horizon from '../src/data/horizon.json' with { type: 'json' }
import windowChecks from '../src/data/windowChecks.json' with { type: 'json' }
import otherWeather from '../artifacts/evaluation/archives/elements/results.json' with { type: 'json' }
import study from '../artifacts/evaluation/archives/comparison.json' with { type: 'json' }
import peers from '../src/data/peers.json' with { type: 'json' }
import stations from '../src/data/regions.json' with { type: 'json' }
import rainData from '../src/data/rainRisk.json' with { type: 'json' }
import instrumentData from '../artifacts/evaluation/instruments/scores.json' with { type: 'json' }
import fieldData from '../artifacts/evaluation/helsinki/results.json' with { type: 'json' }
import tails from '../src/data/tails.json' with { type: 'json' }
import { bundle, raw, bytes, fixtureTime as time } from './fixtures.mjs'
import { HOUR, DAY, MIN } from '../src/core/time.ts'
import { urls } from '../src/data/load.ts'
import { HELSINKI } from '../src/core/types.ts'

const browser = await launch()
const failures = [],
  errors = [],
  checks = [],
  audits = []
const checksFolder = 'artifacts/checks/'
await mkdir(checksFolder, { recursive: true })
const mark = (text) => {
  checks.push(text)
  console.log('Pass', text)
}
const routes = urls(HELSINKI, time)
const road = JSON.parse(raw('roads'))
async function mock(route) {
  const u = new URL(route.request().url()),
    host = u.host
  const send = (body, type = 'application/json') =>
    route.fulfill({ body, contentType: type, headers: { 'Access-Control-Allow-Origin': '*' } })
  if (host === 'opendata-download-metfcst.smhi.se') {
    // Move all timestamps together to match the older Helsinki test clock.
    return send(
      raw('smhi-gust').replace(/2027-01-\d\dT\d\d:\d\d:\d\dZ/g, (s) =>
        new Date(Date.parse(s) - 17 * HOUR).toISOString(),
      ),
    )
  }
  if (host === 'tie.digitraffic.fi') {
    const target = u.pathname.split('/api/weather/v2/').at(1)
    if (target === 'stations') return send(JSON.stringify(road.list))
    if (target === 'stations/1002/data') return send(JSON.stringify(road.sensor))
    if (target === 'forecast-sections') return send(JSON.stringify(road.sections))
    if (target === 'forecast-sections/00001_001_00000_2_0/forecasts')
      return send(JSON.stringify(road.segment))
    if (target === 'stations/1045/data') return send(JSON.stringify({}))
    return send('{}')
  }
  if (host === 'tiles.openfreemap.org') {
    // Empty vector tiles keep UI tests independent of mutable cartography.
    return u.pathname === '/planet'
      ? send(JSON.stringify({ tiles: ['https://tiles.openfreemap.org/planet/example/{z}/{x}/{y}.pbf'] }))
      : send(Buffer.alloc(0), 'application/x-protobuf')
  }
  if (host.includes('fmi-opendata-radar')) {
    if (u.search)
      return send(
        '<ListBucketResult>' +
          ['1515', '1530']
            .map(
              (s) =>
                `<Key>2026/12/31/finradfast/20261231${s}_composite_cappi_600_rate_finradfast_qc.tif</Key>`,
            )
            .join('') +
          '</ListBucketResult>',
        'application/xml',
      )
    return send(
      bytes('rate-20261231' + (u.pathname.includes('1530') ? '1530' : '1515') + '.tif'),
      'image/tiff',
    )
  }
  if (host === 'geocoding-api.open-meteo.com') {
    return send(
      JSON.stringify({
        results: [
          { country_code: 'FI', latitude: 60.2055, longitude: 24.6559, name: 'Espoo', admin1: 'Uusimaa' },
          { country_code: 'NO', latitude: 60.2, longitude: 24, name: 'Espoo outside Finland' },
        ],
      }),
    )
  }
  if (u.pathname.endsWith('/meta.json'))
    return send(
      JSON.stringify({
        last_run_initialisation_time: (time - 4 * HOUR) / 1000,
        last_run_availability_time: (time - HOUR) / 1000,
        update_interval_seconds: 21600,
      }),
    )
  if (u.pathname === '/timeseries') return send(raw('obs'))
  if (u.pathname === '/wfs' && u.searchParams.get('storedquery_id').includes('mareograph'))
    return send(raw('tideGauge'), 'application/xml')
  if (u.pathname === '/wfs' && u.searchParams.get('storedquery_id').includes('sealevel'))
    return send(raw('seaLevel'), 'application/xml')
  if (u.pathname === '/wfs' && u.searchParams.get('storedquery_id').includes('airquality'))
    return send(raw('stationAir'), 'application/xml')
  if (u.pathname === '/wfs' && u.searchParams.get('storedquery_id').includes('lightning'))
    return send(raw('lightning'), 'application/xml')
  if (u.pathname === '/wfs')
    return send(
      raw(u.searchParams.get('storedquery_id').includes('meps') ? 'meps' : 'fmi'),
      'application/xml',
    )
  if (host === 'ensemble-api.open-meteo.com')
    return send(raw(u.searchParams.get('models').includes('cmc_gem_geps') ? 'supplement' : 'ensemble'))
  if (host === 'air-quality-api.open-meteo.com') return send(raw('air'))
  if (host === 'api.open-meteo.com') {
    const key = ['globals', 'regional', 'machine'].find(
      (k) => new URL(routes[k]).searchParams.get('models') === u.searchParams.get('models'),
    )
    if (key) return send(raw(key))
  }
  failures.push('Unexpected request ' + host + ' ' + u.pathname)
  return route.abort()
}
async function open({
  width = 1340,
  height = 900,
  initial = bundle(),
  instant = time,
  offline = false,
} = {}) {
  const page = await browser.newPage({
    viewport: { width, height },
    timezoneId: 'America/New_York',
    acceptDownloads: true,
  })
  page.setDefaultTimeout(7500)
  page.on('pageerror', (err) => errors.push(err.message))
  await page.clock.setFixedTime(new Date(instant))
  await page.addInitScript((snapshot) => {
    Object.defineProperty(window, '__snapshot', { get: () => snapshot, set: () => {} })
  }, initial)
  await page.route('https://**/*', offline ? (r) => r.abort() : mock)
  await page.goto(url)
  await page.locator('main:not([data-weather="loading"])').waitFor()
  await page.evaluate(() => document.fonts.ready)
  return page
}
// Only exercise the pre-existing archived views from the station interface.
// The Helsinki picker should never offer these archived comparisons.
async function archivedViews(p) {
  const studyPicker = p.locator('select[name="study"]')
  await p.setViewportSize({ width: 1340, height: 900 })
  await studyPicker.selectOption('common')
  await studyPicker.selectOption('stations')
  await p.locator('select[name="stationModel"]').selectOption('local')
  await p.locator('select[name="stationView"]').selectOption('all')
  const siteRef = p.locator('select[name="stationRef"]')
  const siteWindow = p.locator('select[name="stationLead"]')
  const siteLines = p.locator('.site-errors .peer-board b')
  await p.locator('.station-study details summary').click()
  assert.equal(await siteRef.locator('option').count(), Object.keys(stations.scores).length)
  for (const [ref, periods] of Object.entries(stations.scores)) {
    await siteRef.selectOption(ref)
    assert.equal(await siteWindow.inputValue(), 'all')
    for (const [when, { all }] of Object.entries(periods)) {
      await siteWindow.selectOption(when)
      assert.equal(await p.locator('.regional-sites tbody tr').count(), 7)
      assert.equal(
        await p.locator('.site-errors .study-verdict').count(),
        Number(Boolean(stations.summaries[ref] && when === 'all')),
      )
      const values = ref === 'general' ? [all.local, all.ref] : [all.local, all.base, all.ref]
      assert.deepEqual(await siteLines.allInnerTexts(), all.n ? values.map((n) => n.toFixed(3)) : [])
    }
  }
  await siteRef.selectOption('met')
  await audit(p, 'Regional forecast errors and uncertainty')
  await p.locator('.station-study').screenshot({ path: checksFolder + 'stations.png' })
  await p.setViewportSize({ width: 320, height: 780 })
  await widthCheck(p, 'Station results at 320 pixels')
  await p.locator('.locale').click()
  await p.getByRole('button', { name: 'Suomi' }).click()
  await siteRef.selectOption('general')
  await widthCheck(p, 'Regional comparison, Finnish phone')
  await audit(p, 'Regional comparison, Finnish phone')
  await p.locator('.locale').click()
  await p.getByRole('button', { name: 'English', exact: true }).click()
  await p.setViewportSize({ width: 1340, height: 900 })
  const track = p.locator('select[name="stationModel"]')
  const locationScope = p.locator('select[name="stationView"]')
  await track.selectOption('general')
  assert.equal(await siteRef.inputValue(), 'met')
  assert.equal(await siteRef.locator('option[value="general"]').count(), 0)
  for (const [ref, scope, period] of [
    ['met', 'all', 'day_1'],
    ['met', 'tampere', 'all'],
    ['mean', 'all', 'all'],
    ['ifs', 'kilpisjarvi', 'day_5'],
  ]) {
    await siteRef.selectOption(ref)
    await siteWindow.selectOption(period)
    await locationScope.selectOption(scope)
    const s = stations.scores[ref][period][scope]
    assert.deepEqual(
      await siteLines.allInnerTexts(),
      [s.base, s.ref].map((v) => v.toFixed(3)),
    )
    assert.equal(await p.locator('.site-errors .study-verdict').count(), 0)
    assert.equal(await p.locator('.regional-sites tr[aria-current="true"]').count(), Number(scope !== 'all'))
    const msg = await p.locator('.site-errors .regional-extra').innerText()
    assert.ok(msg.replace('−', '-').includes((s.ref - s.base).toFixed(3)))
    assert.match(msg, /Descriptive comparison only/)
  }
  await track.selectOption('local')
  assert.equal(await locationScope.inputValue(), 'kilpisjarvi')
  await siteRef.selectOption('met')
  assert.equal(await p.locator('.site-errors .study-verdict').count(), 0)
  await locationScope.selectOption('all')
  assert.equal(await p.locator('.site-errors .study-verdict').count(), 1)
  mark('Seven stations, every reference and window including absent products')
  await studyPicker.selectOption('instruments')
  const sensor = p.locator('.instrument-study')
  await sensor.locator('details summary').click()
  const scope = sensor.locator('select[name="instrumentWindow"]')
  const sensorPlace = sensor.locator('select[name="instrumentSite"]')
  for (const window of ['fixed', 'full']) {
    await scope.selectOption(window)
    const group = instrumentData[window]
    for (const [key, row] of Object.entries({ all: group.pooled, ...group.sites })) {
      await sensorPlace.selectOption(key)
      const tableRows = sensor.locator('.instrument-errors tbody tr')
      assert.equal(await tableRows.count(), 5)
      assert.ok((await sensor.locator('.study-verdict').innerText()).includes(row.n + ' / ' + row.possible))
      if (row.n) {
        for (const [index, name] of ['station', 'general', 'luoto', 'fmi', 'met'].entries()) {
          const values = await tableRows.nth(index).locator('td').allInnerTexts()
          assert.equal(Math.abs(Number(values[0]) - row.mae[name]) < 0.000501, true)
          assert.equal(Math.abs(Number(values[1].replace('−', '-')) - row.bias[name]) < 0.000501, true)
        }
      } else {
        assert.match(await sensor.innerText(), /No shared readings yet/)
      }
    }
  }
  await sensorPlace.selectOption('all')
  await scope.selectOption('fixed')
  await audit(p, 'Five simultaneous temperature forecasts')
  await widthCheck(p, 'January instrument comparison, English')
  await p.locator('.locale').click()
  await p.getByRole('button', { name: 'Suomi' }).click()
  await sensorPlace.selectOption('rovaniemi')
  await widthCheck(p, 'January instrument comparison, Finnish')
  await audit(p, 'January instrument comparison, Finnish')
  await sensor.screenshot({ path: checksFolder + 'instrument-results.png' })
  await p.locator('.locale').click()
  await p.getByRole('button', { name: 'English', exact: true }).click()
  mark('Seven instruments, fixed and full windows, all five systems on matched observations')
  await studyPicker.selectOption('rain-risk')
  const rainStudy = p.locator('.risk-study')
  for (const key of ['.risk-interv', '.risk-counts', '.risk-method'])
    await rainStudy.locator(key + ' summary').click()
  const checkLevel = rainStudy.locator('select[name="rainEvent"]')
  const checkGauge = rainStudy.locator('select[name="rainStation"]')
  const checkDay = rainStudy.locator('select[name="rainDay"]')
  const checkMethod = rainStudy.locator('select[name="rainMethod"]')
  for (const [level, gauge, day] of [
    ['1', 'regional', 'all'],
    ['0.1', 'regional', '5'],
    ['1', 'helsinki', 'all'],
    ['0.1', 'turku', '1'],
    ['1', 'kilpisjarvi', '3'],
  ]) {
    await checkLevel.selectOption(level)
    await checkGauge.selectOption(gauge)
    await checkDay.selectOption(day)
    const row = rainData.cards[[level, gauge, day].join('/')]
    assert.ok(
      (await rainStudy.locator('.study-verdict').innerText()).includes(row.events + ' / ' + row.n + ' hours'),
    )
    assert.equal(
      await rainStudy.locator('.risk-interv').count(),
      Number(gauge === 'regional' && day === 'all'),
    )
    const models = rainStudy.locator('.risk-scores tbody tr')
    assert.equal(await models.count(), 5)
    for (const [i, m] of row.methods.entries()) {
      const values = await models.nth(i).locator('td').allInnerTexts()
      assert.equal(values[0], m.brier == null ? '–' : m.brier.toFixed(5))
      await checkMethod.selectOption(String(i))
      assert.deepEqual(
        (await rainStudy.locator('.risk-alarms tbody td').allInnerTexts()).map(Number),
        m.counts.flatMap((v) => v.slice(0, 3)),
      )
      assert.equal(await rainStudy.locator('.risk-bins tbody tr').count(), 8)
      assert.deepEqual(
        (await rainStudy.locator('.risk-bins tbody td:nth-child(2)').allInnerTexts()).map(Number),
        m.bins.map((v) => v[0]),
      )
    }
    await widthCheck(p, 'Gauge table ' + level + ' ' + gauge + ' ' + day)
  }
  await checkGauge.selectOption('regional')
  await checkDay.selectOption('all')
  await checkMethod.selectOption('0')
  await audit(p, 'Rain risk, all comparison tables')
  await rainStudy.screenshot({ path: checksFolder + 'rain-trial.png' })
  await p.locator('.locale').click()
  await p.getByRole('button', { name: 'Suomi' }).click()
  await checkLevel.selectOption('0.1')
  await widthCheck(p, 'Gauge probabilities, Finnish')
  await audit(p, 'Gauge probabilities and bins, Finnish')
  await rainStudy.screenshot({ path: checksFolder + 'rain-trial-fi.png' })
  await p.locator('.locale').click()
  await p.getByRole('button', { name: 'English', exact: true }).click()
  mark('Two rain thresholds, five methods, different gauges, probability bins and hits')
}

async function audit(page, label) {
  if (!(await page.evaluate(() => Boolean(window.axe))))
    await page.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' })
  const result = await page.evaluate(async () => {
    const r = await window.axe.run(document, {
      runOnly: {
        type: 'tag',
        values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'],
      },
    })
    return {
      pass: r.passes.length,
      manual: r.incomplete.map((x) => x.id),
      problems: r.violations.map((v) => ({
        rule: v.id,
        help: v.help,
        impact: v.impact,
        n: v.nodes.length,
        examples: v.nodes.slice(0, 3).map((v) => ({ target: v.target, reason: v.failureSummary })),
      })),
    }
  })
  audits.push({ label, ...result })
  if (result.problems.length) {
    console.error(JSON.stringify(result.problems))
    failures.push(label + ' ' + JSON.stringify(result.problems))
  }
  console.log('Accessibility', label, result.pass, 'rules passed,', result.problems.length, 'violations')
}
async function frames(page) {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
}
async function widthCheck(p, label) {
  await frames(p)
  const overflow = await p.evaluate(() => {
    const problems = []
    if (document.documentElement.scrollWidth > window.innerWidth + 1)
      problems.push('body ' + document.documentElement.scrollWidth + '/' + innerWidth)
    for (const node of document.querySelectorAll(
      'h1,h2,.day,.hour-col,.hero-data,.segments,.hour-grid,.panel,.day-temps,nav,.hero-actions,.day-caption,.hero-title,.alert-tiny,.sky,.slot,.window-settings,.planning-limits,.slot-risks,.sun-labels,.rate-labels',
    )) {
      const r = node.getBoundingClientRect()
      if (!r.width || node.closest('dialog:not([open])')) continue
      if (r.right > innerWidth + 2 || r.left < -2 || node.scrollWidth > node.clientWidth + 3)
        problems.push(node.className.toString() + ' ' + node.scrollWidth + '/' + node.clientWidth)
    }
    return problems
  })
  if (overflow.length) failures.push(label + ': ' + overflow.join(' | '))
}
async function csv(p, selector, needle) {
  const download = p.waitForEvent('download')
  await p.locator(selector).click()
  const file = await download
  assert.match(file.suggestedFilename(), /\.csv$/)
  const output = await readFile(await file.path(), 'utf8')
  assert.ok(output.includes(needle))
  return output
}
try {
  const p = await open()
  const main = p.locator('main')
  assert.equal(await main.getAttribute('data-weather'), 'ready')
  assert.equal(await main.getAttribute('data-sources'), '18')
  assert.equal(await main.getAttribute('data-ensemble'), '212')
  assert.equal(await p.locator('h1').innerText(), 'Helsinki')
  assert.equal(await p.locator('html').getAttribute('lang'), 'en')
  assert.equal(await p.locator('.day-list>button').count(), 5)
  assert.match(await p.locator('.local-date').innerText(), /17:32/)
  await p.locator('.map-notice').waitFor({ state: 'hidden' })
  assert.equal(await p.locator('.map-header .stamp').innerText(), '17:30')
  assert.ok(await p.locator('.scene').evaluate((el) => el.complete && el.naturalWidth === 1460))
  await audit(p, 'Forecast, English')
  await p.locator('.short-rain[data-guidance="met"] .guidance-source button').click()
  assert.equal(await p.locator('.short-rain').getAttribute('data-guidance'), 'local')
  assert.match(await p.locator('.short-rain').innerText(), /Luoto · FMI 17:30/)
  await p.locator('.rate-chart input').focus()
  await p.keyboard.press('End')
  assert.match(await p.locator('.rate-chart input').getAttribute('aria-valuetext'), /18:25/)
  await audit(p, 'Local radar projection')
  await p.locator('.guidance-source button').click()
  assert.equal(await p.locator('.short-rain').getAttribute('data-guidance'), 'met')
  mark('Select Luoto radar motion or MET Norway, inspect rates using arrow keys')
  mark('English first launch, Helsinki, asynchronous data, Finland clock, latest radar and five days')
  assert.match(await p.locator('.outlook').first().innerText(), /[Pp]recipitation|Gusts|mostly dry|[Hh]ighs/)
  assert.equal(await p.locator('.days .day-wind').count(), 5)
  assert.equal(await p.locator('.days .day-wind b').count(), 5)
  assert.match(await p.locator('.day-key').innerText(), /Wet scenarios/)
  for (const item of await p.locator('.days .day-wind').all()) {
    const speeds = (await item.locator('span[aria-hidden]').innerText())
      .split('/')
      .map((x) => Number(x.trim()))
    assert.equal(speeds.length, 2)
    assert.ok(speeds[0] >= 0 && speeds[1] >= speeds[0])
    assert.equal(
      await item.getAttribute('title'),
      'Peak wind ' + speeds[0] + ' m/s, Peak gust ' + speeds[1] + ' m/s',
    )
  }
  assert.equal(await p.locator('.hourly .segments .active').innerText(), 'Rain')
  assert.ok((await p.locator('.hour-col .wind-pair').count()) >= 4)
  assert.match(await p.locator('.hero-data').innerText(), /Gusts/)
  const riskBox = p.locator('.window-risk')
  assert.equal(await riskBox.locator('dt').count(), 3)
  assert.equal(await p.locator('.paper-periods .paper-chance').count(), 3)
  assert.equal(await p.locator('.paper-periods .paper-amount td').count(), 8)
  const firstRange = await riskBox.locator('.window-title span').innerText()
  assert.match(firstRange, /\d\d:00–/)
  await p.locator('.hour-col').nth(3).click()
  assert.notEqual(await riskBox.locator('.window-title span').innerText(), firstRange)
  await riskBox.locator('.risk-about summary').click()
  assert.match(await riskBox.innerText(), /three hourly readings/)
  await audit(p, 'Helsinki three-hour probabilities, expanded')
  await riskBox.locator('.risk-about summary').click()
  const timeline = riskBox.locator('.risk-compare')
  await timeline.locator('summary').click()
  assert.equal(await timeline.locator('tbody button').count(), 8)
  const late = timeline.locator('tbody button').last()
  await late.scrollIntoViewIfNeeded()
  const lastCell = await timeline.locator('tbody tr').last().locator('td').last().boundingBox()
  await p.mouse.click(lastCell.x + lastCell.width / 2, lastCell.y + lastCell.height / 2)
  assert.equal(await late.getAttribute('aria-pressed'), 'true')
  assert.equal(await riskBox.locator('.window-title span').innerText(), await late.getAttribute('aria-label'))
  assert.match(await p.locator('.hour-col.active .hour-label').innerText(), /\d\d:00/)
  await audit(p, 'All eight three-hour windows, with a different period selected')
  await timeline.locator('tbody button').first().click()
  await timeline.locator('summary').click()
  await p.locator('.hour-col').first().click()
  mark('Three-hour Helsinki risk follows the selected interval and explains the two precipitation thresholds')
  await p.locator('.hourly .segments button').first().click()
  await p.locator('.chart-temp').waitFor()
  assert.equal(await riskBox.count(), 0)
  await p.locator('.hourly .segments button').nth(1).click()
  await p.locator('.air .segments button').last().click()
  await p.locator('.air-time input').focus()
  await p.keyboard.press('End')
  assert.equal(await p.locator('.air-mark').innerText(), '23:00')
  await p.locator('.air details summary').click()
  assert.match(await p.locator('.air-more').innerText(), /Birch/)
  assert.match(await p.locator('.observed-air').innerText(), /Mannerheimintie/)
  await audit(p, 'Air quality by hour')
  await p.locator('.air details summary').click()
  await p.locator('.air .segments button').first().click()
  mark('Air quality, UV and pollen, hourly keyboard inspection and peak mode')
  await p.locator('.star').click()
  assert.equal(await p.locator('.star').getAttribute('aria-pressed'), 'true')
  await p.locator('.warning-btn').first().click()
  assert.match(await p.locator('dialog').innerText(), /Uusimaa/)
  assert.match(await p.locator('dialog').innerText(), /20%/)
  await audit(p, 'Official warning')
  await p.keyboard.press('Escape')
  await p.locator('.observation').click()
  assert.match(await p.locator('dialog').innerText(), /100971/)
  await p.locator('dialog .square').click()
  await p.locator('.history select').selectOption('pressure')
  assert.match(await p.locator('.history-value').innerText(), /hPa/)
  await p.locator('.history input').focus()
  await p.keyboard.press('Home')
  assert.match(await p.locator('.history-value').innerText(), /30 Dec/)
  await p.locator('.day-help .explain').click()
  assert.match(await p.locator('dialog').innerText(), /0.1 mm/)
  await p.keyboard.press('Escape')
  await p.evaluate(() => {
    window.print = () => (window.printSelected = true)
  })
  await p.locator('footer .print-button').click()
  assert.equal(await p.evaluate(() => window.printSelected), true)
  await p.getByRole('button', { name: /forecast products/ }).click()
  await p.locator('dialog summary').first().click()
  assert.match(await p.locator('dialog').innerText(), /ECMWF AIFS/)
  await audit(p, 'Source health, expanded')
  await p.keyboard.press('Escape')
  mark('Favourite, station series, warnings, risk guide, native modal focus and model health')
  await p.locator('.day-list button').nth(3).click()
  await p.locator('.window-settings button').first().click()
  await p.locator('.window-settings input').check()
  assert.match(await p.locator('.slot strong').innerText(), /14:00–15:00/)
  assert.match(await p.locator('.planning').innerText(), /Times under warning are excluded/)
  assert.doesNotMatch(await p.locator('.planning').innerText(), /has not been checked/)
  await p.locator('.window-settings input').uncheck()
  await p.locator('.window-settings button').last().click()
  await p.locator('.planning-limits summary').click()
  assert.match(await p.locator('.slot-risks').innerText(), /Wind ≥6 m\/s/)
  await p.locator('select[name="limit-wind"]').selectOption('4')
  assert.match(await p.locator('.slot-details').innerText(), /<4 m\/s/)
  assert.match(await p.locator('.paper-days').textContent(), /Wind speed <4 m\/s/)
  await p.locator('select[name="limit-gust"]').selectOption('8')
  assert.equal(await p.locator('.slot').count(), 0)
  assert.match(await p.locator('.planning').innerText(), /within your limits/)
  await p.locator('select[name="limit-rain"]').selectOption('0.1')
  await p.locator('.day-list button').nth(4).click()
  assert.equal(await p.locator('select[name="limit-gust"]').inputValue(), '8')
  assert.match(await p.locator('.slot-gust').innerText(), /Gusts [67] m\/s/)
  assert.match(await p.locator('.paper-days').textContent(), /Total precipitation <0.1 mm/)
  await p.locator('.day-list button').nth(3).click()
  await p.locator('.planning-limits button').click()
  assert.equal(await p.locator('select[name="limit-wind"]').inputValue(), '')
  assert.equal(await p.locator('.slot').count(), 1)
  await p.locator('.planning-limits summary').click()
  mark('Daylight, duration, rain and wind limits, exclusions and matching print suggestions')
  assert.match(await p.locator('.hourly .title-pair').innerText(), /3 Jan/)
  await p.locator('.plan-warning').click()
  await p.keyboard.press('Escape')
  await p.locator('.hourly .segments button').nth(1).click()
  assert.ok((await p.locator('.rainbar').count()) > 0)
  await p.locator('button[aria-label="Later hours"]').click()
  const start = await p.locator('.hour-col').first().innerText()
  assert.doesNotMatch(start, /00:00/)
  await p.locator('.hourly .segments button').nth(2).click()
  await p.locator('.hour-col').nth(2).click()
  await p.keyboard.press('ArrowRight')
  assert.equal(await p.locator('.hour-col').nth(3).getAttribute('aria-pressed'), 'true')
  await p.locator('.hour-note .explain').click()
  assert.match(await p.locator('dialog').innerText(), /80th percentile/)
  await p.keyboard.press('Escape')
  await p.locator('.day-list button').first().click()
  await p.locator('.risk-button').click()
  assert.match(await p.locator('.risk-sheet').innerText(), /212 simulations/)
  await p.locator('.risk-days button').last().click()
  await p.locator('.risk-sheet summary').click()
  assert.equal(await p.locator('.risk-sheet tbody tr').count(), 6)
  assert.ok((await p.locator('.risk-row').count()) === 6)
  await audit(p, 'Selected day risks')
  await p.locator('.risk-mode button').last().click()
  assert.equal(await p.locator('.range-values tbody tr').count(), 4)
  assert.match(await p.locator('.range-values').innerText(), /n = 212/)
  const size = p.viewportSize()
  await p.setViewportSize({ width: 320, height: 780 })
  assert.ok(await p.locator('.risk-sheet').evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
  await audit(p, 'Daily simulation ranges on a phone')
  await p.setViewportSize(size)
  await p.keyboard.press('Escape')
  mark('Day selection, hourly metrics, paging, keyboard selection and uncertainty guide')
  assert.equal(await p.locator('a.map-open').getAttribute('href'), '#radar')
  await p.getByRole('link', { name: 'Expand radar' }).click()
  await p.locator('.big-map').waitFor()
  await p.locator('.big-map .map-notice').waitFor({ state: 'hidden' })
  assert.match(await p.locator('.flash-count').innerText(), /0 flashes detected within 60 km/)
  await p.locator('[aria-label="Previous scan"]').click()
  await p.getByText('17:15', { exact: true }).first().waitFor()
  await p.locator('[aria-label="Play radar"]').click()
  await p.getByText('17:30', { exact: true }).first().waitFor()
  await p.locator('[aria-label="Pause radar"]').click()
  await p.locator('[aria-label="Zoom in"]').click()
  await p.locator('.big-map canvas').focus()
  await p.keyboard.press('ArrowUp')
  await p.locator('[aria-label="Recenter"]').click()
  await p.locator('.big-map .map-notice').waitFor({ state: 'hidden' })
  await p.locator('.big-map canvas').click({ position: { x: 149, y: 155 } })
  assert.match(await p.locator('.probe').innerText(), /° N/)
  await p.locator('.probe').click()
  await p.locator('.big-map canvas').focus()
  await p.keyboard.press('Space')
  assert.match(await p.locator('.probe').innerText(), /60.17° N/)
  await p.keyboard.press('Escape')
  await audit(p, 'Radar')
  mark('Radar playback, zoom, keyboard panning and recenter')
  await p.locator('nav [href="#compare"]').click()
  await p.locator('.comparison').waitFor()
  await p
    .locator('input[name="icon"]')
    .check({ force: true })
    .catch(async () => p.locator('label.source-row').filter({ hasText: 'DWD ICON' }).click())
  await p.locator('label.source-row').filter({ hasText: 'SMHI SNOW' }).click()
  assert.match(await p.locator('.smhi-info').innerText(), /1.1 km away/)
  assert.equal(await p.locator('.source-list input:checked').count(), 5)
  assert.equal(await p.locator('main').getAttribute('data-sources'), '18')
  await p.locator('.compare-range input').focus()
  await p.keyboard.press('End')
  assert.equal(await p.locator('.compare-range input').inputValue(), '119')
  const download = await csv(p, '.source-actions .soft-btn', 'luoto_temperature_C')
  assert.equal(download.trim().split('\n').length, 121)
  const series = (data, k) => {
    const [header, ...lines] = data.trimEnd().split(/\r?\n/)
    const col = header.split(',').indexOf(k)
    assert.ok(col >= 0)
    return lines.map((line) => line.split(',')[col])
  }
  const temps = series(download, 'smhi_temperature_C')
  assert.equal(temps.filter(Boolean).length, 66)
  assert.equal(temps[0], '5.000')
  assert.equal(temps[56], '')
  await p.locator('.comparison .segments button').nth(1).click()
  const amounts = series(
    await csv(p, '.source-actions .soft-btn', 'smhi_precipitation_mm_next_hour'),
    'smhi_precipitation_mm_next_hour',
  )
  assert.equal(amounts.filter(Boolean).length, 54)
  assert.equal(amounts[1], '0.500')
  assert.equal(amounts[55], '')
  await audit(p, 'Compare, rain at 120 h')
  await p.locator('.comparison .segments button').nth(3).click()
  assert.match(await p.locator('.gust-timing').innerText(), /peak gust/)
  const peakCsv = await csv(p, '.source-actions .soft-btn', 'luoto_gust_ms_next_hour')
  assert.equal(peakCsv.trim().split('\n').length, 121)
  const peaks = series(peakCsv, 'smhi_gust_ms_at_time')
  assert.equal(peaks.filter(Boolean).length, 66)
  assert.equal(peaks[0], '9.900')
  assert.equal(peaks[55], '')
  assert.equal(peaks[57], '8.900')
  assert.ok(series(peakCsv, 'met_gust_ms_at_time').filter(Boolean).length > 24)
  assert.ok(series(peakCsv, 'fmi_gust_ms_next_hour').filter(Boolean).length > 24)
  await p.locator('.compare-range input').focus()
  await p.keyboard.press('Home')
  for (const key of ['smhi', 'met']) {
    const row = p.locator('label.source-row').filter({ has: p.locator('input[name="' + key + '"]') })
    assert.equal(await row.locator('span').last().innerText(), '–')
  }
  assert.match(await p.locator('.selected-values').innerText(), /9.9 m\/s/)
  const beforeGust = p.viewportSize()
  await p.setViewportSize({ width: 320, height: 820 })
  await widthCheck(p, 'Four variables and gust units in Compare')
  await p.locator('.comparison').screenshot({ path: checksFolder + 'gust-chart.png' })
  await audit(p, 'Gusts at valid time and hourly peaks in Compare')
  await p.locator('.locale').click()
  await p.getByRole('button', { name: 'Suomi' }).click()
  await widthCheck(p, 'Four forecast variables in Finnish')
  await p.locator('.locale').click()
  await p.getByRole('button', { name: 'English', exact: true }).click()
  await p.setViewportSize(beforeGust)
  const shorter = p.locator('.comparison .range-options button')
  const rangeSlider = p.locator('.compare-range input')
  for (const [which, period] of [
    [0, 24],
    [1, 48],
    [2, 120],
  ]) {
    await shorter.nth(which).click()
    assert.equal(await shorter.nth(which).getAttribute('aria-pressed'), 'true')
    assert.equal(await rangeSlider.getAttribute('max'), String(period - 1))
    for (const [m, k] of [
      [3, 'luoto_gust_ms_next_hour'],
      [2, 'luoto_wind_ms'],
      [1, 'luoto_precipitation_mm_next_hour'],
      [0, 'luoto_temperature_C'],
    ]) {
      await p.locator('.comparison .segments button').nth(m).click()
      const rows = series(await csv(p, '.source-actions .soft-btn', k), k)
      assert.equal(rows.length, period)
      const action = p.locator('.peak-jump')
      const points = rows.map(Number)
      if (rows.every(Boolean) && Math.max(...points) > Math.min(...points)) {
        await action.click()
        const position = Number(await rangeSlider.inputValue())
        assert.equal(points[position], Math.max(...points))
      }
      if (rows.includes('')) assert.equal(await action.count(), 0)
    }
    await rangeSlider.focus()
    await p.keyboard.press('End')
    assert.equal(await rangeSlider.inputValue(), String(period - 1))
  }
  await shorter.first().click()
  assert.equal(await rangeSlider.inputValue(), '23')
  await p.locator('.comparison .segments button').nth(1).click()
  await p.locator('.peak-jump').click()
  await p.locator('.comparison').screenshot({ path: checksFolder + 'rain-day.png' })
  await audit(p, 'Wettest hour for the next day')
  mark('Three time ranges, four weather variables, peak controls and exports')
  mark('Comparison across all 120 hours, gust timestamps, gaps and selected-model CSV download')
  await p.locator('nav [href="#accuracy"]').click()
  const studyPicker = p.locator('select[name="study"]')
  assert.equal(await studyPicker.inputValue(), 'windows')
  const probabilityStudy = p.locator('.window-study')
  await probabilityStudy.locator('details summary').click()
  await probabilityStudy.screenshot({ path: checksFolder + 'window-study.png' })
  const savedSize = p.viewportSize()
  await p.setViewportSize({ width: 320, height: 780 })
  for (const key of ['wet', 'one', 'breeze']) {
    await probabilityStudy.locator('select[name="windowEvent"]').selectOption(key)
    const item = windowChecks.view[key]
    for (const ref of [1, 2]) {
      await probabilityStudy.locator('select[name="probabilityReference"]').selectOption(String(ref))
      const results = probabilityStudy.locator('.bar-line strong')
      assert.equal(await results.count(), 12)
      for (let j = 0; j < 6; j++) {
        assert.ok((await results.nth(2 * j).innerText()).includes(item.scores[j].brier[0].toFixed(4)))
        assert.ok((await results.nth(2 * j + 1).innerText()).includes(item.scores[j].brier[ref].toFixed(4)))
      }
      for (const i of [0, 1, 2]) {
        await probabilityStudy.locator('select[name="probabilityCutoff"]').selectOption(String(i))
        const counts = (await probabilityStudy.locator('.calls td').allInnerTexts()).map((v) =>
          Number(v.replaceAll(',', '')),
        )
        assert.deepEqual(
          counts,
          ['hits', 'misses', 'falseAlarms'].flatMap((k) => [item.calls[i][0][k], item.calls[i][ref][k]]),
        )
      }
    }
    await widthCheck(p, 'Three-hour score, 320px ' + key)
  }
  await audit(p, 'Three-hour probabilities and event counts')
  await p.locator('.locale').click()
  await p.getByRole('button', { name: 'Suomi' }).click()
  await widthCheck(p, 'Three-hour score in Finnish')
  await probabilityStudy.screenshot({ path: checksFolder + 'window-study-fi.png' })
  await p.locator('.locale').click()
  await p.getByRole('button', { name: 'English', exact: true }).click()
  await p.setViewportSize(savedSize)
  mark('Three events, two probability references and three cutoffs in the Helsinki comparison')
  await studyPicker.selectOption('gusts')
  const gustPanel = p.locator('.gust-study')
  await gustPanel.locator('details summary').click()
  await p.setViewportSize({ width: 320, height: 820 })
  for (const [part, levels] of [
    ['windows', [10, 25, 50]],
    ['hourly', [8, 10, 12, 15, 20]],
  ]) {
    const probability = part === 'windows'
    const results = gustData[part]
    assert.equal(results.offer, false)
    await gustPanel.locator('[name=gustMetric]').selectOption(probability ? 'chance' : 'peak')
    assert.match(await gustPanel.locator('.study-verdict').innerText(), probability ? /83.9%/ : /407 cases/)
    for (const choice of ['original', 'basic']) {
      await gustPanel.locator('[name=gustReference]').selectOption(choice)
      const reference = choice === 'original' && probability ? 'vote' : choice
      const bars = await gustPanel.locator('.bar-line strong').allInnerTexts()
      const metric = probability ? 'brier' : 'mae'
      assert.equal(bars.length, 12)
      for (const [i, r] of results.by_day.entries()) {
        assert.ok(bars[i * 2].includes(r.model[metric].toFixed(probability ? 4 : 2)))
        assert.ok(bars[i * 2 + 1].includes(r[reference][metric].toFixed(probability ? 4 : 2)))
      }
      for (const day of [0, 1, 5]) {
        await gustPanel.locator('[name=gustDay]').selectOption(String(day))
        const s = results.by_day[day]
        for (const [j, threshold] of levels.entries()) {
          await gustPanel.locator('[name=gustLevel]').selectOption(String(j))
          const counts = (await gustPanel.locator('.calls td').allInnerTexts()).map((v) =>
            Number(v.replaceAll(',', '')),
          )
          assert.deepEqual(
            counts,
            ['hits', 'misses', 'false_alarms'].flatMap((k) =>
              ['model', reference].map((name) => s[name].detections[threshold][k]),
            ),
          )
        }
      }
    }
    await widthCheck(p, 'Gust assessment, 320px ' + part)
    await audit(p, 'Gust assessment ' + part)
  }
  await p.locator('.locale').click()
  await p.getByRole('button', { name: 'Suomi' }).click()
  await widthCheck(p, 'Gust assessment in Finnish')
  await gustPanel.locator('[name=gustMetric]').selectOption('chance')
  await widthCheck(p, 'Three-hour gust assessment in Finnish')
  await p.locator('.locale').click()
  await p.getByRole('button', { name: 'English', exact: true }).click()
  await p.setViewportSize(savedSize)
  await gustPanel.locator('[name=gustReference]').selectOption('original')
  await gustPanel.locator('[name=gustMetric]').selectOption('peak')
  await gustPanel.locator('[name=gustLevel]').selectOption('3')
  await gustPanel.locator('[name=gustDay]').selectOption('0')
  await gustPanel.screenshot({ path: checksFolder + 'gusts.png' })
  mark('Both unpublished gust estimates, all thresholds, baseline comparisons and missed strong gusts')
  await studyPicker.selectOption('five-days')
  const historyView = p.locator('.horizon-study')
  await historyView.locator('details summary').click()
  await historyView.screenshot({ path: checksFolder + 'horizon.png' })
  await p.setViewportSize({ width: 320, height: 820 })
  for (const [j, key] of ['rain', 'wind'].entries()) {
    await historyView.locator('.segments button').nth(j).click()
    const { levels, views } = horizon[key]
    const score = historyView.locator('select[name="horizonScore"]')
    const day = historyView.locator('select[name="horizonDay"]')
    const level = historyView.locator('select[name="horizonLevel"]')
    const board = historyView.locator('.peer-board li')
    const output = async () =>
      await board.evaluateAll((items) =>
        items.map((row) => [row.dataset.product, row.querySelector('b').textContent]),
      )
    for (const [lead, view] of views.entries()) {
      await day.selectOption(String(lead))
      const options = view.rows.filter((r) => r.name !== 'zero')
      const by = (f) => options.toSorted((a, b) => f(a) - f(b))
      const a = options.find((r) => r.name === 'luoto'),
        b = options.find((r) => r.name === 'mean')
      for (const field of ['mae', 'rmse']) {
        await score.selectOption(field)
        assert.deepEqual(
          await output(),
          by((r) => r[field]).map((r) => [r.name, r[field].toFixed(key === 'rain' ? 5 : 3)]),
        )
        if (key === 'rain' && lead === 5 && field === 'mae') assert.equal((await output())[0][0], 'gfs')
      }
      await score.selectOption('events')
      for (const i of levels.keys()) {
        await level.selectOption(String(i))
        const detection = (r) => {
          const c = r.calls[i]
          return 100 * (c.hits / (c.hits + c.misses + c.falseAlarms))
        }
        assert.deepEqual(
          await output(),
          by((r) => -detection(r)).map((r) => [r.name, detection(r).toFixed(1) + '%']),
        )
        const values = (await historyView.locator('.calls td').allInnerTexts()).map((s) =>
          Number(s.replaceAll(',', '')),
        )
        assert.deepEqual(
          values,
          ['hits', 'misses', 'falseAlarms'].flatMap((k) => [a.calls[i][k], b.calls[i][k]]),
        )
      }
    }
    await day.selectOption('0')
    await level.selectOption('1')
    await historyView.locator('select[name="horizonReference"]').selectOption('aifs')
    assert.match(await historyView.locator('.calls').innerText(), /ECMWF AIFS/)
    if (key === 'rain') assert.match(await historyView.locator('.study-verdict').innerText(), /76 of 788/)
    else assert.match(await historyView.locator('.study-verdict').innerText(), /1,581 of 3,333/)
    await widthCheck(p, 'Five days of ' + key)
    await audit(p, 'Five-day Helsinki display for ' + key)
    await historyView.locator('select[name="horizonReference"]').selectOption('mean')
    await p.locator('.locale').click()
    await p.getByRole('button', { name: 'Suomi' }).click()
    await widthCheck(p, 'Finnish five days of ' + key)
    await historyView.screenshot({ path: checksFolder + 'horizon-' + key + '-fi.png' })
    await p.locator('.locale').click()
    await p.getByRole('button', { name: 'English', exact: true }).click()
  }
  await p.setViewportSize(savedSize)
  mark('All 308 product detections, hourly counts, large misses and five-day model errors')
  await studyPicker.selectOption('nordic')
  assert.equal(await studyPicker.inputValue(), 'nordic')
  assert.match(await p.locator('.nordic-study').innerText(), /MET Norway/)
  assert.equal(await p.locator('.nordic-study .bar-line strong').count(), 6)
  assert.ok(
    (await p.locator('.nordic-study .bar-line strong').first().innerText()).includes(
      study.primary.luoto.mae.toFixed(3),
    ),
  )
  for (const detail of await p.locator('.nordic-study details summary').all()) await detail.click()
  assert.equal(await p.locator('.nordic-study details').nth(1).locator('tbody tr').count(), 12)
  await audit(p, 'MET Norway historical temperature comparison')
  assert.equal(await p.locator('.nordic-study .precision tbody tr').count(), 5)
  assert.equal(await p.locator('.nordic-study .freezing tbody tr').count(), 4)
  assert.equal(
    await p.locator('.nordic-study .freezing tbody tr').nth(2).locator('td').first().innerText(),
    '31',
  )
  await p.locator('.nordic-study').screenshot({ path: checksFolder + 'nordic.png' })
  await p.setViewportSize({ width: 320, height: 780 })
  await widthCheck(p, 'Norwegian comparison details')
  for (const [index, metric] of ['rain', 'wind'].entries()) {
    await p
      .locator('.nordic-study .segments button')
      .nth(index + 1)
      .click()
    const sample = otherWeather[metric].all
    const panel = p.locator('.nordic-study .secondary-study')
    for (const summary of await panel.locator('details summary').all()) await summary.click()
    assert.equal(await panel.locator('.bar-line strong').count(), 6)
    assert.ok(
      (await panel.locator('.bar-line strong').first().innerText()).includes(sample.luoto.mae.toFixed(3)),
    )
    if (metric === 'wind') assert.match(await panel.locator('.study-verdict').innerText(), /90% requirement/)
    if (metric === 'rain') {
      assert.equal(await panel.locator('.rain-events tbody tr').count(), 10)
      assert.equal(
        await panel.locator('.rain-events tbody tr').first().locator('td').first().innerText(),
        String(sample.events['0.1'].luoto.hits),
      )
    }
    await widthCheck(p, 'Norwegian comparison at 320 pixels ' + metric)
    await audit(p, 'Nordic ' + metric + ' chart and intervals')
    await p.locator('.locale').click()
    await p.getByRole('button', { name: 'Suomi' }).click()
    await widthCheck(p, 'Finnish at 320 pixels ' + metric)
    await panel.screenshot({ path: checksFolder + 'secondary-' + metric + '.png' })
    await p.locator('.locale').click()
    await p.getByRole('button', { name: 'English', exact: true }).click()
  }
  mark('Historical wind coverage, precipitation event counts and point agreement')
  await studyPicker.selectOption('common')
  for (const [index, field] of ['temp', 'rain', 'wind'].entries()) {
    await p.locator('.common-study .segments button').nth(index).click()
    for (const period of Object.keys(peers.ranking[field])) {
      await p.locator('select[name="peerWindow"]').selectOption(period)
      const board = peers.ranking[field][period]
      const rows = p.locator('.peer-board li')
      assert.equal(await rows.count(), board.n ? Object.keys(board.errors).length : 0)
      if (board.n) {
        const values = (await rows.locator('b').allInnerTexts()).map(Number)
        assert.deepEqual(
          values,
          values.toSorted((a, b) => a - b),
        )
        assert.equal(
          await rows.filter({ hasText: 'Luoto' }).locator('b').innerText(),
          board.errors.luoto.toFixed(3),
        )
      }
    }
  }
  await p.locator('select[name="peerWindow"]').selectOption('full')
  await widthCheck(p, 'Five-day comparison at 320 pixels')
  await p.locator('.common-study').screenshot({ path: checksFolder + 'common.png' })
  await audit(p, 'Five-day wind ranking on common hours')
  await p.setViewportSize({ width: 1340, height: 900 })
  mark('Locked comparison and full product ranking at all seven windows and three metrics')
  for (const opt of ['stations', 'instruments'])
    assert.equal(await studyPicker.locator('option[value="' + opt + '"]').count(), 0)
  await studyPicker.selectOption('field')
  const issued = p.locator('.field-study')
  await issued.locator('.field-pairs summary').click()
  assert.match(await issued.innerText(), /Helsinki Kaisaniemi/)
  await p.setViewportSize({ width: 320, height: 780 })
  for (const [index, metric] of ['temp', 'rain', 'wind'].entries()) {
    await issued.locator('.segments button').nth(index).click()
    const sample = fieldData.metrics[metric]
    assert.ok(
      (await issued.locator('.study-verdict').innerText()).includes(sample.n + ' / ' + sample.possible),
    )
    assert.equal(await issued.locator('.issued-values li').count(), sample.n ? 3 : 0)
    assert.equal(await issued.locator('.field-table tr[data-status]').count(), sample.possible)
    assert.equal(await issued.locator('.field-table tr[data-status="matched"]').count(), sample.n)
    assert.equal(await issued.locator('.field-table tr[data-status="pending"]').count(), sample.pending)
    const raw = fieldData.rows.filter((row) => row.key === metric)
    const decimals = metric === 'rain' ? 3 : 2
    const fmt = new Intl.NumberFormat('en-GB', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
      useGrouping: false,
    })
    const expectedValues = raw
      .flatMap((v) => [
        v.status === 'pending' ? '…' : v.obs == null ? '–' : fmt.format(v.obs),
        ...v.triple.map((t) => (t == null ? '–' : fmt.format(t))),
      ])
      .map((v) => v.replace('-', '−'))
    assert.deepEqual(await issued.locator('.field-table tbody td').allInnerTexts(), expectedValues)
    await widthCheck(p, 'Helsinki forecast and readings ' + metric)
  }
  await issued.locator('.field-extremes summary').click()
  await issued.locator('.segments button').first().click()
  await audit(p, 'Kaisaniemi fixed times and actual readings')
  await issued.screenshot({ path: checksFolder + 'field.png' })
  await p.locator('.locale').click()
  await p.getByRole('button', { name: 'Suomi' }).click()
  await widthCheck(p, 'Kaisaniemi forecast, Finnish')
  await audit(p, 'Kaisaniemi comparison, Finnish')
  await issued.screenshot({ path: checksFolder + 'field-fi.png' })
  await studyPicker.selectOption('rain-risk')
  const gauge = p.locator('.risk-study')
  assert.equal(await gauge.locator('select[name="rainStation"]').count(), 0)
  assert.match(await gauge.innerText(), /Helsinki Kaisaniemi/)
  for (const level of ['0.1', '1']) {
    await gauge.locator('select[name="rainEvent"]').selectOption(level)
    const observed = rainData.cards[level + '/helsinki/all']
    assert.match(await gauge.innerText(), new RegExp(observed.events + ' / ' + observed.n))
    await widthCheck(p, 'Helsinki gauge ' + level)
  }
  await p.locator('.locale').click()
  await p.getByRole('button', { name: 'English', exact: true }).click()
  await p.setViewportSize({ width: 1340, height: 900 })
  mark('Only Helsinki studies shown in Helsinki. All 68 scheduled hours and both gauge thresholds match.')
  await studyPicker.selectOption('daily')
  assert.match(await p.locator('.daily-benchmark .subtle').innerText(), /84 five-day forecasts/)
  assert.equal(await p.locator('.daily-benchmark .bar-row').count(), 5)
  await p.locator('select[name="dailyMetric"]').selectOption('wind')
  assert.equal(await p.locator('.daily-benchmark .bar-line strong').count(), 15)
  assert.match(await p.locator('.daily-benchmark .keyline').innerText(), /Before correction/)
  await p.locator('.daily-benchmark summary').first().click()
  assert.match(await p.locator('.daily-benchmark .numbers').innerText(), /56/)
  await p.locator('.daily-benchmark summary').last().click()
  await audit(p, 'Daily wind errors')
  for (const key of ['rain', 'high', 'low']) {
    await p.locator('select[name="dailyMetric"]').selectOption(key)
    assert.equal(await p.locator('.bar-line strong').count(), key === 'high' ? 15 : 10)
  }
  await p.setViewportSize({ width: 320, height: 780 })
  await widthCheck(p, 'Daily scorecard at 320 pixels')
  await p.setViewportSize({ width: 1340, height: 900 })
  await studyPicker.selectOption('hourly')
  await p.locator('select[name="benchmark"]').selectOption('ifs')
  await p.locator('.benchmark details summary').first().click()
  assert.ok(
    (await p.locator('.benchmark .numbers').first().innerText()).includes(
      String(verification.temp[0].references.ifs.model.n),
    ),
  )
  await p.locator('.benchmark details summary').nth(1).click()
  assert.ok(
    (await p.locator('.benchmark details').nth(1).innerText()).includes(tails.at(-1).temp.max.toFixed(2)),
  )
  await p.locator('.benchmark .segments button').nth(1).click()
  assert.match(await p.locator('.benchmark').innerText(), /Brier score/)
  await p.locator('.live-score details summary').click()
  await csv(p, '.live-score .export', 'actual_lead_hours')
  await audit(p, 'Accuracy, expanded')
  mark('Paired benchmark, 95% intervals, precipitation score and scorebook CSV')

  // Reopen an existing Helsinki scorebook, including one pre-upgrade row.
  const logPage = await open({ width: 320, height: 820 })
  const observedTime = Math.floor(time / HOUR) * HOUR - 8 * DAY
  const checked = (lead, valid, amount, speed) => ({
    valid,
    issue: valid - lead * HOUR,
    station: 100971,
    precision: 'raw',
    lead,
    rain: { luoto: 0.0997, fmi: 0.1, met: 1, actual: amount },
    wind: { luoto: 5.998, fmi: 6, met: 8, actual: speed },
  })
  const log = {
    recent: checked(6, observedTime, 0.1, 6),
    other: checked(24, observedTime, 0.1, 6),
    calm: checked(6, observedTime - HOUR, 0, 0),
    legacy: { ...checked(6, observedTime - 2 * HOUR, 0.1, 6), precision: undefined },
  }
  await logPage.evaluate(
    (book) =>
      new Promise((resolve, reject) => {
        const req = indexedDB.open('luoto-weather-v1', 1)
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const database = req.result
          const tx = database.transaction('reports', 'readwrite')
          tx.oncomplete = () => {
            database.close()
            resolve()
          }
          tx.onabort = () => reject(tx.error)
          tx.objectStore('reports').put(book, 'checks:60.1699,24.9384')
        }
      }),
    log,
  )
  await logPage.reload()
  await logPage.locator('main:not([data-weather="loading"])').waitFor()
  await logPage.locator('nav [href="#accuracy"]').click()
  const live = logPage.locator('.live-score')
  const liveEvents = live.locator('.live-detections')
  await liveEvents.waitFor()
  const liveValues = async () => (await liveEvents.locator('.calls td').allInnerTexts()).map(Number)
  assert.equal(await live.locator('.segments .active').innerText(), 'Rain')
  assert.match(await liveEvents.innerText(), /2 of 3 cases. Distinct station readings · 2/)
  assert.match(await liveEvents.innerText(), /Rounded comparisons omitted here · 1/)
  assert.deepEqual(await liveValues(), [0, 2, 2, 2, 0, 0, 0, 1, 1])
  await live.locator('select[name="liveThreshold"]').selectOption('1')
  assert.deepEqual(await liveValues(), [0, 0, 0, 0, 0, 0, 0, 0, 3])
  await live.locator('select[name="liveLead"]').selectOption('24')
  assert.deepEqual(await liveValues(), [0, 0, 0, 0, 0, 0, 0, 0, 1])
  await live.locator('.segments button').last().click()
  assert.equal(await live.locator('select[name="liveThreshold"]').inputValue(), '6')
  assert.deepEqual(await liveValues(), [0, 2, 2, 2, 0, 0, 0, 1, 1])
  await widthCheck(logPage, 'Saved wind detections, English at 320 pixels')
  await audit(logPage, 'Unrounded wind comparisons by lead time')
  await live.screenshot({ path: checksFolder + 'live-wind.png' })
  await logPage.locator('.locale').click()
  await logPage.getByRole('button', { name: 'Suomi' }).click()
  await live.locator('.segments button').nth(1).click()
  await widthCheck(logPage, 'Saved rain detections, Finnish at 320 pixels')
  await live.screenshot({ path: checksFolder + 'live-rain-fi.png' })
  const values = await csv(logPage, '.live-score .export', 'precip_gauge_utc')
  assert.ok(values.includes('0.0997,0.1,1,0.1,raw,' + new Date(observedTime + HOUR).toISOString()))
  assert.ok(values.includes('rounded_2dp'))
  await logPage.close()
  mark('Stored rain and wind hits, misses and false alarms, thresholds, leads and old scorebooks')
  await p.locator('nav [href="#forecast"]').click()
  await p.locator('.locale').click()
  await p.getByRole('button', { name: 'Suomi' }).click()
  await p.keyboard.press('/')
  await p.locator('input[name="location"]').waitFor()
  await audit(p, 'Search, Finnish')
  await p.locator('input[name="location"]').fill('Espoo')
  await p.waitForTimeout(380)
  assert.equal(await p.locator('[role="option"]').count(), 1)
  await p.keyboard.press('Enter')
  await p.getByRole('heading', { name: 'Espoo', exact: true }).waitFor()
  await p.locator('main[data-weather="ready"]').waitFor()
  await p.reload()
  await p.locator('main[data-weather="ready"]').waitFor()
  assert.equal(await p.locator('h1').innerText(), 'Espoo')
  assert.equal(await p.locator('html').getAttribute('lang'), 'fi')
  await p.locator('.search-trigger').click()
  assert.equal(
    await p
      .locator('.list-item')
      .first()
      .innerText()
      .then((x) => x.split('\n')[0]),
    'Helsinki',
  )
  await p.keyboard.press('Enter')
  await p.locator('main[data-weather="ready"]').waitFor()
  assert.equal(await p.locator('h1').innerText(), 'Helsinki')
  assert.equal(await p.locator('.star').getAttribute('aria-pressed'), 'true')
  assert.match(await p.locator('.day-key').innerText(), /puuska/)
  assert.match(await p.locator('.day-list').innerText(), /mm/)
  assert.ok((await p.locator('.day-list').innerText()).includes(','))
  mark('Finnish switch, Finland-only search, saved Helsinki and persisted Espoo selection')
  await p.setViewportSize({ width: 390, height: 844 })
  await audit(p, 'Forecast, Finnish phone')
  for (const lang of ['fi', 'en']) {
    if (lang === 'en') {
      await p.locator('.locale').click()
      await p.getByRole('button', { name: 'English' }).click()
    }
    for (const key of ['forecast', 'radar', 'compare', 'accuracy']) {
      await p.locator('nav [href="#' + key + '"]').click()
      for (const width of [320, 360, 390, 430, 635, 720, 805, 900, 1040, 1280, 1440]) {
        await p.setViewportSize({ width, height: 840 })
        await widthCheck(p, lang + ' ' + key + ' ' + width)
      }
    }
  }
  mark('88 responsive page, language and viewport combinations checked')
  await p.close()
  const point = await open({ width: 980 })
  assert.equal(await point.locator('.station-outlook').count(), 0)
  await point.keyboard.press('/')
  await point.locator('input[name="location"]').fill('FMI')
  const locations = point.getByRole('option').filter({ hasText: /FMI · \d{6}/ })
  assert.equal(await locations.count(), 7)
  await locations.filter({ hasText: 'Siilinkari' }).click()
  const atPoint = point.locator('.station-outlook')
  await atPoint.locator('summary').click()
  await widthCheck(point, 'Station temperature comparison')
  assert.match(await point.locator('h1').innerText(), /Tampere Siilinkari/)
  const inspectPoint = atPoint.locator('input[type="range"]')
  await inspectPoint.focus()
  await inspectPoint.press('End')
  assert.equal(await inspectPoint.inputValue(), '119')
  const pointSeries = await csv(point, '.station-outlook .export', '101311,')
  assert.equal(pointSeries.trim().split('\n').length, 121)
  assert.ok(pointSeries.includes(',adjusted,'))
  await audit(point, 'Station-specific temperature at an instrument')
  await atPoint.screenshot({ path: checksFolder + 'station-outlook.png' })
  await point.setViewportSize({ width: 320, height: 780 })
  await point.locator('.locale').click()
  await point.getByRole('button', { name: 'Suomi' }).click()
  await widthCheck(point, 'Finnish station estimate, narrow screen')
  await audit(point, 'Station estimate on a Finnish phone')
  await atPoint.screenshot({ path: checksFolder + 'station-phone.png' })
  for (const width of [320, 375, 390, 425, 480, 520, 660]) {
    await point.setViewportSize({ width, height: 824 })
    const clear = await point.evaluate(() => {
      const a = document.querySelector('.star').getBoundingClientRect()
      const b = document.querySelector('.refresh').getBoundingClientRect()
      return a.right <= b.left || a.bottom <= b.top || b.right <= a.left || b.bottom <= a.top
    })
    assert.ok(clear, 'Station favourite and update controls must stay clear at ' + width)
  }
  await point.reload()
  await point.locator('.station-outlook summary').waitFor()
  await point.setViewportSize({ width: 320, height: 820 })
  await point.locator('nav [href="#accuracy"]').click()
  assert.equal(await point.locator('select[name="study"]').inputValue(), 'stations')
  assert.equal(await point.locator('select[name="stationModel"]').inputValue(), 'local')
  assert.equal(await point.locator('select[name="stationView"]').inputValue(), 'tampere')
  assert.match(await point.locator('.selected-instrument').innerText(), /Siilinkari · FMI 101311/)
  await widthCheck(point, 'Selected thermometer, Finnish 320 px')
  await audit(point, 'Selected thermometer, Finnish phone')
  await point.locator('.station-study').screenshot({ path: checksFolder + 'selected-instrument.png' })
  await point.locator('nav [href="#forecast"]').click()
  await point.locator('.station-outlook summary').waitFor()
  await point.keyboard.press('/')
  await point.locator('input[name="location"]').fill('Tampere')
  await point.locator('.places [role="option"]').filter({ hasText: 'Tampere' }).first().click()
  await point.getByRole('heading', { name: 'Tampere', exact: true }).waitFor()
  await point.locator('main:not([data-weather="loading"])').waitFor()
  assert.equal(await point.locator('h1').innerText(), 'Tampere')
  assert.equal(await point.locator('.station-outlook').count(), 0)
  await point.locator('nav [href="#accuracy"]').click()
  assert.equal(await point.locator('select[name="study"]').inputValue(), 'stations')
  assert.equal(await point.locator('select[name="stationModel"]').inputValue(), 'general')
  assert.equal(await point.locator('select[name="stationView"]').inputValue(), 'all')
  assert.match(await point.locator('.current-scope').innerText(), /Tampere käyttää yleistä malliyhdistelmää/)
  assert.equal(await point.locator('.site-errors .peer-board b').count(), 2)
  await widthCheck(point, 'General blend, Finnish 320 px')
  await point.locator('.locale').click()
  await point.getByRole('button', { name: 'English', exact: true }).click()
  await point.locator('select[name="stationView"]').selectOption('tampere')
  assert.match(await point.locator('.current-scope').innerText(), /no separate historical test/)
  assert.deepEqual(await point.locator('.site-errors .peer-board b').allInnerTexts(), ['0.963', '0.888'])
  await audit(point, 'General blend result in Tampere')
  await point.locator('.station-study').screenshot({ path: checksFolder + 'general-forecast.png' })
  await archivedViews(point)
  await point.close()
  mark('Separate station placement, 120-hour CSV, keyboard chart and no transfer to the city')
  const evolving = await open({ width: 390 })
  assert.equal(await evolving.locator('.changes').count(), 0)
  await evolving.clock.setFixedTime(new Date(time + 4 * HOUR))
  await evolving.reload()
  await evolving.locator('main[data-weather="ready"]').waitFor()
  await evolving.locator('.changes summary').click()
  assert.match(await evolving.locator('.changes').innerText(), /22:00–00:00/)
  await evolving.locator('.day-list button').nth(1).click()
  assert.equal(await evolving.locator('.changes tbody tr').count(), 4)
  assert.match(await evolving.locator('.changes').innerText(), /same full day/)
  await evolving.setViewportSize({ width: 320, height: 780 })
  await widthCheck(evolving, 'Changes on small phone')
  await audit(evolving, 'Changes since an earlier forecast')
  await evolving.locator('.changes').screenshot({ path: checksFolder + 'changes.png' })
  await evolving.close()
  mark('Same-period changes compared with a forecast stored four hours earlier')
  const roads = await open({ instant: road.at })
  await roads.locator('.road-times').waitFor()
  assert.match(await roads.locator('.road-reading').innerText(), /4.1°.*4.4°/s)
  assert.match(await roads.locator('.road-report').innerText(), /Mannerheimintie/)
  assert.equal(await roads.locator('.road-times li').count(), 4)
  for (const width of [1440, 820, 390, 320]) {
    await roads.setViewportSize({ width, height: 900 })
    await widthCheck(roads, 'Road conditions at ' + width)
    await roads.locator('.roads').screenshot({ path: checksFolder + 'roads-' + width + '.png' })
  }
  await audit(roads, 'Measured and forecast road temperatures')
  await roads.close()
  mark('Separate road segment and station readings with four forecast times')
  const coast = await open({ instant: Date.parse('2027-01-01T03:27Z') })
  await coast.locator('.coast-reading strong').waitFor()
  assert.match(await coast.locator('.coast-report').innerText(), /Helsinki Kaivopuisto/)
  assert.match(await coast.locator('.coast-reading').innerText(), /\+44\.8 cm.*Water 2\.9°/s)
  assert.match(await coast.locator('.coast-range').innerText(), /\+59\.1 cm/)
  const seaTime = coast.locator('[name=seaLevelTime]')
  await seaTime.focus()
  await seaTime.press('ArrowRight')
  assert.match(await seaTime.getAttribute('aria-valuetext'), /Forecast.*\+47\.1 cm/)
  await seaTime.press('End')
  assert.match(await seaTime.getAttribute('aria-valuetext'), /5 Jan.*19:00/)
  await coast.locator('[name=seaDatum]').selectOption('mw')
  assert.equal(await coast.locator('.coast-reading strong').innerText(), '+23.6 cm')
  await audit(coast, 'FMI gauge and sea level forecast')
  for (const lang of ['en', 'fi']) {
    if (lang === 'fi') {
      await coast.locator('.locale').click()
      await coast.getByRole('button', { name: 'Suomi' }).click()
      assert.equal(await coast.locator('.coast-reading strong').innerText(), '+23,6 cm')
      assert.match(await coast.locator('.coast-range').innerText(), /\+38,0 cm/)
    }
    for (const width of [1440, 820, 390, 320]) {
      await coast.setViewportSize({ width, height: 900 })
      await widthCheck(coast, 'Water levels ' + lang + ' ' + width)
      await coast
        .locator('.coast')
        .screenshot({ path: checksFolder + 'coast-' + lang + '-' + width + '.png' })
    }
  }
  await audit(coast, 'FMI sea levels, Finnish phone')
  await coast.close()
  mark('Switching sea level systems, keyboard forecast times and local water temperature')
  const wintry = bundle(),
    daytime = time + 19 * HOUR
  wintry.at = daytime
  wintry.place.name = 'Helsinki'
  wintry.nowcast = undefined
  const [yellow] = wintry.warnings
  wintry.warnings = [
    { ...yellow, id: 'a', start: daytime - HOUR, end: daytime + 2 * HOUR },
    { ...yellow, id: 'b', start: daytime + HOUR, end: daytime + 4 * HOUR },
    { ...yellow, id: 'c', start: daytime + 2 * HOUR, end: daytime + 4 * HOUR },
    {
      ...yellow,
      id: 'd',
      severity: 'Extreme',
      start: daytime + 3 * HOUR,
      end: daytime + 5 * HOUR,
      en: { ...yellow.en, event: 'Wind warning' },
    },
  ]
  wintry.ensemble = []
  wintry.observations = [
    {
      ...wintry.observations.at(-1),
      time: daytime - 5 * MIN,
      temp: -28.2,
      wind: 12.3,
      dir: 315,
      rate: 2.6,
      wawa: 73,
    },
  ]
  for (const feed of Object.values(wintry.feeds)) {
    feed.at = daytime
    feed.next = daytime + 15 * MIN
  }
  for (const s of Object.values(wintry.members)) {
    for (const h of Object.values(s)) {
      if (h.temp != null) h.temp -= 29
      if (h.rain != null) h.rain = 3
      if (h.wind != null) h.wind = 12
      if (h.gust != null) h.gust = 18
      h.form = 3
    }
  }
  // Three non-contiguous spells tomorrow, with snow dominating the daily icon.
  for (const stamp of ['2027-01-02T02:00Z', '2027-01-02T03:00Z', '2027-01-02T10:00Z', '2027-01-02T21:00Z']) {
    const row = wintry.members.fmi[Date.parse(stamp)]
    assert.ok(row)
    row.form = 4
  }
  const extreme = await open({ initial: wintry, instant: daytime })
  await extreme.locator('.hero.light-day').waitFor()
  assert.match(await extreme.locator('.temperature').innerText(), /−28°/)
  assert.match(await extreme.locator('.sky').innerText(), /Heavy snow/)
  assert.match(await extreme.locator('.warning-btn.level-extreme').innerText(), /Wind warning \+3/)
  assert.match(await extreme.locator('.plan-warning.level-extreme').innerText(), /Wind warning/)
  assert.match(await extreme.locator('.paper-alert').textContent(), /\(4\)Wind warning/)
  for (const w of [1440, 820, 390, 320]) {
    await extreme.setViewportSize({ width: w, height: 820 })
    await widthCheck(extreme, 'Freezing ' + w)
    const style = await extreme
      .locator('.hero')
      .evaluate((el) => ({ align: getComputedStyle(el).alignItems, top: getComputedStyle(el).paddingTop }))
    assert.notEqual(style.align, 'center')
    assert.ok(parseInt(style.top) > 15)
    await extreme.screenshot({ path: checksFolder + 'synthetic-snow-' + w + '.png' })
  }
  assert.equal(await extreme.locator('.slot').count(), 0)
  assert.match(await extreme.locator('.planning').innerText(), /includes heavy rain or snow/)
  assert.doesNotMatch(await extreme.locator('.paper-days tbody').textContent(), /Suggested/)
  const periods = extreme.locator('.ice-hours')
  assert.match(await periods.innerText(), /04:00–06:00,\s*12:00–13:00,\s*23:00–24:00/)
  assert.match(
    await extreme.locator('.paper-ice').first().textContent(),
    /Freezing rain possible at times 04:00–24:00/,
  )
  await periods.locator('button').first().click()
  assert.equal(await extreme.locator('.day-list button').nth(1).getAttribute('aria-pressed'), 'true')
  await extreme.locator('.locale').click()
  await extreme.getByRole('button', { name: 'Suomi' }).click()
  assert.match(await periods.innerText(), /Jäätävä sade mahdollista/)
  assert.match(await extreme.locator('.paper-ice').first().textContent(), /ajoittain 04:00–24:00/)
  await widthCheck(extreme, 'Freezing rain on Finnish phone')
  await periods.screenshot({ path: checksFolder + 'ice-fi-320.png' })
  await audit(extreme, 'Freezing rain times on Finnish phone')
  await extreme.emulateMedia({ media: 'print' })
  const paper = await extreme.pdf({ format: 'A4', printBackground: true })
  assert.equal(paper.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length, 1)
  await extreme.close()
  mark('Daylight panorama, missing ensembles, two-digit negative values, heavy snow and high wind')
  const stale = await open({ instant: time + DAY, offline: true })
  assert.equal(await stale.locator('main').getAttribute('data-weather'), 'stale')
  assert.match(await stale.locator('main>.notice').innerText(), /Saved forecast/)
  assert.equal(await stale.locator('main').getAttribute('data-warnings'), 'missing')
  assert.equal(await stale.locator('main').getAttribute('data-nowcast'), '0')
  assert.equal(await stale.locator('.window-risk, .paper-chance, .slot, .planning-limits').count(), 0)
  assert.doesNotMatch(await stale.locator('.paper-days').textContent(), /Suggested/)
  assert.match(await stale.locator('.planning').innerText(), /Refresh the forecast/)
  assert.doesNotMatch(
    await stale.locator('.forecast-grid').innerText(),
    /\b(Now|Today|Next \d+ h|Past 24 hours)\b/i,
  )
  await stale.locator('.ghost-warning').click()
  assert.match(await stale.locator('dialog').innerText(), /unavailable/)
  await stale.close()
  const none = await open({ initial: null, offline: true })
  assert.match(await none.locator('.blank').innerText(), /No forecast/)
  await none.getByRole('button', { name: 'Retry' }).click()
  await none.locator('main[data-weather="failed"]').waitFor()
  await none.close()
  const cold = await open({ initial: null })
  assert.equal(await cold.locator('main').getAttribute('data-sources'), '17')
  assert.equal(await cold.locator('main').getAttribute('data-checks'), '0')
  await cold.locator('.short-rain[data-guidance="local"]').waitFor()
  assert.match(await cold.locator('.short-rain').innerText(), /Next hour/)
  // The browser edition never receives warnings. A suggestion must say so.
  assert.equal(await cold.locator('main').getAttribute('data-warnings'), 'missing')
  assert.match(await cold.locator('.planning').innerText(), /has not been checked against them/)
  assert.match(await cold.locator('.paper-days').textContent(), /not been checked against warnings/)
  assert.equal(await cold.locator('.rate-chart > div').count(), 12)
  await cold.close()
  // The blended amount can conceal a wetter hour in some simulations.
  const showery = async (share) => {
    const initial = bundle()
    for (const g of initial.ensemble)
      for (const row of Object.values(g.rain)) row.fill(0).fill(6, 0, Math.ceil(share * row.length))
    const p = await open({ initial, offline: true })
    await p.locator('.day-list button').nth(3).click()
    await p.locator('.slot strong').waitFor()
    return p
  }
  const showers = await showery(0.2)
  assert.match(
    await showers.locator('.planning').innerText(),
    /2\d% of simulations show at least 2 mm of precipitation in one hour of this window. Each ensemble has equal weight/,
  )
  await showers.setViewportSize({ width: 320, height: 820 })
  await widthCheck(showers, 'Precipitation peak at 320 pixels')
  await audit(showers, 'Precipitation peak')
  await showers.locator('.planning').screenshot({ path: checksFolder + 'showers.png' })
  await showers.locator('.locale').click()
  await showers.getByRole('button', { name: 'Suomi' }).click()
  assert.match(await showers.locator('.window-peak').innerText(), /vähintään 2 mm sadetta/)
  assert.doesNotMatch(await showers.locator('.window-peak').innerText(), /rankkasade/i)
  await showers.locator('.planning-limits summary').click()
  await showers.locator('select[name="limit-rain"]').selectOption('0.1')
  await showers.locator('select[name="limit-gust"]').selectOption('8')
  await showers.locator('select[name="limit-wind"]').selectOption('4')
  assert.match(await showers.locator('.planning-limits summary').innerText(), /Sademäärä <0,1 mm/)
  await widthCheck(showers, 'Finnish precipitation peak at 320 pixels')
  await audit(showers, 'Rain and wind controls at 320 pixels')
  await showers.locator('.planning').screenshot({ path: checksFolder + 'limits-fi.png' })
  await showers.close()
  const settled = await showery(0)
  assert.equal(await settled.locator('.window-peak').count(), 0)
  await settled.close()
  mark('Share of simulations with a 2 mm hour in the suggested window and suppression when dry')
  mark('Offline cache, expired warnings, retry, and cold browser startup without native-only feeds')
  if (errors.length) failures.push('Uncaught errors ' + errors.join('; '))
  assert.deepEqual(failures, [])
} finally {
  await writeFile(
    checksFolder + 'interface.json',
    JSON.stringify({ checks, audits, failures, errors }, null, 2),
  )
  await browser.close()
}
