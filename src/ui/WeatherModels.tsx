import { useState } from 'react'
import { sourceNames, type Lang, type Model } from '../core/types.ts'
import { num } from './format.ts'
import { DetectionTable, success } from './DetectionTable.tsx'
import { External } from './Shell.tsx'
import results from '../data/horizon.json' with { type: 'json' }

type Field = 'wind' | 'rain'
type Metric = 'events' | 'mae' | 'rmse'
type Row = (typeof results.rain.views)[number]['rows'][number]

export function WeatherModels({ lang }: { lang: Lang }) {
  const fi = lang === 'fi'
  const [field, setField] = useState<Field>('rain')
  const [lead, setLead] = useState(0)
  const [level, setLevel] = useState(0)
  const [metric, setMetric] = useState<Metric>('events')
  const [ref, setRef] = useState('mean')
  const choose = (f: Field) => {
    if (f === field) return
    setField(f)
    setLevel(f === 'wind' ? 1 : 0)
  }
  const rain = field === 'rain'
  const units = rain ? 'mm' : 'm/s'
  const { levels, views } = results[field]
  const { rows, n, possible } = views[lead]
  const name = (key: string) =>
    key === 'luoto'
      ? 'Luoto'
      : key === 'mean'
        ? fi
          ? 'Mallien keskiarvo'
          : 'Model average'
        : key === 'nordic'
          ? 'MET Nordic¹'
          : sourceNames[key as Model]
  const all = rows.filter((v) => v.name !== 'zero')
  const zero = rows.find((v) => v.name === 'zero')!
  const us = all.find((v) => v.name === 'luoto')!
  const peers = all.filter((v) => v.name !== 'luoto')
  const versus = peers.find((v) => v.name === ref) ?? peers.find((v) => v.name === 'mean')!
  const counts = us.calls[level]
  const calls = counts.hits + counts.falseAlarms
  const actual = counts.hits + counts.misses
  const total = (v: number) => v.toLocaleString(fi ? 'fi-FI' : 'en-US')
  const threshold = (v: number) => '≥' + num(v, lang, v % 1 ? 1 : 0) + ' ' + units
  const cutoff = threshold(levels[level])
  const events = metric === 'events'
  const score = (r: Row) => (metric === 'events' ? 100 * success(r.calls[level])! : r[metric])
  const ranking = all.slice().sort((a, b) => (events ? -1 : 1) * (score(a) - score(b)))
  const max = Math.max(...ranking.map(score), 0.0001)
  const format = (row: Row) => (events ? num(score(row), lang, 1) + '%' : num(score(row), lang, rain ? 5 : 3))
  const heading = events
    ? fi
      ? 'Osumaindeksi'
      : 'Critical success index'
    : metric === 'mae'
      ? fi
        ? 'Keskimääräinen itseisarvovirhe'
        : 'Mean absolute error'
      : fi
        ? 'Neliöllinen keskivirhe'
        : 'Root mean square error'
  return (
    <div className="benchmark horizon-study">
      <div className="bench-tools">
        <h2>Helsinki Kaisaniemi</h2>
        <div role="group" className="segments" aria-label={fi ? 'Suure' : 'Variable'}>
          <button
            type="button"
            className={rain ? 'active' : ''}
            aria-pressed={rain}
            onClick={() => choose('rain')}
          >
            {fi ? 'Sade' : 'Precipitation'}
          </button>
          <button
            type="button"
            className={!rain ? 'active' : ''}
            aria-pressed={!rain}
            onClick={() => choose('wind')}
          >
            {fi ? 'Tuuli' : 'Wind'}
          </button>
        </div>
      </div>
      <p className="subtle">
        {fi
          ? '3.4.–24.12.2026 · 266 viiden päivän arkistoajoa'
          : '3 Apr – 24 Dec 2026 · 266 five-day replays'}
      </p>
      <div className="horizon-controls">
        <label>
          {fi ? 'Ennustejakso' : 'Lead time'}
          <select name="horizonDay" value={lead} onChange={(e) => setLead(+e.target.value)}>
            {views.map((_, i) => (
              <option key={i} value={i}>
                {i ? (fi ? i + '. päivä' : 'Day ' + i) : fi ? 'Kaikki 5 päivää' : 'All five days'}
              </option>
            ))}
          </select>
        </label>
        <label>
          {fi ? 'Tuntikohtainen raja' : 'Hourly threshold'}
          <select name="horizonLevel" value={level} onChange={(e) => setLevel(+e.target.value)}>
            {levels.map((v, i) => (
              <option key={v} value={i}>
                {threshold(v)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="study-verdict" aria-live="polite">
        <strong>
          {fi
            ? `Luoto tunnisti ${num((100 * counts.hits) / actual, lang)} % tapauksista (${total(counts.hits)}/${total(actual)}).`
            : `Luoto caught ${total(counts.hits)} of ${total(actual)} cases (${num((100 * counts.hits) / actual, lang)}%).`}
        </strong>
        <p>
          {fi
            ? `Ennuste ylsi rajaan ${cutoff} yhteensä ${total(calls)} kertaa. Näistä ${total(counts.falseAlarms)} oli vääriä hälytyksiä.`
            : `Luoto predicted ${cutoff} in ${total(calls)} cases. ${total(counts.falseAlarms)} were false alarms.`}
        </p>
      </div>
      <div className="benchmark-config">
        <h3>{fi ? 'Tuntiennusteet' : 'Hourly forecasts'}</h3>
        <label>
          {fi ? 'Vertailukohta' : 'Compare with'}
          <select name="horizonReference" value={versus.name} onChange={(e) => setRef(e.target.value)}>
            {peers.map((v) => (
              <option key={v.name} value={v.name}>
                {name(v.name)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <DetectionTable lang={lang} names={['Luoto', name(versus.name)]} rows={[counts, versus.calls[level]]} />
      <p className="hint">
        {rain
          ? fi
            ? 'Tunnin sademäärä sisältää lumen vesiarvona.'
            : 'The hourly total includes snow as water equivalent.'
          : fi
            ? 'Tuuli on kymmenen minuutin keskituuli tasatunnilla. Puuskia ei arvioitu.'
            : 'The reading is the 10-minute mean wind speed at the hour. Gusts were not evaluated.'}{' '}
        {fi
          ? 'Rajat koskevat ennustettuja arvoja.'
          : 'This checks the predicted amounts and speeds, separately from probabilities.'}
      </p>
      <div className="benchmark-config">
        <h3>{fi ? 'Kaikki mallit' : 'All qualifying models'}</h3>
        <label>
          {fi ? 'Mittari' : 'Measure'}
          <select name="horizonScore" value={metric} onChange={(e) => setMetric(e.target.value as Metric)}>
            <option value="events">{fi ? 'Osumat ja virheet' : 'Event detection'}</option>
            <option value="mae">{fi ? 'Keskivirhe (MAE)' : 'Average miss'}</option>
            <option value="rmse">{fi ? 'Suuret virheet (RMSE)' : 'Larger misses (RMSE)'}</option>
          </select>
        </label>
      </div>
      <p className="hint horizon-key">
        <b>
          {heading} · {events ? cutoff : units}
        </b>{' '}
        {events
          ? fi
            ? 'Suurempi on parempi. Osumat jaetaan osumien, ennustamatta jääneiden tapausten ja väärien hälytysten yhteismäärällä. Oikein ennustetuista rajan alituksista ei saa pisteitä.'
            : 'Higher is better. Divide hits by hits, misses and false alarms combined. Correctly forecasting a reading below the threshold adds no points.'
          : fi
            ? 'Pienempi on parempi. Kaikki yhteiset tunnit lasketaan mukaan valitusta rajasta riippumatta.'
            : 'Lower is better. This uses all matched hours regardless of the threshold above.'}
        {metric === 'rmse' && (fi ? ' Suuret virheet painavat enemmän.' : ' Large misses carry more weight.')}
      </p>
      <ol className="peer-board">
        {ranking.map((row) => (
          <li
            key={row.name}
            data-product={row.name}
            className={row.name === 'luoto' ? 'ours' : row.name === versus.name ? 'chosen' : ''}
          >
            <span>{name(row.name)}</span>
            <div aria-hidden="true" className="bar-well">
              <div style={{ width: (100 * score(row)) / max + '%' }} />
            </div>
            <b>{format(row)}</b>
          </li>
        ))}
      </ol>
      <p className="hint">
        {total(n)} / {total(possible)}{' '}
        {fi
          ? 'yhteistä ennustetta. Samaa tuntia voi koskea useampi ennuste.'
          : 'matched forecasts. More than one forecast can target the same hour.'}
      </p>
      {rain && (
        <p className="hint dry-check">
          <b>
            {fi ? 'Aina poutaa' : 'Always dry'} · {format(zero)}
            {events ? '' : ' ' + units}
          </b>
          {fi
            ? `Ennusteelta jäävät huomaamatta kaikki ${total(actual)} sadetapausta. Lisäsimme vertailun jälkikäteen.`
            : `This forecast misses all ${total(actual)} wet cases. We added this check after scoring.`}
        </p>
      )}
      {all.some((v) => v.name === 'nordic') && (
        <p className="hint">
          {fi
            ? '¹ Open-Meteon arkistosta, edellisen päivän klo 12 UTC:n malliajo.'
            : '¹ From Open-Meteo’s archive, using the previous day’s 12 UTC run.'}
        </p>
      )}
      <details>
        <summary>{fi ? 'Mitkä tunnit mukana?' : 'Which hours count?'}</summary>
        <p className="hint">
          {fi
            ? 'Jokainen tuote kattaa vähintään 90 % jakson tunneista ennen yhteisten tuntien valintaa. Tuotteet ja yhteisten tuntien määrä voivat vaihdella päivittäin. Koko viiden päivän tulos lasketaan erikseen.'
            : 'Products must cover at least 90% of a period before we keep only their shared hours. The eligible models vary by period. The five-day total is calculated independently.'}
        </p>
        <p className="hint">
          {fi
            ? 'Mallien keskiarvo käyttää kunakin tuntina kaikkia hyväksyttyjä malleja. Luoto käyttää aiempia paikallisia havaintoja tuulen korjaamiseen. Testi ei kerro sääsovellusten tarkkuudesta.'
            : 'The average uses all screened models available each hour. Earlier station readings trained Luoto’s wind correction. This replay excludes live point forecasts and radar. It cannot rank weather apps.'}
        </p>
      </details>
      <div className="study-links">
        <External href="https://github.com/milimithrandir/luoto-weather/blob/main/docs/helsinki-five-days.md">
          {fi ? 'Menetelmä ja tulokset' : 'Method and results'}
        </External>
        <External href="https://github.com/milimithrandir/luoto-weather/tree/main/artifacts/evaluation/rain-wind">
          {fi ? 'Ennusteet ja havainnot' : 'Forecasts and readings'}
        </External>
      </div>
    </div>
  )
}
