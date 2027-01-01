// Original vector panorama. The harbour, rooftops, pine islands, lights and
// reflections are built in layers so weather and local daylight can change.
import type { Condition } from '../core/types.ts'
import { isWet } from '../core/conditions.ts'

type Light = 'day' | 'dusk' | 'night'
export function landscape(light: Light, condition: Condition, helsinki: boolean) {
  let seed = 315738
  const rand = () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  const jitter = (scale: number) => Math.round(rand() * scale * 10) / 10
  const times = (n: number, fn: (i: number) => string) => Array.from({ length: n }, (_, i) => fn(i)).join('')
  const day = light === 'day',
    night = light === 'night'
  const wet = isWet(condition),
    snow = condition === 'snow' || condition === 'snowfall'
  const cloudy = wet || ['cloudy', 'overcast', 'mist', 'fog'].includes(condition)
  const sky = day
    ? cloudy
      ? ['#6d8bab', '#aac1d2', '#dde0db', '#dae0dc']
      : ['#337dcc', '#80b9e8', '#dce9ec', '#fff1d2']
    : night
      ? cloudy
        ? ['#132845', '#384e71', '#7584a0', '#eca683']
        : ['#0b2145', '#244578', '#48679a', '#ad92a0']
      : ['#243f70', '#6685aa', '#e3a58b', '#ffca90']
  const water = day
    ? ['#9cb6c5', '#517f9f', '#285c7c']
    : night
      ? ['#46577c', '#183354', '#0e2441']
      : ['#aa8191', '#365779', '#193354']
  const block = day
    ? ['#c99379', '#dbc9ab', '#d6ae90', '#b67057', '#e5d7bd', '#cc8b6b']
    : ['#785766', '#726575', '#916971', '#664856', '#957771', '#665369']
  const dark = day ? '#334f65' : '#102744',
    roof = day ? '#486071' : '#21344f'
  const glint = day ? '#fff5cd' : '#ffce87'
  const g = (stops: string[], id: string, h = false) =>
    `<linearGradient id="${id}" x2="${h ? 1 : 0}" y2="${h ? 0 : 1}">${stops.map((s, i) => `<stop offset="${i / (stops.length - 1)}" stop-color="${s}"/>`).join('')}</linearGradient>`
  const rect = (x: number, y: number, w: number, h: number, fill: string, a = 1) =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" opacity="${a}"/>`
  const line = (x: number, y: number, u: number, v: number, c: string, w = 1, o = 1) =>
    `<path d="M${x} ${y}L${u} ${v}" stroke="${c}" stroke-width="${w}" opacity="${o}" fill="none"/>`
  function orb(x: number, y: number, r: number, c: string, a = 1) {
    return `<circle cx="${x}" cy="${y}" r="${r}" fill="${c}" opacity="${a}"/>`
  }
  function clouds() {
    const shapes = times(cloudy ? 34 : 16, (i) => {
      const x = 250 + jitter(1400),
        y = -40 + jitter(232),
        w = 135 + jitter(360)
      const h = (0.32 + rand()) * (cloudy ? 48 : 26)
      const a = day ? '#f5f8fa' : i % 3 === 0 ? '#ada9be' : '#273b60'
      return `<path transform="translate(${x} ${y}) scale(${w / 330} ${h / 60})" d="M-200 22Q-104 7 -90 2Q-72 -11 -47 -3C-8 -7 -20 -30 16 -34C62 -56 80 4 120 -1Q149 2 173 17Q215 16 223 27C133 25 58 16 -8 19Q-91 32 -200 22" fill="${a}" opacity="${(0.07 + rand() * 0.16).toFixed(2)}"/>`
    })
    return (
      `<g filter="url(#soft-clouds)">${shapes}</g>` +
      times(20, () => {
        const x = 605 + jitter(808),
          y = 132 + jitter(88)
        return `<path d="M${x} ${y}q68 -7 166 -1q-110 -1 -166 1" fill="#ffddc3" opacity=".12"/>`
      })
    )
  }
  function house(x: number, y: number, w: number, h: number, id: number, background = false) {
    const c = block[id % block.length],
      top = y - h,
      cap = 4 + Math.round(jitter(6))
    const n = Math.floor(w / 9),
      rows = Math.max(1, Math.floor((h - 4) / 11))
    const towers = background
      ? ''
      : rect(x + 5, top - cap - 4, 4, 8, roof) + rect(x + w - 13, top - cap - 3, 3, 7, roof)
    return `<g>${rect(x, top, w, h, c)}${rect(x, top, w * 0.18, h, dark, 0.24)}
      <path d="M${x - 1} ${top}l6 -${cap}h${w - 10}l6 ${cap}Z" fill="${roof}"/>${towers}
      ${rect(x, top, w, 1.8, day ? '#f5debb' : '#c1937d', 0.87)}
      ${times(rows, (j) =>
        times(n, (i) => {
          const isLit = rand() > (day ? 0.92 : 0.43)
          const left = x + 3 + ((w - 3) / n) * i,
            yy = top + 4 + j * 10.6
          return (
            rect(left, yy, 3.8, 6, dark, 0.72) +
            (isLit ? rect(left + 0.55, yy + 0.5, 2.7, 4.7, glint, 0.92) : '')
          )
        }),
      )}
      ${!background ? rect(x, y - 8, w, 1.5, glint, 0.42) + rect(x + w - 2, top + 2, 1.6, h - 2, dark, 0.6) : ''}
      </g>`
  }
  function dome(x: number, y: number, s: number) {
    return `<g transform="translate(${x} ${y}) scale(${s})">
      <path d="M-27 4L-26 -21L-20 -26H20L26 -21L27 4Z" fill="url(#stone)"/>
      ${rect(-28, -23, 56, 4, '#e1d3ac')}
      ${times(7, (i) => {
        const xx = (i - 3) * 7
        return `<path d="M${xx - 2} -2v-12a2 2 0 0 1 4 0v12z" fill="#365064"/>${rect(xx - 1, -12, 1.8, 8, glint, 0.82)}`
      })}
      <path d="M-30 -23Q-23 -26 -23 -33Q-22 -53 -9 -59L-4 -64H4L9 -59Q22 -53 23 -33Q23 -26 30 -23Z" fill="url(#copper)"/>
      <path d="M-28 -24H28M-15 -25Q-16 -52 -5 -60M14 -25Q16 -52 5 -60M0 -25V-61" fill="none" stroke="#90b0a1" opacity=".72" stroke-width="1.25"/>
      <path d="M-29 -22H29M-6 -62H6" stroke="#edcd93" stroke-width="1.8"/>
      ${rect(-3.8, -69, 7.6, 6, '#dfc99e')}${rect(-1.6, -69, 3.2, 6, '#213d52')}
      <path d="M-6 -69L0 -76L6 -69Z" fill="#294956"/>${orb(0, -77, 2, '#ffcb71')}
      <path d="M0 -77V-89M-4 -85H4" stroke="#ffda91" stroke-width="1.6"/>
    </g>`
  }
  function cathedral() {
    return `<g transform="translate(1004 214) scale(1.13)">
      ${dome(0, -19, 1.13)}${dome(-49, 0, 0.49)}${dome(49, 0, 0.49)}
      <path d="M-70 5L-47 -10H-25L0 -24L25 -10H47L70 5V38H-70Z" fill="url(#stone)"/>
      ${rect(-68, 5, 136, 35, 'url(#stone)')}
      <path d="M-72 3H72M-70 7H70M-70 34H70" fill="none" stroke="#fff1cd" stroke-width="2.8"/>
      ${times(
        2,
        (i) => `<g transform="translate(${i === 0 ? -49 : 49} 0)">
        <path d="M-20 1L0 -9L20 1Z" stroke="#eeddb6" stroke-width="1.5" fill="#b79e91"/>
        ${times(4, (k) => rect(k * 9 - 15, 9, 3.3, 25, '#f3dbb3') + rect(k * 9 - 11, 13, 3.8, 16, '#685d67'))}
      </g>`,
      )}
      <path d="M-33 -6L0 -22L33 -6V36H-33Z" fill="#d3bda5"/>
      <path d="M-37 -4L0 -23L37 -4Z" fill="#c6a691" stroke="#fff3cd" stroke-width="2.8"/>
      <path d="M-31 -6L0 -20L31 -6Z" fill="#827b82" opacity=".45"/>
      ${orb(0, -12, 3.4, '#dfc49d')}
      ${rect(-33, -3, 66, 5, '#fff2cc')}
      ${rect(-31, 2, 62, 33, '#897773')}
      ${times(
        6,
        (i) => `<g transform="translate(${-28 + i * 11.2} 0)">
        ${rect(-2.8, 2, 5.6, 33, 'url(#stone)')}${rect(-4, 1, 8, 3, '#fff2d6')}${rect(-3.6, 32, 7.2, 3, '#ffebb1')}
      </g>`,
      )}
      ${rect(-3, 19, 6, 16, '#493e49')}
      ${times(6, (i) => rect(-72 - i, 35 + i * 2, 144 + i * 2, 1.7, i % 2 ? '#736578' : '#b09a84'))}
    </g>`
  }
  function spire(x: number, y: number, s: number) {
    return `<g transform="translate(${x} ${y}) scale(${s})">
      ${rect(-10, -39, 20, 39, '#965e58')}
      <path d="M-12 -38L-8 -47H8L12 -38Z" fill="#274855"/><path d="M-7 -47Q-10 -58 0 -66Q10 -58 7 -47Z" fill="#37565e"/>
      ${rect(-1, -74, 1.6, 9, glint)}${rect(-4, -72, 8, 1, glint)}
      ${times(3, (k) => rect(-7 + 5 * k, -33, 3, 11, glint, 0.8))}
    </g>`
  }
  function wheel(x: number, y: number, r: number) {
    return `<g transform="translate(${x} ${y})">
      <path d="M-25 ${r + 4}L0 -5L25 ${r + 4}M-21 ${r - 4}H21" stroke="#53678a" fill="none" stroke-width="5"/>
      <path d="M-24 ${r + 4}L0 -5L25 ${r + 4}" stroke="#c6ebff" fill="none" stroke-width="1.9"/>
      <circle r="${r}" fill="none" stroke="#d3eaf9" stroke-width="2.3"/>
      <circle r="${r - 6}" fill="none" stroke="#a9c5e0" stroke-width="1.2"/>
      ${times(
        30,
        (i) => `<g transform="rotate(${i * 12})">
        ${line(0, 0, r, 0, '#bfe1fa', 0.8, 0.65)}
        ${orb(r, 0, 3.8, day ? '#287397' : '#305c8c')}${orb(r, 0, 1.9, '#b8efff')}
      </g>`,
      )}
      ${orb(0, 0, 5, '#a8defa')}${orb(0, 0, 2.4, 'white')}
    </g>`
  }
  function ship(x: number, y: number, s: number) {
    return `<g transform="translate(${x} ${y}) scale(${s})">
      <path d="M-96 -19L-74 -22H83L95 -28L88 -6L66 0H-76L-89 -4Z" fill="#17283c"/>
      <path d="M-93 -15H90L89 -11H-91Z" fill="#c76445"/>
      <path d="M-90 -20H87L92 -25H-69L-76 -32H-89Z" fill="#d0d5d2"/>
      ${rect(-69, -41, 136, 17, '#e7e5d7')}${rect(-53, -52, 84, 12, '#c7d4d7')}
      ${rect(-57, -54, 92, 3, roof)}${rect(-72, -42, 145, 3, '#49556b')}
      ${times(17, (i) => rect(-65 + 7.7 * i, -37, 5.3, 8, i % 5 ? glint : '#2a4765') + rect(-65 + 7.7 * i, -37, 5.3, 1.6, roof))}
      ${times(10, (i) => rect(-50 + 8 * i, -50, 5.6, 7, '#294761'))}
      <path d="M-68 -41L-65 -43H68L70 -41M-95 -19H90V-28" fill="none" stroke="#95a7ae" stroke-width="1.5"/>
      ${rect(43, -57, 12, 16, roof)}${rect(43, -53, 12, 6, '#f29758')}
      <path d="M-19 -52V-79M-28 -68H-10M-27 -57L-19 -76L-11 -57M68 -45V-73M68 -73L-19 -79" fill="none" stroke="#172c44" stroke-width="1.5"/>
      ${orb(-19, -79, 1.8, '#ffef9f')}${orb(68, -73, 1.7, '#ff9361')}
      <path d="M70 -72l16 2-1 9-15-2z" fill="#f3f5e9"/><path d="M75 -71v9m-5-6l15 2" stroke="#34609b" stroke-width="2"/>
      <path d="M-80 2q-48 5 -104 -1l94 -4M74 2l52 -1-34 -3" fill="#bfebff" opacity=".4"/>
      ${orb(-82, -27, 9, 'url(#light)')}${orb(-82, -27, 2, '#fff5c3')}
    </g>`
  }
  function pine(x: number, y: number, h: number, c: string) {
    return `<path d="M${x} ${y - h}l${h * 0.11} ${h * 0.43}l-${h * 0.05} -${h * 0.05}l${h * 0.09} ${h * 0.34}l-${h * 0.07} -${h * 0.04}l${h * 0.09} ${h * 0.32}h-${h * 0.34}l${h * 0.09} -${h * 0.32}l-${h * 0.07} ${h * 0.04}l${h * 0.09} -${h * 0.34}l-${h * 0.05} ${h * 0.05}Z" fill="${c}"/>`
  }
  const skyline = helsinki
    ? `${times(27, (i) => house(376 + i * 44, 283, 45, 20 + jitter(38), i, true))}
    ${spire(749, 254, 1.29)}${spire(816, 253, 0.67)}
    ${spire(1200, 240, 1.12)}${spire(1179, 252, 0.78)}${spire(1222, 252, 0.78)}
    <path d="M1142 262L1176 227H1217L1250 254V278H1142Z" fill="#824f4f"/>
    <path d="M1140 260L1177 221L1220 223L1254 258L1223 242H1166Z" fill="#274251"/>
    ${cathedral()}${wheel(1349, 210, 63)}
    ${times(21, (i) => house(405 + i * 55, 301, 55, 23 + jitter(21), i * 5))}
    ${rect(384, 299, 1100, 10, dark)}${times(51, (i) => orb(390 + i * 22, 298, 1.8, glint))}
    ${times(29, (i) => `<g transform="translate(${432 + i * 37} 300)">${line(0, 0, 0, -13, dark, 1.2)}${orb(0, -13, 15, 'url(#light)', 0.6)}${orb(0, -13, 2.1, '#ffde8d')}</g>`)}
    ${times(
      9,
      (i) => `<g transform="translate(${643 + i * 18} 300)"><path d="M-12 0l-4 -5H16L11 0Z" fill="${dark}"/>
       ${line(1, -7, 1, -29 - jitter(55), dark, 1.3)}${line(12, -5, 1, -26, dark, 0.55)}</g>`,
    )}
    `
    : `${times(120, (i) => pine(390 + i * 9, 291, 26 + jitter(55) + Math.sin(i / 9) * 24, roof))}
    ${times(90, (i) => pine(484 + i * 12, 307, 26 + jitter(51) + Math.sin(i / 8) * 16, dark))}
    <path d="M365 303L865 292L1111 290L1300 271L1510 294V311H365Z" fill="${dark}"/>
    <g transform="translate(1020 299)">
      ${rect(0, -32, 102, 32, '#763f38')}${rect(63, -51, 9, 21, '#8a6855')}
      <path d="M-8 -29L23 -57H88L112 -29H51L23 -49L0 -29Z" fill="#152c42"/>
      <path d="M0 -27L23 -51L49 -29" fill="#763f38"/>
      ${times(4, (i) => rect(11 + 23 * i, -24, 11, 14, glint) + orb(17 + 23 * i, -18, 19, 'url(#light)'))}
    </g>${times(15, (i) => pine(1210 + i * 19, 307, 76 + jitter(102), '#132d3d'))}`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1460" height="436" viewBox="0 0 1460 436" preserveAspectRatio="xMaxYMid slice" aria-hidden="true">
    <defs>
      ${g(sky, 'sky')}${g(water, 'sea')}
      ${g(day ? ['#faf3dc', '#c7c9c6', '#ffffec'] : ['#daa577', '#ffedc5', '#8b7b76'], 'stone', true)}
      ${g(['#1c344b', '#336167', '#689b92', '#326169', '#173c4a'], 'copper', true)}
      <radialGradient id="light"><stop stop-color="#ffe29a" stop-opacity=".85"/><stop offset="1" stop-color="#ff9952" stop-opacity="0"/></radialGradient>
      <radialGradient id="sun"><stop stop-color="${day ? '#fffde1' : '#fbb288'}" stop-opacity=".47"/><stop offset="1" stop-color="${day ? '#fff2db' : '#ff9078'}" stop-opacity="0"/></radialGradient>
      <filter id="soft-clouds" x="-10%" y="-30%" width="120%" height="160%"><feGaussianBlur stdDeviation="3.5"/></filter>
      <filter id="paper"><feTurbulence type="fractalNoise" baseFrequency=".7" numOctaves="3" stitchTiles="stitch"/><feColorMatrix type="saturate" values="0"/></filter>
      <linearGradient id="shade"><stop stop-color="#0d203c" stop-opacity=".94"/><stop offset=".24" stop-color="#132a49" stop-opacity=".84"/><stop offset=".4" stop-color="#142d4b" stop-opacity=".62"/><stop offset=".62" stop-color="#1b3148" stop-opacity=".04"/><stop offset="1" stop-color="#132d48" stop-opacity="0"/></linearGradient>
    </defs>
    ${rect(0, 0, 1460, 436, 'url(#sky)')}
    <ellipse cx="1040" cy="251" rx="483" ry="199" fill="url(#sun)"/>
    ${!cloudy ? (day || !night ? orb(1172, 132, 46, '#ffedb9', 0.95) : `${orb(1180, 121, 73, 'url(#light)', 0.44)}${orb(1180, 121, 28, '#fff2c9')}${times(87, () => orb(380 + jitter(1079), jitter(225), 0.4 + jitter(1), 'white', 0.7))}`) : ''}
    ${clouds()}
    <path d="M0 279Q320 224 461 251T760 226T954 236T1220 239T1460 196V342H0Z" fill="${roof}" opacity=".28"/>
    <path d="M0 277Q300 220 634 260T938 236T1265 240T1460 226V343H0Z" fill="${roof}" opacity=".45"/>
    ${skyline}
    ${rect(0, 308, 1460, 128, 'url(#sea)')}
    ${times(52, (i) => {
      const x = 420 + i * 21 + jitter(9),
        length = 12 + jitter(99)
      const color = rand() > 0.24 ? glint : '#9ad7f3'
      return (
        `<path d="M${x} 308h7l4 ${length}h-17Z" fill="${color}" opacity=".09"/>` +
        times(14, (j) =>
          rect(
            x - 3 - jitter(6),
            308 + (length * j) / 14,
            3 + jitter(16),
            0.5 + jitter(1.8),
            color,
            Math.max(0.06, 0.68 - j * 0.045),
          ),
        )
      )
    })}
    ${times(220, () => rect(440 + jitter(1020), 309 + jitter(127), 6 + jitter(52), 0.4 + jitter(1.7), rand() > 0.5 ? '#91b5ca' : dark, 0.12 + jitter(0.28)))}
    ${helsinki ? ship(1100, 356, 0.76) : ''}
    <path d="M1460 386Q1354 378 1297 391L1211 403L1130 431L988 436H1460Z" fill="${dark}"/>
    ${
      helsinki
        ? `<g fill="${dark}">${times(6, (i) => rect(1200 + i * 54, 380 - i * 4, 7, 34, dark))}
      <path d="M1202 383l272 -22" stroke="${dark}" stroke-width="5"/>
      ${times(5, (i) => `<path d="M${1204 + i * 54} ${387 - i * 4}q28 25 54 -4" fill="none" stroke="${dark}" stroke-width="2"/>`)}
      ${line(1424, 375, 1424, 270, dark, 5)}${orb(1424, 267, 32, 'url(#light)')}${rect(1418, 254, 12, 17, glint)}
      <path d="M1411 254l13 -12 13 12Z"/><path d="M1416 253l3 19h10l4 -19Z" fill="none" stroke="${dark}" stroke-width="2.5"/>
    </g>`
        : times(12, (i) => pine(1280 + i * 18, 420, 82 + jitter(176), dark))
    }
    ${
      wet
        ? times(snow ? 260 : 190, () => {
            const x = 430 + jitter(1060),
              y = jitter(401)
            return snow
              ? orb(x, y, 0.8 + jitter(1.6), 'white', 0.3 + jitter(0.47))
              : line(x, y, x - 5, y + 11, '#ccdef3', 0.9, 0.04 + jitter(0.14))
          })
        : ''
    }
    ${rect(0, 0, 1460, 436, 'url(#shade)')}
    <path d="M0 0H1460V436H0Z" opacity=".08" style="mix-blend-mode:soft-light" filter="url(#paper)"/>
  </svg>`
}
