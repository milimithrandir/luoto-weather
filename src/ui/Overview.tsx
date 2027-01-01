import { useMemo, type ReactNode } from 'react'
import { getPosition } from 'suncalc'
import {
  AlertTriangle,
  ChevronRight,
  CircleAlert,
  Droplet,
  Droplets,
  Eye,
  WindArrowUp,
  MapPin,
  RefreshCw,
  Star,
  Snowflake,
  Wind,
  WifiOff,
} from 'lucide-react'
import {
  HELSINKI,
  globals,
  machine,
  type Bundle,
  type Day,
  type Lang,
  type Report,
  type Warning,
} from '../core/types.ts'
import { clock, dayMonth, distance, formatted, HOUR, localDate, weekday } from '../core/time.ts'
import { bearing, isNum } from '../core/math.ts'
import { bySeverity } from '../core/warnings.ts'
import { amount, briefDate, chance, dayTitle, degree, describe, headline, num, windText } from './format.ts'
import { WeatherIcon } from './icons.tsx'
import { freezingPeriods, iceTimes, outlook, peakSpeed, precipitationBy } from './outlook.ts'
import { landscape } from './landscape.ts'
import { Explain, External, Modal, warningLink, type Sheet } from './Shell.tsx'

export type ReportProps = { r: Report; lang: Lang; open: (s: Sheet) => void }
export type DayProps = ReportProps & { day: Day }
type HeroProps = ReportProps & {
  b: Bundle
  busy: boolean
  refresh: () => void
  saved: boolean
  toggle: () => void
}
export function windDir(dir: number | undefined, l: Lang) {
  const value = bearing(dir)
  if (l === 'en') return value
  const dirs: Record<string, string> = {
    N: 'P',
    NE: 'Ko',
    E: 'I',
    SE: 'Ka',
    S: 'E',
    SW: 'Lo',
    W: 'L',
    NW: 'Lu',
  }
  return dirs[value] ?? ''
}
function Detail({
  label,
  value,
  children,
  description,
}: {
  label: string
  value: string
  children: ReactNode
  description?: string
}) {
  return (
    <div className="hero-detail" title={description}>
      {children}
      <dl>
        <dt>
          {description ? (
            <>
              <span aria-hidden="true">{label}</span>
              <span className="sr">{description}</span>
            </>
          ) : (
            label
          )}
        </dt>
        <dd>{value}</dd>
      </dl>
    </div>
  )
}
export function WarningsButton({ r, lang, open }: ReportProps) {
  const fi = lang === 'fi',
    count = r.warnings?.length,
    first = bySeverity(r.warnings ?? [])[0]
  if (!first)
    return (
      <button type="button" className="ghost-warning" onClick={() => open('warnings')}>
        {count === 0
          ? fi
            ? 'FMI:n varoitukset'
            : 'FMI warnings'
          : fi
            ? 'Tarkista varoitukset'
            : 'Check warnings'}{' '}
        <ChevronRight size={14} />
      </button>
    )
  const time =
    first.start <= r.at
      ? fi
        ? 'Nyt'
        : 'Now'
      : localDate(first.start) === localDate(r.at)
        ? clock(first.start)
        : weekday(first.start, lang, true)
  // The colour, name and time all describe the same warning.
  const name = first[lang].event + (r.warnings!.length > 1 ? ' +' + (r.warnings!.length - 1) : '')
  return (
    <button
      type="button"
      className={'warning-btn level-' + first.severity.toLowerCase()}
      onClick={() => open('warnings')}
    >
      <AlertTriangle size={16} />
      <span>
        {name} · {time}
      </span>
      <ChevronRight size={15} />
    </button>
  )
}
export function Hero({ r, b, lang, open, busy, refresh, saved, toggle }: HeroProps) {
  const fi = lang === 'fi',
    h = r.current,
    place = r.place,
    now = r.at,
    o = r.station
  const rain = precipitationBy(r.hours, now)
  const rainLabel = fi ? clock(rain.end) + ' asti' : 'By ' + clock(rain.end)
  const rainDescription = fi
    ? 'Ennustettu sademäärä klo ' + clock(now) + '–' + clock(rain.end)
    : 'Forecast precipitation from ' + clock(now) + ' to ' + clock(rain.end)
  const altitude = getPosition(new Date(now), place.lat, place.lon).altitude
  const light = altitude > 0 ? 'day' : altitude < -6 ? 'night' : 'dusk'
  const capital = distance(HELSINKI, place) < 14
  const src = useMemo(
    () => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(landscape(light, h.condition, capital)),
    [light, h.condition, capital],
  )
  const day = weekday(now, lang),
    date = dayMonth(now, lang, true)
  const at = Math.max(r.asOf, b.feeds.obs?.issued ?? 0)
  const starLabel = saved
    ? fi
      ? 'Poista suosikeista'
      : 'Remove from favourites'
    : fi
      ? 'Lisää suosikkeihin'
      : 'Add to favourites'
  const refreshLabel = busy ? (fi ? 'Päivitetään…' : 'Refreshing…') : fi ? 'Päivitä sää' : 'Refresh weather'
  const observation = o
    ? o.station.name.startsWith(place.name + ' ')
      ? o.station.name.slice(place.name.length + 1)
      : o.station.name
    : undefined
  return (
    <section
      className={'hero light-' + light + (place.name.length > 9 ? ' long-name' : '')}
      aria-label={r.stale ? (fi ? 'Tallennettu sää' : 'Saved weather') : fi ? 'Sää nyt' : 'Current weather'}
    >
      <img className="scene" width="1460" height="436" fetchPriority="high" src={src} alt="" />
      <div className="shade" />
      <div className="hero-main">
        <div className="hero-title">
          <h1>{place.name}</h1>
          <button
            type="button"
            className="star"
            title={starLabel}
            aria-label={starLabel}
            aria-pressed={saved}
            onClick={toggle}
          >
            <Star fill={saved ? 'currentColor' : 'none'} size={21} />
          </button>
        </div>
        <p className="local-date">
          {day}
          {fi ? ' ' : ', '}
          {date} <span>·</span> {clock(now)}
        </p>
        <div className="current">
          <WeatherIcon condition={h.condition} day={h.day} size={104} hero />
          <strong className="temperature">
            <span aria-hidden="true">{degree(h.temp, lang)}</span>
            <span className="sr">{degree(h.temp, lang, 1)}C</span>
          </strong>
          <div className="sky">
            <strong>{describe(h.condition, lang, h.day)}</strong>
            {isNum(h.feel) && (
              <span>
                {fi ? 'Tuntuu kuin' : 'Feels like'} {degree(h.feel, lang)}
              </span>
            )}
          </div>
        </div>
        <p className="headline">
          {r.stale
            ? fi
              ? 'Tallennettu näkymä. Päivitä sää verkkoyhteyden palattua.'
              : 'Saved view. Refresh when you’re back online.'
            : headline(r.hours, lang, r.at)}
        </p>
      </div>
      <div className="hero-actions">
        <button type="button" className="refresh" title={refreshLabel} disabled={busy} onClick={refresh}>
          <span>
            {busy
              ? fi
                ? 'Päivitetään…'
                : 'Refreshing…'
              : r.stale
                ? fi
                  ? 'Tallennettu'
                  : 'Saved'
                : fi
                  ? 'Päivitetty'
                  : 'Updated'}{' '}
            {!busy && clock(at)}
          </span>
          <span className="sr">{refreshLabel}</span>
          <RefreshCw size={14} className={busy ? 'spin' : ''} />
        </button>
        <WarningsButton r={r} lang={lang} open={open} />
      </div>
      <div className="hero-end">
        <div className="hero-data">
          <Detail label={rainLabel} description={rainDescription} value={amount(rain.total, lang)}>
            <Droplets />
          </Detail>
          <Detail
            label={o && !isNum(o.wind) ? (fi ? 'Tuuliarvio' : 'Wind est.') : fi ? 'Tuuli' : 'Wind'}
            value={
              isNum(h.wind)
                ? (
                    windText(h.wind, lang) +
                    ' ' +
                    windDir(o && !isNum(o.dir) && isNum(o.wind) ? undefined : h.dir, lang)
                  ).trim()
                : '–'
            }
          >
            <Wind />
          </Detail>
          <Detail
            label={o && !isNum(o.gust) ? (fi ? 'Puuska-arvio' : 'Gust est.') : fi ? 'Puuskat' : 'Gusts'}
            value={windText(h.gust, lang)}
          >
            <WindArrowUp />
          </Detail>
          <Detail
            label={fi ? 'Näkyvyys' : 'Visibility'}
            value={isNum(h.vis) ? num(h.vis / 1000, lang, h.vis < 10000 ? 1 : 0) + ' km' : '–'}
          >
            <Eye />
          </Detail>
        </div>
        <button type="button" className="observation" onClick={() => open('measurement')}>
          <MapPin size={14} />
          <span>
            {observation && o ? observation + ' · ' + clock(o.time) : fi ? 'Malliennuste' : 'Model estimate'}
          </span>
          <ChevronRight size={14} />
        </button>
      </div>
    </section>
  )
}

export function ForecastStatus({
  r,
  lang,
  open,
  offline,
}: {
  r: Report
  lang: Lang
  open: (s: Sheet) => void
  offline: boolean
}) {
  const fi = lang === 'fi'
  const unavailable = !globals.some((k) => r.sources.includes(k))
    ? fi
      ? 'Globaalit mallit'
      : 'Global models'
    : !machine.some((k) => r.sources.includes(k))
      ? fi
        ? 'Tekoälymallit ja parvien keskiarvot'
        : 'AI models and ensemble means'
      : !r.ensembleSize
        ? fi
          ? 'Parviennusteet'
          : 'Ensemble forecasts'
        : !r.sources.includes('fmi')
          ? fi
            ? 'FMI:n muokattu ennuste'
            : 'FMI’s edited forecast'
          : undefined
  if (
    !r.stale &&
    !offline &&
    r.days.length === 5 &&
    r.days.every((d) => !d.partial) &&
    r.sources.length >= 4 &&
    !unavailable
  )
    return null
  const date = formatted(r.at, lang, { year: 'numeric', month: 'short', day: 'numeric' })
  const msg = r.stale
    ? fi
      ? `Tallennettu ennuste ${date} klo ${clock(r.at)}. Ajantasaiset tiedot puuttuvat.`
      : `Saved forecast for ${date} at ${clock(r.at)}. Current conditions and warnings are unavailable.`
    : offline
      ? fi
        ? 'Verkkoyhteys puuttuu. Käytössä ovat viimeksi haetut tiedot.'
        : 'Working offline with the last available weather data.'
      : unavailable
        ? fi
          ? 'Puuttuvat tiedot · ' + unavailable + ' · Käytössä ' + r.sources.length + ' ennustetuotetta.'
          : 'Unavailable · ' + unavailable + '. Using ' + r.sources.length + ' forecast products.'
        : fi
          ? 'Osa ennustetiedoista puuttuu. Tarkista lähteiden tila.'
          : 'Some hours or sources are missing. Check data availability.'
  return (
    <div className="notice" role="status">
      {r.stale || offline ? <WifiOff size={19} /> : <CircleAlert size={19} />}
      <span>{msg}</span>
      <button type="button" onClick={() => open('data')}>
        {fi ? 'Lähteet' : 'View sources'}
        <ChevronRight size={15} />
      </button>
    </div>
  )
}
export function DayPicker({ r, lang, day, open, choose }: DayProps & { choose: (date: string) => void }) {
  const fi = lang === 'fi'
  const textOutlook = outlook(r.days, lang)
  const ice = r.days.flatMap((d) => {
    const periods = freezingPeriods(d, r.at)
    return periods.length ? [{ day: d, times: iceTimes(periods, lang) }] : []
  })
  return (
    <section className="panel days">
      <div className="panel-head">
        <h2>{fi ? '5 päivän ennuste' : '5-day forecast'}</h2>
        <div className="group day-help">
          <span>{fi ? 'Ylin / alin' : 'High / low'} · °C</span>
          <Explain
            label={fi ? 'Sadetietojen selite' : 'How to read this forecast'}
            open={() => open('rain')}
          />
        </div>
      </div>
      {textOutlook && <p className="outlook">{textOutlook}</p>}
      <div
        className={
          'day-list' +
          (r.days.some((d) => degree(d.high, lang).length + degree(d.low, lang).length > 6)
            ? ' wide-temp'
            : '')
        }
      >
        {r.days.map((d) => {
          const text = r.stale ? weekday(d.start + 12 * HOUR, lang) : dayTitle(d, lang),
            date = dayMonth(d.start + 12 * HOUR, lang)
          const wet = chance(d.pop, lang)
          const peak = peakSpeed(d, 'wind')
          const gust = peakSpeed(d, 'gust')
          const windLabel = (fi ? 'Kovin keskituuli ' : 'Peak wind ') + windText(peak, lang, 0)
          const gustLabel = (fi ? 'Kovin puuska ' : 'Peak gust ') + windText(gust, lang, 0)
          const warning = r.warnings?.some((w) => w.start < d.end && w.end > d.start)
          const sunny = d.hours.some((h) => h.day)
          const label = [
            text,
            date,
            describe(d.condition, lang, sunny),
            (fi ? 'ylin ' : 'high ') + degree(d.high, lang),
            (fi ? 'alin ' : 'low ') + degree(d.low, lang),
            amount(d.rain, lang),
            windLabel,
            gustLabel,
            isNum(d.pop) ? wet + (fi ? ' ennusteista sateisia' : ' of scenarios wet') : '',
            warning ? (fi ? 'Varoitus' : 'Warning') : '',
          ]
            .filter(Boolean)
            .join(', ')
          return (
            <button
              type="button"
              key={d.date}
              className={'day ' + (d.date === day.date ? 'selected' : '')}
              title={label}
              aria-pressed={d.date === day.date}
              onClick={() => choose(d.date)}
            >
              <span className="day-name">
                {d.isToday && !r.stale ? text : weekday(d.start + 12 * HOUR, lang, true)}
                {warning && <AlertTriangle size={13} className="alert-tiny" aria-hidden="true" />}
              </span>
              <span className="day-date">{date}</span>
              <WeatherIcon condition={d.condition} day={sunny} size={55} />
              <span className="day-temps">
                <strong>
                  <span className="sr">{fi ? 'Ylin ' : 'High '}</span>
                  {degree(d.high, lang)}
                </strong>
                <span>
                  <span className="sr">{fi ? 'Alin ' : 'Low '}</span>
                  {degree(d.low, lang)}
                </span>
              </span>
              <span className="wet">
                <Droplet size={13} fill="currentColor" />
                {amount(d.rain, lang)}
              </span>
              <span className="scenario">
                {wet}
                <span className="sr">
                  {isNum(d.pop) ? (fi ? ' ennusteista sateisia. ' : ' of scenarios wet. ') : ''}
                </span>
              </span>
              <span className="day-wind" title={windLabel + ', ' + gustLabel}>
                <Wind size={14} aria-hidden="true" />
                <span aria-hidden="true">
                  {num(peak, lang, 0)}
                  <span className="wind-divider"> / </span>
                  <b>{num(gust, lang, 0)}</b>
                </span>
                <span className="sr">
                  {windLabel}, {gustLabel}
                </span>
              </span>
              <span className="sr">
                {describe(d.condition, lang, sunny)} {warning ? (fi ? 'Varoitus' : 'Warning') : ''}
              </span>
            </button>
          )
        })}
      </div>
      <div className="day-key">
        <span>
          <Droplet size={12} fill="currentColor" aria-hidden="true" />
          {fi ? 'Sateisia (%)' : 'Wet scenarios (%)'}
        </span>
        <span>
          <Wind size={14} aria-hidden="true" />
          {fi ? 'Tuuli' : 'Wind'} / <b>{fi ? 'puuska' : 'gust'}</b> · m/s
        </span>
      </div>
      {ice.length > 0 && (
        <div className="ice-hours">
          <h3>
            <Snowflake size={16} aria-hidden="true" />
            {fi ? 'Jäätävä sade mahdollista' : 'Freezing rain possible'}
          </h3>
          <div>
            {ice.map(({ day: d, times }) => (
              <button
                type="button"
                className="link"
                key={d.date}
                onClick={() => choose(d.date)}
                aria-pressed={day.date === d.date}
              >
                <span>{briefDate(d.start + 12 * HOUR, lang)}</span>
                <span>
                  {times.split(', ').map((range, i, all) => (
                    <span className="ice-range" key={range}>
                      {range}
                      {i < all.length - 1 ? ',' : ''}
                    </span>
                  ))}
                </span>
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="day-caption">
        <span>
          {r.stale
            ? briefDate(day.start + 12 * HOUR, lang)
            : day.isToday
              ? fi
                ? 'Loppupäivä'
                : 'Rest of today'
              : dayTitle(day, lang)}
          {' · '}
          {describe(
            day.condition,
            lang,
            day.hours.some((h) => h.day),
          )}
        </span>
        {day.partial ? (
          <span>{fi ? 'Osittaiset tiedot' : 'Incomplete data'}</span>
        ) : (
          <button type="button" className="link risk-button" onClick={() => open('risk')}>
            {fi ? 'Sääriskit' : 'Weather risks'}
            <ChevronRight size={14} />
          </button>
        )}
      </div>
    </section>
  )
}
export function Warnings({ r, lang, close }: { r?: Report; lang: Lang; close: () => void }) {
  const fi = lang === 'fi'
  return (
    <Modal title={fi ? 'FMI:n varoitukset' : 'FMI warnings'} lang={lang} close={close} variant="warnings">
      {!r?.warnings ? (
        <p>
          {fi
            ? 'Ajantasaisia varoituksia ei saatu. Tarkista voimassa olevat varoitukset Ilmatieteen laitokselta.'
            : 'The live warning feed is unavailable. Check current warnings directly with the Finnish Meteorological Institute.'}
        </p>
      ) : !r.warnings.length ? (
        <p>
          {fi
            ? 'Valitulle pisteelle ei löytynyt voimassa olevia tai tulevia varoituksia.'
            : 'The latest feed lists no active or upcoming warnings for this point.'}
        </p>
      ) : (
        r.warnings.map((w) => <WarningDetail key={w.id} item={w} lang={lang} />)
      )}
      <External href={warningLink(lang)}>
        {fi ? 'Avaa virallinen varoituskartta' : 'Open the official warning map'}
      </External>
    </Modal>
  )
}
function WarningDetail({ item: w, lang }: { item: Warning; lang: Lang }) {
  const fi = lang === 'fi',
    info = w[lang]
  const labels: Record<string, string[]> = {
    Moderate: ['Yellow', 'Keltainen'],
    Severe: ['Orange', 'Oranssi'],
    Extreme: ['Red', 'Punainen'],
    Minor: ['Minor', 'Vähäinen'],
  }
  return (
    <article className={'warning-detail level-' + w.severity.toLowerCase()}>
      <div className="eyebrow">
        <AlertTriangle size={17} />
        {labels[w.severity]?.[fi ? 1 : 0] ?? (fi ? 'Varoitus' : 'Warning')} · {info.area}
      </div>
      <h3>{info.event}</h3>
      <b>
        {briefDate(w.start, lang)} {clock(w.start)} –{' '}
        {localDate(w.end) !== localDate(w.start) && briefDate(w.end, lang) + ' '}
        {clock(w.end)}
      </b>
      <p>{info.description}</p>
      {info.instruction && <p>{info.instruction}</p>}
    </article>
  )
}
