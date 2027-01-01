import { ChevronDown, RotateCcw } from 'lucide-react'
import type { Lang } from '../core/types.ts'
import { gustLimit, hasLimits, planningLimits, type Plan, type Limit } from '../core/outdoor.ts'
import { amount, num, windText } from './format.ts'

export type PlanProps = { plan: Plan; updatePlan: (next: Plan) => void }
function constraints(plan: Plan, lang: Lang) {
  const fi = lang === 'fi'
  const limits: Limit[] = ['rain', 'wind', 'gust']
  const names = fi
    ? { rain: 'Sademäärä', wind: 'Keskituuli', gust: 'Puuskat' }
    : { rain: 'Total precipitation', wind: 'Wind speed', gust: 'Gusts' }
  const format = (k: Limit, v: number) => '<' + num(v, lang, v % 1 ? 1 : 0) + (k === 'rain' ? ' mm' : ' m/s')
  const chosen = limits.flatMap((k) => (plan[k] === undefined ? [] : [names[k] + ' ' + format(k, plan[k]!)]))
  return { limits, names, format, chosen }
}

// A raw 5.99 m/s passes <6 m/s. Do not present it as 6.0 next to that limit.
export function withinLabel(k: Limit, v: number | undefined, plan: Plan, lang: Lang) {
  const threshold = plan[k]
  const digits = k === 'gust' ? 0 : 1
  if (
    v !== undefined &&
    threshold !== undefined &&
    v < threshold &&
    Math.round(v * 10 ** digits) / 10 ** digits >= threshold
  )
    return constraints(plan, lang).format(k, threshold)
  return k === 'rain' ? amount(v, lang) : windText(v, lang, digits)
}

export function planDescription(plan: Plan, lang: Lang) {
  const fi = lang === 'fi'
  const { chosen } = constraints(plan, lang)
  if (plan.daylightOnly) chosen.unshift(fi ? 'Vain päivänvalossa' : 'Daylight only')
  if (!chosen.length && plan.length === 3) return ''
  return [(fi ? 'Ehdotus ' : 'Suggested ') + plan.length + (fi ? ' t' : ' h'), ...chosen].join(' · ')
}

export function PlanningLimits({ plan, updatePlan, lang, at }: PlanProps & { lang: Lang; at: number }) {
  const fi = lang === 'fi'
  const { limits, names, format, chosen } = constraints(plan, lang)
  const label = fi ? 'Sateen ja tuulen rajat' : 'Rain and wind limits'
  return (
    <details className="planning-limits">
      <summary>
        <span>
          {label} {chosen.length > 0 && <small>{chosen.join(' · ')}</small>}
        </span>
        <ChevronDown size={16} />
      </summary>
      <div className="limit-fields">
        {limits.map((k) => (
          <label key={k}>
            <span>{names[k]}</span>
            <select
              name={'limit-' + k}
              value={plan[k] ?? ''}
              onChange={(e) =>
                updatePlan({ ...plan, [k]: e.target.value ? Number(e.target.value) : undefined })
              }
            >
              <option value="">
                {k === 'gust' ? 'Auto ' + format(k, gustLimit(at)) : fi ? 'Ei rajaa' : 'Any'}
              </option>
              {planningLimits[k].map((v) => (
                <option key={v} value={v}>
                  {format(k, v)}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <p className="hint">
        {fi
          ? 'Rajat koskevat jakson koko sademäärää ja suurimpia ennustettuja nopeuksia. Luoto ei ehdota jaksoja, joilla tuuli tai puuskat yltävät touko–lokakuussa 15 m/s tai muulloin 20 m/s. Kun valitset oman puuskarajan, puuskaennuste tarvitaan joka tunnille.'
          : 'These limits apply to the total precipitation and peak speeds over your chosen period. Luoto skips periods with forecast winds or gusts reaching 15 m/s from May through October or 20 m/s in other months. A custom gust limit requires a gust forecast for every hour.'}
      </p>
      {hasLimits(plan) && (
        <button
          type="button"
          className="link"
          onClick={() => updatePlan({ length: plan.length, daylightOnly: plan.daylightOnly })}
        >
          <RotateCcw size={14} />
          {fi ? 'Palauta oletusrajat' : 'Reset limits'}
        </button>
      )}
    </details>
  )
}
