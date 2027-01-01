import { useMemo } from 'react'
import { ChevronDown, Droplet, Wind } from 'lucide-react'
import type { Bundle, Lang, Report } from '../core/types.ts'
import { isNum } from '../core/math.ts'
import { atHour, clock, HOUR, localDate, offset, weekday } from '../core/time.ts'
import { screenedBundle } from '../core/quality.ts'
import { windowEstimates, windowEvents } from '../core/windowRisk.ts'
import fit from '../../artifacts/evaluation/windows/coefficients.json' with { type: 'json' }
import verdict from '../../artifacts/evaluation/windows/results.json' with { type: 'json' }
import { chance, num } from './format.ts'
import { External } from './Shell.tsx'

function range(start: number, lang: Lang) {
  const end = start + 3 * HOUR
  const changed = offset(start) !== offset(end)
  const label = (t: number) => clock(t) + (changed ? ' UTC+' + offset(t) / 60 : '')
  return (
    weekday(start, lang, true) +
    ' ' +
    label(start) +
    '–' +
    (localDate(start) === localDate(end) ? '' : weekday(end, lang, true) + ' ') +
    label(end)
  )
}

export function WindowRisk({ b, r, lang, selected }: { b: Bundle; r: Report; lang: Lang; selected: number }) {
  const fi = lang === 'fi'
  const start = Math.max(selected, atHour(r.at) + HOUR)
  const values = useMemo(() => {
    if (r.stale) return {}
    const { members } = screenedBundle(b, r.omittedRain)
    return windowEstimates(fit, r.place, members, r.at, start)
  }, [b, r, start])
  if (!Object.keys(values).length) return null
  const titles = {
    wet: (fi ? 'Sade' : 'Precip.') + ' ≥' + num(0.1, lang, 1) + ' mm',
    one: (fi ? 'Sade' : 'Precip.') + ' ≥1 mm',
    breeze: (fi ? 'Tuuli' : 'Wind') + ' ≥6 m/s',
  }
  return (
    <section className="window-risk">
      <div aria-live="polite" aria-atomic="true">
        <div className="window-title">
          <h3>{fi ? 'Sade ja tuuli · 3 t' : 'Rain and wind · 3 h'}</h3>
          <span>{range(start, lang)}</span>
        </div>
        <dl>
          {windowEvents.map((event) => {
            const wind = event === 'breeze'
            if (!(wind ? verdict.offer.wind : verdict.offer.rain)) return null
            const estimate = values[event]?.model
            const p = isNum(estimate) ? 100 * estimate : undefined
            return (
              <div key={event} className={'risk-' + event}>
                <dt>{titles[event]}</dt>
                <dd>
                  {wind ? <Wind size={17} /> : <Droplet size={15} fill="currentColor" />}
                  {chance(p, lang)}
                </dd>
                {isNum(p) && (
                  <dd aria-hidden="true" className="risk-size">
                    <i style={{ width: p + '%' }} />
                  </dd>
                )}
              </div>
            )
          })}
        </dl>
      </div>
      <details>
        <summary>
          {fi ? 'Mitä prosentit kertovat?' : 'What do the chances mean?'} <ChevronDown size={14} />
        </summary>
        <p>
          {fi
            ? 'Valitse aloitusaika tuntiriviltä. Nyt-valinnalla jakso alkaa seuraavalta tasatunnilta. Sade on kolmen tunnin kokonaismäärä lumen vesiarvo mukaan lukien. Tuuli kertoo, kuinka todennäköisesti keskituuli on ainakin 6 m/s jollakin kolmesta tasatunnista. Puuskat voivat olla voimakkaampia.'
            : 'Choose an hour above to move the window. “Now” starts at the next full hour. Precipitation is the total over three hours, including the water equivalent of snow. Wind is the chance of at least 6 m/s sustained at one or more of the three hourly readings. Gusts can be stronger.'}
        </p>
        <p>
          {fi
            ? 'Arvio perustuu mallien ennusteisiin ja Kaisaniemen aiempiin havaintoihin. Ennustettu sademäärä, tunnin todennäköisyys ja kolmen tunnin todennäköisyys kuvaavat eri asioita.'
            : 'These chances use forecast models calibrated to earlier readings at Kaisaniemi. The hourly forecast also uses other sources, including radar when available.'}
        </p>
        <External href="https://github.com/milimithrandir/luoto-weather/blob/main/docs/helsinki-windows.md">
          {fi ? 'Tulokset ja rajoitukset' : 'Results and limitations'}
        </External>
      </details>
    </section>
  )
}
