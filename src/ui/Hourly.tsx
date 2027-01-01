import { useEffect, useId, useRef, useState, type CSSProperties } from 'react'
import {
  ArrowDown,
  ChevronLeft,
  ChevronRight,
  CloudRain,
  Droplet,
  Thermometer,
  Wind,
  WindArrowDown,
} from 'lucide-react'
import { WindowRisk } from './WindowRisk.tsx'
import type { Bundle, Hour, Lang } from '../core/types.ts'
import { clamp, isNum } from '../core/math.ts'
import { atHour, clock, dayMonth, HOUR, localDate, offset, weekday } from '../core/time.ts'
import { briefDate, chance, degree, describe, num, amount, pct, windText } from './format.ts'
import { WeatherIcon } from './icons.tsx'
import { Explain } from './Shell.tsx'
import { windDir, type DayProps } from './Overview.tsx'

export type Metric = 'temp' | 'rain' | 'wind'
export const metricOptions: Metric[] = ['temp', 'rain', 'wind']
export function MetricSwitcher({
  lang,
  value,
  choose,
  chooseGust,
}: {
  lang: Lang
  value: Metric | 'gust'
  choose: (k: Metric) => void
  chooseGust?: () => void
}) {
  const fi = lang === 'fi',
    labels = fi ? ['Lämpötila', 'Sade', 'Tuuli'] : ['Temperature', 'Rain', 'Wind']
  const icons = [Thermometer, CloudRain, Wind]
  return (
    <div className="segments" role="group" aria-label={fi ? 'Valitse suure' : 'Select weather variable'}>
      {metricOptions.map((k, i) => {
        const Icon = icons[i]
        return (
          <button
            type="button"
            className={value === k ? 'active' : ''}
            key={k}
            onClick={() => choose(k)}
            aria-pressed={value === k}
          >
            <Icon size={15} />
            {labels[i]}
          </button>
        )
      })}
      {chooseGust && (
        <button
          type="button"
          className={value === 'gust' ? 'active' : ''}
          onClick={chooseGust}
          aria-pressed={value === 'gust'}
        >
          <WindArrowDown size={15} />
          {fi ? 'Puuskat' : 'Gusts'}
        </button>
      )}
    </div>
  )
}
export const metricValue = (v: number | undefined, key: Metric | 'gust', lang: Lang, d = 1) => {
  if (key === 'temp') return degree(v, lang, d)
  if (key === 'wind' || key === 'gust') return windText(v, lang, d)
  return amount(v, lang)
}
export const agreementText = (a: Hour['agreement'], l: Lang) => {
  const words = {
    high: ['Close', 'Pieni'],
    mixed: ['Mixed', 'Kohtalainen'],
    low: ['Wide', 'Suuri'],
    limited: ['Limited data', 'Vähän tietoa'],
  }
  return words[a][l === 'fi' ? 1 : 0]
}
function HourDetails({ h, lang, open, at }: { h: Hour; at: number; lang: Lang; open: DayProps['open'] }) {
  const fi = lang === 'fi'
  const first = h.time < at && h.time === atHour(at)
  const time = first ? clock(at) : clock(h.time)
  return (
    <div className="hour-detail" aria-live="polite">
      <div className="selected-heading">
        <strong>
          {briefDate(h.time, lang)} · {time}
        </strong>
        <span>{describe(h.condition, lang, h.day)}</span>
      </div>
      <dl className="hour-grid">
        <div>
          <dt>{fi ? 'Lämpötila' : 'Temperature'}</dt>
          <dd>{degree(h.temp, lang, 1)}</dd>
        </div>
        <div>
          <dt>{fi ? 'Tuntuu kuin' : 'Feels like'}</dt>
          <dd>{degree(h.feel, lang, 1)}</dd>
        </div>
        <div>
          <dt>{fi ? 'Tuuli' : 'Wind'}</dt>
          <dd>
            {windText(h.wind, lang)} {windDir(h.dir, lang)}
          </dd>
        </div>
        <div>
          <dt>{fi ? 'Puuskat' : 'Gusts'}</dt>
          <dd>{windText(h.gust, lang)}</dd>
        </div>
        <div>
          <dt>{fi ? 'Sademäärä' : 'Precipitation'}</dt>
          <dd>{amount(h.rain, lang)}</dd>
        </div>
        <div>
          <dt>{fi ? 'Sateen riski' : 'Precip. chance'}</dt>
          <dd>{chance(h.pop, lang)}</dd>
        </div>
        <div>
          <dt>{fi ? 'Kosteus' : 'Humidity'}</dt>
          <dd>{pct(h.rh, lang)}</dd>
        </div>
        <div>
          <dt>{fi ? 'Pilvisyys' : 'Cloud cover'}</dt>
          <dd>{pct(h.cloud, lang)}</dd>
        </div>
      </dl>
      <div className="hour-note">
        {h.observed ? (
          <span>
            {fi ? 'Havainto ja tunnin sade-ennuste' : 'Observation & hourly precipitation forecast'}
          </span>
        ) : (
          <span>
            {fi ? 'Lämpötilan vaihteluväli' : 'Temperature range'}{' '}
            <b>{h.band ? degree(h.band[0], lang, 1) + ' – ' + degree(h.band[1], lang, 1) : '–'}</b>
          </span>
        )}
        <Explain label={fi ? 'Tuntiennusteen tiedot' : 'About hourly values'} open={() => open('band')} />
      </div>
    </div>
  )
}
type Point = { x: number; y: number }
function curvedPath(points: Point[]) {
  return points
    .map(({ x, y }, i) => {
      if (!i) return `M${x} ${y}`
      const a = points[i - 1]
      return `C${(x + a.x) / 2} ${a.y} ${(x + a.x) / 2} ${y} ${x} ${y}`
    })
    .join('')
}
export function splitPoints<T>(values: (T | undefined)[]) {
  const segments: T[][] = []
  let part: T[] = []
  for (const p of values) {
    if (p === undefined) {
      if (part.length) segments.push(part)
      part = []
    } else part.push(p)
  }
  if (part.length) segments.push(part)
  return segments
}
function HourChart({
  hours,
  metric,
  lang,
  at,
  focus,
  choose,
  stale,
}: {
  stale: boolean
  hours: Hour[]
  metric: Metric
  lang: Lang
  at: number
  focus: number
  choose: (i: number) => void
}) {
  const id = 'fill' + useId().replace(/[^a-z0-9]/gi, '')
  const fi = lang === 'fi',
    values = hours.map((h) => h[metric]),
    numbers = values.filter(isNum),
    isRain = metric === 'rain'
  const lo = numbers.length ? Math.min(...numbers) : 0,
    hi = numbers.length ? Math.max(...numbers) : 0
  const pad = Math.max(0.35, (4 - (hi - lo)) * 0.5)
  const min = metric === 'temp' ? lo - pad : 0
  const max = metric === 'temp' ? hi + pad : Math.max(hi, isRain ? 0.5 : 4)
  const y = (v: number) => 84 - (53 * (v - min)) / (max - min)
  const segments = splitPoints(
    values.flatMap((v, i) => [
      ...(i && hours[i].time - hours[i - 1].time !== HOUR ? [undefined] : []),
      isNum(v) ? { x: i * 80 + 40, y: y(v) } : undefined,
    ]),
  )
  return (
    <div className={'hour-chart chart-' + metric} style={{ '--cells': hours.length } as CSSProperties}>
      <svg
        className="spline"
        aria-hidden="true"
        viewBox={`0 0 ${hours.length * 80} 100`}
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
            <stop stopColor="currentColor" stopOpacity=".22" />
            <stop offset="1" stopColor="currentColor" stopOpacity=".012" />
          </linearGradient>
        </defs>
        {!isRain &&
          segments.map((points, i) => {
            const d = curvedPath(points)
            return (
              <g key={i}>
                <path d={`${d} V100 H${points[0].x}Z`} fill={`url(#${id})`} />
                <path
                  d={d}
                  stroke="currentColor"
                  strokeWidth="2.1"
                  fill="none"
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            )
          })}
      </svg>
      {hours.map((h, i) => {
        const active = i === focus,
          now = h.time === atHour(at)
        const midnight = clock(h.time) === '00:00'
        const dst = hours.some(
          (p) =>
            p.time !== h.time && clock(p.time) === clock(h.time) && localDate(p.time) === localDate(h.time),
        )
        const time = now ? (stale ? clock(at) : fi ? 'Nyt' : 'Now') : clock(h.time)
        const value = values[i],
          top = isNum(value) ? y(value) : 84
        const label =
          briefDate(h.time, lang) +
          ' ' +
          time +
          ', ' +
          describe(h.condition, lang, h.day) +
          ', ' +
          metricValue(value, metric, lang) +
          ', ' +
          chance(h.pop, lang) +
          (metric !== 'temp'
            ? ', ' +
              (fi ? 'tuuli ' : 'wind ') +
              windText(h.wind, lang) +
              ', ' +
              (fi ? 'puuskat ' : 'gusts ') +
              windText(h.gust, lang)
            : '')
        return (
          <button
            className={'hour-col ' + (active ? 'active ' : '') + (midnight ? 'new-day' : '')}
            key={h.time}
            type="button"
            onClick={() => choose(i)}
            aria-pressed={active}
            title={label}
          >
            <span className="hour-label">{time}</span>
            <span className="sr">{describe(h.condition, lang, h.day)}</span>
            <WeatherIcon condition={h.condition} day={h.day} size={34} />
            <span className="plot-marker">
              <strong style={{ top: top - 23 }}>
                {metric === 'temp'
                  ? degree(value, lang)
                  : isRain && isNum(value) && value > 0 && value < 0.05
                    ? '<' + num(0.1, lang, 1)
                    : num(value, lang, value === 0 ? 0 : 1)}
              </strong>
              {isNum(value) &&
                (isRain ? (
                  <span className="rainbar" style={{ height: Math.max(1, 85 - top) }} />
                ) : (
                  <span className="point" style={{ top }} />
                ))}
            </span>
            <span className="smaller">
              {metric === 'wind' ? (
                <>
                  {isNum(h.dir) && <ArrowDown size={14} style={{ transform: `rotate(${h.dir}deg)` }} />}
                  {windDir(h.dir, lang) || '–'}
                </>
              ) : (
                <>
                  <Droplet size={12} fill="currentColor" />
                  {chance(h.pop, lang)}
                </>
              )}
            </span>
            {metric !== 'temp' && (
              <span className="wind-pair">
                <span className="sr">{fi ? 'Keskituuli ' : 'Wind '}</span>
                {num(h.wind, lang, 1)}
                <span className="sr"> m/s, {fi ? 'puuskat ' : 'gusts '}</span>
                <span aria-hidden="true"> / </span>
                <b>{num(h.gust, lang, 0)}</b>
                <span className="sr"> m/s</span>
              </span>
            )}
            {(midnight || dst) && (
              <span className="midnight">
                {dst ? 'UTC+' + offset(h.time) / 60 : weekday(h.time, lang, true)}
              </span>
            )}
          </button>
        )
      })}
      {metric !== 'temp' && (
        <span className="wind-key">
          {isRain && (
            <span className="rain-key">
              <Droplet size={13} fill="currentColor" />
              {fi ? 'Sade' : 'Precip.'} · mm
            </span>
          )}
          <Wind size={15} />
          {fi ? 'Keskituuli' : 'Wind'} / <b>{fi ? 'puuskat' : 'gusts'}</b> · m/s
        </span>
      )}
    </div>
  )
}
export function Hourly({ r, day, lang, open, b }: DayProps & { b: Bundle }) {
  const fi = lang === 'fi'
  const [metric, setMetric] = useState<Metric>('rain')
  const [start, setStart] = useState(0),
    [chosen, setChosen] = useState<number>()
  const panel = useRef<HTMLElement>(null),
    [columns, setColumns] = useState(8)
  const touch = useRef<{ x: number; y: number } | undefined>(undefined)
  const all = day.isToday ? r.hours.filter((h) => h.time < atHour(r.at) + 24 * HOUR) : day.hours
  useEffect(() => {
    const observer = new ResizeObserver(([e]) => {
      const w = e.contentRect.width
      setColumns(clamp(Math.floor(w / (w < 460 ? 56 : 74)), Math.min(4, all.length), 10))
    })
    observer.observe(panel.current!)
    return () => observer.disconnect()
  }, [all.length])
  const last = Math.max(0, all.length - columns),
    pos = Math.min(start, last)
  const hours = all.slice(pos, pos + columns)
  const targetIndex = hours.findIndex((h) => h.time === chosen)
  const focus = targetIndex >= 0 ? targetIndex : 0
  function move(change: number) {
    const from = clamp(pos + change, 0, last)
    setStart(from)
    setChosen(all[from]?.time)
  }
  const go = (key: string) => {
    const step = key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : 0
    if (!step) return
    const to = clamp(pos + focus + step, 0, all.length - 1)
    if (to < pos) setStart(to)
    if (to >= pos + columns) setStart(to - columns + 1)
    setChosen(all[to]?.time)
    requestAnimationFrame(() =>
      panel.current?.querySelector<HTMLButtonElement>('.hour-col.active')?.focus({ preventScroll: true }),
    )
  }
  return (
    <section className="panel hourly" ref={panel}>
      <div className="panel-head">
        <div className="title-pair">
          <h2>{fi ? 'Tuntiennuste' : 'Hourly forecast'}</h2>
          <span>
            {day.isToday && !r.stale && all.length === 24
              ? fi
                ? 'Seuraavat 24 t'
                : 'Next 24 h'
              : dayMonth(day.start + 12 * HOUR, lang)}
          </span>
        </div>
        <div className="group">
          <button
            type="button"
            className="square"
            onClick={() => move(1 - columns)}
            disabled={!pos}
            aria-label={fi ? 'Aiemmat tunnit' : 'Earlier hours'}
          >
            <ChevronLeft size={17} />
          </button>
          <button
            type="button"
            className="square"
            onClick={() => move(columns - 1)}
            disabled={pos >= last}
            aria-label={fi ? 'Seuraavat tunnit' : 'Later hours'}
          >
            <ChevronRight size={17} />
          </button>
        </div>
      </div>
      <MetricSwitcher lang={lang} value={metric} choose={setMetric} />
      <div
        className="touch-area"
        onTouchStart={(e) => {
          touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }
        }}
        onTouchEnd={(e) => {
          const origin = touch.current
          if (!origin) return
          const t = e.changedTouches[0],
            d = origin.x - t.clientX
          if (Math.abs(d) > 45 && Math.abs(d) > Math.abs(origin.y - t.clientY) * 1.5)
            move(Math.sign(d) * (columns - 1))
          touch.current = undefined
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            e.preventDefault()
            go(e.key)
          }
        }}
      >
        <HourChart
          hours={hours}
          stale={r.stale}
          metric={metric}
          lang={lang}
          at={r.at}
          focus={focus}
          choose={(i) => setChosen(hours[i].time)}
        />
      </div>
      {metric !== 'temp' && (
        <WindowRisk
          b={b}
          r={r}
          lang={lang}
          selected={hours[focus].time}
          options={all
            .filter((h, i) => h.time > r.at && (i - Number(day.isToday)) % 3 === 0)
            .map((h) => h.time)}
          choose={(time) => {
            const i = all.findIndex((h) => h.time === time)
            if (i < 0) return
            setChosen(time)
            setStart(Math.min(i, last))
          }}
        />
      )}
      <HourDetails h={hours[focus]} lang={lang} open={open} at={r.at} />
    </section>
  )
}
