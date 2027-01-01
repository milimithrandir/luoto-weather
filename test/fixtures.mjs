import { readFileSync as read } from 'node:fs'
import { gunzipSync } from 'node:zlib'
export const bytes = (name) => read(new URL('./data/' + name, import.meta.url))
export const raw = (key) => gunzipSync(bytes(key + '.gz')).toString('utf8')
export const bundle = () => JSON.parse(raw('helsinki.json'))
export const fixtureTime = Date.parse('2026-12-31T15:32:02.787Z')
export const scans = () => ({
  time: Date.parse('2026-12-31T15:05:00Z'),
  key: '2026/12/31/finradfast/202612311505_polar_rate_finradfast_qc.tif',
})
