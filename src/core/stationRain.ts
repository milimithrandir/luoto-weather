// Hourly probabilities for the accumulation beginning at t and ending at
// t + one hour. All time-dependent features use the end of the accumulation.
import { clamp, isNum, mean, quantile } from './math.ts'
import { DAY, HOUR } from './time.ts'
import type { Members, Model } from './types.ts'

export interface RainRiskModel {
  models: string[]
  families: number[][]
  sites: Record<
    string,
    { id: number; lat: number; lon: number; name: string; base: number[]; masks: boolean[][] }
  >
  keys: string[]
  leads: { day: number; full: number[][]; simple: number[][] }[]
}
export const riskMethods = ['full', 'simple', 'family', 'all', 'base'] as const
export type RiskMethod = (typeof riskMethods)[number]
export type ProbabilityPair = [number, number]
export type RiskValues = Record<RiskMethod, ProbabilityPair>
const levels = [0.1, 1]
const votes = [0.1, 0.5, 1, 2]
const transform = (n: number) => Math.log1p(5 * Math.min(15, n))

function probability(x: number[], b: number[]) {
  if (b.length !== x.length) throw Error('Mismatched hourly probability coefficients')
  const s = b.reduce((z, c, i) => z + c * x[i], 0)
  return 1 / (1 + Math.exp(-s))
}

function score(
  model: RainRiskModel,
  site: string,
  end: number,
  amounts: (number | undefined)[],
  day: number,
) {
  const valid = model.sites[site].masks[day - 1]
  const predictors = amounts.map((v, i) => (valid[i] && isNum(v) && v >= 0 && v <= 300 ? v : undefined))
  const present = predictors.filter(isNum)
  if (present.length < 4) return
  const byFamily = (fn: (v: number) => number) =>
    model.families
      .map((group) =>
        mean(
          group
            .map((i) => predictors[i])
            .filter(isNum)
            .map(fn),
        ),
      )
      .filter(isNum)
  const family = byFamily((v) => v)
  if (family.length < 3) return
  const shares = votes.map((t) => mean(byFamily((v) => Number(v >= t)))!)
  const stamp = new Date(end)
  const year = Math.floor((end - Date.UTC(stamp.getUTCFullYear(), 0, 1)) / DAY) * ((2 * Math.PI) / 365.25)
  const hour = stamp.getUTCHours() * ((2 * Math.PI) / 24)
  const common = [
    1,
    ...model.keys.map((k) => Number(site === k)),
    Math.sin(year),
    Math.cos(year),
    transform(mean(family)!),
  ]
  const x = [
    ...common,
    transform(quantile(family)!),
    transform(Math.max(...family)),
    ...shares,
    Math.sin(hour),
    Math.cos(hour),
    ...predictors.map((v) => Number(isNum(v))),
    ...predictors.map((v) => transform(v ?? 0)),
  ]
  const spec = model.leads[day - 1]
  const out: RiskValues = { full: [0, 0], simple: [0, 0], family: [0, 0], all: [0, 0], base: [0, 0] }
  for (const [j, t] of levels.entries()) {
    const share = shares[votes.indexOf(t)]
    out.family[j] = share
    out.all[j] = present.filter((v) => v >= t).length / present.length
    out.base[j] = model.sites[site].base[j]
    out.simple[j] = probability([...common, share], spec.simple[j])
    out.full[j] = probability(x, spec.full[j])
  }
  return out
}

export function estimateRainRisk(
  model: RainRiskModel,
  site: string,
  amounts: (number | undefined)[],
  start: number,
  issued: number,
) {
  if (
    !model.keys.includes(site) ||
    amounts.length !== model.models.length ||
    !Number.isFinite(issued) ||
    start < issued ||
    start % HOUR !== 0
  )
    return
  const end = start + HOUR
  const lead = clamp((end - issued) / DAY, 1, 5)
  const lower = Math.floor(lead),
    upper = Math.ceil(lead)
  const near = score(model, site, end, amounts, lower)
  const far = lower === upper ? near : score(model, site, end, amounts, upper)
  if (!near || !far) return
  const result = {} as RiskValues
  const capped: RiskMethod[] = []
  for (const k of riskMethods) {
    const between = (i: number) => near[k][i] + (lead - lower) * (far[k][i] - near[k][i])
    const wet = between(0),
      heavier = between(1)
    if (!isNum(wet) || !isNum(heavier)) return
    if (heavier > wet) capped.push(k)
    result[k] = [wet, Math.min(wet, heavier)]
  }
  return { result, capped }
}

export function stationRain(
  model: RainRiskModel,
  site: string,
  members: Members,
  start: number,
  issued: number,
) {
  const amounts = model.models.map((k) => members[k as Model]?.[start]?.rain)
  return estimateRainRisk(model, site, amounts, start, issued)
}
