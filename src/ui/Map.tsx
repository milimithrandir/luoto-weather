import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import {
  LocateFixed,
  Minus,
  Plus,
  RotateCw,
  Maximize2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  CloudOff,
  Zap,
} from 'lucide-react'
import { recentFlashes } from '../data/parsers.ts'
import type { Lightning, Place, Lang } from '../core/types.ts'
import { clock, MIN, dayMonth } from '../core/time.ts'
import { clamp, isNum } from '../core/math.ts'
import { num } from './format.ts'
import {
  listScans,
  localRate,
  mapPoint,
  radarPixels,
  readScan,
  scaleColors,
  screenPoint,
  shiftView,
  TILE,
  tileXY,
  type Scan,
  type ScanData,
  type Viewport,
} from '../data/radar.ts'

let tileBase: Promise<string> | undefined
const pbfCache = new Map<string, Promise<VectorTile>>()
const getBase = () => {
  if (!tileBase)
    tileBase = fetch('https://tiles.openfreemap.org/planet', {
      signal: AbortSignal.timeout(6000),
      credentials: 'omit',
    })
      .then(async (r) => {
        const template = (await r.json()).tiles?.[0]
        if (typeof template !== 'string' || !template.startsWith('https://tiles.openfreemap.org/planet/'))
          throw Error('Missing map')
        return template
      })
      .catch((e) => {
        tileBase = undefined
        throw e
      })
  return tileBase
}
async function tile(z: number, x: number, y: number) {
  const href = (await getBase()).replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y))
  if (pbfCache.has(href)) return pbfCache.get(href)!
  const request = fetch(href, { credentials: 'omit', signal: AbortSignal.timeout(9000) }).then(async (r) => {
    if (!r.ok) throw Error('Map unavailable')
    return new VectorTile(new PbfReader(await r.arrayBuffer()))
  })
  pbfCache.set(href, request)
  if (pbfCache.size > 44) pbfCache.delete(pbfCache.keys().next().value!)
  try {
    return await request
  } catch (e) {
    pbfCache.delete(href)
    throw e
  }
}
type Label = { x: number; y: number; name: string; rank: number; city: boolean }
const canvas = (width: number, height: number, ratio = 1) => {
  const element = document.createElement('canvas')
  element.width = width * ratio
  element.height = height * ratio
  const context = element.getContext('2d')!
  context.scale(ratio, ratio)
  return context
}
function drawTile(ctx: CanvasRenderingContext2D, t: VectorTile, x: number, y: number, labels: Label[]) {
  ctx.save()
  ctx.translate(x, y)
  ctx.beginPath()
  ctx.rect(-0.4, -0.4, TILE + 0.8, TILE + 0.8)
  ctx.clip()
  for (const name of ['landcover', 'landuse', 'water', 'transportation', 'boundary', 'place']) {
    const layer = t.layers[name]
    if (!layer) continue
    for (let i = 0; i < layer.length; i++) {
      const f = layer.feature(i),
        p = f.properties
      const scale = TILE / f.extent
      let fill = '',
        stroke = '',
        width = 1
      if (name === 'place') {
        if (!['city', 'town', 'village', 'suburb'].includes(String(p.class))) continue
        const title = String(p['name:fi'] || p.name || '').split(/[;/]/)[0]
        if (!title || title.length > 24) continue
        const xy = f.loadGeometry()[0]?.[0]
        if (xy)
          labels.push({
            x: x + xy.x * scale,
            y: y + xy.y * scale,
            name: title,
            rank: Number(p.rank) || 20,
            city: p.class === 'city',
          })
        continue
      }
      if (name === 'landcover') {
        if (p.class === 'wood') fill = '#cedecc'
        else if (p.class === 'grass') fill = '#dde9d6'
        else if (p.class === 'farmland') fill = '#e9eadb'
        else continue
      } else if (name === 'landuse') {
        if (p.class !== 'residential') continue
        fill = '#e8e4de'
      } else if (name === 'water') {
        fill = '#c0d3de'
      } else if (name === 'boundary') {
        if (+p.admin_level > 4 || p.maritime === 1) continue
        stroke = '#91a5a9'
        width = 0.7
      } else if (name === 'transportation') {
        if (!['motorway', 'primary', 'trunk', 'secondary', 'tertiary'].includes(String(p.class))) continue
        stroke = p.class === 'motorway' ? '#ffebc4' : '#fff'
        width = ['primary', 'motorway', 'trunk'].includes(String(p.class)) ? 1.65 : 0.85
      }
      ctx.beginPath()
      for (const path of f.loadGeometry()) {
        for (let j = 0; j < path.length; j++) {
          const xy = path[j]
          if (!j) ctx.moveTo(xy.x * scale, xy.y * scale)
          else ctx.lineTo(xy.x * scale, xy.y * scale)
        }
        if (fill) ctx.closePath()
      }
      if (fill) {
        ctx.fillStyle = fill
        ctx.fill('evenodd')
      }
      if (stroke) {
        ctx.lineWidth = width
        ctx.strokeStyle = stroke
        ctx.stroke()
      }
    }
  }
  ctx.restore()
}
async function makeMap(v: Viewport, p: Place, mini: boolean, stop: () => boolean) {
  const [tx, ty] = tileXY(v.lon, v.lat, v.z)
  const { width: w, height: h } = v,
    ratio = Math.min(2, window.devicePixelRatio || 1)
  const bg = canvas(w, h, ratio),
    fg = canvas(w, h, ratio)
  bg.fillStyle = '#e2ebdd'
  bg.fillRect(0, 0, w, h)
  const labels: Label[] = [],
    jobs: { x: number; y: number }[] = []
  for (let x = Math.floor(tx - w / (2 * TILE)); x <= Math.floor(tx + w / (2 * TILE)); x++)
    for (let y = Math.floor(ty - h / (2 * TILE)); y <= Math.floor(ty + h / (2 * TILE)); y++)
      jobs.push({ x, y })
  async function worker() {
    while (jobs.length && !stop()) {
      const { x, y } = jobs.shift()!
      const t = await tile(v.z, x, y)
      if (!stop()) drawTile(bg, t, (x - tx) * TILE + w / 2, (y - ty) * TILE + h / 2, labels)
    }
  }
  await Promise.all([worker(), worker(), worker()])
  if (stop()) return
  const [x0, y0] = screenPoint(v, p.lat, p.lon)
  const drawn = new Set<string>()
  const occupied: number[][] = []
  fg.textAlign = 'center'
  fg.textBaseline = 'middle'
  fg.lineJoin = 'round'
  for (const l of [
    { name: p.name, rank: -2, city: true, x: x0, y: y0 },
    ...labels.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name)),
  ]) {
    const selected = l.rank === -2
    const { x, y } = l,
      yy = y + (selected ? 19 : 11)
    if (drawn.has(l.name) || x < -20 || y < -20 || x > w + 20 || y > h + 20) continue
    if (!selected && (y < 10 || y > h - 32 || Math.hypot(x0 - x, y0 - y) < 45)) continue
    fg.font = `${selected ? 800 : 650} ${(selected ? 14 : l.city ? 12 : 11) + (mini ? 0 : 1)}px "DM Sans",system-ui`
    const tw = fg.measureText(l.name).width / 2
    if (
      !selected &&
      (x < tw + 5 ||
        x + tw > w - 5 ||
        occupied.some(([a, b, r]) => Math.abs(x - a) < tw + r + 14 && Math.abs(yy - b) < 34))
    )
      continue
    drawn.add(l.name)
    occupied.push([x, yy, tw])
    fg.strokeStyle = 'rgba(255,255,255,.92)'
    fg.lineWidth = 3.25
    fg.strokeText(l.name, x, yy)
    fg.fillStyle = selected ? '#172d44' : '#3e5962'
    fg.fillText(l.name, x, yy)
    fg.beginPath()
    fg.arc(x, y, selected ? 6.6 : 2.1, 0, Math.PI * 2)
    fg.fillStyle = selected ? '#0970e2' : '#697f81'
    fg.fill()
    fg.lineWidth = selected ? 2.8 : 1
    fg.strokeStyle = 'white'
    fg.stroke()
    if (selected) {
      fg.beginPath()
      fg.arc(x, y, 12, 0, Math.PI * 2)
      fg.strokeStyle = '#2466cd70'
      fg.lineWidth = 1.5
      fg.stroke()
    }
  }
  return { bg: bg.canvas, fg: fg.canvas }
}
type Props = {
  place: Place
  lang: Lang
  mini?: boolean
  open?: () => void
  at: number
  lightning?: Lightning
}
export function RadarMap({ place, lang, mini = false, open, at, lightning }: Props) {
  const fi = lang === 'fi'
  const wrap = useRef<HTMLDivElement>(null),
    target = useRef<HTMLCanvasElement>(null)
  const timer = useRef(0)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [center, setCenter] = useState({ lat: place.lat, lon: place.lon, z: mini ? 7 : 8 })
  const [map, setMap] = useState<{ bg: HTMLCanvasElement; fg: HTMLCanvasElement }>()
  const [mapError, setMapError] = useState(false),
    [scanError, setScanError] = useState(false)
  const [scans, setScans] = useState<Scan[]>([]),
    [frame, setFrame] = useState<ScanData>()
  const [index, setIndex] = useState(-1),
    [play, setPlay] = useState(false),
    [retry, setRetry] = useState(0)
  const [loading, setLoading] = useState(true)
  const [probe, setProbe] = useState<{ lat: number; lon: number }>()
  const dragging = useRef<{ x: number; y: number } | undefined>(undefined)
  const v = { ...center, ...size }
  const tick = Math.floor(at / (5 * MIN))
  const active = index < 0 ? scans.length - 1 : Math.min(index, scans.length - 1)
  const flashEnd =
    frame && lightning && frame.time - lightning.through <= 5 * MIN
      ? Math.min(frame.time, lightning.through)
      : undefined
  const flashes = useMemo(
    () => (flashEnd ? recentFlashes(lightning, at, flashEnd) : undefined),
    [lightning, at, flashEnd],
  )
  const rate = frame && localRate(frame, place.lat, place.lon)
  const selectedRate = probe && frame ? localRate(frame, probe.lat, probe.lon) : undefined
  const [px, py] = probe ? screenPoint(v, probe.lat, probe.lon) : [-1, -1]
  const inView = px >= 0 && py >= 0 && px < v.width && py < v.height
  const rateText = (value: number | undefined) =>
    isNum(value)
      ? (value > 0 && value < 0.01 ? '<' + num(0.01, lang, 2) : num(value, lang, value === 0 ? 0 : 2)) +
        ' mm/h'
      : fi
        ? 'Ei kattavuutta'
        : 'No coverage'
  useEffect(() => {
    const observer = new ResizeObserver(([e]) =>
      setSize({ width: Math.round(e.contentRect.width), height: Math.round(e.contentRect.height) }),
    )
    observer.observe(wrap.current!)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    let stop = false
    setMap(undefined)
    setMapError(false)
    if (size.width && size.height)
      makeMap(v, place, mini, () => stop)
        .then((x) => {
          if (!stop) setMap(x)
        })
        .catch(() => {
          if (!stop) setMapError(true)
        })
    return () => {
      stop = true
    }
  }, [center, size, retry, place, mini])
  useEffect(() => {
    let stop = false
    listScans(Date.now())
      .then((list) => {
        if (!stop) {
          setScans(list)
          setIndex(-1)
          setScanError(false)
        }
      })
      .catch(() => {
        if (!stop) {
          setScanError(true)
          setScans([])
          setFrame(undefined)
          setPlay(false)
          setLoading(false)
        }
      })
    return () => {
      stop = true
    }
  }, [tick, retry])
  useEffect(() => {
    if (active < 0 || !scans.length) return
    let stop = false
    setLoading(true)
    readScan(scans[active])
      .then((next) => {
        if (!stop) {
          setFrame(next)
          setScanError(false)
          setLoading(false)
        }
      })
      .catch(() => {
        if (!stop) {
          setFrame(undefined)
          setScanError(true)
          setPlay(false)
          setLoading(false)
        }
      })
    return () => {
      stop = true
    }
  }, [scans, active, retry])
  useEffect(() => {
    if (!play || !frame || loading || scans.length < 2 || frame.key !== scans[active]?.key) return
    timer.current = window.setTimeout(
      () => setIndex((active + 1) % scans.length),
      active === scans.length - 1 ? 1200 : 520,
    )
    return () => clearTimeout(timer.current)
  }, [play, loading, active, frame, scans])
  useEffect(() => {
    const canvas = target.current
    if (!canvas || !map) return
    canvas.width = map.bg.width
    canvas.height = map.bg.height
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(map.bg, 0, 0)
    if (frame) {
      const texture = document.createElement('canvas')
      texture.width = size.width
      texture.height = size.height
      texture
        .getContext('2d')!
        .putImageData(new ImageData(radarPixels(v, frame), size.width, size.height), 0, 0)
      ctx.drawImage(texture, 0, 0, canvas.width, canvas.height)
    }
    if (flashes?.length) {
      ctx.save()
      ctx.scale(canvas.width / size.width, canvas.height / size.height)
      ctx.fillStyle = '#ffcf35'
      ctx.strokeStyle = '#58371b'
      ctx.lineWidth = 1.3
      ctx.lineJoin = 'round'
      const mark = new Path2D('M1 -6 L-4 1 L-1 1 L-2 6 L4 -1 L1 -1 Z')
      for (const point of flashes) {
        const [x, y] = screenPoint(v, point.lat, point.lon)
        if (x < 0 || y < 0 || x > size.width || y > size.height) continue
        ctx.save()
        ctx.translate(x, y)
        ctx.fill(mark)
        ctx.stroke(mark)
        ctx.restore()
      }
      ctx.restore()
    }
    ctx.drawImage(map.fg, 0, 0)
  }, [map, frame, size, center, flashes])
  const shift = (dx: number, dy: number) => {
    const v2 = shiftView(v, dx, dy)
    setCenter({ lat: v2.lat, lon: v2.lon, z: v2.z })
    setProbe(undefined)
  }
  const pointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    if (mini || !e.isPrimary || e.button !== 0) return
    e.currentTarget.setPointerCapture(e.pointerId)
    dragging.current = { x: e.clientX, y: e.clientY }
  }
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    const d = dragging.current
    if (!d || !e.isPrimary) return
    e.currentTarget.style.transform = `translate(${e.clientX - d.x}px,${e.clientY - d.y}px)`
  }
  const stopDrag = (e: PointerEvent<HTMLCanvasElement>) => {
    const d = dragging.current
    if (!d || !e.isPrimary) return
    e.currentTarget.style.transform = ''
    dragging.current = undefined
    if (e.type !== 'pointerup') return
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) shift(d.x - e.clientX, d.y - e.clientY)
    else {
      const box = e.currentTarget.getBoundingClientRect()
      setProbe(mapPoint(v, e.clientX - box.left, e.clientY - box.top))
    }
  }
  const failed = mapError || scanError
  return (
    <section
      className={'map-panel panel ' + (mini ? 'mini-map' : 'big-map')}
      aria-label={fi ? 'Sadetutka' : 'Precipitation radar'}
    >
      <div className="map-header">
        <div className="group">
          <h2>{fi ? 'Sadetutka' : 'Rain radar'}</h2>
          {frame && !failed && (
            <span className="stamp">
              <span className="dot" /> {clock(frame.time)}
            </span>
          )}
        </div>
        {mini ? (
          <button
            type="button"
            className="square"
            onClick={open}
            aria-label={fi ? 'Suurenna tutka' : 'Expand radar'}
          >
            <Maximize2 size={17} />
          </button>
        ) : (
          <div className="readout">
            {frame && !failed ? (
              <>
                {dayMonth(frame.time, lang)} · {rateText(rate)} · {place.name}
              </>
            ) : null}
          </div>
        )}
      </div>
      <div className="map" ref={wrap}>
        <canvas
          ref={target}
          style={{ opacity: map ? 1 : 0 }}
          aria-label={
            mini
              ? fi
                ? 'FMI:n sadetutka'
                : 'FMI precipitation radar'
              : fi
                ? 'Ilmatieteen laitoksen sadetutka. Liiku nuolilla ja lue keskikohdan arvo välilyönnillä.'
                : 'FMI precipitation radar. Use arrow keys to pan, then Space to inspect the centre.'
          }
          onPointerDown={pointerDown}
          onPointerMove={move}
          onPointerUp={stopDrag}
          onPointerCancel={stopDrag}
          tabIndex={mini ? undefined : 0}
          onKeyDown={(e) => {
            if (mini) return
            const arrows: Record<string, [number, number]> = {
              ArrowRight: [90, 0],
              ArrowLeft: [-90, 0],
              ArrowUp: [0, -90],
              ArrowDown: [0, 90],
            }
            if (arrows[e.key]) {
              e.preventDefault()
              shift(...arrows[e.key])
            }
            if (e.key === ' ' || e.key === 'Enter') {
              e.preventDefault()
              setProbe({ lat: v.lat, lon: v.lon })
            }
            if (e.key === 'Escape') setProbe(undefined)
          }}
        />
        {probe && inView && map && frame && !failed && (
          <>
            <div className="probe-mark" aria-hidden="true" style={{ left: px, top: py }} />
            <button
              type="button"
              className="probe"
              onClick={() => setProbe(undefined)}
              title={fi ? 'Sulje mittaus' : 'Dismiss reading'}
              style={{ left: clamp(px, 65, v.width - 65), top: py > 72 ? py - 61 : py + 14 }}
            >
              <span aria-live="polite">{rateText(selectedRate)}</span>
              <small>
                {num(probe.lat, lang, 2)}° N · {num(probe.lon, lang, 2)}° E
              </small>
            </button>
          </>
        )}
        {mini && (
          <button
            type="button"
            className="map-open"
            aria-label={fi ? 'Avaa tutkakartta' : 'Open radar map'}
            onClick={open}
          />
        )}
        {(!map || !frame || failed) && (
          <div className="map-notice" role="status">
            {failed ? (
              <>
                <CloudOff size={20} />
                {mapError
                  ? fi
                    ? 'Kartta ei latautunut'
                    : 'Map unavailable'
                  : fi
                    ? 'Tuore tutkakuva puuttuu'
                    : 'No recent radar image'}
                <button type="button" onClick={() => setRetry(retry + 1)}>
                  <RotateCw size={15} />
                  {fi ? 'Yritä uudelleen' : 'Retry'}
                </button>
              </>
            ) : fi ? (
              'Ladataan tutkaa…'
            ) : (
              'Loading radar…'
            )}
          </div>
        )}
        {!mini && (
          <div className="zoom">
            <button
              type="button"
              aria-label={fi ? 'Lähennä' : 'Zoom in'}
              disabled={center.z >= 10}
              onClick={() => setCenter({ ...center, z: center.z + 1 })}
            >
              <Plus size={19} />
            </button>
            <button
              type="button"
              aria-label={fi ? 'Loitonna' : 'Zoom out'}
              disabled={center.z <= 5}
              onClick={() => setCenter({ ...center, z: center.z - 1 })}
            >
              <Minus size={19} />
            </button>
            <button
              type="button"
              aria-label={fi ? 'Keskitä' : 'Recenter'}
              onClick={() => {
                setProbe(undefined)
                setCenter({ lat: place.lat, lon: place.lon, z: 8 })
              }}
            >
              <LocateFixed size={18} />
            </button>
          </div>
        )}
        <div className="attribution">
          <a target="_blank" rel="noreferrer" href="https://en.ilmatieteenlaitos.fi/radar-data-on-aws-s3">
            FMI
          </a>{' '}
          ·{' '}
          <a target="_blank" rel="noreferrer" href="https://openfreemap.org">
            OpenFreeMap
          </a>{' '}
          ©{' '}
          <a target="_blank" rel="noreferrer" href="https://openmaptiles.org/">
            OpenMapTiles
          </a>{' '}
          ©{' '}
          <a target="_blank" rel="noreferrer" href="https://www.openstreetmap.org/copyright">
            OSM
          </a>
        </div>
      </div>
      {!mini && (
        <div className="scrubber">
          <button
            type="button"
            className="circle"
            aria-label={play ? (fi ? 'Pysäytä' : 'Pause radar') : fi ? 'Toista' : 'Play radar'}
            disabled={scans.length < 2 || mapError}
            onClick={() => setPlay(!play)}
          >
            {play ? <Pause size={18} /> : <Play size={18} fill="currentColor" />}
          </button>
          <button
            type="button"
            className="square"
            aria-label={fi ? 'Edellinen' : 'Previous scan'}
            disabled={active <= 0}
            onClick={() => {
              setPlay(false)
              setIndex(active - 1)
            }}
          >
            <SkipBack size={16} />
          </button>
          <input
            type="range"
            min={0}
            step={1}
            max={Math.max(1, scans.length - 1)}
            value={Math.max(0, active)}
            aria-label={fi ? 'Tutka-aika' : 'Radar time'}
            aria-valuetext={scans[active] ? clock(scans[active].time) : '–'}
            disabled={scans.length < 2}
            onChange={(e) => {
              setPlay(false)
              setIndex(Number(e.target.value))
            }}
          />
          <button
            type="button"
            className="square"
            aria-label={fi ? 'Seuraava' : 'Next scan'}
            disabled={active >= scans.length - 1}
            onClick={() => {
              setPlay(false)
              setIndex(active + 1)
            }}
          >
            <SkipForward size={16} />
          </button>
          <button
            type="button"
            className="soft-btn"
            onClick={() => {
              setPlay(false)
              setIndex(-1)
              setRetry(retry + 1)
            }}
          >
            {fi ? 'Uusin' : 'Latest'}
          </button>
        </div>
      )}
      <div className="map-key">
        <span>{fi ? 'Heikko' : 'Light'}</span>
        <div className="ramp">
          {scaleColors.map((c, i) => (
            <i key={i} style={{ background: c }} />
          ))}
        </div>
        <span>{fi ? 'Voimakas' : 'Heavy'}</span>
        {!mini && <small>0.01 · 0.1 · 0.25 · 0.5 · 1 · 2.5 · 5+ mm/h</small>}
      </div>
      {(!mini || !!flashes?.length) && (
        <div className="flash-count">
          <Zap size={15} fill={flashes?.length ? '#ffcf35' : 'none'} />
          <span>
            {flashes && flashEnd
              ? fi
                ? `FMI · ${flashes.length} salamahavaintoa 60 km:n säteellä · ${clock(flashEnd - 15 * MIN)}–${clock(flashEnd)}`
                : `FMI · ${flashes.length} ${flashes.length === 1 ? 'flash' : 'flashes'} detected within 60 km · ${clock(flashEnd - 15 * MIN)}–${clock(flashEnd)}`
              : fi
                ? 'Salamahavaintoja ei saatu tälle ajalle.'
                : 'Lightning observations unavailable for this period.'}
          </span>
        </div>
      )}
      {!mini && (
        <p className="hint radar-hint">
          {fi
            ? 'Napauta karttaa nähdäksesi sateen voimakkuuden. Viivoitus osoittaa katvealueet. Ajat ovat havaintoaikoja Suomen ajassa. Salamat paikannetaan valitun paikan ympäriltä. Kaikkia salamoita ei havaita.'
            : 'Select a point to check its precipitation rate. Hatching marks areas without coverage. The timeline uses Finnish local time. Flash counts are centred on the selected place. The network can miss flashes.'}
        </p>
      )}
    </section>
  )
}
