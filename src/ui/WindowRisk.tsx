import { useMemo } from 'react'
import { ChevronDown, Droplet, Wind } from 'lucide-react'
import type { Bundle, Lang, Report } from '../core/types.ts'
import { isNum } from '../core/math.ts'
import { atHour, clock, HOUR, weekday } from '../core/time.ts'
import { chance, num } from './format.ts'
import { External } from './Shell.tsx'
import { offered, periodRange, periodReader, riskLabels, type Period } from './periods.ts'

type RangeProps = { lang: Lang; selected: number; options: number[]; choose: (start: number) => void }
function CompareTimes({
  lang,
  periods,
  selected,
  choose,
}: Omit<RangeProps, 'options'> & { periods: Period[] }) {
  const fi = lang === 'fi'
  if (periods.length < 2) return null
  const titles = riskLabels(lang)
  return (
    <details className="risk-compare">
      <summary>
        {fi ? 'Vertaile ajankohtia' : 'Compare times'} <ChevronDown size={14} />
      </summary>
      <table>
        <caption>
          {fi
            ? 'Valitse aloitusaika. Luvut kertovat kolmen tunnin jakson todennäköisyydet.'
            : 'Choose a start time. Each row gives the chances over three hours.'}
        </caption>
        <thead>
          <tr>
            <th scope="col">{fi ? 'Alkaa' : 'From'}</th>
            {offered.map((k) => (
              <th key={k} scope="col" className={'risk-' + k}>
                {k === 'breeze' ? (fi ? 'Tuuli' : 'Wind') : fi ? 'Sade' : 'Precip.'}
                <br />
                <span>
                  {k === 'wet' ? '≥' + num(0.1, lang, 1) + ' mm' : k === 'one' ? '≥1 mm' : '≥6 m/s'}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {periods.map(({ start, probabilities }) => (
            <tr key={start} className={start === selected ? 'is-active' : ''}>
              <th scope="row">
                <button
                  type="button"
                  disabled={!Object.keys(probabilities).length}
                  aria-label={periodRange(start, lang)}
                  aria-pressed={start === selected}
                  onClick={() => choose(start)}
                >
                  {weekday(start, lang, true)} {clock(start)}
                </button>
              </th>
              {offered.map((k) => {
                const p = probabilities[k]
                return (
                  <td key={k} className={'risk-' + k} title={titles[k] + ' · ' + chance(p, lang)}>
                    <span style={{ backgroundSize: (p ?? 0) + '% 100%' }}>{chance(p, lang)}</span>
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  )
}

export function WindowRisk({ b, r, lang, selected, options, choose }: { b: Bundle; r: Report } & RangeProps) {
  const fi = lang === 'fi'
  const start = Math.max(selected, atHour(r.at) + HOUR)
  const read = useMemo(() => periodReader(b, r), [b, r])
  const values = read(start).probabilities
  const titles = riskLabels(lang)
  const periods = options.map(read)
  if (!Object.keys(values).length && !periods.some((p) => Object.keys(p.probabilities).length)) return null
  return (
    <section className="window-risk">
      <div aria-live="polite" aria-atomic="true">
        <div className="window-title">
          <h3>{fi ? 'Sade ja tuuli · 3 t' : 'Rain and wind · 3 h'}</h3>
          <span>{periodRange(start, lang)}</span>
        </div>
        {!Object.keys(values).length ? (
          <p className="hint">
            {fi ? 'Tälle jaksolle ei ole riittävästi tietoja.' : 'Too few inputs for this period.'}
          </p>
        ) : (
          <dl>
            {offered.map((event) => {
              const wind = event === 'breeze'
              const p = values[event]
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
        )}
      </div>
      <CompareTimes periods={periods} selected={start} choose={choose} lang={lang} />
      <details className="risk-about">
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
