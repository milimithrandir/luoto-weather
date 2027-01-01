// Produce the same print view as the app from an explicit Helsinki snapshot.
// The timestamp in the document is always the snapshot's time.
import { readFile, mkdir } from 'node:fs/promises'
import { launch, url } from '../test/browser.mjs'
import { localDate, keyFor } from '../src/core/time.ts'
import { HELSINKI } from '../src/core/types.ts'
import assert from 'node:assert/strict'
import { bundle } from '../test/fixtures.mjs'

const test = process.argv.includes('--fixture')
const initial = test ? bundle() : JSON.parse(await readFile('.cache/' + keyFor(HELSINKI) + '.json', 'utf8'))
const prefix = 'artifacts/reports/' + (test ? 'Fixture' : 'Luoto') + '-Helsinki-' + localDate(initial.at)
const browser = await launch()
try {
  await mkdir('artifacts/reports', { recursive: true })
  for (const lang of ['en', 'fi']) {
    const page = await browser.newPage({
      viewport: { width: 1180, height: 840 },
      timezoneId: 'Europe/Helsinki',
    })
    const failures = []
    page.on('pageerror', (err) => failures.push(err.message))
    await page.route(/^https?:/, (route) => route.abort())
    await page.clock.setFixedTime(initial.at)
    await page.addInitScript(
      ({ data, lang }) => {
        localStorage.setItem('luoto:language', JSON.stringify(lang))
        Object.defineProperty(window, '__snapshot', { get: () => data, set: () => {} })
      },
      { data: initial, lang },
    )
    await page.goto(url)
    await page.locator('main[data-weather="ready"]').waitFor({ timeout: 15000 })
    const article = page.locator('.print-report')
    assert.ok(!(await article.isVisible()))
    await page.emulateMedia({ media: 'print' })
    await article.waitFor()
    await page.evaluate(() => document.fonts.ready)
    assert.equal(await page.locator('html').getAttribute('lang'), lang)
    assert.equal(await article.locator('.day-notes').count(), 5)
    assert.ok(!(await page.locator('main').isVisible()))
    const path = prefix + '-' + lang + '.pdf'
    const pdf = await page.pdf({
      path,
      format: 'A4',
      tagged: true,
      preferCSSPageSize: true,
      printBackground: true,
    })
    assert.equal(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length, 1)
    assert.deepEqual(failures, [])
    console.log(path, Math.round(pdf.length / 1024), 'KiB')
    await page.close()
  }
} finally {
  await browser.close()
}
