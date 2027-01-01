import { Component, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowLeft, CloudOff, RefreshCw, Search, TriangleAlert } from 'lucide-react'
import { HELSINKI, type Bundle, type Lang, type Place } from '../core/types.ts'
import { keyFor, MIN, withinFinland } from '../core/time.ts'
import { makeReport } from '../core/forecast.ts'
import { collect } from '../data/load.ts'
import type { PreviousForecast } from '../core/changes.ts'
import { ledger, logAndVerify, prefs, remember, savedBundle, saveComparison } from '../data/store.ts'
import type { Ledger } from '../core/score.ts'
import { Header, Languages, LocationSearch, tabs, type Tab, titleFor, type Sheet } from './Shell.tsx'
import { DayPicker, ForecastStatus, Hero, Warnings, WarningsButton } from './Overview.tsx'
import { Hourly } from './Hourly.tsx'
import { Risks } from './Risks.tsx'
import { RoadWeather } from './RoadWeather.tsx'
import { Coast } from './Coast.tsx'
import { Atmosphere } from './Atmosphere.tsx'
import { StationOutlook } from './StationOutlook.tsx'
import { stationFor } from '../data/pointStations.ts'
import { History } from './History.tsx'
import { initialPlan } from '../core/outdoor.ts'
import { Daylight, Planner, ShortRain } from './Planning.tsx'
import { RadarMap } from './Map.tsx'
import { Compare } from './Compare.tsx'
import { Accuracy } from './Accuracy.tsx'
import { Footer, Explanation } from './Sources.tsx'
import { PrintReport } from './PrintReport.tsx'
import { Brand } from './icons.tsx'

function startPlace() {
  const place = prefs.get('location', HELSINKI)
  return withinFinland(place) ? place : HELSINKI
}
function startTab(): Tab {
  const tab = location.hash.slice(1) as Tab
  return tabs.includes(tab) ? tab : 'forecast'
}
function startSaved() {
  const favorites = prefs.get<Place[]>('favorites', [])
  return Array.isArray(favorites) ? favorites.filter(withinFinland) : []
}
function fallback(place: Place) {
  const b = window.__snapshot
  return b && keyFor(b.place) === keyFor(place) ? b : undefined
}
function useWeather(place: Place) {
  const [b, setBundle] = useState<Bundle | undefined>(() => fallback(place))
  const [now, setNow] = useState(Date.now)
  const [busy, setBusy] = useState(true),
    [offline, setOffline] = useState(false)
  const [copies, setCopies] = useState<PreviousForecast[]>([])
  const [book, setBook] = useState<Ledger>({}),
    [stored, setStored] = useState(true)
  const update = useRef<() => void>(() => {})
  useEffect(() => {
    let cache = fallback(place)
    let stop = false,
      running = false,
      lastAttempt = 0
    const request = new AbortController()
    async function reload() {
      if (stop || running) return
      running = true
      setBusy(true)
      const at = (lastAttempt = Date.now())
      try {
        const data = await collect(place, at, cache, undefined, request.signal)
        if (stop) return
        const ready = Date.now()
        const result = makeReport(data, ready)
        if (!result) {
          setOffline(true)
          return
        }
        const ok = Object.entries(data.feeds).some(
          ([k, v]) =>
            !['alerts', 'nowcast', 'ensemble', 'supplement', 'air', 'stationAir', 'lightning'].includes(k) &&
            !v.error,
        )
        setOffline(!navigator.onLine || !ok)
        if (cache && result.stale && data.at > cache.at && !ok) return
        cache = data
        setBundle(data)
        setNow(ready)
        const [saved, history] = await Promise.all([remember(data), saveComparison(result)])
        if (stop) return
        setCopies(history.list)
        const records = await logAndVerify(data, result, ready)
        if (!stop) {
          setBook(records.book)
          setStored(records.stored && saved && history.stored)
        }
      } catch {
        if (!stop) setOffline(true)
      } finally {
        if (!stop) {
          setBusy(false)
          running = false
          setNow(Date.now())
        }
      }
    }
    const start = async () => {
      const [old, checks] = await Promise.all([savedBundle(place), ledger(place)])
      if (stop) return
      if (old && old.at <= Date.now() + MIN && (!cache || old.at > cache.at) && makeReport(old)) {
        cache = old
        setBundle(cache)
      }
      setBook(checks)
      update.current = reload
      await reload()
    }
    void start()
    const wake = () => {
      if (document.hidden || stop) return
      const time = Date.now()
      setNow(time)
      if (time - lastAttempt >= 5 * MIN || time < lastAttempt) update.current()
    }
    const back = () => update.current()
    const lost = () => setOffline(true)
    const timer = setInterval(wake, 30000)
    document.addEventListener('visibilitychange', wake)
    window.addEventListener('online', back)
    window.addEventListener('offline', lost)
    return () => {
      stop = true
      request.abort()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', wake)
      window.removeEventListener('online', back)
      window.removeEventListener('offline', lost)
    }
  }, [place])
  const r = useMemo(() => (b ? makeReport(b, now) : undefined), [b, Math.floor(now / MIN)])
  return { r, b, now, busy, book, copies, offline, stored, refresh: () => update.current() }
}

type ReportPageProps = {
  place: Place
  tab: Tab
  lang: Lang
  sheet?: Sheet
  open: (s?: Sheet) => void
  saved: boolean
  toggle: () => void
  choose: (place: Place) => void
}
function ReportPage({ place, lang, tab, open, sheet, saved, toggle, choose }: ReportPageProps) {
  const fi = lang === 'fi'
  const { r, b, now, busy, book, copies, stored, offline, refresh } = useWeather(place)
  const [view, setView] = useState<string>()
  const [plan, updatePlan] = useState(initialPlan)
  const day = r?.days.find((d) => d.date === view) ?? r?.days[0]
  const props = r && { r, lang, open }
  const current = props && day && { ...props, day }
  const close = () => open()
  const msg = busy
    ? fi
      ? 'Päivitetään ennustetta…'
      : 'Refreshing forecast…'
    : r
      ? fi
        ? 'Ennuste ladattu'
        : 'Forecast loaded'
      : fi
        ? 'Ennustetta ei voitu hakea'
        : 'Forecast unavailable'
  return (
    <>
      <main
        className="page"
        id="main"
        tabIndex={-1}
        data-weather={busy ? 'loading' : r ? (r.stale ? 'stale' : 'ready') : 'failed'}
        data-sources={r?.sources.length}
        data-warnings={r?.warnings?.length ?? 'missing'}
        data-station={r?.station?.station.id}
        data-nowcast={r?.nowcast?.points.length ?? 0}
        data-checks={Object.keys(book).length}
        data-ensemble={r?.ensembleSize}
        data-degraded={
          b &&
          Object.entries(b.feeds)
            .filter(([, v]) => v.error || v.partial)
            .map(
              ([k, v]) =>
                k + '=' + (v.error?.match(/^HTTP [45]\d\d$/)?.[0] ?? (v.error ? 'unavailable' : 'partial')),
            )
            .join(',')
        }
      >
        <div role="status" className="sr">
          {msg}
        </div>
        {r && <ForecastStatus r={r} lang={lang} open={open} offline={offline} />}
        {tab !== 'forecast' && (
          <div className="subpage-head">
            <div>
              <a href="#forecast">
                <ArrowLeft size={15} />
                {place.name}
              </a>
              <h1>{titleFor(tab, lang)}</h1>
            </div>
            {props && tab === 'radar' && <WarningsButton {...props} />}
            {props && tab === 'compare' && (
              <button type="button" className="soft-btn" onClick={() => open('data')}>
                {fi ? 'Lähteiden tila' : 'Source status'}
              </button>
            )}
          </div>
        )}
        {tab === 'radar' ? (
          <>
            <RadarMap place={place} lang={lang} at={now} lightning={b?.lightning} />
            {props && (
              <div className="below-map">
                <ShortRain {...props} />
                {current && (
                  <Planner {...current} b={b} earlier={copies} plan={plan} updatePlan={updatePlan} />
                )}
              </div>
            )}
          </>
        ) : tab === 'accuracy' ? (
          <Accuracy
            place={place}
            lang={lang}
            book={book}
            stored={stored}
            canRecord={
              !!r?.station &&
              r.station.station.distance <= 10 &&
              !r.stale &&
              !!b?.members.met &&
              !!b?.members.fmi &&
              !b?.feeds.met?.error &&
              !b?.feeds.fmi?.error
            }
          />
        ) : r && b && props && current ? (
          tab === 'compare' ? (
            <Compare {...props} b={b} />
          ) : (
            <>
              <Hero {...props} b={b} saved={saved} toggle={toggle} busy={busy} refresh={refresh} />
              {!r.stale && stationFor(place) && <StationOutlook lang={lang} b={b} r={r} />}
              <div className="forecast-grid">
                <DayPicker {...current} choose={setView} />
                <RadarMap place={place} lang={lang} at={now} lightning={b?.lightning} mini />
                <div className="column charts">
                  <Hourly key={current.day.date} {...current} b={b} />
                  <Planner {...current} b={b} earlier={copies} plan={plan} updatePlan={updatePlan} />
                </div>
                <div className="column extras">
                  <ShortRain {...props} />
                  <Daylight {...current} />
                  <History {...props} b={b} choose={choose} />
                </div>
                {(b.air || b.stationAir) && (
                  <Atmosphere
                    key={'air-' + current.day.date}
                    {...current}
                    air={b.air ?? {}}
                    station={b.stationAir}
                  />
                )}
                {!r.stale && <RoadWeather place={place} lang={lang} at={now} />}
                {!r.stale && <Coast place={place} lang={lang} at={now} />}
              </div>
            </>
          )
        ) : (
          <section className="panel blank">
            {busy ? <Brand size={54} /> : <CloudOff size={42} />}
            <h1>{place.name}</h1>
            <p>
              {busy
                ? fi
                  ? 'Haetaan säähavaintoja ja ennusteita…'
                  : 'Checking observations and forecasts…'
                : fi
                  ? 'Ajantasaista ennustetta ei saatu. Tarkista verkkoyhteys tai kokeile toista paikkakuntaa.'
                  : 'No forecast is available. Check your connection or try another location.'}
            </p>
            <div className="group">
              {!busy && (
                <button type="button" className="soft-btn" onClick={refresh}>
                  <RefreshCw size={17} />
                  {fi ? 'Yritä uudelleen' : 'Retry'}
                </button>
              )}
              <button type="button" className="link" onClick={() => open('search')}>
                <Search size={16} />
                {fi ? 'Hae paikkakuntaa' : 'Change location'}
              </button>
            </div>
          </section>
        )}
      </main>
      {r && b && <PrintReport r={r} b={b} lang={lang} plan={plan} />}
      <Footer r={r} lang={lang} open={open} />
      {sheet === 'warnings' ? (
        <Warnings r={r} lang={lang} close={close} />
      ) : sheet === 'risk' && day && b && r ? (
        <Risks day={day} b={b} r={r} lang={lang} close={close} />
      ) : sheet && b && r ? (
        <Explanation sheet={sheet} r={r} lang={lang} b={b} close={close} />
      ) : null}
    </>
  )
}
function App() {
  const [place, setPlace] = useState(startPlace)
  const [lang, setLang] = useState<Lang>(() => (prefs.get<string>('language', 'en') === 'fi' ? 'fi' : 'en'))
  const [saved, setSaved] = useState<Place[]>(startSaved)
  const [tab, setTab] = useState<Tab>(startTab),
    [sheet, open] = useState<Sheet>()
  const chosen = keyFor(place),
    pinned = saved.some((x) => keyFor(x) === chosen)
  const toggle = () => {
    const list = pinned ? saved.filter((x) => keyFor(x) !== chosen) : [place, ...saved]
    setSaved(list)
    prefs.set('favorites', list)
  }
  // Bind navigation before the first paint. WebKit can deliver a fragment
  // change as soon as the first report appears, while feeds still refresh.
  useLayoutEffect(() => {
    const go = () => {
      if (location.hash === '#main') return
      open(undefined)
      setTab(startTab())
      window.scrollTo({ top: 0, behavior: 'instant' })
      requestAnimationFrame(() => document.querySelector<HTMLElement>('main')?.focus({ preventScroll: true }))
    }
    window.addEventListener('hashchange', go)
    if (startTab() !== tab) go()
    return () => window.removeEventListener('hashchange', go)
  }, [])
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (sheet || event.defaultPrevented || event.isComposing) return
      if (
        (event.key === '/' && !event.metaKey && !event.ctrlKey) ||
        ((event.ctrlKey || event.metaKey) && event.key === 'k')
      ) {
        event.preventDefault()
        open('search')
      }
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [sheet])
  useEffect(() => {
    document.documentElement.lang = lang
    document.title = place.name + ' · ' + titleFor(tab, lang) + ' – Luoto'
  }, [place.name, tab, lang])
  const choose = (p: Place) => {
    open(undefined)
    if (keyFor(p) !== chosen) setPlace(p)
    prefs.set('location', p)
    window.scrollTo({ top: 0, behavior: 'instant' })
  }
  const chooseLanguage = (l: Lang) => {
    setLang(l)
    prefs.set('language', l)
    open(undefined)
  }
  const close = () => open(undefined)
  return (
    <>
      <Header tab={tab} lang={lang} open={open} />
      <ReportPage
        key={chosen}
        tab={tab}
        lang={lang}
        place={place}
        sheet={sheet}
        open={open}
        saved={pinned}
        choose={choose}
        toggle={toggle}
      />
      {sheet === 'search' && (
        <LocationSearch lang={lang} current={place} saved={saved} close={close} choose={choose} />
      )}
      {sheet === 'language' && <Languages lang={lang} close={close} choose={chooseLanguage} />}
    </>
  )
}
class Boundary extends Component<{ children: ReactNode }, { error: boolean }> {
  state = { error: false }
  static getDerivedStateFromError() {
    return { error: true }
  }
  render() {
    const fi = prefs.get<string>('language', 'en') === 'fi'
    return this.state.error ? (
      <main className="page">
        <section className="panel blank" role="alert">
          <TriangleAlert size={34} />
          <h1>{fi ? 'Säätietoja ei voitu näyttää' : 'Unable to display weather'}</h1>
          <button
            type="button"
            className="soft-btn"
            onClick={() => {
              location.hash = 'forecast'
              location.reload()
            }}
          >
            {fi ? 'Lataa uudelleen' : 'Reload forecast'}
          </button>
        </section>
      </main>
    ) : (
      this.props.children
    )
  }
}
createRoot(document.getElementById('app')!).render(
  <Boundary>
    <App />
  </Boundary>,
)
