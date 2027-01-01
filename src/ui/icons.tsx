import { useId } from 'react'
import type { Condition } from '../core/types.ts'
import { isWet } from '../core/conditions.ts'

export function Brand({ size = 38 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 42 42" aria-hidden="true" fill="none">
      <path
        d="M7.5 18.5a13.5 13.5 0 0 1 27-.8c-5.8 2.4-9.6 1-13.9-.5-4.1-1.6-8.3-1.4-13.1 1.3Z"
        fill="#ffb434"
      />
      <path
        d="M3.3 24.9c6.1-4.9 11.6-5.7 18-3.1 6.3 2.6 10.1 3.2 17.4-1.3M7 32.6c5.5-3.6 9.5-3.1 14.3-1.2 4.7 1.9 8.6 2.4 14-.5"
        stroke="#1468d9"
        strokeWidth="4.85"
        strokeLinecap="round"
      />
    </svg>
  )
}
function Flake({ x, y, r = 6, color }: { x: number; y: number; r?: number; color: string }) {
  return (
    <g
      transform={`translate(${x} ${y}) scale(${r / 6})`}
      fill="none"
      stroke={color}
      strokeLinecap="round"
      strokeWidth="2.45"
    >
      <path d="M0 -6V6M-5.2 -3L5.2 3M5.2 -3L-5.2 3" />
    </g>
  )
}
export function WeatherIcon({
  condition: c,
  day = true,
  size = 54,
  hero = false,
}: {
  condition: Condition
  day?: boolean
  size?: number
  hero?: boolean
}) {
  const u = 'wx' + useId().replace(/[^a-z0-9]/gi, '')
  const fill = (name: string) => `url(#${u + name})`
  const wet = isWet(c),
    hail = c === 'hail' || c === 'pellets',
    snow = c === 'snow' || c === 'snowfall',
    mix = c === 'sleet' || c === 'freezing'
  const celestial = ['clear', 'fair', 'partly'].includes(c)
  const fog = c === 'fog' || c === 'mist'
  const simple = c === 'clear'
  const rain = hero ? '#76d7ff' : '#3086ef',
    ice = hero ? '#c3eeff' : '#4aadea'
  const atmospheric = ['overcast', 'rain', 'heavy', 'snowfall', 'thunder', 'sleet', 'freezing'].includes(c)
  const line = hero ? '#e7f2ff' : '#889fb7'
  const back = hero ? '#b9d1ee' : '#a8bcd0'
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 92 86"
      className={'weather-glyph ' + (hero ? 'hero-glyph' : '')}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={u + 'cloud'} x1=".4" y1="0" x2=".6" y2="1">
          <stop stopColor={hero ? '#fff' : atmospheric ? '#dce7f0' : '#eef5fc'} />
          <stop offset=".58" stopColor={hero ? '#e7f2ff' : atmospheric ? '#afc2d6' : '#cbdced'} />
          <stop offset="1" stopColor={hero ? '#b7d1ef' : atmospheric ? '#8aa5c0' : '#a5bfd8'} />
        </linearGradient>
        <linearGradient id={u + 'rear'} x1="0" x2=".3" y1="0" y2="1">
          <stop stopColor={back} />
          <stop offset="1" stopColor={hero ? '#6c8cba' : '#6987a5'} />
        </linearGradient>
        <linearGradient id={u + 'sun'} x1=".2" y1="0" x2=".8" y2="1">
          <stop stopColor="#ffe17b" />
          <stop offset=".7" stopColor="#ffba32" />
          <stop offset="1" stopColor="#f9971e" />
        </linearGradient>
        <linearGradient id={u + 'moon'} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#fff5c3" />
          <stop offset="1" stopColor="#ffc757" />
        </linearGradient>
      </defs>
      {celestial && (
        <g transform={simple ? 'translate(46 42) scale(1.09)' : 'translate(32 30) scale(.83)'}>
          {day ? (
            <>
              {Array.from({ length: 10 }, (_, i) => (
                <path
                  key={i}
                  d="M0 -26V-32"
                  transform={`rotate(${36 * i})`}
                  stroke="#ffb122"
                  strokeWidth="4.6"
                  strokeLinecap="round"
                />
              ))}
              <circle r="20.5" fill={fill('sun')} />
            </>
          ) : (
            <>
              <path d="M7 -26a26 26 0 1 0 18 34A21.2 21.2 0 0 1 7 -26Z" fill={fill('moon')} />
              <path
                d="M20 -23l2.4 6.1 6 2.3-6 2.3-2.4 6.1-2.4-6.1-6-2.3 6-2.3zM27 -4l1.5 3.2L32 1l-3.5 1.5L27 6l-1.5-3.5L22 1l3.5-1.8z"
                fill="#ffcf60"
              />
            </>
          )}
        </g>
      )}
      {!simple && c !== 'unknown' && (
        <>
          <g
            transform={
              wet
                ? 'translate(0 -7)'
                : fog
                  ? 'translate(0 -5)'
                  : celestial
                    ? 'translate(10 13) scale(.92)'
                    : 'translate(0 3)'
            }
          >
            {!celestial && (
              <path
                d="M32 44a13.5 13.5 0 0 1-2-26.8A18.2 18.2 0 0 1 62.5 20a12.1 12.1 0 1 1 3.1 24Z"
                fill={fill('rear')}
              />
            )}
            <path
              d="M19.2 60a14 14 0 0 1-1-28A20 20 0 0 1 55 26a16.1 16.1 0 0 1 12 9A12.6 12.6 0 1 1 70.7 60Z"
              fill={fill('cloud')}
            />
            <path
              d="M18 33a20.5 20.5 0 0 1 36-6"
              fill="none"
              stroke={hero ? 'white' : '#fff'}
              strokeOpacity=".38"
              strokeWidth="2"
            />
          </g>
          {fog && (
            <path d="M20 61H72M12 69H61M35 77H78" stroke={line} strokeWidth="4" strokeLinecap="round" />
          )}
          {wet && !snow && !hail && c !== 'thunder' && (
            <g stroke={rain} strokeLinecap="round" strokeWidth="5">
              {mix ? (
                <path d="M28 61l-5 10M57 64l-4 9" />
              ) : c === 'drizzle' ? (
                <path d="M31 61l-3 6M47 64l-3 6M63 61l-3 6" />
              ) : c === 'heavy' ? (
                <path d="M26 61l-7 14M42 60l-9 19M58 60l-8 17M73 61l-6 12" />
              ) : (
                <path d="M31 61l-5 11M48 62l-7 15M65 61l-5 11" />
              )}
            </g>
          )}
          {hail && (
            <g fill={ice}>
              <circle cx="25" cy="68" r="4" />
              <circle cx="43" cy="74" r="5" />
              <circle cx="63" cy="66" r="4.5" />
            </g>
          )}
          {mix && (
            <>
              <Flake x={40} y={68} color={ice} />
              <Flake x={70} y={66} r={5} color={ice} />
            </>
          )}
          {snow && (
            <>
              <Flake x={25} y={67} color={ice} />
              <Flake x={45} y={74} color={ice} />
              <Flake x={66} y={65} color={ice} />
              {c === 'snowfall' && <Flake x={53} y={60} r={4} color={ice} />}
            </>
          )}
          {c === 'thunder' && (
            <>
              <path d="M44 47H60L48 60H56L33 84L40 66H31Z" fill="#ffb01c" />
              <path d="M24 60l-5 10M68 60l-5 10" stroke={rain} strokeWidth="5" strokeLinecap="round" />
            </>
          )}
        </>
      )}
      {c === 'tornado' && (
        <path d="M22 61h49M27 67h33M32 73h22M38 79h10" stroke={line} strokeWidth="4" strokeLinecap="round" />
      )}
      {c === 'unknown' && <path d="M26 43H66" stroke={line} strokeWidth="5" strokeLinecap="round" />}
    </svg>
  )
}
