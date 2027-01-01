import { useState } from 'react'
import { ChevronLeft, ChevronRight, Flower2, Leaf, Sun, Wind } from 'lucide-react'
import type { AirReading, AirTable, Lang } from '../core/types.ts'
import { clock, dayMonth, HOUR, offset, localDate } from '../core/time.ts'
import { airSeries, type AirIndicator } from '../core/air.ts'
import { isNum } from '../core/math.ts'
import { num } from './format.ts'
import type { DayProps } from './Overview.tsx'

function airCategory(index: number, lang: Lang) {
  const names =
    lang === 'fi'
      ? ['Hyvä', 'Kohtalainen', 'Tyydyttävä', 'Huono', 'Erittäin huono', 'Äärimmäisen huono']
      : ['Good', 'Fair', 'Moderate', 'Poor', 'Very poor', 'Extremely poor']
  return names[[20, 40, 60, 80, 100].filter((v) => index > v).length]
}
export function Atmosphere({
  r,
  day,
  lang,
  air,
  station,
}: DayProps & { air: AirTable; station?: AirReading }) {
  const fi = lang === 'fi'
  const { times, series } = airSeries(air, day, r.at)
  const [picked, setPicked] = useState<number>()
  const i = times.indexOf(picked ?? 0),
    hourly = i >= 0
  const reading =
    station && day.isToday && !r.stale && station.time <= r.at && r.at - station.time < 3 * HOUR ? (
      <LocalAir station={station} at={r.at} lang={lang} />
    ) : null
  if (!times.some((t) => air[t]))
    return (
      reading && (
        <section className="panel air">
          <h2>{fi ? 'Ilmanlaatu' : 'Air quality'}</h2>
          {reading}
        </section>
      )
    )
  const hour = (t: number) =>
    clock(t) + (times.length === 25 && clock(t) === '03:00' ? ' UTC+' + offset(t) / 60 : '')
  const pollenUnit = fi ? 'hiukkasta/m³' : 'grains/m³'
  const fields: [AirIndicator, string, string, number, typeof Leaf][] = [
    ['european_aqi', fi ? 'Euroopan AQI' : 'European AQI', '', 0, Leaf],
    ['uv_index', fi ? 'UV-indeksi' : 'UV index', '', 1, Sun],
    ['pm2_5', fi ? 'Pienhiukkaset PM₂.₅' : 'Fine particles PM₂.₅', 'µg/m³', 1, Wind],
    ['pollen', fi ? 'Siitepöly' : 'Pollen', pollenUnit, 0, Flower2],
  ]
  const detail: [AirIndicator, string][] = [
    ['pm10', 'PM₁₀'],
    ['ozone', fi ? 'Otsoni' : 'Ozone'],
    ['nitrogen_dioxide', fi ? 'Typpidioksidi' : 'Nitrogen dioxide'],
    ['birch_pollen', fi ? 'Koivu' : 'Birch'],
    ['alder_pollen', fi ? 'Leppä' : 'Alder'],
    ['grass_pollen', fi ? 'Heinät' : 'Grasses'],
    ['mugwort_pollen', fi ? 'Pujo' : 'Mugwort'],
  ]
  const read = (k: AirIndicator) => (hourly ? series(k).values[i] : series(k).max)
  const value = (n: number | undefined, d: number) =>
    isNum(n) ? (n > 0 && n < 0.5 * 10 ** -d ? '<' + num(10 ** -d, lang, d) : num(n, lang, n ? d : 0)) : '–'
  const when = hourly
    ? hour(times[i])
    : day.isToday && !r.stale
      ? fi
        ? 'Loppupäivän huiput'
        : 'Rest of today · peaks'
      : fi
        ? 'Päivän huiput'
        : 'Daily peaks'
  return (
    <section className="panel air">
      <div className="panel-head">
        <div className="title-pair">
          <h2>{fi ? 'Ilmanlaatu ja UV' : 'Air quality & UV'}</h2>
          <span>{dayMonth(day.start + 12 * HOUR, lang)}</span>
        </div>
        <div className="segments" role="group" aria-label={fi ? 'Ajanjakso' : 'Air forecast period'}>
          <button
            type="button"
            aria-pressed={!hourly}
            className={!hourly ? 'active' : ''}
            onClick={() => setPicked(undefined)}
          >
            {fi ? 'Ylin' : 'Peak'}
          </button>
          <button
            type="button"
            aria-pressed={hourly}
            className={hourly ? 'active' : ''}
            onClick={() => setPicked(times[0])}
          >
            {fi ? 'Tunneittain' : 'Hourly'}
          </button>
        </div>
      </div>
      {hourly && (
        <div className="air-time">
          <button
            type="button"
            className="square"
            onClick={() => setPicked(times[i - 1])}
            disabled={!i}
            aria-label={fi ? 'Edellinen tunti' : 'Previous atmospheric forecast'}
          >
            <ChevronLeft size={17} />
          </button>
          <input
            name="airTime"
            type="range"
            min="0"
            max={times.length - 1}
            value={i}
            onChange={(e) => setPicked(times[Number(e.target.value)])}
            aria-label={fi ? 'Ilmanlaadun ennusteaika' : 'Atmospheric forecast time'}
            aria-valuetext={when}
          />
          <button
            type="button"
            className="square"
            onClick={() => setPicked(times[i + 1])}
            disabled={i === times.length - 1}
            aria-label={fi ? 'Seuraava tunti' : 'Next atmospheric forecast'}
          >
            <ChevronRight size={17} />
          </button>
        </div>
      )}
      <div aria-live="polite">
        <div className="air-mark">{when}</div>
        <dl className="air-values">
          {fields.map(([k, label, units, d, Icon]) => {
            const { peak, count } = series(k),
              v = read(k)
            const aux = k === 'european_aqi' && isNum(v) ? airCategory(v, lang) : isNum(v) ? units : ''
            return (
              <div key={k}>
                <dt>
                  <Icon size={17} />
                  {label}
                </dt>
                <dd>
                  <b>{value(v, d)}</b>
                  {aux && <span>{aux}</span>}
                  {!hourly && peak && (
                    <small>
                      {fi ? 'Klo ' : 'At '}
                      {hour(peak)}
                    </small>
                  )}
                  {!hourly && !isNum(v) && (
                    <small>
                      {count
                        ? count + '/' + times.length + (fi ? ' tuntia' : ' hours')
                        : fi
                          ? 'Ei tietoa'
                          : 'No data'}
                    </small>
                  )}
                </dd>
              </div>
            )
          })}
        </dl>
      </div>
      <details>
        <summary>{fi ? 'Epäpuhtaudet ja siitepöly' : 'Pollutants & pollen types'}</summary>
        <dl className="air-more">
          {detail.map(([k, label]) => {
            const isPollen = k.endsWith('pollen'),
              v = read(k)
            return (
              <div key={k}>
                <dt>{label}</dt>
                <dd>
                  {value(v, isPollen ? 0 : 1)} {isNum(v) && (isPollen ? pollenUnit : 'µg/m³')}
                </dd>
              </div>
            )
          })}
        </dl>
        <p className="hint">
          {fi
            ? 'AQI on eurooppalainen ilmanlaatuindeksi. Pienempi luku tarkoittaa puhtaampaa ilmaa. Siitepöly sisältää koivun, lepän, heinien ja pujon pitoisuuksien summan. Huippu näytetään vain, jos jakson kaikille tunneille on ennuste.'
            : 'A lower European Air Quality Index (AQI) indicates cleaner air. Pollen combines birch, alder, grasses and mugwort in each hour. A peak requires forecasts for every hour in the period.'}
        </p>
      </details>
      <p className="source-note">
        {fi ? 'Malliennuste' : 'Model forecast'} ·{' '}
        <a
          target="_blank"
          rel="noreferrer"
          href="https://confluence.ecmwf.int/spaces/CKB/pages/202173092/CAMS+Regional+European+air+quality+analysis+and+forecast+data+documentation"
        >
          Copernicus CAMS ENSEMBLE
        </a>{' '}
        ·{' '}
        <a target="_blank" rel="noreferrer" href="https://open-meteo.com/en/docs/air-quality-api">
          Open-Meteo
        </a>
      </p>
      {reading}
    </section>
  )
}

function LocalAir({ station, at, lang }: { station: AirReading; at: number; lang: Lang }) {
  const fi = lang === 'fi'
  const fields: [string, number | undefined][] = [
    ['PM₂.₅', station.pm2_5],
    ['PM₁₀', station.pm10],
    ['NO₂', station.nitrogen_dioxide],
    ['O₃', station.ozone],
  ]
  return (
    <section className="observed-air">
      <div>
        <h3>{fi ? 'Ilmanlaadun havainto' : 'Measured air quality'}</h3>
        <span>
          {localDate(station.time) !== localDate(at) && dayMonth(station.time, lang) + ' '}
          {clock(station.time)}
        </span>
      </div>
      <p>
        {station.station} ·{' '}
        {station.distance < 0.1
          ? num(station.distance * 1000, lang) + ' m'
          : num(station.distance, lang, 1) + ' km'}
      </p>
      <dl>
        {fields.map(
          ([name, v]) =>
            isNum(v) && (
              <div key={name}>
                <dt>{name}</dt>
                <dd>
                  {num(v, lang, 1)} <small>µg/m³</small>
                </dd>
              </div>
            ),
        )}
      </dl>
      <p className="source-note">
        {fi ? 'Alustava tunnin keskiarvo' : 'Provisional hourly average'} ·{' '}
        <a target="_blank" rel="noreferrer" href="https://www.ilmatieteenlaitos.fi/ilmanlaatu">
          {fi ? 'Ilmatieteen laitos ja kaupungit' : 'FMI & urban monitoring networks'}
        </a>
      </p>
    </section>
  )
}
