import type { Day, Lang } from './types.ts'
import { bestWindow, type WindowOptions } from './forecast.ts'

// Ranking the least wet period still yields a winner when every hour is
// heavy snow. Apply eligibility first, keeping the time gaps intact.
export function outdoorWindow(day: Day, at: number, options: WindowOptions) {
  const hours = day.hours.filter((h) => h.condition !== 'heavy' && h.condition !== 'snowfall')
  const filtered = { ...day, hours }
  const slot = bestWindow(filtered, at, options)
  if (slot) return { slot }
  if (options.warnings?.length && bestWindow(filtered, at, { ...options, warnings: undefined }))
    return { reason: 'warning' as const }
  if (hours.length !== day.hours.length && bestWindow(day, at, options))
    return { reason: 'precipitation' as const }
  if (options.daylightOnly && bestWindow(filtered, at, { ...options, daylightOnly: false }))
    return { reason: 'dark' as const }
  return { reason: 'empty' as const }
}

export function noWindow(reason: ReturnType<typeof outdoorWindow>['reason'], lang: Lang) {
  const fi = lang === 'fi'
  switch (reason) {
    case 'warning':
      return fi
        ? 'Kaikille sopiville jaksoille on annettu varoitus.'
        : 'An FMI warning covers every matching period.'
    case 'precipitation':
      return fi
        ? 'Kaikille muuten sopiville jaksoille ennustetaan runsasta vesi- tai lumisadetta.'
        : 'Every otherwise suitable period includes heavy rain or snow.'
    case 'dark':
      return fi
        ? 'Valoisaan aikaan ei löydy sopivaa jaksoa.'
        : 'No matching period fits entirely in daylight.'
    default:
      return fi
        ? 'Sopivaa jaksoa ei löytynyt. Kokeile toista ajankohtaa.'
        : 'No matching period. Try a different length or day.'
  }
}
