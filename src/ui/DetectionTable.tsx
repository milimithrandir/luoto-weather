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

export type Counts = { hits: number; misses: number; false_alarms: number }

export function asDetections({ hits, misses, false_alarms }: Counts): Detections {
  return { hits, misses, falseAlarms: false_alarms }
}

export function EventComparison({ lang, names, rows }: { lang: Lang; names: string[]; rows: Counts[] }) {
  const fi = lang === 'fi'
  const details = rows.map(asDetections)
  const pct = (v: number | undefined) =>
    v === undefined
      ? '–'
      : (100 * v).toLocaleString(fi ? 'fi-FI' : 'en-US', { maximumFractionDigits: 1 }) + '%'
  const a = details[0]
  const seen = a.hits + a.misses
  const total = seen.toLocaleString(fi ? 'fi-FI' : 'en-US')
  return (
    <>
      <p className="hint">
        {fi
          ? `Raja täyttyi ${total} ennustetapauksessa. `
          : `The threshold was met in ${total} forecast cases. `}
        {seen > 0 &&
          names.map((name, i) => (
            <span key={name}>
              {fi
                ? `${name} ennusti niistä ${pct(details[i].hits / seen)}. `
                : `${name} caught ${pct(details[i].hits / seen)}. `}
            </span>
          ))}
      </p>
      <DetectionTable lang={lang} names={names} rows={details} />
      <p className="hint">
        {fi
          ? 'Osumat jaettuna kaikkien osumien, havaitsematta jääneiden tapausten ja väärien hälytysten summalla (CSI).'
          : 'The hit score (CSI) divides hits by the sum of hits, misses and false alarms.'}{' '}
        {names.map((name, i) => (
          <span key={name}>
            {name} {pct(success(details[i]))}
            {i === names.length - 1 ? '.' : ' · '}
          </span>
        ))}
      </p>
    </>
  )
}
