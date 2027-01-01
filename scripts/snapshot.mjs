import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { collect, request } from '../src/data/load.ts'
import { HELSINKI } from '../src/core/types.ts'
import { keyFor } from '../src/core/time.ts'
export async function download(place = HELSINKI) {
  const at = Date.now()
  await mkdir('.cache', { recursive: true })
  const file = '.cache/' + keyFor(place) + '.json'
  let cache
  try {
    cache = JSON.parse(await readFile(file, 'utf8'))
  } catch {}
  const bundle = await collect(place, at, cache, async (key, url, p, signal) => {
    const payload = await request(key, url, p, signal)
    await writeFile('.cache/' + keyFor(p) + '-' + key, payload.body)
    return payload
  })
  const orders = Object.entries(bundle.feeds).map(([key, v]) => [
    key,
    v.error ?? (v.cached ? 'cached' : 'ok'),
    v.issued ? new Date(v.issued).toISOString() : '',
  ])
  console.table(orders)
  const n = Object.keys(bundle.members).length
  console.log(
    place.name,
    n,
    'sources,',
    bundle.observations.length,
    'observations,',
    bundle.ensemble?.map((x) => x.count),
    'ensemble members,',
    bundle.warnings?.length,
    'warnings',
  )
  if (!n) throw Error('No forecasts returned, keeping the previous snapshot')
  await writeFile(file, JSON.stringify(bundle))
  return bundle
}
if (import.meta.main) await download()
