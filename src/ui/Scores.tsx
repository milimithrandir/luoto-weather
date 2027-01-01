import { useState } from 'react'
import { FlaskConical } from 'lucide-react'
import type { Lang } from '../core/types.ts'
import { isNum } from '../core/math.ts'
import original from '../data/daily.json' with { type: 'json' }
import dailyData from '../data/adjusted.json' with { type: 'json' }
import { num } from './format.ts'
import { External } from './Shell.tsx'

type ErrorEntry = { label: string; values: (number | undefined)[] }
type BarsProps = { lang: Lang; digits?: number; names: string[]; rows: ErrorEntry[] }
const colors = ['blue', 'slate', 'green']
export function ErrorBars({ lang, digits = 2, names, rows }: BarsProps) {
  const max = Math.max(0.001, ...rows.flatMap((row) => row.values).filter(isNum))
  return (
    <>
      <div className="keyline">
        {names.map((name, i) => (
          <span key={name}>
            <i className={'swatch ' + colors[i]} />
            {name}
          </span>
        ))}
      </div>
      <div className="bars">
        {rows.map((v) => (
          <div key={v.label} className="bar-row">
            <b>{v.label}</b>
            {v.values.every(isNum) ? (
              <div className="bar-pair">
                {v.values.map((x, i) => (
                  <div key={i} className="bar-line">
                    <div className="bar-well">
                      <div className={colors[i]} style={{ width: (100 * x) / max + '%' }} />
                    </div>
                    <strong>
                      <span className="sr">{names[i]} </span>
                      {num(x, lang, digits)}
                    </strong>
                  </div>
                ))}
              </div>
            ) : (
              <span className="muted">
                {lang === 'fi' ? 'Ei yhteisiä havaintoja' : 'No matched readings'}
              </span>
            )}
          </div>
        ))}
      </div>
    </>
  )
}

const dailyOptions = {
  high: ['High temperature', 'Ylin lämpötila', '°C'],
  low: ['Low temperature', 'Alin lämpötila', '°C'],
  rain: ['Total precipitation', 'Sademäärä', 'mm'],
  wind: ['Peak sustained wind', 'Suurin keskituuli', 'm/s'],
}
type DailyField = keyof typeof dailyOptions

function DailyBenchmark({ lang }: { lang: Lang }) {
  const fi = lang === 'fi'
  const [field, select] = useState<DailyField>('high')
  const changed = field === 'wind' || field === 'high'
  const rows = dailyData.daily.map((item, i) => {
    const v = item[field]
    const scores = [v.model.mae, v.reference.mae]
    if (changed) scores.push(original.daily[i][field].model.mae)
    return { label: fi ? item.day + '. pv' : 'Day ' + item.day, values: scores, ...v }
  })
  const average = rows[0].n
  const unit = dailyOptions[field][2]
  const detail =
    field === 'wind'
      ? fi
        ? 'Keskituulen huippu on tunnittaisten keskituulen arvojen suurin lukema. Puuskat tarkastellaan erikseen.'
        : 'Peak wind is the highest hourly sample of sustained speed. Gusts are a separate quantity.'
      : field === 'rain'
        ? fi
          ? 'Sademäärä on vuorokauden kertymä. Puuttuva tunti jättää päivän vertailun ulkopuolelle.'
          : 'Precipitation is a full-day total in water equivalent. Days with a missing hour are excluded.'
        : fi
          ? 'Ääriarvo lasketaan tunneittaisista lämpötiloista. Tuntien välisiä vaihteluita ei mitata.'
          : 'These highs and lows use hourly samples. Brief changes between observations can go unrecorded.'
  return (
    <div className="benchmark daily-benchmark">
      <div className="bench-tools">
        <h2>Helsinki Kaisaniemi</h2>
      </div>
      <p className="subtle">
        {fi
          ? '1.10.–27.12.2026 · 84 viiden päivän ennustetta'
          : '1 Oct – 27 Dec 2026 · 84 five-day forecasts'}
      </p>
      <div className="benchmark-config">
        <div>
          <h3>
            {fi ? 'Keskimääräinen itseisarvovirhe' : 'Mean absolute error'} · {unit}
          </h3>
          <span className="muted">{fi ? 'Pienempi luku on parempi.' : 'Lower is better.'}</span>
        </div>
        <label>
          {fi ? 'Päivän arvo' : 'Daily value'}
          <select name="dailyMetric" value={field} onChange={(e) => select(e.target.value as DailyField)}>
            {Object.entries(dailyOptions).map(([k, labels]) => (
              <option key={k} value={k}>
                {labels[fi ? 1 : 0]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <ErrorBars
        lang={lang}
        rows={rows}
        names={[
          fi ? 'Luodon päiväennuste' : 'Luoto daily forecast',
          fi ? 'Mallien keskiarvo' : 'Simple model average',
          ...(changed ? [fi ? 'Ennen korjausta' : 'Before correction'] : []),
        ]}
      />
      {changed && (
        <p className="hint">
          {fi
            ? 'Alkuperäinen testi paljasti, että tuntiarvoista laskettu huippu jäi usein liian matalaksi. Korjaus perustuu aiempiin päiviin. Tästä syystä luvut ovat suuntaa antavia.'
            : 'The original test exposed a tendency to underestimate peaks. We fitted the correction on earlier dates. The comparison here shows its effect on the same test period that revealed the problem.'}
        </p>
      )}
      <p className="hint">
        {detail}{' '}
        {fi
          ? `Kussakin ryhmässä on ${average} kokonaista päivää.`
          : `Each lead uses ${average} complete days.`}
      </p>
      <details>
        <summary>{fi ? 'Poikkeama ja suurimmat virheet' : 'Bias & larger misses'}</summary>
        <table className="numbers">
          <thead>
            <tr>
              <th>{fi ? 'Päivä' : 'Day'}</th>
              <th>{fi ? 'Päiviä' : 'Days'}</th>
              <th>{fi ? 'Harha' : 'Bias'}</th>
              <th>{fi ? '90. persentiili' : '90th percentile'}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((v) => (
              <tr key={v.label}>
                <th>{v.label}</th>
                <td>{v.n}</td>
                <td>{num(v.model.bias, lang, 2)}</td>
                <td>{num(v.model.p90, lang, 2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="hint">
          {fi
            ? 'Negatiivinen harha tarkoittaa, että ennuste oli keskimäärin liian pieni. Viimeisessä sarakkeessa on virheen itseisarvon 90. prosenttipiste. Yksikkö on '
            : 'A negative bias means Luoto was too low on average. The last column shows the 90th percentile of absolute errors. Both columns use '}
          {unit}.
        </p>
      </details>
      <details>
        <summary>{fi ? 'Malliajoista päiväennusteiksi' : 'How the days were checked'}</summary>
        <p className="hint">
          {fi
            ? 'Kutakin ennustetta varten käytettiin edellisen päivän klo 12 UTC arkistoituja malliajoja. Ennuste kattaa viisi Suomen ajan vuorokautta keskiyöstä alkaen. Sääaseman korjausta, kansallisia piste-ennusteita tai tutkaa ei käytetty. Peräkkäiset ennustejaksot osuvat osittain samoille päiville.'
            : 'Each forecast uses one archived 12 UTC cycle from the preceding date. We checked five complete local days from midnight, without live station adjustments, national point forecasts or radar. Adjacent runs share some of the same weather.'}
        </p>
        <External href="https://open-meteo.com/en/docs/single-runs-api">Open-Meteo Single Runs</External>
      </details>
    </div>
  )
}

export function Tests({ lang, children }: { lang: Lang; children: React.ReactNode }) {
  const fi = lang === 'fi'
  const [daily, showDaily] = useState(false)
  return (
    <section className="panel test-panel">
      <div className="test-heading">
        <div className="eyebrow">
          <FlaskConical size={16} />
          {fi ? 'Testitulokset' : 'Forecast tests'}
        </div>
        <div className="segments" role="group" aria-label={fi ? 'Testijakso' : 'Test type'}>
          <button
            type="button"
            className={!daily ? 'active' : ''}
            aria-pressed={!daily}
            onClick={() => showDaily(false)}
          >
            {fi ? 'Tunneittain' : 'Hourly'}
          </button>
          <button
            type="button"
            className={daily ? 'active' : ''}
            aria-pressed={daily}
            onClick={() => showDaily(true)}
          >
            {fi ? 'Päivittäin' : 'Daily'}
          </button>
        </div>
      </div>
      {daily ? <DailyBenchmark lang={lang} /> : children}
    </section>
  )
}
