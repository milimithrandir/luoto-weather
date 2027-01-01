import { useState } from 'react'
import type { Lang } from '../core/types.ts'
import { num } from './format.ts'
import { External } from './Shell.tsx'

const repo = 'https://github.com/milimithrandir/luoto-weather'
type Value = number | null
type Method = { brier: Value; mean: Value; bins: Value[][]; counts: number[][] }
type Card = {
  n: number
  possible: number
  events: number
  noMeasurement: number
  noForecast: number
  methods: Method[]
}
type RiskData = {
  offer: boolean
  helsinki: boolean
  locations: Record<string, string>
  checks: Record<string, { decision: string; failures: string[]; intervals: Value[][] }>
  cutoffs: number[]
  edges: number[]
  cards: Record<string, Card>
}

export function RiskStudy({
  lang,
  data,
  helsinkiOnly,
}: {
  lang: Lang
  data: RiskData
  helsinkiOnly: boolean
}) {
  const fi = lang === 'fi'
  const [level, setLevel] = useState('1')
  const [site, setSite] = useState(helsinkiOnly ? 'helsinki' : 'regional')
  const [day, setDay] = useState('all')
  const [method, setMethod] = useState(0)
  const card = data.cards[[level, site, day].join('/')]
  const check = data.checks[level]
  const primary = site === 'regional' && day === 'all'
  const [test, simple, family] = card.methods
  const selected = card.methods[method]
  const labels = fi
    ? ['Luoto · koe', 'Suppea malli', 'Malliperheet', 'Kaikki mallit', 'Aseman historia']
    : ['Luoto trial', 'Simpler fit', 'Model families', 'All models', 'Site history']
  const fmt = (n: Value, d = 5) => num(n ?? undefined, lang, d)
  const pct = (n: Value, d = 1) => (n == null ? '–' : fmt(n * 100, d) + '%')
  const frac = (a: Value, b: Value) => pct(a != null && b ? a / b : null)
  const threshold = fmt(Number(level), 1) + ' mm'
  const desc = fi ? 'vähintään ' + threshold + ' tunnissa' : 'at least ' + threshold + ' in one hour'
  const diff = family.brier != null && test.brier != null ? family.brier - test.brier : null
  const errorDiff = diff != null && family.brier ? Math.abs(diff / family.brier) : null
  const local = site === 'helsinki'
  const available = local ? data.helsinki : data.offer
  const support = check.decision === 'lower_fitted' || check.decision === 'lower_family'
  return (
    <div className="benchmark risk-study">
      <h2>{fi ? 'Sateen todennäköisyys' : 'Hourly precipitation risk'}</h2>
      <p className="subtle">
        {fi
          ? 'Huhti–joulukuu 2026 · 54 viiden päivän ennustetta'
          : 'April–December 2026 · 54 five-day forecasts'}
      </p>
      <p className="hint">
        {fi
          ? 'Kuinka hyvin ennustettu todennäköisyys vastasi sademittarin havaintoja? Lumi on mukana vesiarvona.'
          : 'How well did the probabilities match the gauges? Snow counts as its liquid equivalent.'}
      </p>
      {helsinkiOnly && (
        <p className="risk-decision">
          {fi
            ? 'Helsinki Kaisaniemi · Vain tutkimuskäytössä. Suppea malli oli tarkempi molemmilla saderajoilla viiden päivän vertailussa.'
            : 'Helsinki Kaisaniemi · Research only. The simpler fit scored better at both thresholds over five days.'}
        </p>
      )}
      {!helsinkiOnly && !data.offer && (
        <p className="risk-decision">
          {fi
            ? 'Vain tutkimuskäytössä. Suppea malli oli tarkempi molemmilla saderajoilla. Millimetrin rajalla kokeen etu malliperheisiin nähden jäi osoittamatta.'
            : 'Research only. The simpler fit scored better at both thresholds. At 1 mm, the trial showed no clear advantage over the family vote.'}
        </p>
      )}
      <div className="benchmark-config">
        <label>
          {fi ? 'Sademäärä tunnissa' : 'Hourly amount'}
          <select name="rainEvent" value={level} onChange={(e) => setLevel(e.target.value)}>
            {['0.1', '1'].map((k) => (
              <option key={k} value={k}>
                ≥ {fmt(Number(k), 1)} mm
              </option>
            ))}
          </select>
        </label>
        {!helsinkiOnly && (
          <label>
            {fi ? 'Mittauspaikka' : 'Gauge'}
            <select name="rainStation" value={site} onChange={(e) => setSite(e.target.value)}>
              <option value="regional">{fi ? 'Viisi mittauspaikkaa' : 'Five gauges together'}</option>
              {Object.entries(data.locations).map(([k, name]) => (
                <option key={k} value={k}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          {fi ? 'Ennustejakso' : 'Forecast period'}
          <select name="rainDay" value={day} onChange={(e) => setDay(e.target.value)}>
            <option value="all">{fi ? 'Viisi päivää' : 'Five days'}</option>
            {[1, 2, 3, 4, 5].map((k) => (
              <option value={k} key={k}>
                {fi ? k + '. päivä' : 'Day ' + k}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="study-verdict" aria-live="polite">
        <h3>
          {card.events} / {card.n} {fi ? 'tuntia · ' : 'hours · '}
          {desc}
        </h3>
        <p>
          {fi ? 'Havaittu osuus' : 'Observed frequency'} {frac(card.events, card.n)} ·{' '}
          {fi ? 'Kokeen keskiarvo' : 'Trial mean'} {pct(test.mean)}
        </p>
        {diff === 0 && (
          <p>
            {fi
              ? 'Kokeen ja malliperheiden pisteet olivat samat.'
              : 'The trial and the family vote had equal scores.'}
          </p>
        )}
        {errorDiff != null && diff != null && diff !== 0 && (
          <p>
            {fi
              ? 'Luodon Brier-pistemäärä oli ' +
                pct(errorDiff) +
                (diff >= 0 ? ' pienempi' : ' suurempi') +
                ' kuin malliperheiden arviossa.'
              : 'The trial Brier score was ' +
                pct(errorDiff) +
                (diff >= 0 ? ' lower' : ' higher') +
                ' than the family vote.'}
          </p>
        )}
        {test.brier != null && simple.brier != null && test.brier > simple.brier && (
          <p>
            {fi ? 'Suppea malli sai paremman tuloksen.' : 'The simpler fit scored better on these hours.'}
          </p>
        )}
        {primary && check.decision === 'inconclusive' && (
          <p>
            {fi
              ? 'Kokeen ja malliperheiden ero jäi epävarmaksi.'
              : 'The difference from the family vote was inconclusive.'}
          </p>
        )}
        {local && (
          <p>
            {fi
              ? 'Helsingin säätä oli tutkittu jo aiemmin. Luvut ovat kuvailevia.'
              : 'These Helsinki measurements had already been studied. The figures are descriptive.'}
          </p>
        )}
      </div>
      <table className="numbers risk-scores">
        <thead>
          <tr>
            <th>{fi ? 'Ennuste' : 'Forecast'}</th>
            <th>Brier</th>
            <th>{fi ? 'Keskiarvo' : 'Mean risk'}</th>
          </tr>
        </thead>
        <tbody>
          {card.methods.map((v, i) => (
            <tr key={i}>
              <th scope="row">{labels[i]}</th>
              <td>{fmt(v.brier)}</td>
              <td>{pct(v.mean)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="hint">
        {fi
          ? 'Pienempi Brier-pistemäärä on parempi. Se on todennäköisyyden ja toteuman (0 tai 1) erotuksen neliön keskiarvo.'
          : 'A lower Brier score is better. It averages the squared gap between the forecast probability and the outcome (0 or 1).'}
      </p>
      <p className="hint">
        {fi ? 'Mukana' : 'Matched'} {card.n} / {card.possible} ·{' '}
        {fi ? 'Puuttuvia havaintoja' : 'Missing readings'} {card.noMeasurement} ·{' '}
        {fi ? 'Puuttuvia ennusteita' : 'Missing forecasts'} {card.noForecast}
      </p>
      {primary && (
        <details className="risk-interv">
          <summary>{fi ? 'Kuinka varma ero on?' : 'How certain is the difference?'}</summary>
          <p>
            {fi
              ? 'Malliperheiden pistemäärä miinus Luodon tulos. Positiiviset arvot suosivat Luotoa. Molempien saderajojen vertailuissa käytetään 97,5 prosentin välejä.'
              : 'Family vote minus trial score. Positive values favour Luoto. Both thresholds use 97.5% intervals.'}
          </p>
          <ul className="study-intervals">
            {check.intervals.map(([a, b], i) => (
              <li key={i}>
                {i ? 30 : 15} {fi ? 'päivän jaksot' : 'day blocks'} · {fmt(a, 6)}
                {fi ? ' … ' : ' to '}
                {fmt(b, 6)}
              </li>
            ))}
          </ul>
          <p>
            {support
              ? fi
                ? 'Molemmat välit ovat samalla puolella nollaa.'
                : 'Both intervals are on the same side of zero.'
              : check.decision === 'insufficient_coverage'
                ? fi
                  ? 'Aineiston kattavuus ei riitä.'
                  : 'Coverage was insufficient.'
                : fi
                  ? 'Ero jäi epävarmaksi.'
                  : 'The difference was inconclusive.'}
          </p>
        </details>
      )}
      <details className="risk-counts">
        <summary>{fi ? 'Osumat ja väärät hälytykset' : 'Hits, misses and false alarms'}</summary>
        <div className="benchmark-config">
          <label>
            {fi ? 'Tarkasteltava ennuste' : 'Forecast to inspect'}
            <select name="rainMethod" value={method} onChange={(e) => setMethod(Number(e.target.value))}>
              {labels.map((v, i) => (
                <option value={i} key={i}>
                  {v}
                </option>
              ))}
            </select>
          </label>
        </div>
        <p>
          {fi
            ? 'Osuma tarkoittaa, että ennuste saavutti valitun todennäköisyysrajan ja sademäärä oli ' +
              desc +
              '. Nämä rajat eivät ole säävaroituksia.'
            : 'A hit means the forecast reached the listed probability and the gauge recorded ' +
              desc +
              '. These cutoffs are for comparison only.'}
        </p>
        <table className="numbers risk-alarms">
          <thead>
            <tr>
              <th>{fi ? 'Raja' : 'Cutoff'}</th>
              <th>{fi ? 'Osumat' : 'Hits'}</th>
              <th>{fi ? 'Ohitukset' : 'Misses'}</th>
              <th>{fi ? 'Väärät' : 'False alarms'}</th>
            </tr>
          </thead>
          <tbody>
            {selected.counts.map(([hits, misses, falseAlarms], i) => (
              <tr key={i}>
                <th scope="row">≥ {pct(data.cutoffs[i], 0)}</th>
                <td>{hits}</td>
                <td>{misses}</td>
                <td>{falseAlarms}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          {fi
            ? 'Kuinka usein sade toteutui kussakin ennusteryhmässä? Ryhmän alaraja on mukana. Viimeinen ryhmä sisältää myös 100 %.'
            : 'How often did the event occur within each forecast range? Each includes its lower bound. The last also includes 100%.'}
        </p>
        <table className="numbers risk-bins">
          <thead>
            <tr>
              <th>{fi ? 'Riski' : 'Range'}</th>
              <th>{fi ? 'Tunnit' : 'Hours'}</th>
              <th>{fi ? 'Ennuste' : 'Forecast'}</th>
              <th>{fi ? 'Havainnot' : 'Actual'}</th>
            </tr>
          </thead>
          <tbody>
            {selected.bins.map(([n, yes, prob], i) => (
              <tr key={i}>
                <th scope="row">
                  {Math.round(data.edges[i] * 100)}–{pct(data.edges[i + 1], 0)}
                </th>
                <td>{n}</td>
                <td>{pct(prob)}</td>
                <td>{frac(yes, n)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      <details className="risk-method">
        <summary>{fi ? 'Miten ennusteet eroavat?' : 'How do the forecasts differ?'}</summary>
        <p>
          {fi
            ? 'Malliperheiden arviossa saman tuottajan mallit jakavat yhden äänen. Kaikki mallit -arviossa kullakin mallilla on oma ääni. Aseman historia kuvaa tapahtuman osuutta harjoitusjaksolla.'
            : 'The family vote gives each provider equal weight. The all-model vote counts each product equally. Site history is the event rate during training.'}
        </p>
        <p>
          {fi
            ? 'Suppea malli oppi sademäärän keskiarvosta, malliperheiden äänistä, paikasta ja vuodenajasta. Luodon kokeessa käytettiin lisäksi yksittäisiä malleja, vuorokaudenaikaa ja muita saderajoja. Sovitus päättyi 25.3.2026.'
            : 'The simpler fit uses the average amount, family vote, season and site. The trial adds individual models, time of day and other thresholds. Training ended on 25 March 2026.'}
        </p>
        <p>
          {fi
            ? 'Vertailu koskee mittauspisteen tuntisadetta. Se ei aseta sääpalveluita paremmuusjärjestykseen.'
            : 'This compares hourly gauge probabilities. The study does not rank weather services.'}
        </p>
      </details>
      <p className="hint risk-availability">
        {available
          ? fi
            ? 'Molemmat saderajat läpäisivät käyttöönoton ehdot. Aseman arviot näytetään erikseen.'
            : 'Both thresholds passed the release rules. Gauge estimates are shown separately.'
          : fi
            ? 'Molempien saderajojen piti täyttää kaikki ehdot. Varsinainen ennuste säilyi ennallaan.'
            : 'Both thresholds had to pass every check before release. The live forecast is unchanged.'}
      </p>
      <div className="study-links">
        <External href={repo + '/blob/main/docs/rain-risk.md'}>
          {fi ? 'Tulokset ja rajoitukset' : 'Results and limitations'}
        </External>
        <External href={repo + '/blob/b917e4b/docs/rain-risk-plan.md'}>
          {fi ? 'Ennalta sovitut säännöt' : 'Rules set in advance'}
        </External>
      </div>
    </div>
  )
}
