import { ChevronRight, Database, MapPin, Printer } from 'lucide-react'
import { rainLabels } from '../core/quality.ts'
import { isNum } from '../core/math.ts'
import { clock, dayMonth, localDate, HOUR, MIN } from '../core/time.ts'
import { models, sourceNames, type Bundle, type FeedKey, type Lang, type Report } from '../core/types.ts'
import { feedKeys, isStandalone } from '../data/load.ts'
import { degree, num, amount, pct, windText } from './format.ts'
import { Modal, External, warningLink, type Sheet } from './Shell.tsx'

const feedNames: Record<FeedKey, [string, string]> = {
  air: ['CAMS · air & UV', 'CAMS · ilma ja UV'],
  obs: ['FMI station', 'FMI:n havaintoasema'],
  lightning: ['FMI lightning', 'FMI:n salamahavainnot'],
  stationAir: ['Urban air station', 'Ilmanlaatuasema'],
  fmi: ['FMI edited forecast', 'FMI:n muokattu ennuste'],
  met: ['MET Norway', 'MET Norway'],
  meps: ['FMI MEPS', 'FMI MEPS'],
  globals: ['Global models', 'Globaalit mallit'],
  regional: ['Regional models', 'Alueelliset mallit'],
  machine: ['AI & ensemble means', 'Tekoäly ja keskiarvot'],
  ensemble: ['IFS, ICON & GEFS', 'IFS, ICON ja GEFS'],
  supplement: ['AIFS, UK & GEPS', 'AIFS, UK ja GEPS'],
  nowcast: ['MET Norway nowcast', 'MET Norwayn lähihetket'],
  alerts: ['FMI warnings', 'FMI:n varoitukset'],
}
type Props = { b: Bundle; r: Report; lang: Lang; close: () => void }
function Sources({ r, b, lang, close }: Props) {
  const fi = lang === 'fi'
  const stamp = (at?: number) =>
    !at ? '–' : (localDate(at) === localDate(Date.now()) ? '' : dayMonth(at, lang) + ' ') + clock(at)
  return (
    <Modal
      title={fi ? 'Lähteet ja päivitykset' : 'Data sources & updates'}
      lang={lang}
      close={close}
      variant="wide-modal"
    >
      <p>
        {fi
          ? `Käytössä on ${r.sources.length} ennustetuotetta ja ${r.ensembleSize} parvien jäsentä. Sama säämalli voi esiintyä useassa tuotteessa.`
          : `${r.sources.length} forecast products have data for this location. ${r.ensembleSize} ensemble members have a temperature for the next hour. Several products share an underlying model.`}
      </p>
      {b.ensemble?.some((group) => group.name === 'ecmwf_ifs025_ensemble') && (
        <p className="hint">
          {fi
            ? 'IFS-parvi on uudemmasta maailmanlaajuisesta 0,25°:n ennusteesta. Euroopan parvi oli vanhentunut, joten Luoto jätti sen pois.'
            : 'The IFS simulations use a newer global 0.25° forecast. Luoto excluded the ageing European ensemble.'}
        </p>
      )}
      {!!r.omittedRain.length && (
        <p className="notice">
          {fi
            ? 'Luoto ei käytä seuraavien tuotteiden poikkeuksellisia sademääriä. Muut mallit eivät tue arvoja.'
            : 'Luoto excluded unusually large precipitation amounts from the following products. Other centres showed little precipitation.'}{' '}
          {rainLabels(r.omittedRain)}
        </p>
      )}
      {isStandalone() && (
        <p className="notice">
          {fi
            ? 'Paikallinen HTML-tiedosto ei voi päivittää MET Norwayn ennusteita eikä FMI:n varoituksia. Avaa Luoto Macilla saadaksesi kaikki lähteet.'
            : 'A local HTML file cannot refresh MET Norway or FMI warnings. Open the Luoto Mac app to use these live feeds.'}
        </p>
      )}
      <table className="numbers feed-table">
        <thead>
          <tr>
            <th>{fi ? 'Lähde' : 'Feed'}</th>
            <th>{fi ? 'Haettu' : 'Fetched'}</th>
            <th>{fi ? 'Julkaistu' : 'Issued'}</th>
          </tr>
        </thead>
        <tbody>
          {feedKeys.map((k) => {
            const f = b.feeds[k]
            const missing =
              (k === 'obs' && !r.station) ||
              (k === 'stationAir' && (!b.stationAir || r.stale || r.at - b.stationAir.time > 3 * HOUR)) ||
              (k === 'lightning' && (!b.lightning || r.stale || r.at - b.lightning.through > 10 * MIN)) ||
              (k === 'nowcast' && !r.nowcast) ||
              (k === 'alerts' && !r.warnings)
            const ok = f && !f.error && !missing
            const msg = !ok
              ? f?.error === 'native'
                ? fi
                  ? 'Vaatii sovelluksen'
                  : 'App required'
                : f?.cached && !missing
                  ? fi
                    ? 'Vanha tieto'
                    : 'Cached after error'
                  : fi
                    ? 'Ei saatavilla'
                    : 'Unavailable'
              : f?.partial
                ? fi
                  ? 'Osittaiset tiedot'
                  : 'Partial coverage'
                : undefined
            return (
              <tr key={k}>
                <th>
                  {feedNames[k][fi ? 1 : 0]}
                  {msg && <small>{msg}</small>}
                </th>
                <td>{f?.error && !f.cached ? '–' : stamp(f?.at)}</td>
                <td>{stamp(f?.issued)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p className="hint">
        {fi
          ? 'Ajat ovat Suomen aikaa. Asemariveillä julkaisuaika on havaintohetki. Salamarivillä aika on haetun jakson loppu. Tyhjä kohta tarkoittaa, ettei tietoa ole saatavilla.'
          : 'All times are local to Finland. For stations, issue time is the observation time. For lightning, it is the end of the requested period. A dash means the information is unavailable.'}
      </p>
      <details>
        <summary>{fi ? 'Mallien ajoajat' : 'Model run times'}</summary>
        <table className="numbers feed-table">
          <thead>
            <tr>
              <th>{fi ? 'Malli' : 'Model'}</th>
              <th>{fi ? 'Alkuaika' : 'Initial time'}</th>
              <th>{fi ? 'Julkaistu' : 'Available'}</th>
            </tr>
          </thead>
          <tbody>
            {models.map((k) => {
              const run = b.runs?.[k]
              const msg = run?.stale
                ? fi
                  ? 'Vanhentunut, poistettu'
                  : 'Out of date, excluded'
                : !r.sources.includes(k)
                  ? fi
                    ? 'Ei saatavilla'
                    : 'Unavailable'
                  : !run?.init
                    ? fi
                      ? 'Ajoaika tuntematon'
                      : 'Unverified run time'
                    : null
              return (
                <tr key={k}>
                  <th>
                    {sourceNames[k]}
                    {msg && <small>{msg}</small>}
                  </th>
                  <td>{stamp(run?.init)}</td>
                  <td>{stamp(run?.available)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
        <p className="hint">
          {fi
            ? 'Open-Meteon metatiedot koskevat ensisijaisia mallihiloja. Yksittäinen arvo voi olla eri ajosta.'
            : 'Open-Meteo metadata describe the latest primary grid. Individual values can come from another run.'}
        </p>
      </details>
      <details>
        <summary>{fi ? 'Miten ennuste yhdistetään?' : 'How are the forecasts combined?'}</summary>
        <p>
          {fi
            ? 'Helsingin keskustassa Luoto käyttää Kaisaniemen havaintojen avulla sovitettuja lämpötila- ja tuulimalleja. Ensimmäisen vuorokauden aikana myös pohjoismaiset ennusteet vaikuttavat tulokseen. Tuore asemahavainto korjaa lähituntien lämpötilaa.'
            : 'In central Helsinki, Luoto fits temperature and wind to Kaisaniemi observations. Nordic forecasts carry extra weight in the first day. A fresh station reading can adjust the temperature for the next few hours.'}
        </p>
        <p>
          {fi
            ? 'Muualla säämallit ryhmitellään tuottajan mukaan. Ryhmien mediaania yhdistetään FMI:n ja MET Norwayn ennusteisiin. Parvien jäseniä käytetään sään epävarmuuden arviointiin.'
            : 'Elsewhere, Luoto blends the median across model families with FMI and MET Norway guidance. Ensemble members help estimate precipitation risk and temperature uncertainty.'}
        </p>
      </details>
      <details>
        <summary>{fi ? 'Tietosuoja' : 'Privacy'}</summary>
        <p>
          {fi
            ? 'Sääpalvelut saavat valitun paikan koordinaatit. Verkkohaku lähettää hakusanat Open-Meteolle. Tutkakartta lataa karttaruudut OpenFreeMapista. Tiesäähaku lähettää lähialueen rajat Fintrafficille. Asetukset ja vertailut tallentuvat tälle laitteelle.'
            : 'Weather services receive the selected coordinates. Online searches send the place name to Open-Meteo. The radar requests map tiles from OpenFreeMap. Road weather requests send the nearby area to Fintraffic. Preferences and forecast checks stay on this device.'}
        </p>
      </details>
      <h3>{fi ? 'Aineistot ja käyttöehdot' : 'Credits & licences'}</h3>
      <p className="hint">
        {fi
          ? 'Luoto yhdistelee ja muokkaa FMI:n, MET Norwayn, SMHI:n, Fintrafficin ja Open-Meteon avoimia aineistoja. Henkilökohtaiseen, ei-kaupalliseen käyttöön.'
          : 'Luoto combines and modifies open data from FMI, MET Norway, SMHI, Fintraffic and Open-Meteo. For personal, non-commercial use.'}
      </p>
      <div className="source-links">
        <External href="https://en.ilmatieteenlaitos.fi/open-data">Finnish Meteorological Institute</External>
        <External href="https://docs.api.met.no/doc/TermsOfService">MET Norway</External>
        <External href="https://opendata.smhi.se/metfcst/snow1gv1/">SMHI SNOW</External>
        <External href="https://open-meteo.com/en/terms">Open-Meteo</External>
        <External href="https://www.digitraffic.fi/en/road-traffic/">Fintraffic / Digitraffic</External>
        <External href="https://confluence.ecmwf.int/spaces/CKB/pages/202173092/CAMS+Regional+European+air+quality+analysis+and+forecast+data+documentation">
          Copernicus CAMS ENSEMBLE
        </External>
        <External href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</External>
        <External href="https://www.geonames.org/">GeoNames</External>
        <External href="https://www.ncei.noaa.gov/products/global-historical-climatology-network-hourly">
          NOAA NCEI · GHCNh
        </External>
      </div>
      <p className="hint">
        ECMWF · DWD · NOAA/NCEP · Met Office · JMA · ECCC · Météo-France · DMI · KNMI · MET Norway · MetCoOp
      </p>
    </Modal>
  )
}
export function Explanation({ sheet, lang, close, r, b }: Props & { sheet: Sheet }) {
  const fi = lang === 'fi',
    o = r.station
  if (sheet === 'data') return <Sources lang={lang} r={r} b={b} close={close} />
  if (sheet === 'measurement')
    return (
      <Modal title={fi ? 'Viimeisin havainto' : 'Latest reading'} lang={lang} close={close}>
        {o ? (
          <>
            <h3 className="group">
              <MapPin size={17} />
              {o.station.name}
            </h3>
            <p>
              {dayMonth(o.time, lang)} · {clock(o.time)} · {num(o.station.distance, lang, 1)} km{' '}
              {fi ? 'valitusta paikasta' : 'from selected point'}
            </p>
            <dl className="measurements">
              <div>
                <dt>{fi ? 'Lämpötila' : 'Temperature'}</dt>
                <dd>{degree(o.temp, lang, 1)}C</dd>
              </div>
              <div>
                <dt>{fi ? 'Kastepiste' : 'Dew point'}</dt>
                <dd>
                  {degree(o.dew, lang, 1)}
                  {isNum(o.dew) && 'C'}
                </dd>
              </div>
              <div>
                <dt>{fi ? 'Tuuli' : 'Wind'}</dt>
                <dd>{windText(o.wind, lang)}</dd>
              </div>
              <div>
                <dt>{fi ? 'Puuskat' : 'Gusts'}</dt>
                <dd>{windText(o.gust, lang)}</dd>
              </div>
              <div>
                <dt>{fi ? 'Kosteus' : 'Humidity'}</dt>
                <dd>{pct(o.rh, lang)}</dd>
              </div>
              <div>
                <dt>{fi ? 'Sateen voimakkuus' : 'Precipitation rate'}</dt>
                <dd>{isNum(o.rate) ? num(o.rate, lang, 1) + ' mm/h' : '–'}</dd>
              </div>
              <div>
                <dt>{fi ? 'Edellisen tunnin sade' : 'Previous hour’s precipitation'}</dt>
                <dd>{amount(o.previousRain, lang)}</dd>
              </div>
              <div>
                <dt>{fi ? 'Lumensyvyys' : 'Snow depth'}</dt>
                <dd>{isNum(o.depth) ? num(o.depth, lang) + ' cm' : '–'}</dd>
              </div>
            </dl>
            <p className="hint">
              FMI · {o.station.id} ·{' '}
              {fi
                ? 'Puuttuvia havaintoja täydennetään etusivulla ennusteilla. Tuntuman laskenta perustuu lämpötilaan, tuuleen ja ilmankosteuteen.'
                : 'Model estimates fill missing fields on the overview. Feels-like temperature is calculated from air temperature, wind and humidity.'}
            </p>
          </>
        ) : (
          <p>
            {fi
              ? 'Viimeisen 45 minuutin ajalta ei löytynyt sopivaa havaintoasemaa 30 km:n säteellä. Sää nyt perustuu ennusteeseen.'
              : 'No suitable station within 30 km reported in the past 45 minutes. Current conditions use forecast values.'}
          </p>
        )}
      </Modal>
    )
  if (sheet === 'rain')
    return (
      <Modal title={fi ? 'Ennusteen tulkinta' : 'Reading the forecast'} lang={lang} close={close}>
        <h3>{fi ? 'Sade, tuuli ja lämpötila' : 'Precipitation, wind and temperature'}</h3>
        <p>
          {fi
            ? 'Yläkuvan sademäärä on ennuste tästä hetkestä merkittyyn kellonaikaan. Tämän päivän luvut koskevat jäljellä olevia tunteja. Muut päivät kattavat vuorokauden keskiyöstä keskiyöhön. Millimetrit tarkoittavat ennustettua sadetta ja lumen vesiarvoa. Tuulimerkin luvut kertovat jakson kovimman keskituulen ja voimakkaimman puuskan metreinä sekunnissa. Ne voivat osua eri tunneille. Viiva tarkoittaa, että tietoja puuttuu.'
            : 'The amount at the top is the precipitation forecast from now to the time shown. Today’s card covers the hours left until midnight. Other days run from midnight to midnight. Millimetres include both rain and the water equivalent of snow. The two wind values show peak sustained speed and the strongest gust in m/s. They may occur at different hours. A dash means some readings are missing.'}
        </p>
        <p>
          {fi
            ? 'Helsingin keskustassa Luoto arvioi kokonaisen päivän ylimmän lämpötilan ja kovimman keskituulen erikseen. Huhtikuusta syyskuuhun myös alin lämpötila saa korjauksen. Tuntiennusteiden keskiarvoistaminen voi tasoittaa huippuja, joten päivän luku voi poiketa tuntirivin arvoista.'
            : 'In central Helsinki, Luoto estimates the daily high and peak sustained wind separately for complete days. It also adjusts lows from April through September. Averaging forecasts can smooth out brief peaks, so these estimates can differ from the hourly chart.'}
        </p>
        <h3>{fi ? 'Sateisten ennusteiden osuus' : 'Wet scenarios'}</h3>
        <p>
          {fi
            ? 'Prosentti kertoo, kuinka monessa ennusteessa vähintään yhdelle tunnille kertyy 0,1 mm sadetta. Jokaisella parvella on sama paino. Mukana ovat vain koko jakson kattavat ennusteet.'
            : 'The daily percentage is the share of simulations with at least 0.1 mm in any hour. Each ensemble system has equal weight. Only simulations covering every hour count.'}
        </p>
        <p>
          {fi
            ? 'Sateen ajankohta voi vaihdella suuresti, vaikka kaikki ennusteet olisivat sateisia. Luku ei kerro, kuinka suuren osan päivästä sataa.'
            : 'Even when all simulations show precipitation, their timing can differ by hours. The percentage says nothing about how long it will last.'}
        </p>
        <h3>{fi ? 'Tutkaennusteet' : 'Short-range radar guidance'}</h3>
        <p>
          {fi
            ? 'MET Norway ennustaa sadetta kahdeksi tunniksi. Luoto arvioi sadealueiden liikettä kahdesta FMI:n tutkakuvasta ja näyttää lähitunnin sateen noin 3 × 3 km:n alueelle. Jos liikettä ei voi arvioida, näytetään viimeisin voimakkuus. Uudet kuurot, sateen hälveneminen ja tihku voivat jäädä arviolta huomaamatta.'
            : 'MET Norway predicts up to two hours. Luoto tracks precipitation across two FMI scans taken 15 minutes apart. It estimates the next hour around your location, starting with a 3 × 3 km area. Without clear motion, it holds the last rate. Radar can miss drizzle, new showers and changes in intensity.'}
        </p>
        <h3>{fi ? 'Tuntikohtainen riski' : 'Hourly chance'}</h3>
        <p>
          {fi
            ? 'Tuntiprosentit yhdistävät parvien arviot, MET Norwayn ja Helsingissä paikallisen sademallin. Voimakkuuden arvioinnissa huomioidaan myös tuore tutkaennuste. Kuluva tunti sisältää jo alkaneen jakson riskin mutta vain jäljellä olevan sademäärän.'
            : 'Hourly percentages blend ensemble guidance, MET Norway and, near central Helsinki, a local rain model. Amounts also use recent radar guidance. For the current hour, chance covers the full hour and amount covers only the time left.'}
        </p>
      </Modal>
    )
  if (sheet === 'band')
    return (
      <Modal title={fi ? 'Tuntiennusteen tulkinta' : 'Reading the hourly forecast'} lang={lang} close={close}>
        <h3>{fi ? 'Lämpötilan vaihteluväli' : 'Temperature range'}</h3>
        <p>
          {fi
            ? 'Helsingissä vaihteluväli perustuu aikaisempien ennustevirheiden 80. prosenttipisteeseen. Väli riippuu ennustepituudesta ja mallien eroista. Ensimmäiselle vuorokaudelle väliä kavennetaan asteittain nykyhetkeä kohti.'
            : 'In central Helsinki, the band uses the 80th percentile of past absolute errors. Its width depends on lead time and model disagreement. In the first day it narrows towards the present.'}
        </p>
        <p>
          {fi
            ? 'Muualla vaihteluväli perustuu säämallien parvien keskimmäiseen 80 prosenttiin. Todellinen lämpötila voi olla vaihteluvälin ulkopuolella.'
            : 'Elsewhere, the range uses the typical half-width of the central 80% of ensemble temperatures around Luoto’s forecast. Actual temperatures can fall outside either range.'}
        </p>
        <h3>{fi ? 'Tuntiarvot' : 'Hourly values'}</h3>
        <p>
          {fi
            ? 'Lämpötila ja tuuli koskevat näytettyä kellonaikaa. Sademäärä kertyy siitä alkavalla tunnilla. Nuoli osoittaa tuulen kulkusuunnan ja kirjain sen tulosuunnan.'
            : 'Temperature and wind refer to the displayed time. Precipitation accumulates over the following hour. Wind arrows point downwind and letters name the direction the wind comes from.'}
        </p>
      </Modal>
    )
  return null
}
export function Footer({ r, lang, open }: { r?: Report; lang: Lang; open: (s: Sheet) => void }) {
  const fi = lang === 'fi'
  return (
    <footer className="page">
      <div>
        {r && (
          <button type="button" className="link" onClick={() => open('data')}>
            <Database size={15} />
            {fi
              ? `${r.sources.length} ennustetuotetta · ${r.ensembleSize} parvien jäsentä`
              : `${r.sources.length} forecast products · ${r.ensembleSize} ensemble members`}
            <ChevronRight size={14} />
          </button>
        )}
        <span>{fi ? 'Ajat Suomen aikaa' : 'Finland local time'} · °C · m/s · mm</span>
        {r && (
          <button
            className="link print-button"
            type="button"
            onClick={() => {
              const printer = window.webkit?.messageHandlers?.printReport
              if (printer) printer.postMessage(null)
              else window.print()
            }}
          >
            <Printer size={15} />
            {fi ? 'Tulosta ennuste' : 'Print forecast'}
          </button>
        )}
      </div>
      <div className="credits">
        <span>
          {fi ? 'Muokatut säätiedot' : 'Weather data adapted from'}{' '}
          <a href="https://en.ilmatieteenlaitos.fi/open-data" target="_blank" rel="noreferrer">
            FMI
          </a>
          ,{' '}
          <a href="https://api.met.no/" target="_blank" rel="noreferrer">
            MET Norway
          </a>{' '}
          &amp;{' '}
          <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">
            Open-Meteo
          </a>{' '}
          ·{' '}
          <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">
            CC BY 4.0
          </a>
        </span>
        <External href={warningLink(lang)}>{fi ? 'Viralliset varoitukset' : 'Official warnings'}</External>
      </div>
    </footer>
  )
}
