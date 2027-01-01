import { useState } from 'react'
import { OtherElements, PointCheck } from './OtherElements.tsx'
import weather from '../../artifacts/evaluation/archives/elements/results.json' with { type: 'json' }
import { StationStudy } from './StationStudy.tsx'
import stations from '../data/regions.json' with { type: 'json' }
import { RiskStudy } from './RiskStudy.tsx'
import rainData from '../data/rainRisk.json' with { type: 'json' }
import { InstrumentStudy } from './InstrumentStudy.tsx'
import instrumentData from '../../artifacts/evaluation/instruments/scores.json' with { type: 'json' }
import { WeatherModels } from './WeatherModels.tsx'
import { GustStudy } from './GustStudy.tsx'
import { WindowStudy } from './WindowStudy.tsx'
import { FieldStudy } from './FieldStudy.tsx'
import { FlaskConical } from 'lucide-react'
import type { Lang, Model } from '../core/types.ts'
import { HELSINKI, sourceNames, type Place } from '../core/types.ts'
import { distance } from '../core/time.ts'
import { stationFor } from '../data/pointStations.ts'
import { isNum } from '../core/math.ts'
import { num } from './format.ts'
import { External } from './Shell.tsx'
import { DailyBenchmark, ErrorBars } from './Scores.tsx'
import { MetricSwitcher, type Metric } from './Hourly.tsx'
import met from '../../artifacts/evaluation/archives/comparison.json' with { type: 'json' }
import peers from '../data/peers.json' with { type: 'json' }
import supplement from '../data/sensitivity.json' with { type: 'json' }

const repo = 'https://github.com/milimithrandir/luoto-weather'
const dataLink = repo + '/tree/main/artifacts/evaluation/archives'
const planLink = repo + '/blob/72e549ab19186c406a22951acd838f96a3586565/docs/comparison-plan.md'

function Supplement({ lang }: { lang: Lang }) {
  const fi = lang === 'fi'
  const { displays, freezing } = supplement
  const labels = fi
    ? ['Pyöristämättä', '0,1° tarkkuus', '1° tarkkuus', 'Tunnit yhtä painavia', 'Päivät yhtä painavia']
    : ['Unrounded', 'Nearest 0.1°', 'Nearest 1°', 'Equal hours', 'Equal dates']
  const rows = fi
    ? ['Osumat', 'Väärät hälytykset', 'Ennustamatta jääneet', 'Oikein ennustettu ≥ 0°C']
    : ['Hits', 'False alarms', 'Misses', 'Correctly ≥ 0°C']
  return (
    <>
      <details className="precision">
        <summary>{fi ? 'Pyöristys ja toistuvat tunnit' : 'Rounding & repeated hours'}</summary>
        <p className="hint">
          {fi
            ? 'Teimme nämä lisätarkistukset nähtyämme tuloksen. Pyöristimme molemmat ennusteet samalla tavalla. Viimeiset rivit antavat saman painon kullekin havaintotunnille tai ennustepäivälle.'
            : 'We ran these checks after seeing the result. Both forecasts use the same rounding. The last two rows give equal weight to each distinct observation hour or each issue date.'}
        </p>
        <table className="numbers">
          <thead>
            <tr>
              <th>MAE · °C</th>
              <th>Luoto</th>
              <th>MET Norway</th>
            </tr>
          </thead>
          <tbody>
            {displays.map((v, i) => (
              <tr key={v.test}>
                <th>{labels[i]}</th>
                <td>{num(v.luoto, lang, 3)}</td>
                <td>{num(v.met, lang, 3)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      <details className="freezing">
        <summary>{fi ? 'Pakkasen ennustaminen' : 'Below-zero temperatures'}</summary>
        <p className="hint">
          {fi
            ? 'Luoto ennusti useampia pakkastunteja oikein, mutta myös vääriä hälytyksiä tuli enemmän. Vertailu koskee ilman lämpötilaa.'
            : 'Luoto caught more below-zero temperatures and raised more false alarms. This check uses unrounded air temperatures.'}
        </p>
        <table className="numbers">
          <thead>
            <tr>
              <th>{fi ? 'Tunnit' : 'Cases'}</th>
              <th>Luoto</th>
              <th>MET Norway</th>
            </tr>
          </thead>
          <tbody>
            {(['hit', 'false_alarm', 'miss', 'correct_negative'] as const).map((field, i) => (
              <tr key={field}>
                <th>{rows[i]}</th>
                {freezing.map((v) => (
                  <td key={v.forecast}>{v[field]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="hint">
          {fi
            ? 'Sama tunti voi esiintyä kahdessa ennusteessa. Tarkistus ei kerro tien liukkaudesta.'
            : 'The same hour can appear in two forecasts. This does not measure road icing.'}
        </p>
      </details>
    </>
  )
}

function Nordic({ lang }: { lang: Lang }) {
  const fi = lang === 'fi'
  const [metric, select] = useState<Metric>('temp')
  const m = met.primary
  const gap = num(Math.abs(m.gain), lang, 2) + '°C'
  const range = (values: number[]) =>
    num(values[0], lang, 3) + (fi ? ' … ' : ' to ') + num(values[1], lang, 3) + '°C'
  const sentence =
    String(met.decision) === 'lower_luoto'
      ? fi
        ? 'Luodon keskimääräinen virhe oli ' + gap + ' pienempi.'
        : 'Luoto’s mean absolute error was ' + gap + ' lower.'
      : String(met.decision) === 'lower_met'
        ? fi
          ? 'MET Norwayn keskimääräinen virhe oli ' + gap + ' pienempi.'
          : 'MET Norway’s mean absolute error was ' + gap + ' lower.'
        : fi
          ? 'Vertailu ei osoita luotettavaa eroa.'
          : 'This comparison did not establish a clear difference.'
  const blocks = [m, met.hours_1_24, met.hours_25_48]
  const labels = fi ? ['Kaikki', '1. vrk', '2. vrk'] : ['All', 'Day 1', 'Day 2']
  const weekly = peers.weekly
  const sides = [m.luoto, m.reference]
  return (
    <div className="benchmark nordic-study">
      <div className="bench-tools">
        <h2>Helsinki Kaisaniemi</h2>
        <MetricSwitcher lang={lang} value={metric} choose={select} />
      </div>
      {metric === 'temp' ? (
        <>
          <p className="subtle">
            {fi
              ? 'Lämpötila · 84 ennustepäivää 1.10.–23.12.2026'
              : 'Temperature · 84 forecast dates, 1 Oct – 23 Dec 2026'}
          </p>
          <div className="benchmark-config">
            <div>
              <h3>{fi ? 'Keskimääräinen itseisarvovirhe' : 'Mean absolute error'} · °C</h3>
              <span className="muted">
                {fi ? 'Pienempi luku on parempi.' : 'Lower is better.'} {m.n} / {m.possible}{' '}
                {fi ? 'ennusteparia' : 'matched forecasts'}
              </span>
            </div>
          </div>
          <ErrorBars
            lang={lang}
            digits={3}
            names={[fi ? 'Luoto, arkistoajo' : 'Luoto replay', 'MET Norway · 1 km']}
            rows={blocks.map((b, i) => ({ label: labels[i], values: [b.luoto.mae, b.reference.mae] }))}
          />
          <div className="study-verdict">
            <h3>{sentence}</h3>
            <p>
              {fi
                ? 'Luoto oli lähempänä havaintoa ' +
                  m.luoto_closer +
                  ' kertaa ja MET Norway ' +
                  m.reference_closer +
                  ' kertaa. Tasatuloksia oli ' +
                  m.tied +
                  '.'
                : 'Luoto was closer ' +
                  m.luoto_closer +
                  ' times and MET Norway ' +
                  m.reference_closer +
                  ' times. There were ' +
                  m.tied +
                  ' ties.'}
            </p>
          </div>
          <p className="hint">
            {fi
              ? 'Vertailussa käytettiin MET Norwayn pohjoismaista 1 km:n hilaennustetta. Luodon arkistoajosta puuttuvat tuoreet havainnot ja erilliset piste-ennusteet. Tulokset koskevat tätä asemaa ja ajanjaksoa.'
              : 'The reference is MET Norway’s 1 km Nordic forecast grid. The Luoto replay lacks live observations and separate point forecasts. These results apply to this station and season.'}
          </p>
          <details>
            <summary>{fi ? 'Samat ajankohdat ja aineiston kattavuus' : 'Timing & missing cases'}</summary>
            <p className="hint">
              {fi
                ? 'Aikaraja oli päivittäin klo 00.55 UTC. Luoto käytti edellisen päivän klo 12 UTC malliajoja. MET Norwayn klo 00 UTC ennuste hyväksyttiin vain, jos tiedosto luotiin ajoissa. Kaikkien mallien julkaisuhetkeä ei tiedetä. Samalta syksyltä on tehty muitakin vertailuja.'
                : 'The cutoff was 00:55 UTC. Luoto used the preceding day’s 12 UTC models. MET Norway had the newer 00 UTC run if its file was created by the cutoff. Some publication times are unknown. This autumn was also used for earlier checks.'}
            </p>
            <p className="hint">
              {fi
                ? 'Verrattiin seuraavia 48 tasatuntia. Sama havainto voi tarkistaa kahta eri aikaan laadittua ennustetta.'
                : 'Each issue covers the next 48 clock hours. The same reading can verify forecasts from two different dates.'}{' '}
              {fi ? 'Eri havaintotunteja' : 'Distinct hours'} · {m.unique_valid_hours}
            </p>
            <table className="numbers">
              <thead>
                <tr>
                  <th>{fi ? 'Jakso' : 'Period'}</th>
                  <th>{fi ? 'Mukana' : 'Included'}</th>
                  <th>{fi ? 'Puuttuu' : 'Missing'}</th>
                </tr>
              </thead>
              <tbody>
                {blocks.map((b, i) => (
                  <tr key={i}>
                    <th>{labels[i]}</th>
                    <td>{b.n}</td>
                    <td>{b.possible - b.n}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
          <details>
            <summary>{fi ? 'Epävarmuus ja viikkojen vaihtelu' : 'Uncertainty & weekly differences'}</summary>
            <p className="hint">
              {fi
                ? 'Positiivinen ero tarkoittaa Luodon pienempää virhettä. Arvioimme 95 %:n välit ottamalla kokonaisia viikkoja uudelleen mukaan 10 000 kertaa.'
                : 'A positive difference favours Luoto. We estimated 95% intervals by resampling whole weeks together 10,000 times.'}
            </p>
            <ul className="study-intervals">
              <li>
                {fi ? '7 päivän jaksot' : '7-day blocks'} · {range(m.ci7)}
              </li>
              <li>
                {fi ? '14 päivän jaksot' : '14-day blocks'} · {range(m.ci14)}
              </li>
            </ul>
            <table className="numbers">
              <thead>
                <tr>
                  <th>{fi ? 'Viikko alkaa' : 'Week starting'}</th>
                  <th>{fi ? 'Pareja' : 'Pairs'}</th>
                  <th>{fi ? 'Ero' : 'Difference'} · °C</th>
                </tr>
              </thead>
              <tbody>
                {weekly.map((w) => (
                  <tr key={w.from}>
                    <th>{w.from}</th>
                    <td>{w.n}</td>
                    <td>{num(w.gain ?? undefined, lang, 3)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
          <details>
            <summary>{fi ? 'Suuret virheet ja harha' : 'Large misses & bias'}</summary>
            <table className="numbers">
              <thead>
                <tr>
                  <th>°C</th>
                  <th>Luoto</th>
                  <th>MET Norway</th>
                </tr>
              </thead>
              <tbody>
                {(['bias', 'rmse', 'p90', 'worst'] as const).map((field, i) => (
                  <tr key={field}>
                    <th>
                      {
                        (fi
                          ? ['Harha', 'RMSE', '90. prosenttipiste', 'Suurin virhe']
                          : ['Bias', 'RMSE', '90th percentile', 'Worst miss'])[i]
                      }
                    </th>
                    {sides.map((s, k) => (
                      <td key={k}>{num(s[field], lang, 2)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="hint">
              {fi
                ? 'Harha kertoo, oliko ennuste keskimäärin liian lämmin vai kylmä. RMSE painottaa isoja virheitä.'
                : 'Positive bias means a forecast ran warm. Root mean square error (RMSE) gives extra weight to large misses.'}
            </p>
          </details>
          <Supplement lang={lang} />
          <PointCheck lang={lang} metric="temp" />
          <div className="study-links">
            <External href={repo + '/blob/main/docs/comparison.md'}>
              {fi ? 'Kaikki tulokset' : 'All results'}
            </External>
            <External href={planLink}>{fi ? 'Ennalta sovitut säännöt' : 'Pre-set rules'}</External>
            <External href={dataLink}>
              {fi ? 'Ennusteparit ja havainnot' : 'Forecasts & observations'}
            </External>
          </div>
        </>
      ) : (
        <OtherElements key={metric} lang={lang} metric={metric} study={weather[metric]} />
      )}
    </div>
  )
}

type WindowKey = keyof typeof peers.ranking.temp
const windows = Object.keys(peers.ranking.temp) as WindowKey[]
const period = (w: WindowKey, fi: boolean) =>
  w === 'full'
    ? fi
      ? 'Kaikki viisi päivää'
      : 'All five days'
    : w === 'hour_120'
      ? fi
        ? 'Viimeinen tunti'
        : 'Final hour'
      : fi
        ? w.slice(-1) + '. päivä'
        : 'Day ' + w.slice(-1)
function CommonHours({ lang }: { lang: Lang }) {
  const fi = lang === 'fi'
  const [field, choose] = useState<Metric>('temp')
  const [w, set] = useState<WindowKey>('full')
  const info = peers.ranking[field][w]
  const unit = field === 'wind' ? 'm/s' : field === 'rain' ? 'mm' : '°C'
  const rows = Object.entries(info.errors)
    .map(([id, error]) => ({
      id,
      error,
      name:
        id === 'luoto'
          ? 'Luoto'
          : id === 'mean'
            ? fi
              ? 'Mallien keskiarvo'
              : 'Model average'
            : sourceNames[id as Model],
    }))
    .sort((a, b) => (a.error ?? Infinity) - (b.error ?? Infinity))
  const max = Math.max(0.001, ...rows.map((v) => v.error).filter(isNum))
  return (
    <div className="benchmark common-study">
      <div className="bench-tools">
        <h2>Helsinki Kaisaniemi</h2>
        <MetricSwitcher value={field} lang={lang} choose={choose} />
      </div>
      <p className="subtle">
        {fi ? '1.10.–23.12.2026 · 84 viiden päivän arkistoajoa' : '1 Oct – 23 Dec 2026 · 84 five-day replays'}
      </p>
      <div className="benchmark-config">
        <div>
          <h3>
            {fi ? 'Keskimääräinen itseisarvovirhe' : 'Mean absolute error'} · {unit}
          </h3>
          <span className="muted">
            {info.n} {fi ? 'yhteistä ennustetta' : 'matched forecasts'} ·{' '}
            {fi ? 'Pienempi luku on parempi.' : 'Lower is better.'}
          </span>
        </div>
        <label>
          {fi ? 'Vertailujakso' : 'Comparison period'}
          <select name="peerWindow" value={w} onChange={(e) => set(e.target.value as WindowKey)}>
            {windows.map((k) => (
              <option key={k} value={k}>
                {period(k, fi)}
              </option>
            ))}
          </select>
        </label>
      </div>
      {info.n ? (
        <ol className="peer-board">
          {rows.map((row) => (
            <li key={row.id} className={row.id === 'luoto' ? 'ours' : ''}>
              <span>{row.name}</span>
              <div className="bar-well" aria-hidden="true">
                <div style={{ width: ((row.error ?? 0) / max) * 100 + '%' }} />
              </div>
              <b>{num(row.error ?? undefined, lang, 3)}</b>
            </li>
          ))}
        </ol>
      ) : (
        <p className="hint">
          {fi ? 'Ei yhteisiä havaintoja tälle jaksolle.' : 'No common readings for this period.'}
        </p>
      )}
      <p className="hint">
        {fi
          ? 'Jokainen rivi on laskettu samoille tunneille. Mukana ovat kaikki tuotteet, joilta saatiin lämpötila vähintään 90 %:lle viiden päivän tunneista. Keskiarvo käyttää kaikkia kullekin tunnille saatavilla olleita malleja.'
          : 'Every row uses the same hours. All products with at least 90% temperature coverage over the full horizon are included. The average uses every model available at each hour.'}
      </p>
      <p className="hint">
        {fi
          ? 'Luvut kuvaavat tuntivirheitä. Päivä on 24 peräkkäistä ennustetuntia. Mallit ja Luoto jakavat lähtötietoja.'
          : 'These are hourly errors, grouped into consecutive 24-hour periods. Luoto and the models share inputs.'}{' '}
        {field === 'rain' &&
          (fi ? 'Vertailussa on tunnin sademäärä.' : 'This compares one-hour precipitation totals.')}
      </p>
      <div className="study-links">
        <External href={repo + '/blob/main/artifacts/evaluation/archives/five-days.csv'}>
          {fi ? 'Kaikki vertailut · CSV' : 'All comparisons · CSV'}
        </External>
      </div>
    </div>
  )
}

export function Tests({ lang, children, place }: { lang: Lang; place: Place; children: React.ReactNode }) {
  const fi = lang === 'fi'
  const central = distance(place, HELSINKI) < 2.5
  const site = stationFor(place)
  const [view, setView] = useState(central ? 'windows' : 'stations')
  return (
    <section className="panel test-panel">
      <div className="test-heading">
        <div className="eyebrow">
          <FlaskConical size={16} />
          {fi ? 'Testitulokset' : 'Forecast tests'}
        </div>
        <select
          aria-label={fi ? 'Valitse vertailu' : 'Select comparison'}
          name="study"
          value={view}
          onChange={(e) => setView(e.target.value)}
        >
          {central && <option value="windows">{fi ? 'Sade ja tuuli · 3 t' : 'Rain and wind · 3 h'}</option>}
          {central && (
            <option value="five-days">{fi ? 'Sade ja tuuli · 5 pv' : 'Rain and wind · 5 days'}</option>
          )}
          {central && <option value="gusts">{fi ? 'Puuskat · 1 t ja 3 t' : 'Gusts · 1 h and 3 h'}</option>}
          <option value="nordic">{fi ? 'MET Norway · 48 tuntia' : 'MET Norway · 48 hours'}</option>
          <option value="common">{fi ? 'Mallit · syksy 2026' : 'Models · autumn 2026'}</option>
          {!central && (
            <option value="stations">{fi ? 'Asemat · lämpötila' : 'Stations · temperature'}</option>
          )}
          <option value="rain-risk">{fi ? 'Sateen todennäköisyys' : 'Rain probabilities'}</option>
          <option value="field">{fi ? 'Helsinki · julkaistu ennuste' : 'Issued · Helsinki'}</option>
          {!central && (
            <option value="instruments">{fi ? 'Arkisto · 7 asemaa' : 'Archive · 7 stations'}</option>
          )}
          <option value="hourly">{fi ? 'Tuntiennusteet' : 'Hourly calibration'}</option>
          <option value="daily">{fi ? 'Päiväkohtaiset arvot' : 'Daily highs, lows & totals'}</option>
        </select>
      </div>
      {view === 'windows' ? (
        <WindowStudy lang={lang} />
      ) : view === 'five-days' ? (
        <WeatherModels lang={lang} />
      ) : view === 'gusts' ? (
        <GustStudy lang={lang} />
      ) : view === 'nordic' ? (
        <Nordic lang={lang} />
      ) : view === 'common' ? (
        <CommonHours lang={lang} />
      ) : view === 'stations' ? (
        <StationStudy
          lang={lang}
          archive={stations}
          station={site?.key}
          generalByDefault={!central && !site}
          place={place.name}
        />
      ) : view === 'rain-risk' ? (
        <RiskStudy lang={lang} data={rainData} helsinkiOnly={central} />
      ) : view === 'field' ? (
        <FieldStudy lang={lang} />
      ) : view === 'instruments' ? (
        <InstrumentStudy lang={lang} data={instrumentData} />
      ) : view === 'daily' ? (
        <DailyBenchmark lang={lang} />
      ) : (
        children
      )}
    </section>
  )
}
