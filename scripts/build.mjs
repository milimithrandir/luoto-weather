import { build, transform } from 'esbuild'
import { readFile, writeFile } from 'node:fs/promises'
import { HELSINKI } from '../src/core/types.ts'
import { keyFor } from '../src/core/time.ts'
import { makeNotices } from './notices.mjs'
import { download } from './snapshot.mjs'

const notices = await makeNotices()
const read = (path) => readFile(path, 'utf8')
const home = '.cache/' + keyFor(HELSINKI) + '.json'
let initial
try {
  initial = JSON.parse(await read(home))
} catch {
  if (process.env.LUOTO_OFFLINE_BUILD === '1') initial = null
  else
    try {
      initial = await download()
    } catch {
      console.warn('Building without a weather snapshot. An internet connection will be needed at launch.')
    }
}
const bundle = await build({
  entryPoints: ['src/ui/main.tsx'],
  bundle: true,
  minify: true,
  write: false,
  platform: 'browser',
  format: 'iife',
  define: { 'process.env.NODE_ENV': '"production"' },
  target: ['es2022', 'safari17.5'],
  jsx: 'automatic',
  legalComments: 'inline',
  charset: 'utf8',
})
const code = bundle.outputFiles[0].text
const font = await readFile('node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2')
const license = await read('node_modules/@fontsource-variable/dm-sans/LICENSE')
const styles = (
  await Promise.all(
    ['style', 'details', 'evidence', 'responsive', 'print'].map((file) => read('src/ui/' + file + '.css')),
  )
).join('\n')
const css = (await transform(styles, { loader: 'css', minify: true, target: ['safari17.5', 'chrome120'] }))
  .code
const fav =
  '<svg viewBox="0 0 42 42" xmlns="http://www.w3.org/2000/svg"><rect width="42" height="42" rx="10" fill="white"/><path d="M7 18a14 14 0 0 1 28 0C24 22 17 13 7 18" fill="#ffb434"/><path d="M4 25q8-7 17-3t17-1M7 33q7-5 14-2t14 0" fill="none" stroke="#1468d9" stroke-width="4.85" stroke-linecap="round"/></svg>'
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light">
<meta name="theme-color" content="#ffffff">
<meta name="referrer" content="no-referrer">
<meta name="description" content="Your five-day weather report for Finland, with local observations, radar and model comparisons.">
<title>Luoto · Weather for Finland</title>
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(fav)}">
<style>/* ${license.replaceAll('*/', '* /')} */
@font-face{font-family:"DM Sans";font-weight:100 1000;font-style:normal;font-display:swap;src:url(data:font/woff2;base64,${font.toString('base64')}) format("woff2")}
${css}</style></head>
<body><div id="app"><noscript>Luoto needs JavaScript to display weather observations.</noscript></div>
<script id="third-party-notices" type="text/plain">${notices.replace(/<\/script/gi, '<\\/script')}</script>
<script id="snapshot" type="application/json">${JSON.stringify(initial ?? null).replaceAll('<', '\\u003c')}</script>
<script>window.__snapshot=JSON.parse(document.getElementById('snapshot').textContent);${code.replace(/<\/script/gi, '<\\/script')}</script>
</body></html>`
await writeFile('index.html', html)
console.log(`Wrote index.html (${(Buffer.byteLength(html) / 1024 / 1024).toFixed(2)} MiB)`)
