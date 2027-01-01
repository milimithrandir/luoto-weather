import { useState } from 'react'
import { ChevronRight, History as HistoryIcon } from 'lucide-react'
import { pointStations, stationFor } from '../data/pointStations.ts'
import type { Bundle, Lang, Place } from '../core/types.ts'
import { clamp, isNum } from '../core/math.ts'
import { clock, dayMonth, HOUR, MIN } from '../core/time.ts'
import { degree, num, windText } from './format.ts'
import { splitPoints } from './Hourly.tsx'
import type { ReportProps } from './Overview.tsx'

type Series = 'temp' | 'pressure' | 'wind'
const format = (key: Series, v: number | undefined, l: Lang) =>
  key === 'temp' ? degree(v, l, 1) : key === 'wind' ? windText(v, l) : isNum(v) ? num(v, l, 1) + ' hPa' : '–'
export function History({
  b,
  r,
  lang,
  open,
  choose,
}: ReportProps & { b: Bundle; choose: (p: Place) => void }) {
  const fi = lang === 'fi'
  const [field, setField] = useState<Series>('temp')
  const [selected, setSelected] = useState<number>()
  const o = r.station
  const site = !stationFor(b.place) && pointStations.find((s) => s.id === o?.station.id)
  const samples = o
    ? b.observations.filter(
        (v) => v.time <= o.time && v.time >= o.time - 24 * HOUR && v.station.id === o.station.id,
      )
    : []
  const keys = (['temp', 'pressure', 'wind'] as const).filter((k) => samples.some((s) => isNum(s[k])))
  const k = keys.includes(field) ? field : 'temp'
  const vs = samples.filter((t) => isNum(t[k]))
  if (!o || vs.length < 2)
    return (
      <section className="panel history">
        <div className="panel-head">
          <h2>{fi ? 'Havainnot' : 'Observations'}</h2>
          <HistoryIcon size={20} />
        </div>
        <p className="hint">
          {fi
            ? 'Lähimmältä asemalta ei ole riittävästi tuoreita havaintoja.'
            : 'The nearest station has too few recent readings to show a trend.'}
        </p>
      </section>
    )
  const end = o.time,
    start = end - 24 * HOUR
  const data = vs.map((x) => x[k]!)
  const min = Math.min(...data),
    max = Math.max(...data),
    spread = Math.max(0.4, max - min)
  const label = {
    temp: fi ? 'Lämpötila' : 'Temperature',
    pressure: fi ? 'Paine' : 'Pressure',
    wind: fi ? 'Tuuli' : 'Wind',
  }
  const x = (t: number) => 6 + ((t - start) / (end - start)) * 328,
    y = (v: number) => 75 - (60 * (v - (min + max) / 2)) / spread - 30
  const pts = vs.flatMap((s, i) => [
    ...(i && s.time - vs[i - 1].time > 20 * MIN ? [undefined] : []),
    { x: x(s.time), y: y(s[k]!) },
  ])
  const p = selected != null ? (vs.find((v) => v.time === selected) ?? vs.at(-1)!) : vs.at(-1)!
  const index = vs.indexOf(p)
  const content = dayMonth(p.time, lang) + ' · ' + clock(p.time) + ' · ' + format(k, p[k], lang)
  return (
    <section className="panel history">
      <div className="panel-head">
        <h2>{r.stale ? (fi ? 'Havainnot' : 'Observations') : fi ? 'Viimeiset 24 t' : 'Past 24 hours'}</h2>
        <select
          aria-label={fi ? 'Havaintosuure' : 'Observation variable'}
          name="observations"
          value={k}
          onChange={(e) => {
            setField(e.target.value as Series)
            setSelected(undefined)
          }}
        >
          {keys.map((s) => (
            <option value={s} key={s}>
              {label[s]}
            </option>
          ))}
        </select>
      </div>
      <div className="history-value">
        <strong>{format(k, p[k], lang)}</strong>
        <span>
          {dayMonth(p.time, lang)} · {clock(p.time)}
        </span>
      </div>
      <div
        className="history-chart"
        onMouseLeave={() => setSelected(undefined)}
        onPointerMove={(event) => {
          const bounds = event.currentTarget.getBoundingClientRect()
          const t =
            start + clamp((((event.clientX - bounds.left) / bounds.width) * 340 - 6) / 328, 0, 1) * 24 * HOUR
          setSelected(vs.reduce((a, b) => (Math.abs(a.time - t) < Math.abs(b.time - t) ? a : b)).time)
        }}
      >
        <svg viewBox="0 0 340 90" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id="memory" x1="0" x2="0" y1="0" y2="1">
              <stop stopColor="#0d83d6" stopOpacity=".22" />
              <stop offset="1" stopColor="#0d83d6" stopOpacity=".012" />
            </linearGradient>
          </defs>
          <path d="M4 13H334M4 45H334M4 77H334" stroke="#d7e3ef" strokeDasharray="4 4" />
          {splitPoints(pts).map((part, i) => {
            const d = 'M' + part.map((t) => t.x + ' ' + t.y).join('L')
            return (
              <g key={i}>
                <path d={d + 'V89H' + part[0].x + 'Z'} fill="url(#memory)" />
                <path
                  d={d}
                  fill="none"
                  stroke="#1473cb"
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                  strokeLinejoin="round"
                />
              </g>
            )
          })}
          <path d={`M${x(p.time)} 6V89`} stroke="#8ab7e1" strokeDasharray="3 2" />
          <circle cx={x(p.time)} cy={y(p[k]!)} r="4.8" fill="#1065d9" stroke="white" strokeWidth="1.8" />
        </svg>
        <input
          name="observationTime"
          type="range"
          min="0"
          max={vs.length - 1}
          step="1"
          value={index}
          aria-label={fi ? 'Havaintoaika' : 'Observation time'}
          aria-valuetext={content}
          onChange={(e) => setSelected(vs[Number(e.target.value)].time)}
          onBlur={() => setSelected(undefined)}
        />
      </div>
      <div className="history-limits">
        <span>
          {fi ? 'Min' : 'Low'} {format(k, min, lang)}
        </span>
        <span>
          {fi ? 'Maks' : 'High'} {format(k, max, lang)}
        </span>
      </div>
      <button className="link station-name" type="button" onClick={() => open('measurement')}>
        {o.station.name}
        <ChevronRight size={14} />
      </button>
      {site && (
        <button className="link station-open" type="button" onClick={() => choose(site.place)}>
          {fi ? 'Avaa tämän aseman ennuste' : 'Open forecast at this station'}
          <ChevronRight size={14} />
        </button>
      )}
    </section>
  )
}
