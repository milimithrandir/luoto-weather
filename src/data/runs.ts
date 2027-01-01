import type { Bundle, Model, RunInfo } from '../core/types.ts'
import { HOUR, MIN } from '../core/time.ts'
import { isNum } from '../core/math.ts'

// Metadata follow the individual model grids. For "seamless" products the
// primary Finnish grid is checked, not every fallback grid at the edges.
export const domains: Record<Model | 'ensIFS' | 'ensIcon' | 'ensGfs' | 'ensCanada' | 'ensUK', string> = {
  ifs: 'ecmwf_ifs',
  aifs: 'ecmwf_aifs025_single',
  icon: 'dwd_icon_eu_native',
  gfs: 'ncep_gfs013',
  ukmo: 'ukmo_global_deterministic_10km',
  gem: 'cmc_gem_gdps_15km',
  jma: 'jma_gsm',
  arpege: 'meteofrance_arpege_europe',
  nordic: 'metno_nordic_pp',
  dmi: 'dmi_harmonie_arome_europe',
  knmi: 'knmi_harmonie_arome_europe',
  aigfs: 'ncep_aigfs025',
  aicon: 'dwd_aicon_global_native',
  ifsmean: 'ecmwf_ifs_europe_ensemble_mean',
  aifsmean: 'ecmwf_aifs_europe_ensemble_mean',
  ensIFS: 'ecmwf_ifs025_ensemble',
  ensIcon: 'dwd_icon_eu_eps_native',
  ensGfs: 'ncep_gefs025',
  ensCanada: 'cmc_gem_geps',
  ensUK: 'ukmo_global_ensemble_20km',
}
export type DomainKey = keyof typeof domains
export const metaLink = (k: DomainKey) =>
  'https://api.open-meteo.com/data/' + domains[k] + '/static/meta.json'
export function inspectMeta(meta: any, at: number): RunInfo {
  const init = meta?.last_run_initialisation_time * 1000
  const available = meta?.last_run_availability_time * 1000
  const interval = meta?.update_interval_seconds * 1000
  if (
    ![init, available, interval].every(isNum) ||
    interval <= 0 ||
    init > at + 5 * MIN ||
    init < 1.5e12 ||
    available > at + 10 * MIN
  )
    return { checked: at }
  const stale =
    at - init > Math.max(9 * HOUR, Math.min(42 * HOUR, interval * 3 + 4 * HOUR)) ||
    at - available > Math.max(7 * HOUR, interval * 2.7)
  return { init, available, checked: at, stale }
}
const memory: NonNullable<Bundle['runs']> = {}
export async function inspectRuns(
  at: number,
  old?: Bundle['runs'],
  abort?: AbortSignal,
): Promise<NonNullable<Bundle['runs']>> {
  const result: NonNullable<Bundle['runs']> = {}
  const queue = Object.keys(domains) as DomainKey[]
  // Use one short, shared time budget for metadata. If metadata are unavailable
  // a product stays labelled unverified, never marked fresh by the client.
  const budget = AbortSignal.timeout(4200)
  const signal = abort ? AbortSignal.any([budget, abort]) : budget
  async function worker() {
    while (queue.length) {
      const k = queue.shift()!
      const last = memory[k] ?? old?.[k]
      if (last && at >= last.checked && at - last.checked < (last.init ? 45 : 10) * MIN) {
        result[k] = last
        continue
      }
      try {
        const r = await fetch(metaLink(k), { signal, credentials: 'omit' })
        if (!r.ok) throw Error('Missing metadata')
        result[k] = memory[k] = inspectMeta(await r.json(), at)
      } catch {
        result[k] = last?.stale ? last : { checked: at }
      }
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()])
  return result
}
export function filterStale(b: Bundle) {
  for (const key of Object.keys(b.members) as Model[]) if (b.runs?.[key]?.stale) delete b.members[key]
  if (b.ensemble) {
    // The global and European IFS products contain the same ensemble family.
    // Prefer a usable European response if a provider returns both grids.
    const europe = !b.runs?.ifsmean?.stale && b.ensemble.some((g) => g.name === 'ecmwf_ifs_europe_ensemble')
    b.ensemble = b.ensemble.filter((g) => {
      if (g.name === domains.ensIFS) return !europe && !b.runs?.ensIFS?.stale
      const ref = g.name.includes('icon')
        ? 'ensIcon'
        : g.name.includes('gefs')
          ? 'ensGfs'
          : g.name.includes('aifs')
            ? 'aifsmean'
            : g.name.includes('ukmo')
              ? 'ensUK'
              : g.name.includes('gem')
                ? 'ensCanada'
                : 'ifsmean'
      return !b.runs?.[ref]?.stale
    })
  }
}
