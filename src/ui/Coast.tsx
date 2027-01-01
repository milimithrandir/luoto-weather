import { useEffect, useState } from 'react'
import { Waves } from 'lucide-react'
import { clock, dayMonth, HOUR, localDate, midnight, MIN, weekday } from '../core/time.ts'
import { isNum } from '../core/math.ts'
import type { Place, Lang } from '../core/types.ts'
import { coastalData, seaOutlook, type SeaData, type SeaPoint, type Datum } from '../data/coast.ts'
import { degree, num } from './format.ts'
import { External } from './Shell.tsx'
import { splitPoints } from './Hourly.tsx'

const levelText = (v: number, lang: Lang) => (v > 0 ? '+' : '') + num(v, lang, 1) + ' cm'
const stamp = (time: number, lang: Lang) => dayMonth(time, lang) + ' · ' + clock(time)

function CoastChart({ history, forecast, lang }: { history: SeaPoint[]; forecast: SeaPoint[]; lang: Lang }) {
  const fi = lang === 'fi'
  const [picked, setPicked] = useState<number>()
  const points = [...history, ...forecast]
  if (points.length < 2) return null
  const p = points.find((item) => item.time === picked) ?? history.at(-1) ?? points[0]
  const start = points[0].time,
    end = points.at(-1)!.time
  const low = Math.min(...points.map((q) => q.level)),
    high = Math.max(...points.map((q) => q.level))
  const span = Math.max(2, high - low)
  const x = (t: number) => 6 + ((t - start) / (end - start)) * 488
  const y = (level: number) => 45 - ((level - (low + high) / 2) / span) * 70
  const measured = fi ? 'Mitattu' : 'Measured'
  const prediction = fi ? 'Ennuste' : 'Forecast'
  const label =
    (p.observed ? measured : prediction) + ' · ' + stamp(p.time, lang) + ' · ' + levelText(p.level, lang)
  // Place labels at the middle of each visible local day. Use an end
  // time instead if the series is too short to show a calendar scale.
  const ticks: { time: number; label: string }[] = []
  for (let i = 0; i < 7; i++) {
    const a = midnight(start, i),
      b = midnight(start, i + 1)
    if (a > end) break
    const l = Math.max(a, start),
      h = Math.min(b, end)
    if (h - l < (end - start) * 0.13) continue
    ticks.push({ time: (l + h) / 2, label: weekday((l + h) / 2, lang, true) })
  }
  const lines = (items: SeaPoint[], color: string) => {
    const parts = splitPoints(
      items.flatMap((v, i) => [...(i > 0 && v.time - items[i - 1].time > HOUR ? [undefined] : []), v]),
    )
    return parts.map((part, i) => {
      const first = part[0]
      if (part.length === 1)
        return <circle key={i} cx={x(first.time)} cy={y(first.level)} r={2.2} fill={color} />
      const d = 'M' + part.map((v) => x(v.time) + ' ' + y(v.level)).join('L')
      return (
        <g key={i}>
          <path d={d + 'V89H' + x(first.time) + 'Z'} fill={color} opacity=".065" />
          <path
            d={d}
            fill="none"
            stroke={color}
            strokeWidth="2.25"
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
          />
        </g>
      )
    })
  }
  return (
    <div className="coast-plot">
      <div className="coast-value">
        <span className={p.observed ? 'was' : 'will'}>{p.observed ? measured : prediction}</span>
        <span>{stamp(p.time, lang)}</span>
        <strong>{levelText(p.level, lang)}</strong>
      </div>
      <div
        className="history-chart"
        onMouseLeave={() => setPicked(undefined)}
        onPointerMove={(e) => {
          if (e.pointerType !== 'mouse') return
          const rect = e.currentTarget.getBoundingClientRect()
          const time = start + (end - start) * ((((e.clientX - rect.left) * 500) / rect.width - 6) / 488)
          setPicked(points.reduce((a, b) => (Math.abs(a.time - time) < Math.abs(b.time - time) ? a : b)).time)
        }}
      >
        <svg viewBox="0 0 500 90" preserveAspectRatio="none" aria-hidden="true">
          <path d="M5 10H495M5 45H495M5 80H495" stroke="#d7e3ef" strokeDasharray="4 4" />
          {low < 0 && high > 0 && <path d={'M5 ' + y(0) + 'H495'} stroke="#a2b3c9" />}
          {points.map((q, i) =>
            i > 0 && localDate(q.time) !== localDate(points[i - 1].time) ? (
              <path key={q.time} d={'M' + x(q.time) + ' 3V88'} stroke="#e1e9f1" />
            ) : null,
          )}
          {lines(history, '#087a6b')}
          {lines(forecast, '#1365ce')}
          <path d={'M' + x(p.time) + ' 3V89'} stroke="#7b95b6" strokeDasharray="3 2" />
          <circle
            cx={x(p.time)}
            cy={y(p.level)}
            r="4.7"
            fill={p.observed ? '#087a6b' : '#1365ce'}
            stroke="white"
            strokeWidth="1.7"
          />
        </svg>
        <input
          type="range"
          min="0"
          max={points.length - 1}
          step="1"
          value={points.indexOf(p)}
          name="seaLevelTime"
          aria-label={fi ? 'Merivedenkorkeuden ajankohta' : 'Sea level time'}
          aria-valuetext={label}
          onChange={(e) => setPicked(points[Number(e.target.value)].time)}
          onBlur={() => setPicked(undefined)}
        />
      </div>
      {ticks.length > 1 && end - start >= 36 * HOUR ? (
        <div className="coast-labels">
          {ticks.map((t) => (
            <span key={t.time} style={{ left: x(t.time) / 5 + '%' }}>
              {t.label}
            </span>
          ))}
        </div>
      ) : (
        <div className="history-limits">
          <span>{stamp(start, lang)}</span>
          <span>{stamp(end, lang)}</span>
        </div>
      )}
    </div>
  )
}

export function Coast({ place, lang, at }: { place: Place; lang: Lang; at: number }) {
  const fi = lang === 'fi'
  const [datum, setDatum] = useState<Datum>('n2000')
  const [data, setData] = useState<SeaData>()
  const slot = Math.floor(at / (5 * MIN))
  useEffect(() => {
    let active = true
    void coastalData(place, at).then((value) => {
      if (active) setData(value)
    })
    return () => {
      active = false
    }
  }, [place, slot])
  if (!data) return null
  const { station } = data
  const { history, current, forecast, peak, low, issued } = seaOutlook(data, at, datum)
  const time = (p: SeaPoint) => weekday(p.time, lang, true) + ' ' + clock(p.time)
  return (
    <section className="panel coast">
      <div className="panel-head">
        <h2>{fi ? 'Merivedenkorkeus' : 'Sea level'}</h2>
        <label>
          {fi ? 'Korkeusjärjestelmä' : 'Height reference'}
          <select name="seaDatum" value={datum} onChange={(e) => setDatum(e.target.value as Datum)}>
            <option value="n2000">N2000</option>
            <option value="mw">{fi ? 'Teoreettinen keskivesi' : 'Theoretical mean water'}</option>
          </select>
        </label>
      </div>
      <div className="coast-report">
        <div>
          <h3>
            <Waves size={18} />
            {station.name}
          </h3>
          <p className="road-site">
            {num(station.distance, lang, 1)} km
            {current && ' · ' + (fi ? 'Mitattu ' : 'Measured ') + clock(current.time)}
          </p>
          {current ? (
            <div className="coast-reading">
              <strong>{levelText(current.level, lang)}</strong>
              {isNum(current.water) && (
                <span>
                  {fi ? 'Vesi' : 'Water'} {degree(current.water, lang, 1)}
                </span>
              )}
            </div>
          ) : (
            <p className="road-site">{fi ? 'Tuore mittaus puuttuu.' : 'No recent measurement.'}</p>
          )}
          {low && peak ? (
            <div className="coast-range">
              <span>{fi ? 'Seuraavat 24 t' : 'Next 24 h'}</span>
              <dl>
                {[low, peak].map((p, i) => (
                  <div key={i}>
                    <dt>{i === 0 ? (fi ? 'Alin' : 'Low') : fi ? 'Ylin' : 'High'}</dt>
                    <dd>
                      {levelText(p.level, lang)} <span>{time(p)}</span>
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ) : (
            <p className="road-site">
              {fi ? 'Koko vuorokauden ennuste puuttuu.' : 'Full 24-hour forecast unavailable.'}
            </p>
          )}
        </div>
        <CoastChart history={history} forecast={forecast} lang={lang} />
      </div>
      <p className="road-note">
        <External
          href={
            fi ? 'https://www.ilmatieteenlaitos.fi/vedenkorkeus' : 'https://en.ilmatieteenlaitos.fi/sea-level'
          }
        >
          {fi ? 'Ilmatieteen laitos' : 'FMI sea levels'}
        </External>
        {issued && (
          <>
            {' '}
            · {fi ? 'Ennuste julkaistu ' : 'Forecast issued '}
            {stamp(issued, lang)}
          </>
        )}
        {forecast.length > 0 && (
          <>
            {' '}
            · {fi ? 'Viimeinen ennustehetki ' : 'Last forecast hour '}
            {stamp(forecast.at(-1)!.time, lang)}
          </>
        )}
      </p>
    </section>
  )
}
