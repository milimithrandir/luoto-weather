// Separate station estimate for the experiment in docs/regional-plan.md.
// Explicit site, hour and issue time. No live observations or scores enter
// this calculation. Undefined means the caller must use the general forecast.
import type { Members, Model } from './types.ts'
import { clamp, isNum, mean, quantile } from './math.ts'
import { DAY, HOUR } from './time.ts'

export interface StationFit {
  included: boolean[]
  rows: number
  coef: number[] | null
}
export interface StationModel {
  models: string[]
  families: number[][]
  sites: Record<string, { id: number; name: string; lat: number; lon: number; fits: StationFit[] }>
}

function stationLead(model: StationModel, fit: StationFit, fields: (number | undefined)[], t: number) {
  const c = fit.coef
  if (!c || fit.rows < 2000 || c.length !== fields.length + 12 || fields.length !== fit.included.length)
    return
  const allowed = fields.map((v, i) => (fit.included[i] && isNum(v) && v >= -70 && v <= 55 ? v : undefined))
  if (allowed.filter(isNum).length < 4) return
  const families = model.families.map((group) => mean(group.map((j) => allowed[j]))).filter(isNum)
  if (families.length < 3) return
  const centre = quantile(families)!
  const delta = allowed.map((v) => (isNum(v) ? clamp(v - centre, -7, 7) : 0))
  const date = new Date(t)
  const day = (date.getUTCHours() * Math.PI) / 12
  const year = (Math.floor((t - Date.UTC(date.getUTCFullYear(), 0, 1)) / DAY) * 2 * Math.PI) / 365.25
  const d1 = Math.sin(day),
    d2 = Math.cos(day),
    y1 = Math.sin(year),
    y2 = Math.cos(year)
  const x = [
    ...delta,
    1,
    d1,
    d2,
    y1,
    y2,
    Math.sin(2 * day),
    Math.cos(2 * day),
    d1 * y1,
    d1 * y2,
    d2 * y1,
    d2 * y2,
    clamp((centre - 5) / 10, -3, 3),
  ]
  const offset = x.reduce((s, v, i) => s + v * c[i], 0)
  return isNum(offset) ? centre + clamp(offset, -4, 4) : undefined
}

export function stationTemperature(
  model: StationModel,
  site: string,
  members: Members,
  valid: number,
  issued: number,
) {
  const location = model.sites[site]
  if (!location || valid <= issued || valid % HOUR !== 0 || !Number.isFinite(issued)) return
  const lead = clamp((valid - issued) / DAY, 1, 5)
  const lo = Math.floor(lead),
    hi = Math.ceil(lead)
  const inputs = model.models.map((key) => members[key as Model]?.[valid]?.temp)
  const a = stationLead(model, location.fits[lo - 1], inputs, valid)
  if (!isNum(a) || lo === hi) return a
  const b = stationLead(model, location.fits[hi - 1], inputs, valid)
  if (!isNum(b)) return
  return a + (b - a) * (lead - lo)
}
