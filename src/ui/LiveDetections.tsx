import { useState } from 'react'
import { detectionSummary, liveThresholds, type Ledger } from '../core/score.ts'
import type { Lang } from '../core/types.ts'
import { DetectionTable } from './DetectionTable.tsx'
import { num } from './format.ts'

type Props = { lang: Lang; field: 'rain' | 'wind'; book: Ledger; leads: number[] }

export function LiveDetections({ lang, field, book, leads }: Props) {
  const fi = lang === 'fi'
  const rain = field === 'rain'
  const [cutoff, setCutoff] = useState(rain ? 0.1 : 6)
  const [chosen, setChosen] = useState(0)
  const lead = leads.includes(chosen) ? chosen : 0
  const summary = detectionSummary(book, field, cutoff, lead)
  const observed = summary.rows[0].hits + summary.rows[0].misses
  const title = rain
    ? fi
      ? 'Tunnin sademäärä'
      : 'Hourly precipitation'
    : fi
      ? 'Keskituuli tasatunnilla'
      : 'Wind at the hour'
  const label = (v: number) => '≥' + num(v, lang, v % 1 ? 1 : 0) + (rain ? ' mm' : ' m/s')
  return (
    <section className="live-detections">
      <h3>{fi ? 'Osumat ja virheet' : 'Hits, misses and false alarms'}</h3>
      <div className="horizon-controls">
        <label>
          {title}
          <select name="liveThreshold" value={cutoff} onChange={(e) => setCutoff(+e.target.value)}>
            {liveThresholds[field].map((v) => (
              <option key={v} value={v}>
                {label(v)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {fi ? 'Ennusteaika' : 'Lead time'}
          <select name="liveLead" value={lead} onChange={(e) => setChosen(+e.target.value)}>
            <option value="0">{fi ? 'Kaikki' : 'All leads'}</option>
            {leads.map((h) => (
              <option value={h} key={h}>
                {h} {fi ? 't' : 'h'}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div aria-live="polite">
        {summary.n > 0 && (
          <>
            <p className="hint">
              {fi
                ? `Raja täyttyi ${observed}/${summary.n} tapauksessa. Eri mittauksia oli ${summary.distinct}.`
                : `Observed ${label(cutoff)} in ${observed} of ${summary.n} cases. Distinct station readings · ${summary.distinct}.`}
            </p>
            <DetectionTable lang={lang} names={['Luoto', 'FMI', 'MET']} rows={summary.rows} />
            <p className="hint">
              {fi ? 'Asema' : 'Station'} · FMI {summary.stations.join(', ')}.{' '}
              {fi
                ? 'Väärä hälytys tarkoittaa ennustettua rajan täyttymistä, joka jäi toteutumatta. Kyse ei ole säävaroituksista.'
                : 'A false alarm means the forecast reached the threshold but the reading fell short. These counts are separate from official warnings.'}
            </p>
          </>
        )}
        {summary.skipped > 0 && (
          <p className="hint">
            {fi
              ? `Pyöristyksen vuoksi pois rajattuja vertailuja · ${summary.skipped}. Keskivirhe sisältää myös ne.`
              : `Rounded comparisons omitted here · ${summary.skipped}. Average errors include them.`}
          </p>
        )}
      </div>
    </section>
  )
}
