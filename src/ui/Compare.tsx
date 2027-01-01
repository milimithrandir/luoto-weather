import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { ArrowDownToLine, ArrowRight, Check, ChevronLeft, ChevronRight, RotateCcw } from 'lucide-react'
import { models, sourceNames, type Bundle, type Fields, type Lang, type Source } from '../core/types.ts'
import { atHour, clock, HOUR, offset, weekday } from '../core/time.ts'
import { rainLabels } from '../core/quality.ts'
import { clamp, isNum } from '../core/math.ts'
import { briefDate, num } from './format.ts'
import { MetricSwitcher, metricValue } from './Hourly.tsx'
import {
  comparisonRanges,
  hourSteps,
  peakIndex,
  type ComparisonMetric,
  type ComparisonRange,
} from './comparisonWindow.ts'
import { smhiUrl, swedishForecast, type SwedishForecast } from '../data/smhi.ts'
import { exportText } from './Accuracy.tsx'
import { Explain } from './Shell.tsx'
import type { ReportProps } from './Overview.tsx'

export const palette = ['#1065d9', '#d27505', '#008071', '#9155d0', '#cb4772', '#456078']
const defaults: Source[] = ['fmi', 'met', 'ifs']
type Alternative = Source | 'smhi'
type Key = Alternative | 'luoto'
const label = (s: Key) => (s === 'luoto' ? 'Luoto' : s === 'smhi' ? 'SMHI SNOW' : sourceNames[s])
const unitFor = (k: ComparisonMetric) => (k === 'temp' ? '°C' : k === 'rain' ? 'mm' : 'm/s')
// MET and SMHI publish gust values on their instant time axes. Keep the
// raw time and avoid subtracting an hourly peak from an instant.
const gustAtTime = (k: Key) => k === 'met' || k === 'smhi'
type Props = ReportProps & { b: Bundle }
type Row = { time: number; items: Partial<Record<Key, Fields>>; band?: number[] }
export function compareRows({ r, b }: Pick<Props, 'r' | 'b'>, sweden?: SwedishForecast) {
  const first = atHour(r.at)
  const hours = new Map(r.hours.map((h) => [h.time, h]))
  return Array.from({ length: 120 }, (_, i): Row => {
    const time = first + (i + 1) * HOUR
    const h = hours.get(time)
    const items: Row['items'] = { luoto: h }
    for (const s of r.sources) items[s] = b.members[s]?.[time]
    if (sweden) items.smhi = sweden.table[time]
    return { time, items, band: h?.band }
  })
}
export function comparisonCsv(rows: Row[], keys: Key[], metric: ComparisonMetric) {
  const name =
    metric === 'temp' ? 'temperature_C' : metric === 'wind' ? 'wind_ms' : 'precipitation_mm_next_hour'
  return [
    'valid_utc,' +
      keys
        .map(
          (s) =>
            s + '_' + (metric === 'gust' ? (gustAtTime(s) ? 'gust_ms_at_time' : 'gust_ms_next_hour') : name),
        )
        .join(','),
    ...rows.map((v) =>
      [
        new Date(v.time).toISOString(),
        ...keys.map((s) => {
          const x = v.items[s]?.[metric]
          return isNum(x) ? x.toFixed(3) : ''
        }),
      ].join(','),
    ),
  ].join('\r\n')
}
export function ComparePlot<K extends string>({
  rows,
  title,
  keys,
  metric,
  lang,
  index,
  change,
}: {
  rows: { time: number; items: Partial<Record<K, Fields>>; band?: number[] }[]
  title: (key: K) => string
  keys: K[]
  metric: ComparisonMetric
  lang: Lang
  index: number
  change: (n: number) => void
}) {
  const [width, setWidth] = useState(950)
  const el = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const observer = new ResizeObserver(([e]) => setWidth(Math.max(200, Math.floor(e.contentRect.width))))
    observer.observe(el.current!)
    return () => observer.disconnect()
  }, [])
  const fi = lang === 'fi'
  const values = rows
    .flatMap((row) => [
      ...keys.map((s) => row.items[s]?.[metric]),
      ...(metric === 'temp' ? (row.band ?? []) : []),
    ])
    .filter(isNum)
  const lo = metric === 'temp' ? Math.min(...values) : 0
  const hi = Math.max(...values)
  const rawStep = Math.max(metric === 'rain' ? 0.05 : 0.5, (hi - lo) / 5)
  const step =
    [0.05, 0.1, 0.2, 0.3, 0.5, 1, 1.5, 2, 3, 4, 5, 8, 10, 15, 20, 25, 30, 40, 50, 100].find(
      (s) => s >= rawStep,
    ) ?? 100
  const min = Math.floor(lo / step) * step
  const max = Math.max(min + step * 2, Math.ceil(hi / step) * step)
  const margin = width < 450 ? 36 : 50
  const right = width - 12,
    top = 22,
    H = width < 520 ? 240 : 290
  const x = (i: number) => margin + ((right - margin) * i) / Math.max(1, rows.length - 1)
  const y = (n: number) => H - ((H - top) * (n - min)) / (max - min)
  const dayTicks = rows.flatMap((v, i) => (clock(v.time) === '00:00' && i > 0 ? [i] : []))
  const ticks = hourSteps(rows.length, width)
  const sizes = Array.from({ length: Math.round((max - min) / step) + 1 }, (_, i) => min + step * i)
  const move = (e: PointerEvent<SVGSVGElement>) => {
    const mouse = e.clientX - e.currentTarget.getBoundingClientRect().left
    change(clamp(Math.round(((mouse - margin) / (right - margin)) * (rows.length - 1)), 0, rows.length - 1))
  }
  const time = rows[index].time
  const legend = keys
    .map((s) => title(s) + ' ' + metricValue(rows[index].items[s]?.[metric], metric, lang))
    .join(', ')
  let bandPaths: string[] = []
  if (metric === 'temp') {
    let lower: string[] = [],
      upper: string[] = []
    for (let i = 0; i <= rows.length; i++) {
      const b = rows[i]?.band
      if (b) {
        lower.push(`${x(i)} ${y(b[0])}`)
        upper.push(`${x(i)} ${y(b[1])}`)
      } else if (lower.length) {
        bandPaths.push('M' + lower.concat(upper.reverse()).join('L') + 'Z')
        lower = []
        upper = []
      }
    }
  }
  return (
    <div ref={el} className="comparison-plot">
      {values.length ? (
        <svg
          width={width}
          height={H + 44}
          viewBox={`0 0 ${width} ${H + 44}`}
          aria-hidden="true"
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            move(e)
          }}
          onPointerMove={(e) => {
            if (e.pointerType === 'mouse' || e.currentTarget.hasPointerCapture(e.pointerId)) move(e)
          }}
        >
          {sizes.map((s, i) => (
            <g key={i}>
              <path d={`M${margin} ${y(s)}H${right}`} stroke={Math.abs(s) < 0.001 ? '#b8c6d9' : '#e0e8ef'} />
              <text x={margin - 8} y={y(s) + 4} textAnchor="end">
                {num(s, lang, step % 1 ? (step < 0.1 ? 2 : 1) : 0)}
              </text>
            </g>
          ))}
          {dayTicks.map((i) => (
            <path key={i} d={`M${x(i)} ${top}V${H}`} stroke="#cdd8e5" strokeDasharray="3 4" />
          ))}
          {ticks
            .filter((i) => i === 0 || right - x(i) > 22)
            .map((i) => (
              <g key={i}>
                <text x={x(i)} y={H + 19} textAnchor="middle">
                  {weekday(rows[i].time, lang, true)}
                </text>
                <text x={x(i)} y={H + 35} textAnchor="middle">
                  {clock(rows[i].time)}
                </text>
              </g>
            ))}
          {bandPaths.map((path, i) => (
            <path key={i} d={path} fill="#1074e5" opacity=".10" />
          ))}
          {[...keys].reverse().map((s) => {
            let line = '',
              bridges = '',
              previous = -1
            const hue = palette[keys.indexOf(s)]
            const marks = []
            for (const [i, row] of rows.entries()) {
              const n = row.items[s]?.[metric]
              if (!isNum(n)) continue
              const point = `${x(i)} ${y(n)}`
              const step = i - previous
              const sparse = (s === 'met' && step === 6) || (s === 'smhi' && (step === 3 || step === 6))
              if (sparse && metric !== 'rain' && metric !== 'gust' && previous >= 0) {
                bridges += `M${x(previous)} ${y(rows[previous].items[s]![metric]!)}L${point}`
                marks.push(<circle key={i} cx={x(i)} cy={y(n)} r="2.7" fill={hue} />)
              }
              if (metric === 'gust' && (previous < 0 || step > 1) && !isNum(rows[i + 1]?.items[s]?.[metric]))
                marks.push(<circle key={i} cx={x(i)} cy={y(n)} r="2.7" fill={hue} />)
              if (previous < 0 || i - previous > 1) line += 'M' + point
              else line += 'L' + point
              previous = i
            }
            return (
              <g key={s}>
                {bridges && (
                  <path d={bridges} fill="none" stroke={hue} strokeWidth="1.7" strokeDasharray="4.5 4" />
                )}
                <path
                  d={line}
                  fill="none"
                  stroke={hue}
                  strokeWidth={s === keys[0] ? 2.9 : 1.75}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                {marks}
              </g>
            )
          })}
          <path d={`M${x(index)} ${top - 4}V${H}`} stroke="#476478" strokeDasharray="3 2" strokeWidth="1.3" />
          {keys.map((s, k) => {
            const value = rows[index].items[s]?.[metric]
            return isNum(value) ? (
              <circle
                key={s}
                cx={x(index)}
                cy={y(value)}
                r="5"
                stroke="#fff"
                strokeWidth="2"
                fill={palette[k]}
              />
            ) : null
          })}
        </svg>
      ) : (
        <p className="hint">{fi ? 'Tälle suureelle ei ole ennustetta.' : 'No values for this variable.'}</p>
      )}
      <div className="compare-range">
        <button
          type="button"
          className="square"
          onClick={() => change(index - 1)}
          disabled={index === 0}
          aria-label={fi ? 'Edellinen tunti' : 'Previous hour'}
        >
          <ChevronLeft size={17} />
        </button>
        <input
          name="forecastTime"
          type="range"
          min="0"
          max={rows.length - 1}
          value={index}
          step="1"
          onChange={(e) => change(Number(e.target.value))}
          aria-label={fi ? 'Ennustehetki' : 'Forecast hour'}
          aria-valuetext={briefDate(time, lang) + ' ' + clock(time) + ' ' + legend}
        />
        <button
          type="button"
          className="square"
          onClick={() => change(index + 1)}
          disabled={index === rows.length - 1}
          aria-label={fi ? 'Seuraava tunti' : 'Next hour'}
        >
          <ChevronRight size={17} />
        </button>
      </div>
    </div>
  )
}
export function Compare({ r, b, lang, open }: Props) {
  const [metric, setMetric] = useState<ComparisonMetric>('temp'),
    [picked, setPicked] = useState<Alternative[]>()
  const [snow, setSnow] = useState<{ url: string; value?: SwedishForecast }>()
  const url = smhiUrl(b.place)
  useEffect(() => {
    if (r.stale) return
    let cancelled = false
    void swedishForecast(b.place, r.at).then((value) => {
      if (!cancelled) setSnow({ url, value })
    })
    return () => {
      cancelled = true
    }
  }, [url, b.place, r.at, r.stale])
  const sweden = !r.stale && snow?.url === url ? snow.value : undefined
  const [range, setRange] = useState<ComparisonRange>(120)
  const fi = lang === 'fi',
    rows = compareRows({ r, b }, sweden).slice(0, range),
    [when, setWhen] = useState<number>()
  const i = when
    ? clamp(Math.round((when - rows[0].time) / HOUR), 0, rows.length - 1)
    : Math.min(11, rows.length - 1)
  const selected = rows[i]
  const setTime = (idx: number) => setWhen(rows[idx].time)
  const ordered: Alternative[] = (['fmi', 'met', 'smhi', 'meps', ...models] as Alternative[]).filter((s) =>
    s === 'smhi' ? !!sweden : r.sources.includes(s),
  )
  const initial = defaults.filter((s) => r.sources.includes(s))
  const others = (picked ?? (initial.length ? initial : ordered.slice(0, 3)))
    .filter((s) => ordered.includes(s))
    .slice(0, 5)
  const keys: Key[] = ['luoto', ...others]
  const toggle = (s: Alternative) =>
    setPicked(others.includes(s) ? others.filter((x) => x !== s) : [...others, s])
  const base = selected.items.luoto?.[metric]
  const peak = peakIndex(rows, metric)
  const action = {
    temp: fi ? 'Lämpimin tunti' : 'Warmest hour',
    rain: fi ? 'Sateisin tunti' : 'Wettest hour',
    wind: fi ? 'Kovin tuuli' : 'Strongest wind',
    gust: fi ? 'Kovin puuska' : 'Strongest gust',
  }[metric]
  const at = selected.time
  const summary = briefDate(at, lang) + ' · ' + clock(at) + (metric === 'rain' ? '–' + clock(at + HOUR) : '')
  return (
    <>
      <section className="panel comparison">
        <div className="bench-tools">
          <h2>
            {fi ? `Seuraavat ${range} tuntia` : `Next ${range} hours`} · {unitFor(metric)}
          </h2>
          <MetricSwitcher
            value={metric}
            lang={lang}
            choose={setMetric}
            chooseGust={() => setMetric('gust')}
          />
        </div>
        <div className="compare-tools">
          <div className="range-options" role="group" aria-label={fi ? 'Ajanjakso' : 'Forecast range'}>
            {comparisonRanges.map((n) => (
              <button
                type="button"
                key={n}
                aria-pressed={range === n}
                onClick={() => {
                  if (n !== range) {
                    setWhen(rows[Math.min(i, n - 1)].time)
                    setRange(n)
                  }
                }}
              >
                {n} {fi ? 't' : 'h'}
              </button>
            ))}
          </div>
          {isNum(peak) && (
            <button type="button" className="link peak-jump" onClick={() => setTime(peak)}>
              <span>Luoto · {action}</span>
              <b>
                {weekday(rows[peak].time, lang, true)} {clock(rows[peak].time)}
              </b>
              <span className="sr">
                {' '}
                · UTC+{offset(rows[peak].time) / 60} ·{' '}
                {metricValue(rows[peak].items.luoto?.[metric], metric, lang)}
              </span>
              <ArrowRight size={14} aria-hidden="true" />
            </button>
          )}
        </div>
        <div className="keyline">
          {keys.map((s, k) => (
            <span key={s}>
              <i className="swatch" style={{ background: palette[k] }} />
              {label(s)}
            </span>
          ))}
          {metric === 'temp' && rows.some((r) => r.band) && (
            <span>
              <i className="swatch band" />
              {fi ? 'Arvioitu vaihteluväli' : 'Estimated range'}{' '}
              <Explain label={fi ? 'Vaihteluväli' : 'About the range'} open={() => open('band')} />
            </span>
          )}
        </div>
        {metric === 'gust' && (
          <p className="hint gust-timing">
            {fi
              ? 'Luoto arvioi alkavan tunnin voimakkaimman puuskan. MET Norway ja SMHI ilmoittavat puuskan tasatunnille. Niitä ei vähennetä Luodon tuntihuipusta.'
              : 'Luoto estimates the peak gust in the hour starting at the selected time. MET Norway and SMHI timestamp gusts at the hour, so we omit their differences from Luoto.'}
          </p>
        )}
        {metric === 'rain' && keys.some((k) => r.omittedRain.includes(k)) && (
          <p className="notice">
            {fi
              ? 'Vertailu näyttää myös poikkeavia sademääriä, joita Luoto ei käytä.'
              : 'The chart includes unusually large values that Luoto excluded from the forecast.'}{' '}
            {rainLabels(r.omittedRain.filter((k) => keys.includes(k as Key)))}
          </p>
        )}
        <ComparePlot
          title={label}
          rows={rows}
          keys={keys}
          index={i}
          change={setTime}
          metric={metric}
          lang={lang}
        />
        <div className="readout-time">
          <h3>{summary}</h3>
          <span className="muted">
            {fi ? 'Suomen aikaa' : 'Finland time'} · UTC+{offset(at) / 60}
          </span>
        </div>
        <div className="selected-values">
          {keys.map((s, k) => (
            <div key={s}>
              <span>
                <i className="swatch" style={{ background: palette[k] }} />
                {label(s)}
              </span>
              <strong>{metricValue(selected.items[s]?.[metric], metric, lang)}</strong>
            </div>
          ))}
        </div>
        <p className="hint">
          {metric === 'gust'
            ? fi
              ? 'Erilliset pisteet ovat yksittäisiä puuskaennusteita. Puuttuvat tunnit jätetään tyhjiksi myös CSV-tiedostossa.'
              : 'Isolated dots are individual gust forecasts. Missing hours remain blank on the chart and in the CSV.'
            : metric === 'rain'
              ? fi
                ? 'Luvut ovat alkavan tunnin sademääriä. Pidempiä kertymiä ei jaeta tunneille. Puuttuvat arvot jätetään tyhjiksi myös CSV-tiedostossa.'
                : 'Totals cover the hour starting at the selected time. Longer accumulations are omitted. Gaps stay blank in the CSV.'
              : fi
                ? 'Katkoviivan kohdalla ennusteiden väli on 3 tai 6 tuntia. Puuttuvat arvot jätetään tyhjiksi CSV-tiedostossa.'
                : 'Dashes connect forecasts three or six hours apart. Gaps stay blank in the CSV.'}
        </p>
      </section>
      <section className="panel source-list">
        <div className="panel-head">
          <h2>{fi ? 'Valitse lähteet' : 'Choose sources'}</h2>
          <button type="button" className="link" onClick={() => setPicked(undefined)}>
            <RotateCcw size={15} />
            {fi ? 'Palauta' : 'Reset'}
          </button>
        </div>
        <p className="subtle">
          {fi
            ? 'Valitse enintään viisi vertailulähdettä. Ero lasketaan Luodon ennusteesta.'
            : 'Select up to five sources. Differences are relative to Luoto.'}
        </p>
        <div className="source-row headings">
          <span>{fi ? 'Ennuste' : 'Forecast'}</span>
          <span>{summary}</span>
          <span>{fi ? 'Ero' : 'Difference'}</span>
        </div>
        {ordered.map((s) => {
          const chosen = others.includes(s),
            value = selected.items[s]?.[metric]
          const diff =
            !(metric === 'gust' && gustAtTime(s)) && isNum(value) && isNum(base) ? value - base : undefined
          const hue = chosen ? palette[keys.indexOf(s)] : ''
          return (
            <label className="source-row" key={s}>
              <span>
                <input
                  type="checkbox"
                  className="sr"
                  name={s}
                  checked={chosen}
                  disabled={!chosen && others.length >= 5}
                  onChange={() => toggle(s)}
                />
                <i className="tickbox" style={{ background: hue, borderColor: hue }}>
                  {chosen && <Check size={14} />}
                </i>
                {label(s)}
              </span>
              <span>{isNum(value) ? metricValue(value, metric, lang) : '–'}</span>
              <span>{isNum(diff) ? (diff >= 0.05 ? '+' : '') + num(diff, lang, 1) : '–'}</span>
            </label>
          )
        })}
        {sweden ? (
          <p className="hint smhi-info">
            SMHI SNOW · {briefDate(sweden.created, lang)} {clock(sweden.created)} ·{' '}
            {fi ? 'Hilapiste' : 'Grid point'} {num(sweden.km, lang, 1)} km{' '}
            {fi ? 'päässä. Vain vertailussa.' : 'away. Used for comparison only.'}
          </p>
        ) : (
          !r.stale &&
          snow?.url === url && (
            <p className="hint smhi-info">
              {fi ? 'SMHI SNOW ei ole tällä hetkellä saatavilla.' : 'SMHI SNOW is currently unavailable.'}
            </p>
          )
        )}
        <div className="source-actions">
          <button type="button" className="link" onClick={() => open('data')}>
            {fi ? 'Lähteiden tila' : 'Source status'}
            <ArrowRight size={15} />
          </button>
          <button
            type="button"
            className="soft-btn"
            onClick={() => exportText('luoto-' + metric + '.csv', comparisonCsv(rows, keys, metric))}
          >
            <ArrowDownToLine size={16} />
            {fi ? 'Vie valitut CSV-tiedostoon' : 'Export selection as CSV'}
          </button>
        </div>
      </section>
    </>
  )
}
