import { useState } from 'react'
import { CloudDrizzle, CloudRain, CloudRainWind, Droplets, Snowflake, Wind } from 'lucide-react'
import { type Bundle, type Day, type Lang, type Report } from '../core/types.ts'
import { HOUR, dayMonth, weekday } from '../core/time.ts'
import { isNum } from '../core/math.ts'
import { ensembleNames, eventNames, likelihood, riskTable } from '../core/scenarios.ts'
import { dayTitle, chance } from './format.ts'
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
  const [picked, setPicked] = useState(day.date)
  const d = r.days.find((v) => v.date === picked) ?? day
  const fi = lang === 'fi'
  const table = riskTable(b.ensemble, d, r.at)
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
      <div aria-live="polite">
        <h3>
          {d.isToday && !r.stale ? (fi ? 'Loppupäivä' : 'Rest of today') : weekday(d.start + 12 * HOUR, lang)}{' '}
          · {dayMonth(d.start + 12 * HOUR, lang)}
        </h3>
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
      </div>
      <p className="hint">
        {fi
          ? 'Jokainen parvi painaa yhtä paljon. Prosentit kertovat malliajojen osuuden. Ennusteiden yhteiset virheet voivat vaikuttaa kaikkiin malleihin. Tuuli on keskituulta, lämpötila on ilman lämpötila.'
          : 'Each ensemble system gets equal weight. These shares describe raw simulations, which can share biases. Wind refers to sustained speed. The freezing threshold uses air temperature.'}
      </p>
      {d.isToday && !r.stale && (
        <p className="hint">
          {fi
            ? 'Tuntikohtaiset rajat koskevat koko kuluvaa tuntia. Sadesummaan lasketaan vain jäljellä oleva osa.'
            : 'Hourly thresholds include the current hour. Totals count only the fraction left.'}
        </p>
      )}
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
            {(b.ensemble ?? []).map((g) => (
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
    </Modal>
  )
}
