// Read contrast at actual letter positions. Automated accessibility audits
// skip text on gradients and image backgrounds. Use test-only black and
// white text masks and a third pass without glyphs to locate the backdrop.
import assert from 'node:assert/strict'
import sharp from 'sharp'
import { launch, url } from './browser.mjs'
import { bundle, fixtureTime } from './fixtures.mjs'
import { landscape } from '../src/ui/landscape.ts'

const browser = await launch()
const widths = process.argv.includes('--wide')
  ? [320, 374, 390, 470, 600, 670, 671, 735, 820, 941, 1050, 1111, 1280, 1440]
  : [320, 390, 670, 820, 1111, 1440]
const modes = [
  ['day', 'snowfall'],
  ['dusk', 'clear'],
  ['night', 'overcast'],
]
const worst = new Map()
const values = Array.from({ length: 256 }, (_, i) =>
  i / 255 <= 0.04045 ? i / 255 / 12.92 : ((i / 255 + 0.055) / 1.055) ** 2.4,
)
const luminance = (rgb, p = 0) =>
  0.2126 * values[rgb[p]] + 0.7152 * values[rgb[p + 1]] + 0.0722 * values[rgb[p + 2]]
const selectors = [
  'h1',
  '.local-date',
  '.temperature > [aria-hidden]',
  '.sky > strong',
  '.sky > span',
  '.headline',
  '.hero-detail dt',
  '.hero-detail dd',
  '.observation span',
  '.refresh span:first-child',
  '.ghost-warning',
  '.warning-btn',
]
const failures = new Map()
try {
  const page = await browser.newPage({
    viewport: { width: 1440, height: 950 },
    deviceScaleFactor: 1,
    reducedMotion: 'reduce',
  })
  await page.clock.setFixedTime(fixtureTime)
  await page.route(/^https?:/, (route) => route.abort())
  await page.addInitScript(
    (snapshot) => Object.defineProperty(window, '__snapshot', { get: () => snapshot, set: () => {} }),
    bundle(),
  )
  await page.goto(url)
  await page.locator('main:not([data-weather="loading"])').waitFor()
  await page.evaluate(() => document.fonts.ready)
  await page.addStyleTag({
    content:
      '.hero *{text-shadow:none!important;-webkit-text-fill-color:var(--mask)!important;transition:none!important}',
  })
  const hero = page.locator('.hero')
  await hero.evaluate((el) => {
    // Exercise a wide temperature, a wrapping condition and two lines of
    // plain-English advice. No synthetic data are saved in the weather app.
    el.querySelector('.temperature > [aria-hidden]').textContent = '−28°'
    el.querySelector('.sky > strong').textContent = 'Heavy snow'
    el.querySelector('.sky > span').textContent = 'Feels like −46°'
    el.querySelector('.headline').textContent =
      'Gusts could reach 18 m/s in the afternoon. Snow looks heaviest around 13:00.'
  })
  const capture = async (mask) => {
    await hero.evaluate((el, v) => el.style.setProperty('--mask', v), mask)
    return sharp(await hero.screenshot({ animations: 'disabled' }))
      .removeAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
  }
  for (const [light, condition] of modes) {
    await hero.evaluate(
      async (el, { light, src }) => {
        el.className = 'hero light-' + light
        const img = el.querySelector('img')
        img.src = src
        await img.decode()
      },
      {
        light,
        src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(landscape(light, condition, true)),
      },
    )
    for (const width of widths) {
      await page.setViewportSize({ width, height: 950 })
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      )
      const bounds = await hero.evaluate((el, selectors) => {
        const root = el.getBoundingClientRect()
        return selectors
          .flatMap((s) =>
            Array.from(el.querySelectorAll(s), (node) => {
              const r = node.getBoundingClientRect(),
                style = getComputedStyle(node)
              const max =
                parseFloat(style.fontSize) >= 24 ||
                (+style.fontWeight >= 700 && parseFloat(style.fontSize) >= 18.67)
              return {
                s,
                target: max ? 3 : 4.5,
                fg: style.color.match(/\d+/g).slice(0, 3).map(Number),
                x: r.left - Math.floor(root.left),
                y: r.top - Math.floor(root.top),
                w: r.width,
                h: r.height,
              }
            }),
          )
          .filter((r) => r.w * r.h > 0)
      }, selectors)
      const black = await capture('black'),
        white = await capture('white'),
        empty = await capture('transparent')
      assert.deepEqual(empty.info, white.info)
      assert.deepEqual(white.info, black.info)
      const size = empty.info
      for (const box of bounds) {
        const fg = luminance(box.fg)
        let low = Infinity,
          n = 0
        for (let y = Math.max(0, Math.floor(box.y)); y < Math.min(box.y + box.h, size.height); y++)
          for (let x = Math.max(0, Math.floor(box.x)); x < Math.min(box.x + box.w, size.width); x++) {
            const p = (x + size.width * y) * size.channels
            if (white.data[p] - black.data[p] < 160) continue
            const bg = luminance(empty.data, p)
            const contrast = (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05)
            low = Math.min(low, contrast)
            n++
          }
        assert.ok(n > 0, box.s + ' has no testable text')
        const key = box.s + '/' + box.target
        if (low < (worst.get(key)?.ratio ?? Infinity)) worst.set(key, { ratio: low, light, width })
        if (low < box.target) {
          console.warn(light, width, box.s, low.toFixed(2))
          failures.set(key, (failures.get(key) ?? 0) + 1)
        }
      }
    }
  }
  for (const [key, r] of worst)
    console.log(key, r.ratio.toFixed(2), r.width, r.light, failures.get(key) ?? 0, 'failures')
  assert.equal(failures.size, 0, 'Low text contrast on the panorama')
  console.log(widths.length * modes.length, 'sky and viewport combinations passed')
} finally {
  await browser.close()
}
