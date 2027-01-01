import { useState } from 'react'
import { CloudDrizzle, CloudRain, CloudRainWind, Droplets, Snowflake, Wind } from 'lucide-react'
import { type Bundle, type Day, type Lang, type Report } from '../core/types.ts'
import { HOUR, dayMonth, weekday } from '../core/time.ts'
import { screenedGroups } from '../core/quality.ts'
import { isNum } from '../core/math.ts'
import {
  dailyRanges,
  ensembleNames,
  eventNames,
  likelihood,
  rangeNames,
  riskTable,
  type RangeKey,
} from '../core/scenarios.ts'
import { dayTitle, chance, num } from './format.ts'
import { Modal } from './Shell.tsx'

export function Risks({
  b,
  r,
  day,
  lang,
  close,
}: {
  b: Bundle
  r: Report
  day: Day
  lang: Lang
  close: () => void
}) {
  const [ranges, setRanges] = useState(false)
  const [picked, setPicked] = useState(day.date)
  const d = r.days.find((v) => v.date === picked) ?? day
  const fi = lang === 'fi'
  const groups = screenedGroups(b.ensemble, r.omittedRain)
  const table = riskTable(groups, d, r.at)
  const labels = fi
    ? [
        'Sadetta vähintään 0,1 mm tunnissa',
        'Yhteensä vähintään 1 mm',
        'Yhteensä vähintään 5 mm',
        'Sadetta vähintään 2 mm tunnissa',
        'Lämpötila enintään 0 °C',
        'Tuuli vähintään 10 m/s',
      ]
    : [
        'At least 0.1 mm in an hour',
        'At least 1 mm in total',
        'At least 5 mm in total',
        'At least 2 mm in an hour',
        'Temperature at or below 0°C',
        'Wind at or above 10 m/s',
      ]
  const icons = [CloudDrizzle, Droplets, CloudRain, CloudRainWind, Snowflake, Wind]
  const times = d.partial ? [] : d.hours.map((h) => h.time)
  return (
    <Modal
      title={fi ? 'Sääriskit' : 'Weather risks'}
      lang={lang}
      close={close}
      variant="wide-modal risk-sheet"
    >
      <div className="risk-days">
        {r.days.map((v) => (
          <button type="button" aria-pressed={v === d} key={v.date} onClick={() => setPicked(v.date)}>
            {v.isToday && !r.stale ? dayTitle(v, lang) : weekday(v.start + 12 * HOUR, lang, true)}
            <small>{dayMonth(v.start + 12 * HOUR, lang)}</small>
          </button>
        ))}
      </div>
      <div className="segments risk-mode" role="group" aria-label={fi ? 'Näytä' : 'Risk view'}>
        <button
          type="button"
          className={ranges ? '' : 'active'}
          aria-pressed={!ranges}
          onClick={() => setRanges(false)}
        >
          {fi ? 'Sääriskit' : 'Event chances'}
        </button>
        <button
          type="button"
          className={ranges ? 'active' : ''}
          aria-pressed={ranges}
          onClick={() => setRanges(true)}
        >
          {fi ? 'Vaihteluvälit' : 'Ranges'}
        </button>
      </div>
      <div aria-live="polite">
        <h3>
          {d.isToday && !r.stale ? (fi ? 'Loppupäivä' : 'Rest of today') : weekday(d.start + 12 * HOUR, lang)}{' '}
          · {dayMonth(d.start + 12 * HOUR, lang)}
        </h3>
        {ranges ? (
          <RangeValues groups={groups} d={d} at={r.at} lang={lang} />
        ) : (
          <>
            <p className="hint">
              {table.wet.count
                ? fi
                  ? `Kuinka moni ennuste näyttää saman ilmiön? Mukana on ${table.wet.count} ennustetta ja ${table.wet.systems} parvea sateelle.`
                  : `How often does each event appear? Precipitation uses ${table.wet.count} simulations across ${table.wet.systems} systems.`
                : fi
                  ? 'Koko ajanjakson kattavia parviennusteita puuttuu.'
                  : 'Ensemble coverage is incomplete for this period.'}
            </p>
            <div className="risk-rows">
              {eventNames.map((k, i) => {
                const Icon = icons[i],
                  v = table[k]
                return (
                  <div key={k} className="risk-row">
                    <Icon size={20} />
                    <span>
                      {labels[i]}
                      {isNum(v.pop) && v.count !== table.wet.count && <small> · n = {v.count}</small>}
                    </span>
                    <strong>{chance(v.pop, lang)}</strong>
                    <div className="risk-track" aria-hidden="true">
                      <div style={{ width: (v.pop ?? 0) + '%' }} />
                    </div>
                  </div>
                )
              })}
            </div>
          </>
        )}
      </div>
      {!ranges && (
        <p className="hint">
          {fi
            ? 'Jokainen parvi painaa yhtä paljon. Prosentit kertovat malliajojen osuuden. Ennusteiden yhteiset virheet voivat vaikuttaa kaikkiin malleihin. Tuuli on keskituulta, lämpötila on ilman lämpötila.'
            : 'Each ensemble system gets equal weight. These shares describe raw simulations, which can share biases. Wind refers to sustained speed. The freezing threshold uses air temperature.'}
        </p>
      )}
      {d.isToday && !r.stale && (
        <p className="hint">
          {fi
            ? 'Tuntikohtaiset rajat koskevat koko kuluvaa tuntia. Sadesummaan lasketaan vain jäljellä oleva osa.'
            : 'Hourly thresholds include the current hour. Totals count only the fraction left.'}
        </p>
      )}
      {!ranges && (
        <details>
          <summary>{fi ? 'Erot parvien välillä' : 'Differences by system'}</summary>
          <table className="numbers">
            <thead>
              <tr>
                <th>{fi ? 'Parvi' : 'System'}</th>
                <th>≥ 1 mm</th>
                <th>≥ 5 mm</th>
                <th>≤ 0°C</th>
              </tr>
            </thead>
            <tbody>
              {(groups ?? []).map((g) => (
                <tr key={g.name}>
                  <th>{ensembleNames[g.name] ?? g.name}</th>
                  {(['one', 'five', 'freeze'] as const).map((k) => (
                    <td key={k}>{chance(likelihood([g], times, k, r.at).pop, lang)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </Modal>
  )
}

function RangeValues({
  groups,
  d,
  at,
  lang,
}: {
  groups: Bundle['ensemble']
  d: Day
  at: number
  lang: Lang
}) {
  const fi = lang === 'fi'
  const values = dailyRanges(groups, d, at)
  const labels: Record<RangeKey, [string, string]> = {
    high: [fi ? 'Ylin' : 'High', '°C'],
    low: [fi ? 'Alin' : 'Low', '°C'],
    rain: [fi ? 'Sademäärä' : 'Precipitation', 'mm'],
    wind: [fi ? 'Kovin tuuli' : 'Peak wind', 'm/s'],
  }
  if (!rangeNames.some((k) => values[k].count))
    return (
      <p className="hint">
        {fi ? 'Kattavia parviennusteita ei ole saatavilla.' : 'No complete simulations cover this period.'}
      </p>
    )
  return (
    <div className="range-values">
      <p className="hint">
        {fi
          ? 'Vaihteluväli ulottuu parviennusteiden 10. prosenttipisteestä 90. prosenttipisteeseen. Vähintään puolet painotetuista tuloksista on mediaanin tasolla tai sen alapuolella.'
          : 'The range runs from the 10th to the 90th percentile. At least half the weighted results fall at or below the median.'}
      </p>
      <table className="numbers">
        <thead>
          <tr>
            <th scope="col">{fi ? 'Suure' : 'Measure'}</th>
            <th scope="col">Luoto</th>
            <th scope="col">{fi ? 'Mediaani' : 'Median'}</th>
            <th scope="col">{fi ? 'Väli' : 'Range'}</th>
          </tr>
        </thead>
        <tbody>
          {rangeNames.map((k) => {
            const [label, unit] = labels[k]
            const { count, p10, median, p90 } = values[k]
            return (
              <tr key={k}>
                <th scope="row">
                  {label}
                  <small>
                    {unit} · n = {count}
                  </small>
                </th>
                <td>
                  <strong>{num(d[k], lang, 1)}</strong>
                </td>
                <td>{num(median, lang, 1)}</td>
                <td>
                  {count ? (
                    <>
                      {num(p10, lang, 1)} <span aria-hidden="true">–</span>
                      <span className="sr">{fi ? '…' : 'to'}</span> {num(p90, lang, 1)}
                    </>
                  ) : (
                    '–'
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p className="hint">
        {fi
          ? 'Laskemme jokaisesta kokonaisesta ennusteesta päivän ylimmän ja alimman lämpötilan, sadesumman ja kovimman keskituulen. Jokainen parvi painaa yhtä paljon. Luodon paikallisennuste voi poiketa näistä arvoista. Todellinen sää voi jäädä välin ulkopuolelle.'
          : 'Each complete simulation gives one high, low, precipitation total and peak sustained wind. Systems get equal weight. Local adjustments can put Luoto outside these ranges, and the actual weather may fall outside them too.'}
      </p>
    </div>
  )
}
