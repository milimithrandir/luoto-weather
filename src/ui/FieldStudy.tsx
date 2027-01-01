import { useState } from 'react'
import type { Lang } from '../core/types.ts'
import { clock, dayMonth, localDate } from '../core/time.ts'
import { num } from './format.ts'
import { External } from './Shell.tsx'
import { MetricSwitcher, type Metric } from './Hourly.tsx'
import field from '../../artifacts/evaluation/helsinki/results.json' with { type: 'json' }

const product = { luoto: 'Luoto', fmi: 'FMI', met: 'MET Norway' }
const shades = { luoto: 'blue', fmi: 'slate', met: 'green' }
const systems = Object.keys(product) as (keyof typeof product)[]
const home = 'https://github.com/milimithrandir/luoto-weather/blob/'
const archive = 'main/artifacts/evaluation/helsinki/'

export function FieldStudy({ lang }: { lang: Lang }) {
  const fi = lang === 'fi'
  const [metric, choose] = useState<Metric>('temp')
  const item = field.metrics[metric]
  const rows = field.rows.filter((v) => v.key === metric)
  const max = Math.max(0.001, ...Object.values(item.mae).map((v) => v ?? 0))
  const unit = metric === 'temp' ? '°C' : metric === 'wind' ? 'm/s' : 'mm'
  const digits = metric === 'rain' ? 3 : 2
  const stamp = (str: string) => dayMonth(Date.parse(str), lang) + ' ' + clock(Date.parse(str))
  const fmt = (n: number | null) => num(n ?? undefined, lang, digits)
  const start = Date.parse(field.start)
  const formatTime = (s: string) => clock(Date.parse(s))
  return (
    <div className="benchmark field-study">
      <div className="bench-tools">
        <h2>{fi ? 'Helsingin ennuste ennen mittauksia' : 'Helsinki forecast issued in advance'}</h2>
        <MetricSwitcher lang={lang} value={metric} choose={choose} />
      </div>
      <p className="subtle">
        {field.station} · {fi ? '1.–2.1.2027' : '1–2 Jan 2027'}
        <br />
        {fi ? 'Ennuste tallennettu' : 'Forecast saved'} {stamp(field.issued)}{' '}
        {fi ? 'Suomen aikaa' : 'Finnish time'}
      </p>
      <div className="benchmark-config">
        <div>
          <h3>
            {fi ? 'Keskimääräinen itseisarvovirhe' : 'Mean absolute error'} · {unit}
          </h3>
          <span className="muted">{fi ? 'Pienempi luku on parempi.' : 'Lower is better.'}</span>
        </div>
      </div>
      {item.n ? (
        <ul className="peer-board issued-values">
          {systems.map((id) => (
            <li key={id} className={id === 'luoto' ? 'ours' : ''}>
              <span>{product[id]}</span>
              <div className="bar-well" aria-hidden="true">
                <div className={shades[id]} style={{ width: (100 * (item.mae[id] ?? 0)) / max + '%' }} />
              </div>
              <b>{fmt(item.mae[id])}</b>
            </li>
          ))}
        </ul>
      ) : (
        <p className="hint field-empty">
          {fi
            ? 'Vertailukelpoisia havaintoja ei ole vielä saatavilla.'
            : 'No matched readings available yet.'}
        </p>
      )}
      <div className="study-verdict">
        <h3>
          {item.n} / {item.possible} {fi ? 'vertailtua tuntia' : 'matched hours'}
        </h3>
        <p>
          {fi ? 'Puuttuvia' : 'Missing'} · {item.missingReading + item.missingForecast} &nbsp;{' '}
          {fi ? 'Odotetaan' : 'Pending'} · {item.pending}
        </p>
        <p>
          {fi ? 'Havainnot haettu' : 'Observations retrieved'} · {stamp(field.retrieved)}{' '}
          {fi ? 'Suomen aikaa' : 'Finnish time'}
        </p>
      </div>
      <p className="hint">
        {fi
          ? 'Ennusteet julkaistiin ennen havaintoja. Tunti lasketaan mukaan vain, jos kaikilta kolmelta on ennuste ja Kaisaniemestä saatiin mittaus.'
          : 'The forecasts were published before the readings arrived. An hour counts only if all three predicted it and Kaisaniemi reported it.'}{' '}
        {metric === 'rain' &&
          (fi
            ? 'Sademäärä mitataan taulukon kellonajasta alkavan tunnin lopussa.'
            : 'Precipitation is measured at the end of the hour starting at the time shown.')}
      </p>
      <p className="hint">
        {fi
          ? 'Luoto voi käyttää myös Ilmatieteen laitoksen muokattua ennustetta ja MET Norwayn Locationforecast-ennustetta. Yksi talvinen säätilanne ei riitä yleiseen paremmuusjärjestykseen.'
          : 'Luoto can use both FMI’s edited forecast and MET Norway’s Locationforecast. One winter forecast cannot establish which service is usually better.'}
      </p>
      <details className="field-pairs">
        <summary>{fi ? 'Ennusteet ja havainnot tunneittain' : 'Forecasts and readings by hour'}</summary>
        <table className="numbers field-table">
          <caption>
            {fi ? 'Suomen aika' : 'Finnish time'} · {unit} ·{' '}
            {fi ? 'Viiva tarkoittaa puuttuvaa arvoa.' : 'A dash means a missing value.'}
          </caption>
          <thead>
            <tr>
              <th>{fi ? 'Klo' : 'Time'}</th>
              <th>{fi ? 'Mitattu' : 'Actual'}</th>
              <th>Luoto</th>
              <th>FMI</th>
              <th>MET</th>
            </tr>
          </thead>
          {[...new Set(rows.map((v) => localDate(Date.parse(v.t))))].map((day) => {
            const times = rows.filter((v) => localDate(Date.parse(v.t)) === day)
            const when = Date.parse(times[0].t)
            return (
              <tbody key={day}>
                <tr className="field-date">
                  <th scope="rowgroup" colSpan={5}>
                    {dayMonth(when, lang)}
                    {when === start ? ' · ' + field.station : ''}
                  </th>
                </tr>
                {times.map((row) => (
                  <tr data-status={row.status} key={row.t}>
                    <th scope="row">
                      <time dateTime={row.t}>{formatTime(row.t)}</time>
                    </th>
                    <td>
                      {row.status === 'pending' ? (
                        <span aria-label={fi ? 'Odotetaan' : 'Pending'}>…</span>
                      ) : (
                        fmt(row.obs)
                      )}
                    </td>
                    {row.triple.map((v, j) => (
                      <td key={j}>{fmt(v)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            )
          })}
        </table>
        {item.pending > 0 && (
          <p className="hint">
            {fi
              ? 'Kolme pistettä tarkoittaa, että mittausaika ei ollut vielä koittanut.'
              : 'An ellipsis marks a reading that was still due when the data was retrieved.'}
          </p>
        )}
      </details>
      {item.n > 0 && (
        <details className="field-extremes">
          <summary>{fi ? 'Ennusteen suunta ja suurin virhe' : 'Signed bias and largest error'}</summary>
          <p>
            {fi
              ? 'Positiivinen keskivirhe tarkoittaa liian suurta ennustetta. Suurin poikkeama ilmoitetaan itseisarvona.'
              : 'Positive bias means the forecast was too high on average. Largest error ignores direction.'}
          </p>
          <table className="numbers field-errors">
            <thead>
              <tr>
                <th>{fi ? 'Ennuste' : 'Forecast'}</th>
                <th>
                  {fi ? 'Keskivirhe' : 'Bias'} · {unit}
                </th>
                <th>
                  {fi ? 'Suurin' : 'Largest'} · {unit}
                </th>
              </tr>
            </thead>
            <tbody>
              {systems.map((id) => (
                <tr key={id}>
                  <th scope="row">{product[id]}</th>
                  <td>{fmt(item.bias[id])}</td>
                  <td>{fmt(item.worst[id])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
      <div className="study-links">
        <External href={home + '03fa982/artifacts/evaluation/fixed-window.csv'}>
          {fi ? 'Alkuperäiset ennusteet' : 'Original predictions'}
        </External>
        <External href={home + archive + 'pairs.csv'}>{fi ? 'Tarkistetut tunnit' : 'Checked hours'}</External>
        <External href={home + 'main/docs/helsinki-scope.md'}>
          {fi ? 'Vertailun rajaus' : 'Scope and timing'}
        </External>
      </div>
    </div>
  )
}
