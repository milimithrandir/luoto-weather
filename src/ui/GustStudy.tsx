import { useState } from 'react'
import type { Lang } from '../core/types.ts'
import { ErrorBars } from './Scores.tsx'
import { EventComparison } from './DetectionTable.tsx'
import { num } from './format.ts'
import { External } from './Shell.tsx'
import study from '../../artifacts/evaluation/gusts/results.json' with { type: 'json' }

const speedCuts = ['8', '10', '12', '15', '20'] as const
const chanceCuts = ['10', '25', '50'] as const

export function GustStudy({ lang }: { lang: Lang }) {
  const fi = lang === 'fi'
  const [chance, setChance] = useState(true)
  const [simple, setSimple] = useState(false)
  const [level, setLevel] = useState(1)
  const [day, setDay] = useState(0)
  const gust = study.hourly.by_day
  const windows = study.windows.by_day
  const info = chance ? study.windows : study.hourly
  const speedBase = simple ? 'basic' : 'original'
  const chanceBase = simple ? 'basic' : 'vote'
  const cuts = chance ? chanceCuts : speedCuts
  const unit = chance ? '%' : ' m/s'
  const tables = chance
    ? [windows[day].model, windows[day][chanceBase]].map((row) => row.detections[chanceCuts[level]])
    : [gust[day].model, gust[day][speedBase]].map((row) => row.detections[speedCuts[level]])
  const names = [
    fi ? 'Koemalli' : 'Test model',
    simple
      ? fi
        ? 'Perusmalli'
        : 'Basic'
      : chance
        ? fi
          ? 'Mallien äänet'
          : 'Vote'
        : fi
          ? 'Alkuperäinen'
          : 'Original',
  ]
  const fmt = (n: number) => n.toLocaleString(fi ? 'fi-FI' : 'en-US')
  const label = (index: number) => (index ? (fi ? index + '. pv' : 'Day ' + index) : fi ? 'Kaikki' : 'All')
  const points = gust.map((s, i) => ({
    label: label(i),
    values: chance ? [windows[i].model.brier, windows[i][chanceBase].brier] : [s.model.mae, s[speedBase].mae],
  }))
  const [a, b] = points[0].values
  const difference = num(Math.abs(100 * (1 - a / b)), lang, 1) + '%'
  const amount = fi
    ? a < b
      ? difference + ' pienempi'
      : difference + ' suurempi'
    : a < b
      ? difference + ' lower'
      : difference + ' higher'
  return (
    <div className="benchmark window-study gust-study">
      <div className="bench-tools">
        <h2>Helsinki Kaisaniemi</h2>
        <select
          name="gustMetric"
          aria-label={fi ? 'Puuskatesti' : 'Gust test'}
          value={chance ? 'chance' : 'peak'}
          onChange={(e) => {
            setChance(e.target.value === 'chance')
            setLevel(1)
          }}
        >
          <option value="chance">{fi ? 'Puuska ≥10 m/s · 3 t' : 'Gust ≥10 m/s · 3 h'}</option>
          <option value="peak">{fi ? 'Suurin puuska · 1 t' : 'Peak gust · 1 h'}</option>
        </select>
      </div>
      <p className="subtle">
        {fi ? '266 ennustepäivää 3.4.–24.12.2026' : '266 forecast dates, 3 Apr – 24 Dec 2026'} · {fmt(info.n)}{' '}
        / {fmt(info.possible)}
      </p>
      <div className="study-verdict" aria-live="polite">
        <strong>
          {chance
            ? fi
              ? 'Liian vähän kokonaisia jaksoja.'
              : 'Too few complete periods to rely on this estimate.'
            : fi
              ? 'Paikallinen malli jätti useampia kovia puuskia ennustamatta.'
              : 'The local correction missed more strong gusts.'}
        </strong>
        <p>
          {chance
            ? fi
              ? 'Vain 83,9 % jaksoista voitiin tarkistaa. Tavoite oli 90 %. Ennusteessa ei näytetä tätä todennäköisyyttä.'
              : 'Only 83.9% of periods could be checked. We required 90%, so this probability stays out of the report.'
            : fi
              ? 'Kun puuska oli vähintään 15 m/s, alkuperäinen ennuste osui 139 kertaa ja paikallinen 59 kertaa. Luoto käyttää alkuperäistä ennustetta.'
              : 'Of 407 cases reaching 15 m/s, the original caught 139 and the local version caught 59. Luoto keeps the original forecast.'}
        </p>
        <p>
          {chance
            ? fi
              ? 'Todennäköisyys, että puuska saavuttaa vähintään 10 m/s kolmen tunnin aikana. Raja ei ole varoitusraja.'
              : 'The chance of a gust reaching 10 m/s at any time in three hours. This is a planning threshold, separate from official warnings.'
            : fi
              ? 'Tunnin suurin kolmen sekunnin keskituuli. Kaikki kuusi kymmenen minuutin havaintoa vaaditaan.'
              : 'The strongest three-second gust in an hour. All six ten-minute readings must be present.'}
        </p>
      </div>
      <div className="benchmark-config">
        <div>
          <h3>
            {chance
              ? fi
                ? 'Brier-pistemäärä'
                : 'Brier score'
              : fi
                ? 'Keskimääräinen virhe · m/s'
                : 'Mean absolute error · m/s'}
          </h3>
          <span className="muted">{fi ? 'Pienempi on parempi.' : 'Lower is better.'}</span>
        </div>
        <label>
          {fi ? 'Vertailukohta' : 'Compare with'}
          <select
            name="gustReference"
            value={simple ? 'basic' : 'original'}
            onChange={(e) => setSimple(e.target.value === 'basic')}
          >
            <option value="original">
              {chance ? (fi ? 'Mallien äänet' : 'Provider vote') : fi ? 'Alkuperäinen' : 'Original'}
            </option>
            <option value="basic">{fi ? 'Perusmalli' : 'Basic calibration'}</option>
          </select>
        </label>
      </div>
      <p className="hint" aria-live="polite">
        {fi
          ? `Paikallisen mallin virhe oli vertailussa ${amount}.`
          : `The local model’s error was ${amount} on matched cases.`}
      </p>
      <ErrorBars lang={lang} digits={chance ? 4 : 2} names={names} rows={points} />
      <p className="hint">
        {simple
          ? fi
            ? 'Perusmalli käyttää samoja aiempia havaintoja ja yhtä ennusteen tunnuslukua.'
            : 'The basic correction uses the same earlier observations and only the centre of the forecasts.'
          : chance
            ? fi
              ? 'Jokaisen ennustekeskuksen ääni painaa yhtä paljon. Pistemäärä mittaa todennäköisyyden virhettä.'
              : 'The vote gives each forecast provider equal influence. This score measures probability error.'
            : fi
              ? 'Alkuperäinen ennuste perustuu ennustekeskusten mediaaniin. Se on vähintään keskituulen suuruinen.'
              : 'The original takes the median across providers and cannot fall below the sustained wind.'}
      </p>
      <div className="benchmark-config">
        <label>
          {fi ? 'Ennustepäivä' : 'Lead day'}
          <select name="gustDay" value={day} onChange={(e) => setDay(Number(e.target.value))}>
            {points.map((r, j) => (
              <option value={j} key={r.label}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {chance ? (fi ? 'Todennäköisyysraja' : 'Call a gust from') : fi ? 'Puuskaraja' : 'Gust threshold'}
          <select name="gustLevel" value={level} onChange={(e) => setLevel(Number(e.target.value))}>
            {cuts.map((v, j) => (
              <option value={j} key={j}>
                ≥{v + unit}
              </option>
            ))}
          </select>
        </label>
      </div>
      <EventComparison lang={lang} names={names} rows={tables} />
      <p className="hint">
        {chance
          ? fi
            ? `Puuska ennustettiin, kun 10 m/s:n puuskan todennäköisyys oli vähintään ${cuts[level]}%.`
            : `Count a gust of 10 m/s as predicted when its chance reached ${cuts[level]}%.`
          : fi
            ? `Tunnin suurinta puuskaa verrataan rajaan ${cuts[level]} m/s. `
            : `This counts hourly peak gusts of at least ${cuts[level]} m/s. `}
      </p>
      <details>
        <summary>{fi ? 'Otos ja epävarmuus' : 'Sample and uncertainty'}</summary>
        <p className="hint">
          {fi
            ? `Eri ajankohtia oli ${fmt(info.distinct)}. Sama havainto voi esiintyä viidessä ennusteessa. Ennuste puuttui ${fmt(info.missing_forecast)} kertaa ja havainto lisäksi ${fmt(info.missing_reading)} kertaa.`
            : `There were ${fmt(info.distinct)} distinct periods. Up to five forecasts share one observation. ${fmt(info.missing_forecast)} forecasts were missing and another ${fmt(info.missing_reading)} lacked complete readings.`}
        </p>
        <p className="hint">
          {fi
            ? 'Virheen pieneneminen alkuperäiseen verrattuna. 97,5 prosentin epävarmuusvälit viikon ja kahden viikon jaksoilla. Positiivinen arvo suosii paikallista mallia.'
            : 'Reduction in error against the original reference. Positive values favour the local model. The 97.5% intervals use blocks of one and two weeks.'}
        </p>
        <table className="numbers">
          <tbody>
            {(['7', '14'] as const).map((k) => (
              <tr key={k}>
                <th scope="row">
                  {k} {fi ? 'vrk' : 'days'}
                </th>
                <td>
                  {info.intervals[k].map((v) => num(v, lang, chance ? 4 : 3)).join(' … ')}
                  {chance ? '' : ' m/s'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      <p className="hint">
        {fi
          ? 'Mallien uusinta. Testissä ei käytetty muiden sääpalvelujen lopullisia ennusteita.'
          : 'Model replay. The comparison excludes the final forecasts shown in other weather apps.'}{' '}
        <External href="https://github.com/milimithrandir/luoto-weather/tree/main/artifacts/evaluation/gusts">
          {fi ? 'Menetelmä ja aineisto' : 'Method and data'}
        </External>
      </p>
    </div>
  )
}
