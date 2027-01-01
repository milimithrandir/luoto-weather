export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))
export const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
export const clean = (v: unknown, lo = -Infinity, hi = Infinity) =>
  isNum(v) && v >= lo && v <= hi ? v : undefined
export const mean = (values: (number | undefined)[]) => {
  const xs = values.filter(isNum)
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined
}
export function quantile(values: (number | undefined)[], q = 0.5) {
  const v = values.filter(isNum).sort((a, b) => a - b)
  if (!v.length) return undefined
  const x = clamp(q, 0, 1) * (v.length - 1),
    k = Math.floor(x)
  return v[k] + (v[Math.ceil(x)] - v[k]) * (x - k)
}
export function weighted(pairs: [number | undefined, number][]) {
  let total = 0,
    value = 0
  for (const [x, w] of pairs)
    if (isNum(x) && w > 0) {
      value += x * w
      total += w
    }
  return total > 0 ? value / total : undefined
}
export const vector = (pairs: [number | undefined, number][]) => {
  let x = 0,
    y = 0
  for (const [d, w] of pairs)
    if (isNum(d) && w > 0) {
      x += Math.cos((d * Math.PI) / 180) * w
      y += Math.sin((d * Math.PI) / 180) * w
    }
  return Math.hypot(x, y) < 1e-6 ? undefined : ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360
}
export function bearing(d: number | undefined) {
  return isNum(d) ? ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round((d + 360) / 45) % 8] : ''
}
export function feels(temp: number, wind?: number, rh?: number) {
  if (!isNum(wind)) return undefined
  const v = wind * 3.6
  if (temp <= 10 && v >= 4.8)
    return Math.min(temp, 13.12 + 0.6215 * temp - 11.37 * v ** 0.16 + 0.3965 * temp * v ** 0.16)
  if (temp > 10 && isNum(rh)) {
    const humid = ((0.33 * rh) / 100) * 6.105 * Math.exp((17.27 * temp) / (237.7 + temp)) - 0.7 * wind - 4
    return temp + humid * clamp((temp - 10) / 8, 0, 1)
  }
  return temp
}
export function last<T>(a: T[]) {
  return a[a.length - 1]
}
