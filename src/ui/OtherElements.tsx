import type { Lang } from '../core/types.ts'
import type { Metric } from './Hourly.tsx'
import { num } from './format.ts'
import { ErrorBars } from './Scores.tsx'
import { External } from './Shell.tsx'
import points from '../data/pointAgreement.json' with { type: 'json' }

const home = 'https://github.com/milimithrandir/luoto-weather'
type Agreements = { temp: number; wind: number; rain: number; n: number; events: number }
type Accuracy = { mae: number; bias: number; rmse: number }
type EventStats = { hits: number; misses: number; false_alarms: number; below: number; csi: number | null }
type Sample = { n: number; luoto: Accuracy; met: Accuracy }
type Study = {
  all: Sample & {
    decision: string
    ci7: number[]
    ci14: number[]
    possible: number
    distinct_hours: number
    gain: number
    closer: number
    farther: number
    ties: number
    events?: Record<string, { luoto: EventStats; met: EventStats }>
  }
  first: Sample
  second: Sample
  shared: Sample
}
const digits = (v: number, lang: Lang) => num(v, lang, 3)
export function PointCheck({ lang, metric }: { lang: Lang; metric: Metric }) {
  const fi = lang === 'fi'
  const { recent, archive }: { recent: Agreements; archive?: Agreements } = points
  const label = metric === 'temp' ? '°C' : metric === 'wind' ? 'm/s' : 'mm'
  const tally = (s: Agreements) => s[metric] + ' / ' + s.n
  return (
    <details>
      <summary>{fi ? 'Vastaako hila piste-ennustetta?' : 'Does the grid match the point forecast?'}</summary>
      <p className="hint">
        {fi
          ? 'Erillinen tarkistus Helsingin keskustassa. MET Norwayn Locationforecast-palvelun ja saman tunnin hilan arvot erosivat enintään'
          : 'In a separate check in central Helsinki, the following counts agreed with MET Norway’s Locationforecast to within'}{' '}
        {num(0.05, lang, 2)} {label}.
      </p>
      <ul className="study-intervals">
        <li>
          {fi ? 'Tuore hila' : 'Recent grid'} · {tally(recent)}
        </li>
        {archive && (
          <li>
            {fi ? 'Arkistoitu hila' : 'Archived grid'} · {tally(archive)}
          </li>
        )}
      </ul>
      <p className="hint">
        {metric === 'rain' &&
          (fi
            ? 'Tuore hila ja piste-ennuste erosivat 0,1 mm:n saderajan ylityksestä ' +
              recent.events +
              ' tunnilla. '
            : 'The recent grid and the point service disagreed on whether at least 0.1 mm would fall on ' +
              recent.events +
              ' occasions. ')}
        {archive &&
          (fi
            ? 'Samaa piste-ennustetta verrattiin kahteen hilaan. '
            : 'Some point forecasts were checked against both grids. ')}
        {fi
          ? 'Tarkistus ei mittaa toteutunutta säätä. Historiavertailu koskee hilaennustetta.'
          : 'This checks the two forecast feeds. It uses no observations. The historical scores refer to the grid.'}
      </p>
      <External
        href={home + '/tree/main/artifacts/evaluation/archives/' + (metric === 'temp' ? 'point' : 'elements')}
      >
        {fi ? 'Tarkistuksen aineisto' : 'Point check data'}
      </External>
    </details>
  )
}

function verdict(decision: string, fi: boolean) {
  if (decision === 'insufficient_coverage')
    return fi ? 'Kattavuus jäi alle 90 prosentin.' : 'Coverage fell below the 90% requirement.'
  if (decision === 'lower_met') return fi ? 'MET Norwayn virhe oli pienempi.' : 'MET Norway had lower error.'
  if (decision === 'lower_luoto') return fi ? 'Luodon virhe oli pienempi.' : 'Luoto had lower error.'
  return fi ? 'Aineisto ei osoittanut selvää eroa.' : 'The difference was inconclusive.'
}

export function OtherElements({
  lang,
  metric,
  study,
}: {
  lang: Lang
  metric: 'wind' | 'rain'
  study: Study
}) {
  const fi = lang === 'fi'
  const wind = metric === 'wind'
  const unit = wind ? 'm/s' : 'mm'
  const label = wind ? (fi ? 'Keskituuli' : 'Wind speed') : fi ? 'Tunnin sademäärä' : 'Hourly precipitation'
  const s = study.all
  const [ours, theirs] = [s.luoto, s.met]
  const heavy = s.events?.['1.0']
  const [l, r] = [study.shared.luoto.mae, study.shared.met.mae]
  const rowNames = fi ? ['Kaikki', '1. vrk', '2. vrk'] : ['All', 'Day 1', 'Day 2']
  return (
    <div className="secondary-study" aria-live="polite">
      <p className="subtle">
        {label} · {fi ? '84 ennustepäivää 1.10.–23.12.2026' : '84 forecast dates, 1 Oct – 23 Dec 2026'}
      </p>
      <div className="benchmark-config">
        <div>
          <h3>
            {fi ? 'Keskimääräinen itseisarvovirhe' : 'Mean absolute error'} · {unit}
          </h3>
          <span className="muted">
            {fi ? 'Pienempi luku on parempi.' : 'Lower is better.'} {s.n} / {s.possible}{' '}
            {fi ? 'ennusteparia' : 'matched forecasts'}
          </span>
        </div>
      </div>
      <ErrorBars
        lang={lang}
        digits={3}
        names={[fi ? 'Luoto, arkistoajo' : 'Luoto replay', 'MET Norway · 1 km']}
        rows={[s, study.first, study.second].map((e, i) => ({
          label: rowNames[i],
          values: [e.luoto.mae, e.met.mae],
        }))}
      />
      <div className="study-verdict">
        <h3>{verdict(s.decision, fi)}</h3>
        <p>
          {s.decision === 'insufficient_coverage' &&
            (fi ? 'Näistä luvuista ei voi nimetä voittajaa. ' : 'This sample cannot establish a winner. ')}
          {fi ? 'Lähempänä havaintoa' : 'Closer to the observation'} · Luoto {s.closer}, MET Norway{' '}
          {s.farther}, {fi ? 'tasan' : 'tied'} {s.ties}.
        </p>
      </div>
      <p className="hint">
        {wind
          ? fi
            ? 'Kymmenen minuutin keskituuli 10 metrin korkeudella. Yhden kaupunkiaseman havainnot eivät edusta koko kaupunkia.'
            : 'The target is 10-minute mean wind at 10 m. Wind at one urban station can differ from conditions across the grid cell.'
          : fi
            ? 'Mukana ovat myös kuivat tunnit ja lumisateen vesiarvo. Piste-ennusteen sademäärä voi erota hilan arvosta.'
            : 'Dry hours and the water equivalent of snow both count. Point forecasts can differ from the grid for precipitation.'}
      </p>
      {s.events && (
        <div className="rain-events">
          <h3>{fi ? 'Sateen osumat ja hudit' : 'Rain and snow detection'}</h3>
          {heavy && (
            <p className="hint">
              {fi ? 'Vähintään 1 mm:n sadetunteja' : 'Hours with at least 1 mm observed'} ·{' '}
              {heavy.luoto.hits + heavy.luoto.misses}. {fi ? 'Osuivat oikeaan' : 'Correctly detected'} · Luoto{' '}
              {heavy.luoto.hits}, MET Norway {heavy.met.hits}.
            </p>
          )}
          {Object.entries(s.events).map(([threshold, v]) => (
            <table key={threshold} className="numbers">
              <thead>
                <tr>
                  <th scope="col">≥ {num(+threshold, lang, 1)} mm</th>
                  <th scope="col">Luoto</th>
                  <th scope="col">MET Norway</th>
                </tr>
              </thead>
              <tbody>
                {(['hits', 'misses', 'false_alarms', 'below', 'csi'] as const).map((field, index) => (
                  <tr key={field}>
                    <th scope="row">
                      {
                        (fi
                          ? ['Osumat', 'Ennustamatta', 'Väärät hälytykset', 'Oikein alle rajan', 'CSI']
                          : ['Hits', 'Missed events', 'False alarms', 'Correctly below', 'CSI'])[index]
                      }
                    </th>
                    {[v.luoto, v.met].map((q, i) => (
                      <td key={i}>{field === 'csi' ? num(q[field] ?? undefined, lang, 3) : q[field]}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ))}
          <p className="hint">
            {fi
              ? 'CSI kertoo, kuinka usein ennuste ja havainto ylittivät rajan yhdessä, kun vähintään toinen saavutti sen. Suurempi luku on parempi.'
              : 'The critical success index (CSI) is the share of hits among hours when either forecast or observation met the threshold. Higher is better.'}
          </p>
        </div>
      )}
      <details>
        <summary>{fi ? 'Aineisto ja epävarmuus' : 'Timing, coverage and uncertainty'}</summary>
        <p className="hint">
          {fi
            ? 'Vertailu koskee samoja päiviä kuin lämpötilatesti. MET Norwayn hila on klo 00 UTC ja Luodon lähtötiedot edelliseltä päivältä klo 12 UTC.'
            : 'This follow-up uses the temperature study dates. MET Norway used its 00 UTC grid. Luoto used the preceding day’s 12 UTC models.'}{' '}
          {fi ? 'Eri havaintotunteja' : 'Distinct hours'} · {s.distinct_hours}.
        </p>
        <p className="hint">
          {fi
            ? 'Positiivinen ero suosii Luotoa. Kolmelle suureelle laskettiin 98,33 %:n välit ottamalla kokonaisia viikkoja mukaan 10 000 kertaa.'
            : 'A positive difference favours Luoto. We resampled whole weeks 10,000 times and used 98.33% intervals to account for three comparisons.'}
        </p>
        <ul className="study-intervals">
          <li>
            {fi ? 'Ero' : 'Difference'} · {digits(s.gain, lang)} {unit}
          </li>
          {[s.ci7, s.ci14].map(([lo, hi], i) => (
            <li key={i}>
              {i ? 14 : 7} {fi ? 'päivän lohkot' : 'day blocks'} · {digits(lo, lang)} {fi ? '…' : 'to'}{' '}
              {digits(hi, lang)} {unit}
            </li>
          ))}
        </ul>
        <table className="numbers">
          <thead>
            <tr>
              <th scope="col">{unit}</th>
              <th scope="col">Luoto</th>
              <th scope="col">MET Norway</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">{fi ? 'Harha' : 'Mean bias'}</th>
              <td>{digits(ours.bias, lang)}</td>
              <td>{digits(theirs.bias, lang)}</td>
            </tr>
            <tr>
              <th scope="row">RMSE</th>
              <td>{digits(ours.rmse, lang)}</td>
              <td>{digits(theirs.rmse, lang)}</td>
            </tr>
            <tr>
              <th scope="row">
                {fi ? 'Yhteiset tunnit' : 'Shared hours'}
                <small>
                  MAE · {study.shared.n} {fi ? 'paria' : 'pairs'}
                </small>
              </th>
              <td>{digits(l, lang)}</td>
              <td>{digits(r, lang)}</td>
            </tr>
          </tbody>
        </table>
        <p className="hint">
          {fi
            ? 'Viimeinen rivi sisältää vain tunnit, joille saatiin lämpötila, tuuli ja sademäärä molemmista ennusteista ja havaintoasemalta.'
            : 'The last row uses only hours with temperature, wind and precipitation for both forecasts and the station.'}
        </p>
      </details>
      <PointCheck lang={lang} metric={metric} />
      <div className="study-links">
        <External href={home + '/blob/main/docs/other-elements.md'}>
          {fi ? 'Kaikki tulokset' : 'Results & limits'}
        </External>
        <External href={home + '/blob/f631646/docs/other-elements-plan.md'}>
          {fi ? 'Ennalta sovitut säännöt' : 'Pre-set rules'}
        </External>
        <External href={home + '/tree/main/artifacts/evaluation/archives/elements'}>
          {fi ? 'Aineisto' : 'Paired data'}
        </External>
      </div>
    </div>
  )
}
