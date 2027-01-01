import { useState } from 'react'
import { sourceNames, type Lang, type Model } from '../core/types.ts'
import { num } from './format.ts'
import { External } from './Shell.tsx'

type Result = {
  n: number
  possible: number
  local: number | null
  base: number | null
  ref: number | null
  gain: number | null
  fallback: number
}
type Limits = {
  decision: string
  short: (number | null)[]
  long: (number | null)[]
  missing: { missing_candidate: number; missing_reference: number; missing_observation: number }
}
interface Archive {
  sites: Record<string, { name: string; id: number }>
  offer: boolean
  summaries: Record<string, Limits>
  scores: Record<string, Record<string, Record<string, Result>>>
}
const repo = 'https://github.com/milimithrandir/luoto-weather'
const data = repo + '/tree/main/artifacts/evaluation/stations'
const plan = repo + '/blob/a793b6754d476369fa33fa31b266de82cd33d935/docs/regional-plan.md'

function decisionText(d: string, fi: boolean) {
  if (d === 'lower_candidate')
    return fi ? 'Asemakohtaisen ennusteen virhe oli pienempi.' : 'The station estimate had lower error.'
  if (d === 'lower_reference')
    return fi ? 'Vertailuennusteen virhe oli pienempi.' : 'The reference had lower error.'
  if (d === 'insufficient_coverage')
    return fi
      ? 'Yhteisiä tunteja oli liian vähän johtopäätökseen.'
      : 'Too few matched hours for a conclusion.'
  return fi ? 'Aineisto ei osoittanut selvää eroa.' : 'The difference was inconclusive.'
}

export function StationStudy({
  lang,
  archive,
  station,
  generalByDefault,
  place,
}: {
  lang: Lang
  archive: Archive
  station?: string
  generalByDefault: boolean
  place: string
}) {
  const fi = lang === 'fi'
  const [ref, pick] = useState('met')
  const [window, period] = useState('all')
  const groups = archive.scores[ref]
  const rows = groups[window]
  const [site, selectSite] = useState(station ?? 'all')
  const [general, selectGeneral] = useState(generalByDefault)
  const s = rows[site]
  const formal = site === 'all' && !general ? archive.summaries[ref] : undefined
  const value = (row: Result) => (general ? row.base : row.local)
  const difference = (row: Result) =>
    general ? (row.ref == null || row.base == null ? null : row.ref - row.base) : row.gain
  const local = fi ? 'Asemakohtainen' : 'Station estimate'
  const base = fi ? 'Luoto ilman sovitusta' : 'General Luoto'
  const digits = (x: number | null) => num(x ?? undefined, lang, 3)
  const signed = (x: number | null) => (x != null && x >= 0.0005 ? '+' : '') + digits(x)
  const label = (k: string) =>
    k === 'met'
      ? 'MET Norway · 1 km'
      : k === 'general'
        ? base
        : k === 'mean'
          ? fi
            ? 'Mallien keskiarvo'
            : 'Model average'
          : k === 'nordic'
            ? 'MET Nordic · Open-Meteo'
            : sourceNames[k as Model]
  const span = (k: string) => {
    const last = ref === 'met' ? 48 : 120
    if (k === 'all') return (fi ? 'Tunnit ' : 'Hours ') + '1–' + last
    if (k === 'last_hour') return (fi ? 'Tunti ' : 'Hour ') + last
    const n = Number(k.at(-1))
    return (fi ? 'Päivä ' : 'Day ') + n + ' · ' + (n * 24 - 23) + '–' + n * 24 + ' ' + (fi ? 't' : 'h')
  }
  const lines = [
    { label: general ? base : local, v: value(s) },
    ...(!general && ref !== 'general' ? [{ label: base, v: s.base }] : []),
    { label: label(ref), v: s.ref },
  ]
  const max = Math.max(0.001, ...lines.map((x) => x.v ?? 0))
  const title = (k: string) => {
    if (k === 'rovaniemi' && fi) return 'Rovaniemi rautatieasema'
    return archive.sites[k].name
  }
  return (
    <div className="benchmark station-study">
      <h2>{fi ? 'Seitsemän havaintoasemaa' : 'Seven stations outside Helsinki'}</h2>
      <p className="subtle">
        {fi
          ? '3.4.–24.12.2026 · 54 viiden vuorokauden ennustetta'
          : '3 Apr – 24 Dec 2026 · 54 five-day forecasts'}
      </p>
      <p className="hint">
        {fi
          ? 'Asemakohtainen ennuste korjaa mallien lämpötiloja aseman aiempien havaintojen perusteella. Tavallisessa ennusteessa tätä korjausta ei ole.'
          : 'The station estimate uses each site’s older observations to adjust the model blend. General Luoto uses the blend without this adjustment.'}
      </p>
      {generalByDefault && (
        <p className="hint current-scope">
          {fi
            ? place +
              ' käyttää yleistä malliyhdistelmää. Vertailu koskee alla olevia seitsemää asemaa. Valitussa paikassa ei tehty erillistä arkistotestiä.'
            : place +
              ' uses the general blend. This replay covers the seven instruments listed below. We have no separate historical test at your selected coordinates.'}
        </p>
      )}
      <div className="benchmark-config">
        <label>
          {fi ? 'Luodon ennuste' : 'Luoto forecast'}
          <select
            name="stationModel"
            value={general ? 'general' : 'local'}
            onChange={(e) => {
              const useGeneral = e.target.value === 'general'
              selectGeneral(useGeneral)
              if (useGeneral && ref === 'general') {
                pick('met')
                period('all')
              }
            }}
          >
            <option value="local">{local}</option>
            <option value="general">{base}</option>
          </select>
        </label>
        <label>
          {fi ? 'Mittauspiste' : 'Instrument'}
          <select name="stationView" value={site} onChange={(e) => selectSite(e.target.value)}>
            <option value="all">{fi ? 'Kaikki seitsemän' : 'All seven'}</option>
            {Object.keys(archive.sites).map((k) => (
              <option key={k} value={k}>
                {title(k)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {fi ? 'Vertailuennuste' : 'Reference'}
          <select
            name="stationRef"
            value={ref}
            onChange={(e) => {
              pick(e.target.value)
              period('all')
            }}
          >
            {[true, false].map((main) => (
              <optgroup
                key={String(main)}
                label={
                  general
                    ? main
                      ? fi
                        ? 'Vertailuennusteet'
                        : 'Key references'
                      : fi
                        ? 'Muut mallit'
                        : 'Other products'
                    : main
                      ? fi
                        ? 'Ennalta valitut'
                        : 'Pre-specified tests'
                      : fi
                        ? 'Lisävertailut'
                        : 'Additional comparisons'
                }
              >
                {Object.keys(archive.scores)
                  .filter((k) => !!archive.summaries[k] === main && (!general || k !== 'general'))
                  .map((k) => (
                    <option key={k} value={k}>
                      {label(k)}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
        <label>
          {fi ? 'Ennustejakso' : 'Lead time'}
          <select name="stationLead" value={window} onChange={(e) => period(e.target.value)}>
            {Object.keys(groups).map((k) => (
              <option value={k} key={k}>
                {span(k)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="site-errors" aria-live="polite">
        {site !== 'all' && (
          <p className="hint selected-instrument">
            {title(site)} · FMI {archive.sites[site].id}
          </p>
        )}
        <h3>{fi ? 'Keskimääräinen itseisarvovirhe' : 'Mean absolute error'} · °C</h3>
        <p className="hint">
          {s.n} / {s.possible}{' '}
          {fi
            ? 'yhteistä asema­tuntia. Pienempi luku on parempi.'
            : 'matched station hours. Lower is better.'}
        </p>
        {s.n > 0 && (
          <ul className="peer-board">
            {lines.map(({ label, v }, i) => (
              <li className={i === 0 ? 'ours' : ''} key={label}>
                <span>{label}</span>
                <div className="bar-well" aria-hidden="true">
                  <div style={{ width: (100 * (v ?? 0)) / max + '%' }} />
                </div>
                <b>{digits(v)}</b>
              </li>
            ))}
          </ul>
        )}
        {formal && window === 'all' ? (
          <div className="study-verdict">
            <h3>{decisionText(formal.decision, fi)}</h3>
            <p>
              {fi ? 'Ero' : 'Difference'} {signed(s.gain)} °C · {fi ? '98,33 %:n välit' : '98.33% intervals'}
            </p>
            <ul className="study-intervals">
              {[formal.short, formal.long].map(([lo, hi], i) => (
                <li key={i}>
                  {fi ? (i ? '30 päivän lohkot' : '15 päivän lohkot') : i ? '30-day blocks' : '15-day blocks'}{' '}
                  ·{' '}
                  {lo === null || hi === null
                    ? fi
                      ? 'Ei arvioitavissa'
                      : 'Unavailable'
                    : digits(lo) + (fi ? ' … ' : ' to ') + digits(hi) + ' °C'}
                </li>
              ))}
            </ul>
            <p>
              {fi ? 'Pois jääneet tunnit' : 'Excluded hours'} · {fi ? 'asemakohtainen' : 'station estimate'}{' '}
              {formal.missing.missing_candidate}, {fi ? 'vertailu' : 'reference'}{' '}
              {formal.missing.missing_reference}, {fi ? 'havainto' : 'observation'}{' '}
              {formal.missing.missing_observation}.
            </p>
          </div>
        ) : (
          <p className="hint regional-extra">
            {s.n > 0 && (
              <strong>
                {fi ? 'Ero' : 'Difference'} {signed(difference(s))} °C ·{' '}
              </strong>
            )}
            {fi
              ? 'Tämä osa on kuvaileva. Ennusteiden kattavuus voi vaihdella.'
              : 'Descriptive comparison only. Matched hours can differ between references.'}
          </p>
        )}
      </div>
      <p className="hint">
        {general
          ? fi
            ? 'Ero on vertailuennusteen virhe miinus yleisen malliyhdistelmän virhe. Negatiivinen arvo suosii vertailuennustetta.'
            : 'Difference is the reference error minus the general blend’s error. Negative values favour the reference.'
          : fi
            ? 'Ero on vertailuennusteen virhe miinus asemakohtaisen ennusteen virhe. Negatiivinen arvo suosii vertailuennustetta.'
            : 'Difference is the reference error minus the station estimate’s error. Negative values favour the reference.'}
      </p>
      <table className="numbers field-table regional-sites">
        <thead>
          <tr>
            <th scope="col">{fi ? 'Asema' : 'Site'} · °C</th>
            <th scope="col">{general ? (fi ? 'Yleinen' : 'Blend') : fi ? 'Paik.' : 'Local'}</th>
            <th scope="col">{fi ? 'Vert.' : 'Ref.'}</th>
            <th scope="col">{fi ? 'Ero' : 'Diff.'}</th>
          </tr>
        </thead>
        <tbody>
          {Object.entries(archive.sites).map(([k, point]) => (
            <tr key={k} aria-current={k === site ? 'true' : undefined}>
              <th scope="row" title={'FMI ' + point.id}>
                {title(k)}
                <small>
                  {rows[k].n} / {rows[k].possible} {fi ? 't' : 'h'}
                </small>
              </th>
              <td>{digits(value(rows[k]))}</td>
              <td>{digits(rows[k].ref)}</td>
              <td>{signed(difference(rows[k]))}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!general && s.fallback > 0 && (
        <p className="hint">
          {fi
            ? 'Tavallista ennustetta käytettiin puuttuvien tilalla'
            : 'General forecast used when the station adjustment was unavailable'}{' '}
          · {s.fallback} / {s.n}.
        </p>
      )}
      <p className="hint">
        {general
          ? fi
            ? 'Tämä yleisen ennusteen testi käytti vain arkistoituja malleja. Tuoreet havainnot ja piste-ennusteet voivat muuttaa sovelluksen arvoja.'
            : 'This replay used only archived model forecasts. Live station observations and point services can change the main report.'
          : archive.offer
            ? fi
              ? 'Asemakohtainen ennuste täytti ennalta asetetut ehdot. Se koskee vain seitsemää mittauspistettä.'
              : 'The station estimate passed the test for use at these seven instruments. The results apply only to those exact locations.'
            : fi
              ? 'Asemakohtainen ennuste ei täyttänyt kaikkia ehtoja. Se jää tutkimuskäyttöön.'
              : 'The station estimate did not meet all the conditions for use. It remains a research result.'}
      </p>
      <details>
        <summary>{fi ? 'Mitä vertailu osoittaa?' : 'What did this test cover?'}</summary>
        <p>
          {fi
            ? 'Ennusteet laskettiin arkistoiduista malleista viiden päivän välein. Jokainen asema ja tunti laskettiin vain kerran. Testijakson havainnot haettiin vasta ennusteiden julkaisun jälkeen.'
            : 'These forecasts were reconstructed from archived model runs every five days. Each station and hour counted once per comparison. The test observations were collected after the predictions were published.'}
        </p>
        <p>
          {fi
            ? 'MET Norwayn 1 km:n aineisto on Yr:n käyttämä ennustehila. Sen ajo on 12 tuntia uudempi kuin Luodon lähtötiedot. IFS on mukana myös Luodon ennusteessa. Sovelluksia ei verrattu suoraan.'
            : 'MET Norway’s 1 km forecast grid underlies Yr. Its run is 12 hours newer than the inputs to Luoto. IFS also contributes to Luoto. These results apply to the grid and the named model inputs.'}
        </p>
        <p>
          {fi
            ? 'Vertailun edellytys oli vähintään 90 % yhteisiä tunteja ja vähintään 75 % kullakin asemalla. Eroa pidetään selvänä vain, jos kumpikin väli on kokonaan nollan samalla puolella.'
            : 'We required 90% coverage overall and 75% at each site. A clear difference requires both intervals to fall on the same side of zero.'}
        </p>
        <p>
          {fi
            ? 'Käyttöön vaadittiin lisäksi vähintään 2 % pienempi virhe kuin tavallisella Luodolla. Yhdenkään aseman virhe ei saanut kasvaa yli 5 %.'
            : 'Offering the estimate also required at least 2% lower error than general Luoto overall, with no station over 5% worse.'}
        </p>
        <p>
          {fi
            ? 'Kolmen testin luottamusvälit huomioivat saman säätilan vaikutuksen monella asemalla. Mukana on vain yhdeksän 30 päivän jaksoa, ja suurin osa talvesta puuttuu.'
            : 'Intervals account for three tests and resample whole periods across all sites together. There are only nine 30-day blocks. Much of winter is missing.'}
        </p>
      </details>
      <div className="study-links">
        <External href={repo + '/blob/main/docs/regional.md'}>{fi ? 'Tulokset' : 'Full results'}</External>
        <External href={plan}>{fi ? 'Etukäteen julkaistu suunnitelma' : 'Pre-published plan'}</External>
        <External href={data}>{fi ? 'Aineisto ja laskenta' : 'Data and code'}</External>
      </div>
    </div>
  )
}
