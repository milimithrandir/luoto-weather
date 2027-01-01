import type { Bundle, Day, Lang, Report } from '../core/types.ts'
import { isNum } from '../core/math.ts'
import { HOUR, clock, dayMonth, formatted, localDate, weekday } from '../core/time.ts'
import { planDescription } from './PlanningLimits.tsx'
import { outdoorWindow, type Plan } from '../core/outdoor.ts'
import { bySeverity } from '../core/warnings.ts'
import { Brand, WeatherIcon } from './icons.tsx'
import { amount, briefDate, chance, degree, describe, headline, num, windText } from './format.ts'
import { freezingPeriods, iceTimes, outlook, wettestPeriod } from './outlook.ts'
import { nextPeriods, periodReader, riskLabels, offered, periodRange } from './periods.ts'
import { warningLink } from './Shell.tsx'

type Props = { r: Report; lang: Lang }

function TimeStrip({ b, r, lang }: Props & { b: Bundle }) {
  const fi = lang === 'fi'
  const buckets = nextPeriods(periodReader(b, r), r.at)
  const risks = offered.filter((k) => buckets.some((v) => isNum(v.probabilities[k])))
  const labels = riskLabels(lang)
  if (!buckets.some((v) => isNum(v.wind) || isNum(v.gust) || isNum(v.rain))) return null
  const maxSpeed = Math.max(4, ...buckets.flatMap((v) => [v.wind ?? 0, v.gust ?? 0]))
  const maxRain = Math.max(0.5, ...buckets.map((v) => v.rain ?? 0))
  const x = (i: number) => 36 + 72 * i
  const y = (speed: number) => 36 - (31 * speed) / maxSpeed
  return (
    <section className="print-strip">
      <div className="print-line">
        <h3>{fi ? 'Seuraavat 24 tuntia' : 'Next 24 hours'}</h3>
        <span>
          {fi
            ? 'Kukin sarake kattaa kolme tuntia aloitusajasta.'
            : 'Each column covers three hours from the time shown.'}
        </span>
      </div>
      <table className="paper-periods">
        <thead>
          <tr>
            <th scope="col">{fi ? 'Alkaa' : 'From'}</th>
            {buckets.map(({ start }, i) => {
              const day = i === 0 || localDate(start) !== localDate(buckets[i - 1].start)
              return (
                <th scope="col" key={start} aria-label={periodRange(start, lang)}>
                  {(day ? weekday(start, lang, true) + ' ' : '') + clock(start)}
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          <tr className="paper-wind">
            <th scope="row">{fi ? 'Tuuli / puuskat' : 'Wind / gusts'}</th>
            {buckets.map(({ wind, gust, start }) => (
              <td key={start}>
                {num(wind, lang, 1)} / <strong>{num(gust, lang, 0)}</strong>
              </td>
            ))}
          </tr>
          <tr className="paper-graph" aria-hidden="true">
            <td>
              <span>{fi ? 'Huiput, m/s' : 'Peaks, m/s'}</span>
              <span>{fi ? 'Sade, mm' : 'Precip., mm'}</span>
            </td>
            <td colSpan={8}>
              <svg viewBox="0 0 576 65">
                <path d="M0 64H576" stroke="#bfd5e6" />
                {buckets.map(({ start, rain }, i) => {
                  const previous = buckets[i - 1]
                  const crosses = i > 0 && localDate(start) !== localDate(previous.start)
                  const height = isNum(rain) && rain > 0 ? Math.max(1, (rain * 19) / maxRain) : 0
                  return (
                    <g key={start}>
                      {crosses && <path d={`M${x(i) - 36} 0v64`} stroke="#8da4ba" strokeDasharray="3 3" />}
                      {(['wind', 'gust'] as const).map((key) => {
                        const speed = buckets[i][key],
                          last = previous?.[key]
                        if (!isNum(speed)) return null
                        const dashed = key === 'gust',
                          stroke = dashed ? '#183657' : '#0c7975'
                        return (
                          <g key={key}>
                            {isNum(last) && (
                              <line
                                x1={x(i - 1)}
                                x2={x(i)}
                                y1={y(last)}
                                y2={y(speed)}
                                stroke={stroke}
                                strokeWidth={dashed ? 1.6 : 2}
                                strokeDasharray={dashed ? '4 3' : undefined}
                              />
                            )}
                            <circle
                              cx={x(i)}
                              cy={y(speed)}
                              r={2.9}
                              stroke={stroke}
                              strokeWidth={1.6}
                              fill={dashed ? 'white' : stroke}
                            />
                          </g>
                        )
                      })}
                      <rect x={x(i) - 13} y={64 - height} width={26} height={height} rx={2} fill="#3586da" />
                    </g>
                  )
                })}
              </svg>
            </td>
          </tr>
          <tr className="paper-amount">
            <th scope="row">{fi ? 'Sademäärä' : 'Precipitation'}</th>
            {buckets.map((v) => (
              <td key={v.start}>{amount(v.rain, lang)}</td>
            ))}
          </tr>
          {risks.map((key) => (
            <tr key={key} className={'paper-chance risk-' + key}>
              <th scope="row">{labels[key]}</th>
              {buckets.map(({ start, probabilities }) => {
                const p = probabilities[key]
                return (
                  <td
                    key={start}
                    style={{
                      backgroundColor: isNum(p)
                        ? 'rgba(' +
                          (key === 'breeze' ? '15,138,121' : '39,121,217') +
                          ',' +
                          (0.035 + p * 0.00195) +
                          ')'
                        : undefined,
                    }}
                  >
                    {chance(p, lang)}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

function DayLine({ d, lang, r, plan }: { d: Day; lang: Lang; r: Report; plan: Plan }) {
  const at = r.at
  const fi = lang === 'fi',
    sun = d.sun
  const wet = wettestPeriod(d.hours, at)
  const ice = freezingPeriods(d, at)
  const slot = !r.stale && !d.partial && outdoorWindow(d, at, { ...plan, warnings: r.warnings }).slot
  const daylight =
    sun.polar === 'up'
      ? fi
        ? 'Yötön yö'
        : 'Midnight sun'
      : sun.polar === 'down'
        ? fi
          ? 'Kaamos'
          : 'Polar night'
        : sun.rise && sun.set
          ? clock(sun.rise) + ' - ' + clock(sun.set)
          : '–'
  const span = (start: number, end: number) => clock(Math.max(start, at)) + ' - ' + clock(end)
  return (
    <>
      <tr>
        <th scope="row">{briefDate(d.start + 12 * HOUR, lang)}</th>
        <td>
          <span className="paper-icon">
            <WeatherIcon condition={d.condition} day={d.hours.some((h) => h.day)} size={30} />
            {describe(
              d.condition,
              lang,
              d.hours.some((h) => h.day),
            )}
          </span>
        </td>
        <td>
          <b>{degree(d.high, lang)}</b> / {degree(d.low, lang)}
        </td>
        <td>{amount(d.rain, lang)}</td>
        <td>{chance(d.pop, lang)}</td>
        <td>{num(!d.partial && d.hours.every((h) => isNum(h.wind)) ? d.wind : undefined, lang, 1)}</td>
        <td>{num(!d.partial && d.hours.every((h) => isNum(h.gust)) ? d.gust : undefined, lang, 0)}</td>
      </tr>
      <tr className="day-notes">
        <td colSpan={7}>
          {ice.length > 0 && (
            <b className="paper-ice">
              {fi ? 'Jäätävä sade mahdollista' : 'Freezing rain possible'} {iceTimes(ice, lang, true)} ·{' '}
            </b>
          )}
          {d.partial ? (
            fi ? (
              'Osittaiset tiedot'
            ) : (
              'Incomplete coverage'
            )
          ) : (
            <>
              {fi ? 'Päivänvalo' : 'Daylight'} {daylight}
              {slot && (
                <>
                  {' '}
                  · {fi ? 'Ehdotus' : 'Suggested'} {span(slot.start, slot.end)}
                </>
              )}
              {wet && wet.mm >= 0.1 && isNum(d.rain) && (
                <>
                  {' '}
                  · {fi ? 'Sateisinta' : 'Wettest'} {span(wet.from, wet.until)} ({amount(wet.mm, lang)})
                </>
              )}
            </>
          )}
        </td>
      </tr>
    </>
  )
}

export function PrintReport({ r, b, lang, plan }: Props & { b: Bundle; plan: Plan }) {
  const fi = lang === 'fi',
    h = r.current
  const date = formatted(r.at, lang, { day: 'numeric', month: 'long', year: 'numeric' })
  const current = describe(h.condition, lang, h.day)
  const warnings = r.warnings
  return (
    <article className="print-report" lang={lang}>
      <div className="print-line print-brand">
        <strong>
          <Brand size={30} />
          Luoto
        </strong>
        <span>
          {fi ? 'Säätiedote' : 'Weather report'} · {date} · {clock(r.at)} ·{' '}
          {fi ? 'Suomen aikaa' : 'Finland time'}
        </span>
      </div>
      <div className="paper-current">
        <div>
          <h2>{r.place.name}</h2>
          <p>
            {r.station
              ? r.station.station.name + ' · ' + clock(r.station.time)
              : fi
                ? 'Malliennuste'
                : 'Model estimate'}
          </p>
        </div>
        <WeatherIcon condition={h.condition} day={h.day} size={56} />
        <strong>{degree(h.temp, lang, 1)}C</strong>
        <div>
          <b>{current}</b>
          <p>
            {fi ? 'Tuuli' : 'Wind'} {windText(h.wind, lang)}
          </p>
        </div>
      </div>
      {r.stale ? (
        <strong className="paper-stale">
          {fi
            ? 'Tallennettu ennuste. Tiedot ovat vanhentuneet.'
            : 'Saved report. These conditions are out of date.'}
        </strong>
      ) : (
        <p className="paper-lead">{headline(r.hours, lang, r.at)}</p>
      )}
      <section className="paper-days">
        <h3>{fi ? 'Viiden päivän ennuste' : 'Five-day forecast'}</h3>
        <p className="paper-outlook">{outlook(r.days, lang)}</p>
        <table>
          <thead>
            <tr>
              {(fi
                ? ['Päivä', 'Sää', 'Ylin / alin', 'Sade', 'Osuus', 'Tuuli', 'Puuskat']
                : ['Day', 'Conditions', 'High / low', 'Precip.', 'Wet share', 'Wind', 'Gusts']
              ).map((title) => (
                <th key={title} scope="col">
                  {title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {r.days.map((d) => (
              <DayLine d={d} key={d.date} lang={lang} r={r} plan={plan} />
            ))}
          </tbody>
        </table>
        <p className="paper-fine">
          {r.stale
            ? fi
              ? 'Tuuli ja puuskat ovat jakson suurimmat nopeudet (m/s). Päivitä ennuste ennen ulkoiluajan valintaa.'
              : 'Wind and gusts show peak speeds in m/s. Refresh this forecast before choosing a time to go outside.'
            : fi
              ? 'Ensimmäinen päivä kattaa jäljellä olevat tunnit. Osuus kertoo, kuinka monessa ennusteessa sataa vähintään 0,1 mm tunnissa. Tuuli ja puuskat ovat jakson suurimmat nopeudet (m/s). Ehdotettu jakso huomioi sateen, tuulen ja valoisuuden. ' +
                (warnings
                  ? 'Tiedossa olevat varoitusajat on rajattu pois.'
                  : 'Varoituksia ei saatu, joten niitä ei ole huomioitu.')
              : 'The first day covers the hours left. Wet share is the fraction of simulations with at least 0.1 mm in any hour. Wind and gusts show peak speeds in m/s. Suggested periods balance precipitation, wind and daylight' +
                (warnings
                  ? ' and exclude known warnings.'
                  : '. They have not been checked against warnings, which were unavailable.')}{' '}
          {!r.stale && planDescription(plan, lang)}
        </p>
      </section>
      <TimeStrip r={r} b={b} lang={lang} />
      <section className="paper-alert">
        <h3>
          {fi ? 'FMI:n varoitukset' : 'FMI warnings'}
          {warnings?.length ? ' (' + warnings.length + ')' : ''}
        </h3>
        {!warnings ? (
          <p>
            {fi
              ? 'Varoituksia ei saatu. Tarkista virallinen kartta.'
              : 'Warning feed unavailable. Check the official map.'}
          </p>
        ) : !warnings.length ? (
          <p>
            {fi
              ? 'Pisteelle ei löytynyt voimassa olevia tai tulevia varoituksia.'
              : 'The feed listed no active or upcoming warnings at this point.'}
          </p>
        ) : (
          bySeverity(warnings)
            .slice(0, 3)
            .map((w) => (
              <p key={w.id}>
                <b>{w[lang].event}</b> · {dayMonth(w.start, lang)} {clock(w.start)} - {dayMonth(w.end, lang)}{' '}
                {clock(w.end)}
              </p>
            ))
        )}
        <a href={warningLink(lang)}>
          {fi ? 'Kaikki voimassa olevat varoitukset' : 'All current warnings'} ·{' '}
          {warningLink(lang).replace('https://', '')}
        </a>
      </section>
      <div className="print-line paper-fine paper-credit">
        <span>
          {fi ? 'Muokatut säätiedot' : 'Weather data adapted from'} FMI, MET Norway &amp; Open-Meteo ·{' '}
          <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>
        </span>
        <a href="https://github.com/milimithrandir/luoto-weather">
          Luoto · {r.sources.length} {fi ? 'ennustetuotetta' : 'forecast products'}
        </a>
      </div>
    </article>
  )
}
