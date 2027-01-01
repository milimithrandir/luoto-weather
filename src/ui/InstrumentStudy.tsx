import { useState } from 'react'
import { dayMonth, clock } from '../core/time.ts'
import type { Lang } from '../core/types.ts'
import { num } from './format.ts'
import { External } from './Shell.tsx'

const systems = ['station', 'general', 'luoto', 'fmi', 'met'] as const
const repo = 'https://github.com/milimithrandir/luoto-weather'
type Score = Record<(typeof systems)[number], number | null>
type Result = {
  possible: number
  n: number
  pending: number
  missingForecast: number
  missingReading: number
  fallback: number
  mae: Score
  bias: Score
}
type Span = {
  start: string
  end: string
  pooled: Result
  sites: Record<string, Result & { name: string; id: number }>
}
type Trial = { retrieved: string; fixed: Span; full: Span }

export function InstrumentStudy({ lang, data }: { lang: Lang; data: Trial }) {
  const fi = lang === 'fi'
  const [scope, setScope] = useState<'fixed' | 'full'>('fixed')
  const [key, pick] = useState('all')
  const names = fi
    ? ['Asema', 'Malliyhdistelmä', 'Luoto', 'FMI', 'MET Norway']
    : ['Station', 'Model blend', 'Luoto', 'FMI', 'MET Norway']
  const span = data[scope]
  const s = key === 'all' ? span.pooled : span.sites[key]
  const station = (site: string) =>
    site === 'rovaniemi' && fi ? 'Rovaniemi rautatieasema' : span.sites[site].name
  const details = (date: string) => {
    const stamp = Date.parse(date)
    return dayMonth(stamp, lang) + ' ' + clock(stamp)
  }
  const show = (v: number | null) => num(v ?? undefined, lang, 3)
  return (
    <div className="benchmark instrument-study">
      <h2>{fi ? 'Havaintoasemien lämpötilat' : 'Temperatures at the instruments'}</h2>
      <p className="subtle">
        {fi ? 'Tammikuu 2027 · Yksi ennustekerta' : 'January 2027 · One forecast issue'}
      </p>
      <p className="hint">
        {fi
          ? 'Kaikki viisi ennustetta pyydettiin samoihin mittauspisteisiin. Tämä vertailu on erillinen kahdeksan paikkakunnan ennusteesta.'
          : 'All five forecasts used the same instrument coordinates. This is separate from the earlier eight-location issue.'}
      </p>
      <div className="benchmark-config">
        <label>
          {fi ? 'Asema' : 'Station'}
          <select value={key} name="instrumentSite" onChange={(e) => pick(e.target.value)}>
            <option value="all">{fi ? 'Kaikki seitsemän' : 'All seven'}</option>
            {Object.keys(span.sites).map((k) => (
              <option key={k} value={k}>
                {station(k)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {fi ? 'Ajanjakso' : 'Window'}
          <select
            value={scope}
            name="instrumentWindow"
            onChange={(e) => setScope(e.target.value === 'fixed' ? 'fixed' : 'full')}
          >
            <option value="fixed">{fi ? 'Ennalta valitut 21 t' : 'Preselected 21 hours'}</option>
            <option value="full">{fi ? 'Kaikki 120 t' : 'All 120 hours'}</option>
          </select>
        </label>
      </div>
      <div aria-live="polite">
        <p className="hint">
          {details(span.start)} – {details(span.end)} · {fi ? 'Suomen aikaa' : 'Finland time'}
        </p>
        <div className="study-verdict">
          <h3>
            {s.n} / {s.possible} {fi ? 'vertailtua asema­tuntia' : 'matched station hours'}
          </h3>
          <p>
            {fi ? 'Odotetaan' : 'Pending'} · {s.pending} &nbsp; {fi ? 'Puuttuu' : 'Missing'} ·{' '}
            {s.missingForecast + s.missingReading}
          </p>
          <p>
            {fi ? 'Havainnot haettu' : 'Readings retrieved'} · {details(data.retrieved)}
          </p>
        </div>
        <table className="numbers instrument-errors">
          <thead>
            <tr>
              <th scope="col">{fi ? 'Ennuste' : 'Forecast'} · °C</th>
              <th scope="col">MAE</th>
              <th scope="col">{fi ? 'Harha' : 'Bias'}</th>
            </tr>
          </thead>
          <tbody>
            {systems.map((k, i) => (
              <tr key={k}>
                <th scope="row">{names[i]}</th>
                <td>{show(s.mae[k])}</td>
                <td>{show(s.bias[k])}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="hint">
          {s.n === 0 && (fi ? 'Ei yhteisiä havaintoja vielä. ' : 'No shared readings yet. ')}
          {fi
            ? 'MAE on virheiden itseisarvojen keskiarvo. Pienempi on parempi. Positiivinen harha tarkoittaa liian lämmintä ennustetta.'
            : 'MAE is mean absolute error. Lower is better. A positive bias means a forecast ran warm.'}
        </p>
        {scope === 'full' && (
          <p className="hint">
            {fi
              ? 'Ensimmäiset 21 tuntia ovat mukana. MET Norwayn myöhemmissä ennusteissa on vähemmän tunteja. Puuttuvia arvoja ei täytetä.'
              : 'The full window includes the first 21 hours. MET Norway publishes fewer time points later on. No missing hours are filled.'}
          </p>
        )}
      </div>
      <p className="hint">
        {fi
          ? 'Vain tunnit, joille saatiin kaikki viisi ennustetta ja mittaus, lasketaan mukaan. Eri asemien sää liittyy toisiinsa. Yksi ennustekerta ei osoita yleistä paremmuutta.'
          : 'Only hours with all five forecasts and a station measurement count. The sites share weather. One issue cannot establish which system is usually better.'}
      </p>
      <details>
        <summary>{fi ? 'Mitä vertailtiin?' : 'Which forecasts are included?'}</summary>
        <p className="hint">
          {fi
            ? 'Asema käyttää aiempiin havaintoihin perustuvaa korjausta tavalliseen malliyhdistelmään. Jos korjausta ei saada, näytetään yhdistelmä.'
            : 'Station uses a correction fitted to older measurements. It falls back to the model blend if the correction is unavailable.'}{' '}
          {fi ? 'Varalla käytetty yhdistelmä' : 'Fallback hours'} · {s.fallback}.
        </p>
        <p className="hint">
          {fi
            ? 'Luoto on pääennuste. Se voi käyttää myös tuoreita havaintoja ja vertailussa olevia piste-ennusteita eli Ilmatieteen laitoksen muokattua ennustetta ja MET Norwayn Locationforecastia.'
            : 'Luoto is the main report. It can include recent observations and the two point forecasts being compared, FMI’s edited forecast and MET Norway’s Locationforecast.'}
        </p>
        <p className="hint">
          {fi ? 'Puuttuvia mittauksia' : 'Missing readings'} · {s.missingReading}.{' '}
          {fi ? 'Puuttuvia ennusteita' : 'Incomplete forecast sets'} · {s.missingForecast}.
        </p>
      </details>
      <div className="study-links">
        <External href={repo + '/tree/main/artifacts/evaluation/instruments'}>
          {fi ? 'Tulokset ja aineisto' : 'Scores and inputs'}
        </External>
        <External href={repo + '/blob/324d15b/docs/instruments-plan.md'}>
          {fi ? 'Ennalta sovitut säännöt' : 'Pre-set rules'}
        </External>
      </div>
    </div>
  )
}
