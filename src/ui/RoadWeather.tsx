import { useState, useEffect } from 'react'
import { Route, Thermometer } from 'lucide-react'
import type { Lang, Place } from '../core/types.ts'
import { clock, localDate, MIN, weekday } from '../core/time.ts'
import { isNum } from '../core/math.ts'
import { roadWeather } from '../data/road.ts'
import { degree, num } from './format.ts'
import { External } from './Shell.tsx'

const terms: Record<string, [string, string]> = {
  DRY: ['Dry', 'Kuiva'],
  MOIST: ['Moist', 'Kostea'],
  WET: ['Wet', 'Märkä'],
  SLUSH: ['Slush', 'Sohjoa'],
  FROST: ['Frost', 'Kuuraa'],
  PARTLY_ICY: ['Partly icy', 'Osin jäinen'],
  ICE: ['Ice', 'Jäinen'],
  SNOW: ['Snow', 'Lunta'],
}
type Report = Awaited<ReturnType<typeof roadWeather>>
export function RoadWeather({ place, lang, at }: { place: Place; lang: Lang; at: number }) {
  const fi = lang === 'fi'
  const [result, set] = useState<Report>()
  const slot = Math.floor(at / (5 * MIN))
  useEffect(() => {
    let active = true
    void roadWeather(place, at).then((data) => {
      if (active) set(data)
    })
    return () => {
      active = false
    }
  }, [place, slot])
  if (!result) return null
  const observation = result.reading
  const current =
    observation && at - observation.time <= 20 * MIN && at >= observation.time - MIN ? observation : undefined
  const segment = result.forecast
  const points =
    segment && at - segment.updated <= 90 * MIN && at >= segment.updated - MIN
      ? segment.points.filter((v) => v.time > at)
      : []
  const forecast = points.length ? segment : undefined
  const values = current?.sensorValues ?? []
  const temps = values.length
    ? degree(values[0], lang, 1) + (values[0] !== values.at(-1) ? ' – ' + degree(values.at(-1), lang, 1) : '')
    : ''
  const km = (n: number) => (n < 0.1 ? '<' + num(0.1, lang, 1) : num(n, lang, 1)) + ' km'
  const displayTime = (t: number) =>
    (localDate(t) === localDate(at) ? '' : weekday(t, lang, true) + ' ') + clock(t)
  return (
    <section className="panel roads">
      <div className="panel-head">
        <h2>{fi ? 'Tiesää' : 'Road weather'}</h2>
        <External href={'https://liikennetilanne.fintraffic.fi/kartta/?lang=' + lang}>
          {fi ? 'Liikennetilanne' : 'Traffic map'}
        </External>
      </div>
      {current || forecast ? (
        <div className={'road-report' + (current && forecast ? ' has-both' : '')}>
          {current && (
            <div>
              <h3>
                <Thermometer size={17} />
                {fi ? 'Mitattu tienpinta' : 'Measured road surface'}
              </h3>
              <p className="road-site">
                {current.name} · {km(current.distance)} · {displayTime(current.time)}
              </p>
              <div className="road-reading">
                <strong>{temps}</strong>
                {isNum(current.air) && (
                  <span>
                    {fi ? 'Ilma' : 'Air'} {degree(current.air, lang, 1)}
                  </span>
                )}
              </div>
              <span className="muted">
                {fi ? 'Tieantureita' : 'Surface sensors'} · {values.length}
              </span>
            </div>
          )}
          {forecast && (
            <div>
              <h3>
                <Route size={17} />
                {fi ? 'Tieosuuden ennuste' : 'Road segment forecast'}
              </h3>
              <p className="road-site">
                {forecast.name} · {km(forecast.distance)} · {fi ? 'Päivitetty' : 'Updated'}{' '}
                {displayTime(forecast.updated)}
              </p>
              <ol className="road-times">
                {points.map((v) => {
                  const label =
                    v.condition && Object.hasOwn(terms, v.condition) ? terms[v.condition][fi ? 1 : 0] : null
                  return (
                    <li key={v.time}>
                      <span>{displayTime(v.time)}</span>
                      <strong>{degree(v.temp, lang, 1)}</strong>
                      <span>{label ?? '–'}</span>
                    </li>
                  )
                })}
              </ol>
            </div>
          )}
        </div>
      ) : (
        <p className="hint">
          {fi
            ? 'Tuoretta tiesäätietoa ei ole saatavilla lähistöltä.'
            : 'Recent local road weather is unavailable.'}
        </p>
      )}
      <p className="road-note">
        {fi
          ? 'Tiedot koskevat vain nimettyä asemaa ja tieosuutta. Lähimmät tiedot on valittu ja tiivistetty.'
          : 'Conditions apply only to the named locations. Nearest readings and forecasts selected and summarized.'}{' '}
        <a target="_blank" rel="noreferrer" href="https://www.digitraffic.fi/en/road-traffic/">
          Fintraffic / Digitraffic
        </a>{' '}
        ·{' '}
        <a target="_blank" rel="noreferrer" href="https://creativecommons.org/licenses/by/4.0/">
          CC BY 4.0
        </a>
      </p>
    </section>
  )
}
