import type { Day, Lang, Report } from '../core/types.ts'
import { changes, type ChangeField, type PreviousForecast } from '../core/changes.ts'
import { clock, dayMonth } from '../core/time.ts'
import { num } from './format.ts'

type Props = { r: Report; day: Day; lang: Lang; earlier: PreviousForecast[] }
const names: Record<ChangeField, [string, string, string]> = {
  high: ['High', 'Ylin', '°C'],
  low: ['Low', 'Alin', '°C'],
  wind: ['Peak wind', 'Kovin tuuli', 'm/s'],
  rain: ['Precipitation', 'Sademäärä', 'mm'],
}

export function Changes({ r, day, lang, earlier }: Props) {
  const diff = changes(earlier, r, day)
  if (!diff) return null
  const fi = lang === 'fi'
  const stamp = dayMonth(diff.at, lang) + ' · ' + clock(diff.at)
  const range = clock(diff.from) + '–' + clock(diff.to)
  return (
    <details className="changes">
      <summary>
        {fi ? 'Ennusteen muutos' : 'Forecast changes'} <span>{stamp}</span>
      </summary>
      <p className="hint">
        {fi
          ? 'Vertaamme tämän laitteen aiempaa ennustetta uusimpaan arvioon.'
          : 'An earlier forecast on this device compared with the latest estimate.'}{' '}
        {day.isToday
          ? fi
            ? 'Molemmista huomioidaan samat kokonaiset tunnit klo ' + range + '.'
            : 'Both cover only the remaining full hours, ' + range + '.'
          : fi
            ? 'Molemmat kattavat koko vuorokauden.'
            : 'Both cover the same full day.'}
      </p>
      <table className="numbers">
        <thead>
          <tr>
            <th scope="col">{fi ? 'Suure' : 'Measure'}</th>
            <th scope="col">{fi ? 'Aiempi' : 'Earlier'}</th>
            <th scope="col">{fi ? 'Uusi' : 'Now'}</th>
            <th scope="col">{fi ? 'Muutos' : 'Change'}</th>
          </tr>
        </thead>
        <tbody>
          {diff.rows.map(({ key, before, now, delta }) => (
            <tr key={key}>
              <th scope="row">
                {names[key][fi ? 1 : 0]} <small>{names[key][2]}</small>
              </th>
              <td>{num(before, lang, 1)}</td>
              <td>{num(now, lang, 1)}</td>
              <td>
                <b>
                  {delta > 0 ? '+' : ''}
                  {num(delta, lang, 1)}
                </b>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {diff.inputsChanged && (
        <p className="hint">
          {fi
            ? 'Myös saatavilla olevat ennustelähteet muuttuivat.'
            : 'Available forecast sources also changed.'}
        </p>
      )}
    </details>
  )
}
