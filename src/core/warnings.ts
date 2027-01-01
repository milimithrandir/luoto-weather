import type { Warning } from './types.ts'

const levels = ['Minor', 'Moderate', 'Severe', 'Extreme']

// Where there is no room for every warning, a yellow one that starts first
// must not hide an orange or red one. Equal levels stay in order of time.
export const bySeverity = (warnings: Warning[]) =>
  [...warnings].sort((a, b) => levels.indexOf(b.severity) - levels.indexOf(a.severity) || a.start - b.start)
