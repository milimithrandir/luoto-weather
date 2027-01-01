import { useState } from 'react'
import {
  AlertTriangle,
  ArrowRight,
  CloudDrizzle,
  CloudRain,
  Footprints,
  Sunrise,
  Sunset,
  Wind,
} from 'lucide-react'
import type { PreviousForecast } from '../core/changes.ts'
import { Changes } from './Changes.tsx'
import { useRadarGuidance } from './radarGuidance.ts'
import { dailyBrief, peakSpeed } from './outlook.ts'
import { noWindow, outdoorWindow } from '../core/outdoor.ts'
import { PlanningLimits, withinLabel, type PlanProps } from './PlanningLimits.tsx'
import { periodReader, riskLabels, offered } from './periods.ts'
import type { Bundle } from '../core/types.ts'
import { likelihood } from '../core/scenarios.ts'
import { screenedGroups } from '../core/quality.ts'
import { bySeverity } from '../core/warnings.ts'
import { isWet } from '../core/conditions.ts'
import { clamp, isNum } from '../core/math.ts'
import { atHour, clock, dayMonth, HOUR, MIN, weekday } from '../core/time.ts'
import { amount, chance, degree, duration, num, windText } from './format.ts'
import type { DayProps, ReportProps } from './Overview.tsx'
import { Explain, External, warningLink } from './Shell.tsx'

export function ShortRain({ r, lang, open }: ReportProps) {
  const fi = lang === 'fi'
  const [picked, setPicked] = useState<number>()
  const [local, chooseLocal] = useState(false)
  const guidance = useRadarGuidance(r)
  const primary = r.nowcast?.points.filter((p) => p.time + 5 * MIN > r.at && p.time < r.at + 2 * HOUR) ?? []
  const projected =
    guidance?.points.filter((p, i) => p.time + 5 * MIN > r.at && i < guidance.points.length - 1) ?? []
  const canCompare = !!primary.length && !!guidance?.motion.tracked
  const usingLocal = !!projected.length && (!primary.length || (canCompare && local))
  const steady = usingLocal && !guidance?.motion.tracked
  const ticks = usingLocal ? projected : primary
  const next = r.hours.slice(0, 3)
  const max = ticks.length ? Math.max(...ticks.map((t) => t.rate)) : 0
  const wet = ticks.find((v) => v.rate >= 0.1)
  const dryAfter = ticks.find(
    (v, i) =>
      wet &&
      v.time > wet.time &&
      ticks.slice(i, i + 3).length === 3 &&
      ticks.slice(i, i + 3).every((t) => t.rate < 0.1),
  )
  const disagreement =
    !wet &&
    ((r.station?.rate ?? 0) >= 0.1 || isWet(r.current.condition) || next.some((h) => (h.pop ?? 0) > 60))
  const ending = ticks.at(-1)?.time
  const selected = ticks.find((t) => t.time === picked)
  const cue = steady
    ? fi
      ? 'Liikesuunta ei erotu. Näytämme viimeisimmän voimakkuuden.'
      : 'No clear motion. Holding the last radar rate.'
    : !ticks.length
      ? fi
        ? 'Käytössä tunnittainen sade-ennuste.'
        : 'Showing hourly estimates.'
      : wet && wet.time > r.at + 5 * MIN
        ? fi
          ? `Sateen arvioidaan alkavan klo ${clock(wet.time)}.`
          : `Precipitation likely from ${clock(wet.time)}.`
        : wet && dryAfter
          ? fi
            ? `Sade heikkenee noin klo ${clock(dryAfter.time)}.`
            : `Easing around ${clock(dryAfter.time)}.`
          : wet
            ? fi
              ? 'Sateita lähitunteina.'
              : 'Precipitation is likely.'
            : disagreement
              ? fi
                ? 'Tutkaennuste on kuiva.'
                : 'The radar forecast looks dry.'
              : fi
                ? `Poutaa noin klo ${clock(ending! + 5 * MIN)} asti.`
                : `Likely dry through ${clock(ending! + 5 * MIN)}.`
  const alternate = usingLocal ? primary : projected
  const sharedEnd = Math.min(ending ?? 0, alternate.at(-1)?.time ?? 0)
  const peak = (values: typeof ticks) =>
    Math.max(0, ...values.filter((v) => v.time <= sharedEnd).map((v) => v.rate))
  const wetConflict =
    canCompare &&
    sharedEnd - r.at >= 20 * MIN &&
    Math.max(peak(ticks), peak(alternate)) >= 0.25 &&
    Math.min(peak(ticks), peak(alternate)) < 0.05
  const conflict =
    (r.station?.rate ?? 0) >= 0.1 && r.station
      ? fi
        ? `Asema mittasi sadetta ${num(r.station.rate, lang, 1)} mm/h klo ${clock(r.station.time)}. Tutka ei aina havaitse tihkua.`
        : `The station measured ${num(r.station.rate, lang, 1)} mm/h at ${clock(r.station.time)}. Radar can miss drizzle.`
      : fi
        ? 'Tuntiennusteessa on silti sateen mahdollisuus.'
        : 'The hourly forecast still shows a chance of precipitation.'
  return (
    <section
      className="panel short-rain"
      data-guidance={usingLocal ? 'local' : ticks.length ? 'met' : 'hourly'}
    >
      <div className="panel-head">
        <h2>
          {r.stale
            ? fi
              ? 'Sade-ennuste'
              : 'Precipitation'
            : usingLocal
              ? fi
                ? 'Sade lähitunnin aikana'
                : 'Next hour'
              : fi
                ? 'Sade lähitunteina'
                : 'Next 2 hours'}
        </h2>
        <Explain label={fi ? 'Sateen ennustaminen' : 'About precipitation'} open={() => open('rain')} />
      </div>
      <div className="rain-summary">
        <CloudDrizzle size={23} />
        <b>{cue}</b>
      </div>
      {ticks.length > 0 ? (
        <>
          <div className="rain-limit">
            <span>
              {usingLocal
                ? fi
                  ? 'Tutka-arvio'
                  : 'Local projection'
                : fi
                  ? 'Tutkaennuste'
                  : 'Radar forecast'}
            </span>
            <span>{num(Math.max(0.5, max), lang, 1)} mm/h</span>
          </div>
          <div
            className="rate-chart"
            onMouseLeave={() => setPicked(undefined)}
            onPointerMove={(e) => {
              const box = e.currentTarget.getBoundingClientRect()
              const i = clamp(
                Math.floor((ticks.length * (e.clientX - box.left)) / box.width),
                0,
                ticks.length - 1,
              )
              setPicked(ticks[i].time)
            }}
          >
            {ticks.map((v) => (
              <div key={v.time} className={selected === v ? 'inspecting' : ''}>
                <span style={{ height: Math.max(3, (100 * v.rate) / Math.max(0.5, max)) + '%' }} />
              </div>
            ))}
            <input
              name="rainTime"
              type="range"
              min="0"
              max={ticks.length - 1}
              step="1"
              value={selected ? ticks.indexOf(selected) : 0}
              aria-label={fi ? 'Tutkaennusteen aika' : 'Radar forecast time'}
              aria-valuetext={
                clock((selected ?? ticks[0]).time) +
                ' · ' +
                num((selected ?? ticks[0]).rate, lang, 2) +
                ' mm/h'
              }
              onChange={(e) => setPicked(ticks[Number(e.target.value)].time)}
              onFocus={() => setPicked((selected ?? ticks[0]).time)}
              onBlur={() => setPicked(undefined)}
            />
          </div>
          <div className="rate-labels">
            <span>{clock(ticks[0].time)}</span>
            <b>
              {selected
                ? clock(selected.time) + ' · ' + num(selected.rate, lang, 2) + ' mm/h'
                : clock(ticks[Math.floor(ticks.length / 2)].time)}
            </b>
            <span>{clock(ending! + 5 * MIN)}</span>
          </div>
          {disagreement && <p className="hint conflict">{conflict}</p>}
          {wetConflict && (
            <p className="hint conflict">
              {fi
                ? 'Tutka-arviot eroavat sateen osalta.'
                : 'The two radar forecasts disagree on precipitation.'}
            </p>
          )}
          <div className="guidance-source">
            <span>
              {usingLocal
                ? 'Luoto · FMI ' + clock(guidance!.time)
                : 'MET Norway · ' + (fi ? '5 min välein' : '5 min intervals')}
            </span>
            {canCompare && (
              <button
                type="button"
                className="link"
                onClick={() => {
                  chooseLocal(!usingLocal)
                  setPicked(undefined)
                }}
              >
                {usingLocal
                  ? fi
                    ? 'Näytä MET Norway'
                    : 'Show MET Norway'
                  : fi
                    ? 'Näytä Luoto'
                    : 'Show Luoto'}
                <ArrowRight size={13} />
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="quick-hours">
            {next.map((h) => (
              <div key={h.time}>
                <span>
                  {h.time === atHour(r.at) ? (r.stale ? clock(r.at) : fi ? 'Nyt' : 'Now') : clock(h.time)}
                </span>
                <b>{amount(h.rain, lang)}</b>
                <span>{chance(h.pop, lang)}</span>
              </div>
            ))}
          </div>
          <p className="hint">
            {fi
              ? 'Viiden minuutin tutkaennustetta ei ole saatavilla.'
              : 'Five-minute radar guidance is unavailable.'}
          </p>
        </>
      )}
    </section>
  )
}

export function Daylight({ r, lang, day }: DayProps) {
  const fi = lang === 'fi',
    sun = day.sun
  const isLight =
    sun.polar === 'up' || (isNum(sun.rise) && isNum(sun.set) && r.at >= sun.rise && r.at <= sun.set)
  const ratio =
    isNum(sun.rise) && isNum(sun.set) && sun.set > sun.rise
      ? clamp((r.at - sun.rise) / (sun.set - sun.rise), 0, 1)
      : 0.5
  const full = isLight && day.isToday
  return (
    <section className="panel daylight">
      <div className="panel-head">
        <h2>{fi ? 'Päivänvalo' : 'Daylight'}</h2>
        <span className="muted">{dayMonth(day.start + 12 * HOUR, lang)}</span>
      </div>
      <div className="sun-track">
        {sun.polar ? (
          <svg className={'polar-' + sun.polar} viewBox="0 0 300 88" aria-hidden="true">
            <path d="M2 80H298" stroke="currentColor" opacity=".55" />
            {sun.polar === 'up' ? (
              <>
                <path
                  d="M10 30Q150 -6 290 30"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeDasharray="4.3 4"
                />
                <circle cx="150" cy="12" r="9" fill="#ffb629" />
              </>
            ) : (
              <>
                <path d="M11 92Q150 74 289 92" fill="none" stroke="currentColor" strokeDasharray="4.3 4" />
                <path fill="currentColor" d="M155 8a9 9 0 1 0 8 13A10 10 0 0 1 155 8Z" />
              </>
            )}
          </svg>
        ) : (
          <svg viewBox="0 0 300 88" aria-hidden="true">
            <defs>
              <linearGradient id="sun-band" x1="0" x2="0" y1="0" y2="1">
                <stop stopColor="#ffc751" stopOpacity=".4" />
                <stop offset="1" stopColor="#ffd68b" stopOpacity=".05" />
              </linearGradient>
            </defs>
            <path d="M11 80Q150 -50 289 80Z" fill="url(#sun-band)" />
            <path
              d="M11 80Q150 -50 289 80"
              fill="none"
              stroke="#f1b338"
              strokeWidth="1.8"
              strokeDasharray="4.3 4"
            />
            <path d="M2 80H298" stroke="#dfc18d" strokeWidth="1.2" />
            <circle cx="11" cy="80" r="4.2" fill="#edaa27" />
            <circle cx="289" cy="80" r="4.2" fill="#edaa27" />
            {full && (
              <circle
                cx={11 + 278 * ratio}
                cy={80 - 260 * ratio * (1 - ratio)}
                fill="#ffb629"
                r="9"
                stroke="#fff"
                strokeWidth="2"
              />
            )}
          </svg>
        )}
        <strong>
          {sun.polar
            ? sun.polar === 'up'
              ? fi
                ? 'Yötön yö'
                : 'Midnight sun'
              : fi
                ? 'Kaamos'
                : 'Polar night'
            : duration(sun.minutes, lang)}
        </strong>
      </div>
      <div className="sun-labels">
        <div>
          <Sunrise size={21} />
          <span>{fi ? 'Nousu' : 'Sunrise'}</span>
          <b>{sun.rise ? clock(sun.rise) : '–'}</b>
        </div>
        <div>
          <Sunset size={21} />
          <span>{fi ? 'Lasku' : 'Sunset'}</span>
          <b>{sun.set ? clock(sun.set) : '–'}</b>
        </div>
      </div>
    </section>
  )
}
export function Planner({
  r,
  day,
  lang,
  open,
  b,
  earlier,
  plan,
  updatePlan,
}: DayProps & PlanProps & { b?: Bundle; earlier: PreviousForecast[] }) {
  const { length, daylightOnly } = plan
  const fi = lang === 'fi',
    { slot, reason } = outdoorWindow(day, r.at, { ...plan, warnings: r.warnings })
  const simulations = screenedGroups(b?.ensemble, r.omittedRain)
  const probs = slot && length === 3 && b ? periodReader(b, r)(slot.start).probabilities : {}
  const labels = riskLabels(lang)
  const known = offered.filter((k) => isNum(probs[k]))
  const risk = slot && likelihood(simulations, slot.times, 'wet').pop
  // A local shower can disappear in the blended amount. Keep each complete
  // simulation together, then give each eligible ensemble equal weight.
  const burst = slot && likelihood(simulations, slot.times, 'burst').pop
  const warning = bySeverity(r.warnings ?? []).find((w) => w.start < day.end && w.end > day.start)
  const brief = dailyBrief(day, r.at, lang)
  const peakWind = peakSpeed(day, 'wind'),
    peakGust = peakSpeed(day, 'gust')
  const spread = day.uncertainty
  const title = day.isToday && !r.stale ? (fi ? 'Tänään' : 'Today') : weekday(day.start + 12 * HOUR, lang)
  const label = slot
    ? slot.rain < 0.1 && slot.pop < 35 && (risk ?? probs.wet ?? 100) < 35 && (probs.wet ?? 0) < 35
      ? fi
        ? 'Todennäköisesti poutaa'
        : 'Likely dry'
      : fi
        ? 'Vähiten sadetta ja tuulta'
        : 'Best mix of rain & wind'
    : undefined
  const period = slot && (slot.start < r.at ? clock(r.at) : clock(slot.start)) + '–' + clock(slot.end)
  const indicator = slot
    ? slot.daylight === length
      ? fi
        ? 'Valoisaan aikaan'
        : 'In daylight'
      : slot.daylight === 0
        ? fi
          ? 'Pimeään aikaan'
          : 'Outside daylight hours'
        : fi
          ? 'Osin valoisaa'
          : 'Some daylight'
    : null
  return (
    <section className="panel planning">
      <div className="panel-head">
        <h2>{r.stale ? (fi ? 'Päivän tiedot' : 'Day details') : fi ? 'Päivän näkymä' : 'Plan your day'}</h2>
        <span className="muted">
          {title} · {dayMonth(day.start + 12 * HOUR, lang)}
        </span>
      </div>
      {warning && (
        <button
          type="button"
          className={'plan-warning level-' + warning.severity.toLowerCase()}
          onClick={() => open('warnings')}
        >
          <AlertTriangle size={17} />
          {warning[lang].event}
          <ArrowRight size={17} />
        </button>
      )}
      {brief && <p className="outlook">{brief}</p>}
      {(isNum(peakWind) || isNum(peakGust)) && (
        <div className="peak-wind">
          <Wind size={17} />
          {isNum(peakWind) && (
            <span>
              {fi ? 'Kovin keskituuli' : 'Peak wind'} <b>{windText(peakWind, lang)}</b>
            </span>
          )}
          {isNum(peakGust) && (
            <span>
              {fi ? 'Puuskat' : 'Gusts'} <b>{windText(peakGust, lang, 0)}</b>
            </span>
          )}
        </div>
      )}
      {r.stale ? (
        <p className="hint">
          {fi
            ? 'Päivitä ennuste, niin voit etsiä sopivaa ulkoiluaikaa.'
            : 'Refresh the forecast to find a time to go outside.'}
        </p>
      ) : (
        <>
          <div className="window-settings">
            <div className="segments" role="group" aria-label={fi ? 'Ajanjakson pituus' : 'Window length'}>
              {([1, 2, 3] as const).map((n) => (
                <button
                  type="button"
                  className={n === length ? 'active' : ''}
                  key={n}
                  aria-pressed={n === length}
                  onClick={() => updatePlan({ ...plan, length: n })}
                >
                  {n} {fi ? 't' : 'h'}
                </button>
              ))}
            </div>
            <label>
              <input
                type="checkbox"
                name="daylight"
                checked={daylightOnly}
                onChange={(e) => updatePlan({ ...plan, daylightOnly: e.target.checked })}
              />
              {fi ? 'Vain päivänvalossa' : 'Daylight only'}
            </label>
          </div>
          <PlanningLimits plan={plan} updatePlan={updatePlan} lang={lang} at={day.start} />
          <div aria-live="polite">
            {slot ? (
              <div className="slot">
                <div className="slot-icon">
                  <Footprints size={22} />
                </div>
                <div>
                  <span className="muted">{label}</span>
                  <strong>{period}</strong>
                  <span>{indicator}</span>
                </div>
                <div className="slot-details">
                  <span>
                    <CloudRain size={17} />
                    {withinLabel('rain', slot.rain, plan, lang)}
                  </span>
                  <span>
                    <Wind size={17} />
                    {withinLabel('wind', slot.wind, plan, lang)}
                  </span>
                  <span className="slot-gust">
                    {fi ? 'Puuskat' : 'Gusts'} {withinLabel('gust', slot.gust, plan, lang)}
                  </span>
                </div>
              </div>
            ) : (
              <p className="hint">{noWindow(reason, lang)}</p>
            )}
            {known.length > 0 && (
              <div className="slot-risks">
                <span>{fi ? 'Helsingin arvio · 3 tuntia' : 'Helsinki chances · 3 hours'}</span>
                {known.map((k) => (
                  <span key={k}>
                    {labels[k]} <b>{chance(probs[k], lang)}</b>
                  </span>
                ))}
              </div>
            )}
            {slot && (
              <p className="hint">
                {!isNum(probs.wet) &&
                  isNum(risk) &&
                  (fi
                    ? chance(risk, lang) + ' parvien jäsenistä ennustaa sadetta jaksolle. '
                    : chance(risk, lang) + ' of simulations show precipitation during this window. ')}
                {fi
                  ? 'Valinta huomioi sateen, tuulen ja päivänvalon.'
                  : 'Chosen for precipitation, wind and daylight.'}
                {!isNum(slot.gust) &&
                  (fi ? ' Osa puuskaennusteista puuttuu.' : ' Some gust forecasts are missing.')}
                {warning && (fi ? ' Varoitusajat on rajattu pois.' : ' Times under warning are excluded.')}
              </p>
            )}
            {isNum(burst) && burst >= 10 && (
              <p className="hint conflict window-peak">
                {known.length > 0 && (
                  <b>{fi ? 'Erillinen parviennuste. ' : 'Separate ensemble forecast. '}</b>
                )}
                {fi
                  ? 'Keskimäärin ' +
                    chance(burst, lang) +
                    ' parvien jäsenistä ennustaa vähintään 2 mm sadetta jollekin jakson tunnille. Jokainen parvi painaa yhtä paljon.'
                  : chance(burst, lang) +
                    ' of simulations show at least 2 mm of precipitation in one hour of this window. Each ensemble has equal weight.'}
              </p>
            )}
            {slot && !r.warnings && (
              <p className="hint conflict">
                {fi
                  ? 'Varoituksia ei saatu, joten niitä ei ole huomioitu.'
                  : 'FMI warnings are unavailable, so this period has not been checked against them.'}{' '}
                <External href={warningLink(lang)}>{fi ? 'Tarkista varoitukset' : 'Check warnings'}</External>
              </p>
            )}
          </div>
        </>
      )}
      <div className="spread-summary">
        <div>
          <h3>{fi ? 'Lämpötilaennusteiden hajonta' : 'Temperature spread'}</h3>
          <p>
            {isNum(spread)
              ? fi
                ? `Malliryhmien tyypillinen ero on ${degree(spread, lang, 1)}.`
                : `Model families differ by about ${degree(spread, lang, 1)}.`
              : fi
                ? 'Lähteitä on liian vähän.'
                : 'Too few sources to compare.'}
          </p>
        </div>
        <a href="#compare">
          {fi ? 'Vertaa' : 'Compare'}
          <ArrowRight size={15} />
        </a>
      </div>
      <Changes r={r} day={day} lang={lang} earlier={earlier} />
    </section>
  )
}
