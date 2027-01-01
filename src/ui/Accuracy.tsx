import { ErrorBars } from './Scores.tsx'
import { LiveDetections } from './LiveDetections.tsx'
import { Tests } from './Provider.tsx'
import { useState } from 'react'
import { ArrowDownToLine, Clock3, Gauge } from 'lucide-react'
import results from '../data/verification.json' with { type: 'json' }
import tails from '../data/tails.json' with { type: 'json' }
import { ledgerCsv, scoreSummary, type Ledger } from '../core/score.ts'
import { models, sourceNames, type Lang, type Model, type Place } from '../core/types.ts'
import { isNum } from '../core/math.ts'
import { clock, keyFor } from '../core/time.ts'
import { External } from './Shell.tsx'
import { briefDate, num, pct } from './format.ts'
import { MetricSwitcher, type Metric } from './Hourly.tsx'

export function exportText(name: string, data: string) {
  const link = document.createElement('a')
  link.download = name
  link.href = URL.createObjectURL(new Blob([data], { type: 'text/csv;charset=utf-8' }))
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(link.href), 10000)
}
type Reference = 'mean' | 'median' | Model
const tests: Reference[] = ['mean', 'median', ...models]
function referenceName(k: Reference, l: Lang) {
  if (k === 'mean') return l === 'fi' ? 'Mallien keskiarvo' : 'Simple model average'
  if (k === 'median') return l === 'fi' ? 'Malliryhmien mediaani' : 'Model family median'
  return sourceNames[k]
}
function Benchmark({ lang }: { lang: Lang }) {
  const fi = lang === 'fi'
  const [field, setField] = useState<Metric>('temp')
  const [refKey, setRefKey] = useState<Reference>('mean')
  const wet = field === 'rain',
    unit = field === 'temp' ? '°C' : wet ? '' : 'm/s',
    places = wet ? 3 : 2
  const rows = wet
    ? results.wet.map((t) => ({
        lead: t.lead,
        luoto: t.brier,
        other: t.vote,
        n: t.n,
        ci: undefined as number[] | undefined,
      }))
    : results[field].map((t) => {
        const match = t.references[refKey]
        return {
          lead: t.lead,
          luoto: match?.model.mae,
          other: match?.reference.mae,
          n: match?.model.n,
          ci: match?.gain95,
        }
      })
  const other = wet ? (fi ? 'Malliryhmien sadeosuus' : 'Raw model vote') : referenceName(refKey, lang)
  return (
    <div className="benchmark">
      <div className="bench-tools">
        <h2>Helsinki Kaisaniemi</h2>
        <MetricSwitcher value={field} lang={lang} choose={setField} />
      </div>
      <p className="subtle">
        {wet
          ? fi
            ? '1.10.–27.12.2026 · Tuntisateen todennäköisyys'
            : '1 Oct – 27 Dec 2026 · Hourly precipitation probability'
          : fi
            ? '1.10.–27.12.2026 · Asemahavaintoihin verratut ennusteet'
            : '1 Oct – 27 Dec 2026 · Archived forecasts checked against station readings'}
      </p>
      <div className="benchmark-config">
        <div>
          <h3>
            {wet
              ? fi
                ? 'Brier-pistemäärä'
                : 'Brier score'
              : (fi ? 'Keskimääräinen itseisarvovirhe' : 'Mean absolute error') + ' · ' + unit}
          </h3>
          <span className="muted">{fi ? 'Pienempi luku on parempi.' : 'Lower is better.'}</span>
        </div>
        {!wet && (
          <label>
            {fi ? 'Vertailukohta' : 'Compare with'}
            <select name="benchmark" value={refKey} onChange={(e) => setRefKey(e.target.value as Reference)}>
              {tests.map((k) => (
                <option key={k} value={k}>
                  {referenceName(k, lang)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <ErrorBars
        lang={lang}
        digits={places}
        names={[
          wet
            ? fi
              ? 'Luodon sademalli'
              : 'Luoto rain model'
            : fi
              ? 'Luodon paikallismalli'
              : 'Luoto local model',
          other,
        ]}
        rows={rows.map((v) => ({ label: v.lead + (fi ? ' t' : ' h'), values: [v.luoto, v.other] }))}
      />
      <p className="hint">
        {wet
          ? fi
            ? 'Testi koskee vain Kaisaniemen mallia, joka ennustaa vähintään 0,1 mm:n sadetta tunnissa. Käytössä oleva sade-ennuste yhdistää myös muita lähteitä.'
            : 'This tests the Kaisaniemi model for at least 0.1 mm in an hour. Live precipitation estimates also combine other sources.'
          : fi
            ? 'Testi koskee arkistoituja malliajoja. Jokaisessa parissa käytetään samoja havaintotunteja. Luvut eivät mittaa Ylen, Yrin tai Ilmatieteen laitoksen palveluissa julkaistuja ennusteita.'
            : 'Each pair uses the same hours and station. This tests the local model on archived inputs. It cannot establish how the published forecasts from Yle, Yr or FMI performed.'}
      </p>
      <details>
        <summary>{fi ? 'Otoskoot ja epävarmuus' : 'Sample sizes & uncertainty'}</summary>
        <table className="numbers">
          <thead>
            <tr>
              <th>{fi ? 'Aika' : 'Lead'}</th>
              <th>{fi ? 'Tunteja' : 'Hours'}</th>
              {wet ? (
                <>
                  <th>{fi ? 'Havaittu' : 'Observed'}</th>
                  <th>{fi ? 'Ennuste' : 'Predicted'}</th>
                </>
              ) : (
                <>
                  <th>
                    {fi ? 'Etu' : 'Gain'} ({unit})
                  </th>
                  <th>{fi ? '95 % väli' : '95% interval'}</th>
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((v, i) => (
              <tr key={v.lead}>
                <th>
                  {v.lead} {fi ? 't' : 'h'}
                </th>
                <td>{v.n ?? '–'}</td>
                {wet ? (
                  <>
                    <td>{pct(100 * results.wet[i].observed, lang)}</td>
                    <td>{pct(100 * results.wet[i].forecast, lang)}</td>
                  </>
                ) : (
                  <>
                    <td>{isNum(v.luoto) && isNum(v.other) ? num(v.other - v.luoto, lang, 3) : '–'}</td>
                    <td>{v.ci ? v.ci.map((x) => num(x, lang, 3)).join(' … ') : '–'}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="hint">
          {wet
            ? fi
              ? 'Brier-pisteet ovat todennäköisyyden ja toteuman (0 tai 1) erotusten neliöiden keskiarvo. Asemamittaus kohdistetaan aina sadetunnin loppuun.'
              : 'Brier score averages squared differences between probabilities and outcomes (0 or 1). The station gauge reports the amount at the end of each hour.'
            : fi
              ? 'Etu on vertailumallin virhe vähennettynä Luodon virheellä. Viikon lohkoilla laskettu 95 %:n bootstrap-väli kuvaa tämän testijakson epävarmuutta. Jos väli sisältää nollan, eron suunta jää epäselväksi.'
              : 'Gain is the reference error minus Luoto’s error. Intervals use a paired bootstrap by week. An interval crossing zero leaves the direction of the difference uncertain. The result applies to this test period.'}
        </p>
      </details>
      {!wet && (
        <details>
          <summary>{fi ? 'Kuinka suuria virheet olivat?' : 'How large were the misses?'}</summary>
          <p className="hint">
            {fi
              ? 'Taulukko kattaa kaikki testitunnit. Yhdeksänä tuntina kymmenestä Luodon virhe oli enintään 90. prosenttipisteen suuruinen.'
              : 'Across the complete test sample, nine out of ten errors were at or below the 90th percentile. The largest errors can be much higher.'}
          </p>
          <table className="numbers">
            <thead>
              <tr>
                <th>{fi ? 'Aika' : 'Lead'}</th>
                <th>{fi ? 'Keskiarvo' : 'Average'}</th>
                <th>{fi ? '90. persentiili' : '90th percentile'}</th>
                <th>{fi ? 'Suurin' : 'Largest'}</th>
              </tr>
            </thead>
            <tbody>
              {tails.map((v, i) => (
                <tr key={v.lead}>
                  <th>
                    {v.lead} {fi ? 't' : 'h'}
                  </th>
                  <td>{num(results[field][i].test.mae, lang, 2)}</td>
                  <td>{num(v[field].p90, lang, 2)}</td>
                  <td>{num(v[field].max, lang, 2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="hint">
            {fi ? 'Yksikkö on ' : 'Values in '}
            {unit}.{' '}
            {fi ? 'Havaintopaikka on Helsingin Kaisaniemi.' : 'The reference station is Helsinki Kaisaniemi.'}
          </p>
        </details>
      )}
    </div>
  )
}

function LiveScore({
  lang,
  place,
  book,
  stored,
  canRecord,
}: {
  lang: Lang
  place: Place
  book: Ledger
  stored: boolean
  canRecord: boolean
}) {
  const [field, setField] = useState<Metric>('rain')
  const fi = lang === 'fi',
    summary = scoreSummary(book, field)
  const unit = field === 'temp' ? '°C' : field === 'wind' ? 'm/s' : 'mm'
  const { pending, scored, first } = summary
  return (
    <section className="panel live-score">
      <div className="eyebrow">
        <Gauge size={17} />
        {fi ? 'Seuranta tällä laitteella' : 'On this device'}
      </div>
      <h2>{place.name}</h2>
      <p className="subtle">
        {fi ? 'Viimeiset 35 päivää' : 'Last 35 days'} · {unit}
      </p>
      <MetricSwitcher value={field} lang={lang} choose={setField} />
      <div className="score-counts">
        <div>
          <strong>{scored}</strong>
          <span>{fi ? 'Varmennettu' : 'Verified'}</span>
        </div>
        <div>
          <strong>{pending}</strong>
          <span>{fi ? 'Odottaa havaintoa' : 'Awaiting readings'}</span>
        </div>
      </div>
      {scored > 0 ? (
        <table className="numbers">
          <caption>
            {fi ? 'Virhe keskimäärin' : 'Mean absolute error'} ({unit})
          </caption>
          <thead>
            <tr>
              <th>{fi ? 'Aika' : 'Lead'}</th>
              <th>Luoto</th>
              <th>FMI</th>
              <th>MET</th>
              <th>n</th>
            </tr>
          </thead>
          <tbody>
            {summary.rows
              .filter((x) => x.n > 0)
              .map((x) => (
                <tr key={x.lead}>
                  <th>
                    {x.lead} {fi ? 't' : 'h'}
                  </th>
                  <td>{num(x.luoto, lang, field === 'rain' ? 3 : 2)}</td>
                  <td>{num(x.fmi, lang, field === 'rain' ? 3 : 2)}</td>
                  <td>{num(x.met, lang, field === 'rain' ? 3 : 2)}</td>
                  <td>{x.n}</td>
                </tr>
              ))}
          </tbody>
        </table>
      ) : (
        <div className="score-pending">
          <Clock3 size={20} />
          <p>
            {first
              ? first > Date.now()
                ? fi
                  ? `Ensimmäinen vertailuaika on ${briefDate(first, lang)} klo ${clock(first)}.`
                  : `First comparison due ${briefDate(first, lang)} at ${clock(first)}.`
                : fi
                  ? 'Odotetaan vastaavia tasatunnin havaintoja.'
                  : 'Waiting for matching station readings.'
              : fi
                ? 'Vertailu alkaa, kun saatavilla on kolme tuoretta ennustetta ja läheinen asema.'
                : 'Tracking starts with three fresh forecasts and a nearby station.'}
          </p>
        </div>
      )}
      {field !== 'temp' && scored > 0 && (
        <LiveDetections
          key={field}
          lang={lang}
          field={field}
          book={book}
          leads={summary.rows.filter((x) => x.n > 0).map((x) => x.lead)}
        />
      )}
      {summary.missed > 0 && (
        <p className="hint">
          {fi ? 'Havainto jäi puuttumaan ' : 'Missing observations for '}
          {summary.missed} {fi ? 'ennusteelta.' : 'forecasts.'}
        </p>
      )}
      {field === 'rain' && (
        <p className="hint">
          {fi
            ? 'Tuntisade tarkistetaan vasta seuraavan tasatunnin mittauksesta. Mukana ovat vain kaikkien lähteiden yhteiset yhden tunnin sadejaksot.'
            : 'Hourly precipitation is verified one hour later, when the gauge reports the completed interval. Only matching one-hour totals count.'}
        </p>
      )}
      {!canRecord && (
        <p className="hint">
          {fi
            ? 'Uudet vertailut tarvitsevat FMI:n ja MET Norwayn ennusteet sekä aseman enintään 10 km:n etäisyydellä. Käytä Mac-sovellusta kaikkia lähteitä varten.'
            : 'New comparisons need FMI and MET Norway forecasts and a station within 10 km. Use the Mac app for full access.'}
        </p>
      )}
      {!stored && (
        <p className="notice">
          {fi ? 'Tallennus ei onnistunut tällä laitteella.' : 'Unable to save checks on this device.'}
        </p>
      )}
      <p className="hint">
        {fi
          ? 'Luoto tallentaa kaikki kolme ennustetta ennen tarkasteltavaa tuntia. Sovelluksen ollessa auki se hakee vastaavan FMI-aseman havainnot enintään kuusi päivää taaksepäin.'
          : 'Luoto saves all three predictions before the target hour. While open, it checks the same FMI station for matching readings from the last six days.'}
      </p>
      <details>
        <summary>{fi ? 'Vertailun säännöt' : 'Matching rules'}</summary>
        <p className="hint">
          {fi
            ? 'Sama tunti ja sääasema vaaditaan kaikille ennusteille. Lähin julkaisuajankohta valitaan erikseen kullekin suureelle. Sama havainto voi toistua eri ennusteajoissa. Tavoitepituus voi poiketa enintään 3 tuntia, 6 tunnin ennusteessa 2 tuntia. MET on MET Norwayn avoin rajapinta. FMI on Ilmatieteen laitoksen muokattu piste-ennuste.'
            : 'All three forecasts must cover the same hour and use the same station for verification. Luoto keeps the closest available lead separately for each variable. Multiple leads can share a reading. Lead tolerance is ±3 h, or ±2 h at 6 h. MET is the public MET Norway API. FMI is the edited FMI point forecast. No missing forecast is interpolated for scoring.'}
        </p>
      </details>
      <button
        className="soft-btn export"
        type="button"
        disabled={!Object.keys(book).length}
        onClick={() => exportText('luoto-checks.csv', ledgerCsv(book))}
      >
        <ArrowDownToLine size={16} />
        {fi ? 'Vie vertailut CSV-tiedostoon' : 'Export comparisons as CSV'}
      </button>
    </section>
  )
}

export function Accuracy(props: Parameters<typeof LiveScore>[0]) {
  const fi = props.lang === 'fi'
  return (
    <div className="accuracy-layout">
      <Tests key={keyFor(props.place)} lang={props.lang} place={props.place}>
        <Benchmark lang={props.lang} />
      </Tests>
      <div className="column">
        <LiveScore {...props} />
        <section className="panel research">
          <h2>{fi ? 'Mitä testattiin?' : 'What was tested?'}</h2>
          <p>
            {fi
              ? 'Helsingin arkistotesteissä ennusteet lasketaan jälkikäteen vanhoista malliajoista. Aiemmat havainnot Kaisaniemestä auttavat arvioimaan tuulta, lämpötilaa ja kolmen tunnin sateen todennäköisyyttä. Vertailu ei kerro, mitä eri sääsovelluksissa tuolloin näytettiin.'
              : 'The Helsinki replays run Luoto on archived forecasts. Earlier Kaisaniemi readings inform wind speed, temperature and three-hour rain chances. These scores cannot tell you what a particular weather app displayed at the time.'}
          </p>
          <p>
            {fi
              ? 'Paikallinen korjaus toimii 2,5 km:n säteellä Helsingin keskuspisteestä. Muualla pohjana on yleinen malliyhdistelmä. Seitsemällä mittauspisteellä näkyy myös erillinen asemakohtainen ennuste. Lyhyen aikavälin korjauksia ja varoituksia ei arvioitu tässä testissä.'
              : 'Local calibration applies within 2.5 km of central Helsinki. Elsewhere Luoto starts with a general model blend. Seven instruments also have a separate station estimate. This test excludes live short-range corrections and warnings.'}
          </p>
          <External href="https://github.com/milimithrandir/luoto-weather/blob/main/docs/verification.md">
            {fi ? 'Menetelmät ja rajaukset' : 'Methods & limitations'}
          </External>
          <External href="https://open-meteo.com/en/docs/single-runs-api">Open-Meteo Single Runs</External>
          <External href="https://en.ilmatieteenlaitos.fi/open-data">
            FMI · Helsinki Kaisaniemi 100971
          </External>
        </section>
      </div>
    </div>
  )
}
