import { useState, useEffect } from 'react'
import { MIN } from '../core/time.ts'
import type { Report } from '../core/types.ts'
import { project } from '../data/motion.ts'
import { interval, listScans, readScan } from '../data/radar.ts'

type Guidance = NonNullable<ReturnType<typeof project>>
export function useRadarGuidance({ at, stale, place }: Report) {
  const [result, setResult] = useState<Guidance>()
  const tick = Math.floor(at / interval)
  useEffect(() => {
    if (stale) return
    let cancelled = false
    async function estimate() {
      // Reuse the radar panel's list and frame cache. Only one earlier
      // scan is needed and the two images must be exactly 15 minutes apart.
      const scans = await listScans(at)
      const newest = scans.at(-1)
      if (!newest || at - newest.time > 12 * MIN) return
      const previous = scans.find((s) => s.time === newest.time - 15 * MIN)
      if (!previous || cancelled) return
      const [current, older] = await Promise.all([readScan(newest), readScan(previous)])
      if (!cancelled) return project(older, current, place)
    }
    void estimate()
      .then((value) => {
        if (!cancelled) setResult(value)
      })
      .catch(() => {
        if (!cancelled) setResult(undefined)
      })
    return () => {
      cancelled = true
    }
  }, [place, stale, tick])
  if (
    stale ||
    !result ||
    result.time > at ||
    at - result.time > 12 * MIN ||
    (result.points.at(-1)?.time ?? 0) - at < 25 * MIN
  )
    return
  return result
}
