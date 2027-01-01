import { useState } from 'react'
import type { Lang } from '../core/types.ts'
import type { WindowEvent } from '../core/windowRisk.ts'
import { ErrorBars } from './Scores.tsx'
import { num } from './format.ts'
import { External } from './Shell.tsx'
import study from '../../artifacts/evaluation/windows/results.json' with { type: 'json' }
import checks from '../data/windowChecks.json' with { type: 'json' }

export function WindowStudy({ lang }: { lang: Lang }) {
  const fi = lang === 'fi'
  const [event, setEvent] = useState<WindowEvent>('wet')
  const [cut, setCut] = useState(1)
  const [ref, setRef] = useState(1)
  const trial = study.tests[event],
    record = checks.view[event]
  const methods = fi
    ? ['Luoto', 'Mallien äänet', 'Perusmalli']
    : ['Luoto', 'Provider vote', 'Basic calibration']
  const scores = record.scores[0].brier
  const relative = num(100 * (1 - scores[0] / scores[ref]), lang, 1) + '%'
  const threshold = checks.levels[cut] + '%'
  const total = (n: number) => n.toLocaleString(fi ? 'fi-FI' : 'en-US')
  const a = record.calls[cut][0],
    b = record.calls[cut][ref]
  const names = [methods[0], methods[ref]]
  return (
    <div className="benchmark window-study">
      <div className="bench-tools">
        <h2>Helsinki Kaisaniemi</h2>
        <select
          aria-label={fi ? 'Kolmen tunnin tapahtuma' : 'Three-hour event'}
          name="windowEvent"
          value={event}
          onChange={(e) => setEvent(e.target.value as WindowEvent)}
        >
          <option value="wet">{fi ? 'Sade ≥0,1 mm' : 'Precipitation ≥0.1 mm'}</option>
          <option value="one">{fi ? 'Sade ≥1 mm' : 'Precipitation ≥1 mm'}</option>
          <option value="breeze">{fi ? 'Keskituuli ≥6 m/s' : 'Wind ≥6 m/s'}</option>
        </select>
      </div>
      <p className="subtle">
        {fi
          ? 'Kolmen tunnin jaksot · 266 ennustepäivää 3.4.–24.12.2026'
          : 'Three-hour windows · 266 forecast dates, 3 Apr – 24 Dec 2026'}
      </p>
      <div className="study-verdict" aria-live="polite">
        <strong>
          {fi
            ? `Luodon todennäköisyysvirhe oli ${relative} pienempi.`
            : `Luoto’s probability error was ${relative} lower.`}
        </strong>
        <p>
          {event === 'breeze'
            ? fi
              ? 'Keskituuli oli vähintään 6 m/s ainakin yhtenä kolmesta tasatunnista. Puuskia ei lasketa mukaan.'
              : 'This counts wind of 6 m/s or more at any of the three hourly readings. Gusts are separate.'
            : fi
              ? 'Sade on kolmen tunnin kokonaismäärä lumen vesiarvo mukaan lukien.'
              : 'Precipitation is the total over three hours, including the water equivalent of snow.'}{' '}
          {fi
            ? `Raja ylittyi tai täyttyi ${total(trial.scores.model.events)} jaksolla ${total(trial.n)}:sta.`
            : `The threshold was met in ${total(trial.scores.model.events)} of ${total(trial.n)} matched windows.`}
        </p>
      </div>
      <div className="benchmark-config">
        <div>
          <h3>{fi ? 'Brier-pistemäärä' : 'Brier score'}</h3>
          <span className="muted">
            {fi ? 'Pienempi luku on parempi.' : 'Lower is better.'} {total(trial.n)} / {total(trial.possible)}
          </span>
        </div>
        <label>
          {fi ? 'Vertailukohta' : 'Compare with'}
          <select name="probabilityReference" value={ref} onChange={(e) => setRef(+e.target.value)}>
            <option value={1}>{methods[1]}</option>
            <option value={2}>{methods[2]}</option>
          </select>
        </label>
      </div>
      <ErrorBars
        lang={lang}
        digits={4}
        names={names}
        rows={record.scores.map((s, i) => ({
          label: i ? (fi ? i + '. pv' : 'Day ' + i) : fi ? 'Kaikki' : 'All',
          values: [s.brier[0], s.brier[ref]],
        }))}
      />
      <p className="hint">
        {ref === 1
          ? fi
            ? 'Kunkin ennustekeskuksen ääni painaa yhtä paljon riippumatta mallien määrästä.'
            : 'The vote gives each forecast provider equal influence, even if it supplies several models.'
          : fi
            ? 'Yksinkertaisempi tilastomalli käyttää samaa havaintohistoriaa ja ennusteiden keskiarvoa.'
            : 'The simpler statistical model uses the same station history and the forecast average.'}{' '}
        {fi
          ? 'Luku mittaa ennustettujen todennäköisyyksien virhettä. Se ei ole oikein ennustettujen jaksojen osuus.'
          : 'The score measures how close probabilities came to what happened. It is separate from the percentage of events detected.'}
      </p>
      <div className="benchmark-config">
        <h3>{fi ? 'Osumat ja väärät hälytykset' : 'Hits, misses and false alarms'}</h3>
        <label>
          {fi ? 'Todennäköisyysraja' : 'Count a forecast from'}
          <select name="probabilityCutoff" value={cut} onChange={(e) => setCut(+e.target.value)}>
            {checks.levels.map((v, i) => (
              <option key={v} value={i}>
                {v}%
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="hint">
        {fi
          ? `Tapahtuma ennustetaan, kun sen todennäköisyys on vähintään ${threshold}.`
          : `Count an event as predicted when its chance reaches ${threshold}.`}
      </p>
      <table className="numbers calls">
        <thead>
          <tr>
            <th>{fi ? 'Tulos' : 'Outcome'}</th>
            {names.map((v) => (
              <th key={v} scope="col">
                {v}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {(['hits', 'misses', 'falseAlarms'] as const).map((field, i) => (
            <tr key={field}>
              <th scope="row">
                {
                  (fi
                    ? ['Osumat', 'Ei ennustettu', 'Väärät hälytykset']
                    : ['Hits', 'Misses', 'False alarms'])[i]
                }
              </th>
              <td>{total(a[field])}</td>
              <td>{total(b[field])}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <details>
        <summary>{fi ? 'Aineisto ja epävarmuus' : 'Evidence and limitations'}</summary>
        <p className="hint">
          {fi
            ? `Aineistosta puuttui ${trial.missing_forecast} ennustetta ja ${trial.missing_reading} muuta jaksoa jäi pois puutteellisten havaintojen vuoksi. Paikallinen malli oppi 25.3.2026 mennessä saaduista havainnoista. Samat havaintotunnit voivat toistua eri ennusteissa.`
            : `There were ${trial.missing_forecast} missing forecasts and ${trial.missing_reading} additional windows without complete readings. The model learned from readings through 25 March 2026. Several forecasts can share the same observations.`}
        </p>
        <p className="hint">
          {fi
            ? 'Sää oli osin ennestään tuttua. Ennusteet laskettiin arkistoaineistosta ilman suoria piste-ennusteita tai tutkaa. Tulos ei aseta sääpalveluita paremmuusjärjestykseen.'
            : 'These simulated forecasts use archived models. We had seen some of this weather before. The test excludes live point forecasts and radar and cannot rank weather services.'}
        </p>
        <p className="hint">
          {fi
            ? 'Brier-pistemäärän paraneminen mallien ääniin verrattuna, 98,33 prosentin välit'
            : 'Improvement in Brier score over the provider vote, with 98.33% intervals'}
        </p>
        <ul className="study-intervals">
          {(['7', '14'] as const).map((k) => (
            <li key={k}>
              {k} {fi ? 'päivän jaksot' : 'day blocks'} ·{' '}
              {trial.intervals[k].map((v) => num(v, lang, 5)).join(' – ')}
            </li>
          ))}
        </ul>
      </details>
      <div className="study-links">
        <External href="https://github.com/milimithrandir/luoto-weather/blob/main/docs/helsinki-windows.md">
          {fi ? 'Menetelmä ja tulokset' : 'Method and results'}
        </External>
        <External href="https://github.com/milimithrandir/luoto-weather/tree/main/artifacts/evaluation/windows">
          {fi ? 'Kaikki jaksot' : 'All windows'}
        </External>
      </div>
    </div>
  )
}
