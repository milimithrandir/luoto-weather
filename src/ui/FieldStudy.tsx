import { useState } from 'react'
import type { Lang } from '../core/types.ts'
import { clock, dayMonth } from '../core/time.ts'
import { num } from './format.ts'
import { External } from './Shell.tsx'
import { MetricSwitcher, type Metric } from './Hourly.tsx'
import field from '../../artifacts/evaluation/fixed-window.json' with { type: 'json' }

const product = { luoto: 'Luoto', fmi: 'FMI', met: 'MET Norway' }
const shades = { luoto: 'blue', fmi: 'slate', met: 'green' }
type Site = keyof typeof field.places
const systems = Object.keys(product) as (keyof typeof product)[]
const places = Object.entries(field.places)
const home = 'https://github.com/milimithrandir/luoto-weather/blob/'
type Reading = {
  possible: number
  n: number
  missingReading: number
  missingForecast: number
  pending: number
  mae: Record<keyof typeof product, number | null>
}

export function FieldStudy({ lang }: { lang: Lang }) {
  const fi = lang === 'fi'
  const [metric, choose] = useState<Metric>('temp')
  const [site, pick] = useState<Site | 'all'>('all')
  const location = site === 'all' ? undefined : field.places[site]
  const item: Reading = (location ?? field.pooled)[metric]
  const max = Math.max(0.001, ...Object.values(item.mae).map((v) => v ?? 0))
  const unit = metric === 'temp' ? '°C' : metric === 'wind' ? 'm/s' : 'mm'
  const digits = metric === 'rain' ? 3 : 2
  const stamp = Date.parse(field.retrieved)
  const time = dayMonth(stamp, lang) + ' ' + clock(stamp)
  return (
    <div className="benchmark field-study">
      <div className="bench-tools">
        <h2>{fi ? 'Julkaistut ennusteet' : 'Issued forecasts'}</h2>
        <MetricSwitcher lang={lang} value={metric} choose={choose} />
      </div>
      <p className="subtle">
        {fi
          ? '1.–2.1.2027 · Yksi ennustekerta, kahdeksan paikkakuntaa'
          : '1–2 Jan 2027 · One forecast issue across eight locations'}
      </p>
      <div className="benchmark-config">
        <div>
          <h3>
            {fi ? 'Keskimääräinen itseisarvovirhe' : 'Mean absolute error'} · {unit}
          </h3>
          <span className="muted">{fi ? 'Pienempi luku on parempi.' : 'Lower is better.'}</span>
        </div>
        <label>
          {fi ? 'Paikkakunta' : 'Location'}
          <select name="fieldSite" value={site} onChange={(e) => pick(e.target.value as Site | 'all')}>
            <option value="all">{fi ? 'Kaikki paikkakunnat' : 'All locations'}</option>
            {places.map(([k, v]) => (
              <option key={k} value={k}>
                {v.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {location && (
        <p className="hint">
          {fi ? 'Havaintoasema' : 'Station'} · {location.station}
        </p>
      )}
      {item.n ? (
        <ul className="peer-board issued-values">
          {systems.map((id) => (
            <li key={id} className={id === 'luoto' ? 'ours' : ''}>
              <span>{product[id]}</span>
              <div className="bar-well" aria-hidden="true">
                <div className={shades[id]} style={{ width: (100 * (item.mae[id] ?? 0)) / max + '%' }} />
              </div>
              <b>{num(item.mae[id] ?? undefined, lang, digits)}</b>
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
          {item.n} / {item.possible} {fi ? 'vertailtua asema­tuntia' : 'matched station hours'}
        </h3>
        <p>
          {fi ? 'Puuttuvia' : 'Missing'} · {item.missingReading + item.missingForecast} &nbsp;{' '}
          {fi ? 'Odotetaan' : 'Pending'} · {item.pending}
        </p>
        <p>
          {fi ? 'Havainnot haettu' : 'Observations retrieved'} · {time} {fi ? 'Suomen aikaa' : 'Finnish time'}
        </p>
      </div>
      <p className="hint">
        {fi
          ? 'Ennusteet julkaistiin ennen havaintoja. Kukin asema ja tunti lasketaan mukaan vain, jos kaikilta kolmelta on ennuste ja asemalta saatiin mittaus.'
          : 'The forecasts were published before the observations. An hour counts only if all three predicted it and the same station reported it.'}{' '}
        {metric === 'rain' &&
          (fi
            ? 'Seuraavan tunnin mittaus tarkistaa tunnin sademäärän.'
            : 'The following reading verifies the one-hour total.')}
      </p>
      <p className="hint">
        {fi
          ? 'Vertailussa ovat Ilmatieteen laitoksen muokattu ennuste ja MET Norwayn Locationforecast. Yksi säätilanne ei riitä yleiseen paremmuusjärjestykseen.'
          : 'The references are FMI’s edited forecast and MET Norway’s Locationforecast. One weather episode cannot establish which service is usually better.'}
      </p>
      <details>
        <summary>{fi ? 'Kaikki paikkakunnat' : 'All eight locations'}</summary>
        <table className="numbers field-table">
          <thead>
            <tr>
              <th>
                {fi ? 'Paikka' : 'Location'} · {unit}
              </th>
              <th>Luoto</th>
              <th>FMI</th>
              <th>MET</th>
            </tr>
          </thead>
          <tbody>
            {places.map(([key, row]) => {
              const item: Reading = row[metric]
              return (
                <tr key={key}>
                  <th>
                    {row.name}
                    <small>
                      {item.n} / {item.possible} {fi ? 't' : 'h'}
                    </small>
                  </th>
                  {systems.map((id) => (
                    <td key={id}>{num(item.mae[id] ?? undefined, lang, digits)}</td>
                  ))}
                </tr>
              )
            })}
          </tbody>
        </table>
      </details>
      <div className="study-links">
        <External href={home + '03fa982/artifacts/evaluation/fixed-window.csv'}>
          {fi ? 'Alkuperäiset ennusteet' : 'Original predictions'}
        </External>
        <External href={home + 'main/artifacts/evaluation/fixed-window.csv'}>
          {fi ? 'Tarkistetut tunnit' : 'Checked hours'}
        </External>
      </div>
    </div>
  )
}
