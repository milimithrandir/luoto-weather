import type { Bundle, EnsembleGroup, Model, Source } from './types.ts'
import { MODEL_INFO, models, sourceNames } from './types.ts'
import { HOUR } from './time.ts'
import { isNum, quantile } from './math.ts'
import { ensembleNames } from './scenarios.ts'

export function rainLabels(excluded: string[]) {
  return excluded.map((k) => sourceNames[k as Source] ?? ensembleNames[k] ?? k).join(', ')
}

function dryPeers(b: Bundle, from: number, exclude?: Model) {
  const families = new Set<string>()
  for (const id of [...models, 'met', 'fmi', 'meps'] as const) {
    if (id === exclude) continue
    const table = b.members[id]
    if (!table) continue
    let amount = 0,
      complete = true
    // Allow two hours of phase error either side of the common window.
    for (let i = -2; i < 8; i++) {
      const v = table[from + i * HOUR]?.rain
      if (isNum(v)) amount += v
      else if (i >= 0 && i < 6) complete = false
    }
    // Even an incomplete series can corroborate an extreme event.
    if (amount > 10) return false
    if (complete && id !== 'met' && id !== 'fmi' && id !== 'meps') {
      const centre = MODEL_INFO[id][2]
      if (!exclude || centre !== MODEL_INFO[exclude][2]) families.add(centre)
    }
  }
  return families.size >= 4
}

// A historical product intermittently reported several hundred millimetres
// every hour. Reject only sustained scale errors contradicted by several
// other centres. Neither a single cloudburst nor a single extreme ensemble
// member is grounds for suppressing a field. National forecasts stay intact.
export function rainOutliers(b: Bundle, first: number) {
  const excluded: string[] = []
  function suspect(get: (t: number) => number | undefined, id?: Model) {
    let count = 0,
      total = 0
    const window: (number | undefined)[] = []
    for (let i = 0; i <= 120; i++) {
      const time = first + i * HOUR
      const value = get(time)
      window.push(value)
      const removed = i >= 6 ? window[i - 6] : undefined
      total += (value ?? 0) - (removed ?? 0)
      count += Number((value ?? 0) >= 25) - Number((removed ?? 0) >= 25)
      if (i >= 5 && total >= 200 && count >= 4 && dryPeers(b, time - 5 * HOUR, id)) return true
    }
    return false
  }
  for (const key of models) {
    const table = b.members[key]
    if (table && suspect((t) => table[t]?.rain, key)) excluded.push(key)
  }
  for (const g of b.ensemble ?? []) {
    if (!Object.values(g.rain).some((row) => row.some((x) => isNum(x) && x >= 25))) continue
    const related = g.name.includes('aifs') ? 'aifsmean' : g.name.includes('ifs') ? 'ifsmean' : undefined
    if (
      suspect((t) => {
        const members = g.rain[t]?.filter(isNum) ?? []
        if (members.length >= Math.max(3, 0.6 * g.count)) return quantile(members)
      }, related)
    )
      excluded.push(g.name)
  }
  return excluded
}
export function screenedGroups(groups: EnsembleGroup[] | undefined, excluded: string[]) {
  return excluded.length ? groups?.map((g) => (excluded.includes(g.name) ? { ...g, rain: {} } : g)) : groups
}
export function screenedBundle(b: Bundle, excluded: string[]): Bundle {
  if (!excluded.length) return b
  const members = { ...b.members }
  for (const key of models) {
    const table = members[key]
    if (!table || !excluded.includes(key)) continue
    members[key] = Object.fromEntries(
      Object.entries(table).map(([time, row]) => [time, { ...row, rain: undefined, pop: undefined }]),
    )
  }
  return { ...b, members, ensemble: screenedGroups(b.ensemble, excluded) }
}
