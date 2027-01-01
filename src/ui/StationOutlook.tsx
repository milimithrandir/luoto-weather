import { useMemo, useState } from 'react'
import { ArrowDownToLine, ChevronDown, Thermometer } from 'lucide-react'
import { type Lang, type Bundle, type Report } from '../core/types.ts'
import { clock, HOUR, offset } from '../core/time.ts'
import { isNum, clamp } from '../core/math.ts'
import { stationCsv, stationFor, stationRows, type PointKey } from '../data/pointStations.ts'
import { ComparePlot, palette } from './Compare.tsx'
import { briefDate, degree } from './format.ts'
import { External } from './Shell.tsx'
import { exportText } from './Accuracy.tsx'

const keys: PointKey[] = ['station', 'general', 'luoto']
const methods = 'https://github.com/milimithrandir/luoto-weather/blob/main/docs/regional.md'
export function StationOutlook({ b, r, lang }: { b: Bundle; r: Report; lang: Lang }) {
  const fi = lang === 'fi'
  const [picked, setPicked] = useState<number>()
  const rows = useMemo(() => stationRows(b, b.at, r.hours), [b, r.hours])
  const site = stationFor(b.place)
  if (!site || !rows.length || r.stale) return null
  const i = picked ? clamp(Math.round((picked - rows[0].time) / HOUR), 0, rows.length - 1) : 0
  const row = rows[i]
  const temps = rows
    .slice(0, 24)
    .map((v) => v.items.station.temp)
    .filter(isNum)
  const adjusted = rows.filter((v) => v.method === 'adjusted').length
  const fallback = rows.filter((v) => v.method === 'general').length
  const labels = fi
    ? { station: 'Asema', general: 'Malliyhdistelmä', luoto: 'Luoto' }
    : { station: 'Station', general: 'Model blend', luoto: 'Luoto' }
  const title = (k: PointKey) => labels[k]
  const stamp = (t: number) => briefDate(t, lang) + ' · ' + clock(t)
  const exportSeries = () =>
    exportText('luoto-fmi-' + site.id + '-temperature.csv', stationCsv(site.id, b.at, rows))
  return (
    <details className="panel station-outlook comparison">
      <summary>
        <span className="station-label">
          <Thermometer size={19} />
          {fi ? 'Aseman lämpötilaennuste' : 'Station temperature forecast'}
        </span>
        <span className="station-brief">
          {adjusted && temps.length === 24 ? (
            <>
              {fi ? 'Ensimmäiset 24 t' : 'First 24 h'}{' '}
              <b>
                {degree(Math.min(...temps), lang, 1)} … {degree(Math.max(...temps), lang, 1)}C
              </b>
            </>
          ) : adjusted ? (
            fi ? (
              'Osittainen ennuste'
            ) : (
              'Partial forecast'
            )
          ) : fi ? (
            'Liian vähän malleja'
          ) : (
            'Too few models'
          )}
        </span>
        <ChevronDown size={18} />
      </summary>
      <p className="hint">
        {b.place.name} · FMI {site.id} · {stamp(b.at)}.{' '}
        {fi
          ? 'Kokeellinen ennuste käyttää tämän mittauspisteen aiempia havaintoja. Se ei muuta paikkakunnan ennustetta.'
          : 'This experimental estimate uses past readings at this instrument. The main Luoto forecast stays unchanged.'}
      </p>
      {adjusted > 0 && (
        <>
          <div className="keyline">
            {keys.map((k, j) => (
              <span key={k}>
                <i className="swatch" style={{ background: palette[j] }} />
                {labels[k]}
              </span>
            ))}
          </div>
          <ComparePlot
            title={title}
            keys={keys}
            rows={rows}
            index={i}
            change={(n) => setPicked(rows[n].time)}
            lang={lang}
            metric="temp"
          />
          <div className="readout-time">
            <h2>{stamp(row.time)}</h2>
            <span className="muted">
              {fi ? 'Suomen aikaa' : 'Finland time'} · UTC+{offset(row.time) / 60}
            </span>
          </div>
          <div className="selected-values">
            {keys.map((k, j) => (
              <div key={k}>
                <span>
                  <i className="swatch" style={{ background: palette[j] }} />
                  {title(k)}
                </span>
                <strong>
                  {degree(row.items[k].temp, lang, 1)}
                  {isNum(row.items[k].temp) ? 'C' : ''}
                </strong>
              </div>
            ))}
          </div>
          {row.method !== 'adjusted' && (
            <p className="notice">
              {row.method === 'general'
                ? fi
                  ? 'Tälle tunnille käytetään malliyhdistelmää.'
                  : 'The station forecast uses the unadjusted blend for this hour.'
                : fi
                  ? 'Tältä tunnilta puuttuu ennuste.'
                  : 'There is no station estimate for this hour.'}
            </p>
          )}
        </>
      )}
      <p className="hint">
        {fi ? 'Asemakohtainen korjaus' : 'Adjusted for this station'} · {adjusted}/120 {fi ? 't' : 'h'}.{' '}
        {fi ? 'Pelkkä malliyhdistelmä' : 'Model blend only'} · {fallback}. {fi ? 'Puuttuu' : 'Missing'} ·{' '}
        {120 - adjusted - fallback}.{' '}
        {fi
          ? 'Korjaus edellyttää neljää ennustetta vähintään kolmesta malliryhmästä. Luoto voi lisäksi käyttää paikallisia ennusteita ja tuoreita havaintoja.'
          : 'The adjustment needs four forecasts from at least three model families. Luoto can also use local forecast services and recent readings.'}
      </p>
      <p className="hint">
        {fi
          ? 'Vertailussa oli mukana vain osa talvesta. Kilpisjärvellä ennuste oli kerran 12,6 °C liian lämmin.'
          : 'The historical test covered little of winter. At Kilpisjärvi one estimate was 12.6°C too warm.'}
      </p>
      <div className="station-actions">
        <External href={methods}>{fi ? 'Tulokset ja rajoitukset' : 'Results and limitations'}</External>
        {!!adjusted && (
          <button className="export link" type="button" onClick={exportSeries}>
            <ArrowDownToLine size={16} /> {fi ? '120 tuntia · CSV' : '120 hours · CSV'}
          </button>
        )}
      </div>
    </details>
  )
}
