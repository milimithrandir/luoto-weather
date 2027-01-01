import type { Lang } from '../core/types.ts'

export type Detections = { hits: number; misses: number; falseAlarms: number }

export function success(c: Detections) {
  const events = c.hits + c.misses + c.falseAlarms
  return events ? c.hits / events : undefined
}

export function DetectionTable({ lang, names, rows }: { lang: Lang; names: string[]; rows: Detections[] }) {
  const fi = lang === 'fi'
  const fmt = (v: number) => v.toLocaleString(fi ? 'fi-FI' : 'en-US')
  return (
    <table className="numbers calls">
      <thead>
        <tr>
          <th scope="col">{fi ? 'Tulos' : 'Outcome'}</th>
          {names.map((name) => (
            <th key={name} scope="col">
              {name}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {(['hits', 'misses', 'falseAlarms'] as const).map((field, i) => (
          <tr key={field}>
            <th scope="row">
              {
                (fi ? ['Osumat', 'Ei ennustettu', 'Väärät hälytykset'] : ['Hits', 'Misses', 'False alarms'])[
                  i
                ]
              }
            </th>
            {rows.map((entry, j) => (
              <td key={names[j]}>{fmt(entry[field])}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}
