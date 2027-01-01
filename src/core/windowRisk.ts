// Probabilities for complete three-hour periods. A separate release test
// determines which estimates, if any, may appear in the report.
import { HELSINKI, MODEL_INFO, type Members, type Model, type Place } from './types.ts'
import { DAY, HOUR } from './time.ts'
import { clamp, isNum, mean } from './math.ts'

export const windowEvents = ['wet', 'one', 'breeze'] as const
export type WindowEvent = (typeof windowEvents)[number]
type Row = { names: string[]; model: number[]; basic: number[]; frequency: number }
type Estimates = { model: number; basic: number; vote: number; frequency: number; products: number }
export type WindowWeights = { anchors: Record<WindowEvent, Row>[] }

export function windowEvent(event: WindowEvent, value: number) {
  return event === 'breeze' ? value >= 6 : value >= (event === 'wet' ? 0.1 : 1) - 1e-8
}

function windowAt(event: WindowEvent, row: Row, members: Members, start: number): Estimates | undefined {
  const variable = event === 'breeze' ? 'wind' : 'rain'
  const providers = new Map<string, number[]>()
  const votes: number[] = []
  for (const name of row.names) {
    const key = name as Model,
      table = members[key]
    if (!table) continue
    const values = [0, 1, 2].map((n) => table[start + n * HOUR]?.[variable])
    if (!values.every(isNum) || values.some((v) => v < 0 || v > (variable === 'rain' ? 300 : 100))) continue
    const amount = variable === 'rain' ? values[0] + values[1] + values[2] : Math.max(...values)
    const provider = MODEL_INFO[key][2]
    const sub = providers.get(provider) ?? []
    sub.push(amount)
    providers.set(provider, sub)
    votes.push(Number(windowEvent(event, amount)))
  }
  if (providers.size < 3 || votes.length < 4) return
  const groups = [...providers.values()]
  const vote = mean(groups.map((items) => mean(items.map((v) => Number(windowEvent(event, v))))))!
  const center = mean(groups.map((items) => mean(items.map((v) => Math.min(v, 30)))))!
  const stamp = new Date(start)
  const annual = (2 * Math.PI * Math.floor((start - Date.UTC(stamp.getUTCFullYear(), 0, 1)) / DAY)) / 365.25
  const daily = (2 * Math.PI * stamp.getUTCHours()) / 24
  const x = [
    1,
    variable === 'rain' ? Math.log1p(center * 5) : (center - 5) / 3,
    vote,
    Math.sin(annual),
    Math.cos(annual),
    Math.sin(daily),
    Math.cos(daily),
  ]
  const probability = (w: number[]) => 1 / (1 + Math.exp(-w.reduce((s, n, i) => s + n * x[i], 0)))
  return {
    model: probability(row.model),
    basic: probability(row.basic),
    vote,
    products: mean(votes)!,
    frequency: row.frequency,
  }
}

export function windowEstimates(
  fit: WindowWeights,
  place: Place,
  members: Members,
  issued: number,
  start: number,
): Partial<Record<WindowEvent, Estimates>> {
  const results: Partial<Record<WindowEvent, Estimates>> = {}
  if (
    place.lat !== HELSINKI.lat ||
    place.lon !== HELSINKI.lon ||
    start % HOUR !== 0 ||
    start <= issued ||
    start + 2 * HOUR > Math.floor(issued / HOUR) * HOUR + 120 * HOUR
  )
    return results
  const d = clamp((start + 1.5 * HOUR - issued) / DAY, 1, 5) - 1,
    lo = Math.floor(d),
    hi = Math.ceil(d)
  for (const event of windowEvents) {
    const a = windowAt(event, fit.anchors[lo][event], members, start)
    if (!a) continue
    const b = lo === hi ? a : windowAt(event, fit.anchors[hi][event], members, start)
    if (!b) continue
    for (const key of Object.keys(a) as (keyof Estimates)[]) {
      a[key] += (d - lo) * (b[key] - a[key])
    }
    results[event] = a
  }
  if (results.wet && results.one) {
    for (const k of ['model', 'basic'] as const) results.one[k] = Math.min(results.one[k], results.wet[k])
  }
  return results
}
