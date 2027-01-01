import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Globe2,
  MapPin,
  Search,
  Star,
  X,
} from 'lucide-react'
import { cities, type Lang, type Place } from '../core/types.ts'
import { distance, keyFor } from '../core/time.ts'
import { pointStations } from '../data/pointStations.ts'
import { findPlaces } from '../data/load.ts'
import { Brand } from './icons.tsx'

export const tabs = ['forecast', 'radar', 'compare', 'accuracy'] as const
export type Tab = (typeof tabs)[number]
const titles = {
  en: ['Forecast', 'Radar', 'Compare', 'Accuracy'],
  fi: ['Ennuste', 'Tutka', 'Vertailu', 'Tarkkuus'],
}
export const titleFor = (t: Tab, l: Lang) => titles[l][tabs.indexOf(t)]
export type Sheet = 'search' | 'language' | 'warnings' | 'data' | 'rain' | 'band' | 'measurement' | 'risk'
export const warningLink = (l: Lang) =>
  l === 'fi' ? 'https://www.ilmatieteenlaitos.fi/varoitukset' : 'https://en.ilmatieteenlaitos.fi/warnings'

export function External({
  href,
  children,
  className = '',
}: {
  href: string
  children: ReactNode
  className?: string
}) {
  return (
    <a className={'external ' + className} href={href} target="_blank" rel="noreferrer">
      {children}
      <ArrowUpRight aria-hidden="true" size={14} />
    </a>
  )
}
export function Explain({ label, open }: { label: string; open: () => void }) {
  return (
    <button type="button" className="explain" aria-label={label} title={label} onClick={open}>
      <CircleHelp size={16} />
    </button>
  )
}
export function Header({ lang, tab, open }: { lang: Lang; tab: Tab; open: (s: Sheet) => void }) {
  const fi = lang === 'fi'
  return (
    <header>
      <a className="skip" href="#main">
        {fi ? 'Siirry sisältöön' : 'Skip to content'}
      </a>
      <div className="page bar">
        <a className="brand" translate="no" href="#forecast">
          <Brand />
          Luoto
        </a>
        <nav aria-label={fi ? 'Päävalikko' : 'Main'}>
          {tabs.map((key, i) => (
            <a key={key} href={'#' + key} aria-current={tab === key ? 'page' : undefined}>
              {titles[lang][i]}
            </a>
          ))}
        </nav>
        <div className="tools">
          <button
            type="button"
            aria-haspopup="dialog"
            className="search-trigger"
            onClick={() => open('search')}
            aria-keyshortcuts="/ Meta+K Control+K"
            aria-label={fi ? 'Hae paikkakuntaa… /' : 'Search Finland… /'}
          >
            <Search size={18} />
            <span>{fi ? 'Hae paikkakuntaa…' : 'Search Finland…'}</span>
            <kbd>/</kbd>
          </button>
          <button
            type="button"
            aria-haspopup="dialog"
            className="locale"
            aria-label={fi ? 'FI · Kieli, suomi' : 'EN · Language, English'}
            onClick={() => open('language')}
          >
            <Globe2 size={17} />
            {lang.toUpperCase()}
            <ChevronDown size={14} />
          </button>
        </div>
      </div>
    </header>
  )
}
export function Modal({
  title,
  lang,
  close,
  children,
  variant = '',
}: {
  title: string
  lang: Lang
  close: () => void
  children: ReactNode
  variant?: string
}) {
  const ref = useRef<HTMLDialogElement>(null),
    id = useId()
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    dialog.querySelector<HTMLInputElement>('input')?.focus()
    const old = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      dialog.close()
      document.body.style.overflow = old
    }
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      className={'modal ' + variant}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="modal-in">
        <div className="modal-top">
          <h2 id={id}>{title}</h2>
          <button
            type="button"
            className="square"
            onClick={close}
            aria-label={lang === 'fi' ? 'Sulje' : 'Close'}
          >
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}
export function Languages({
  lang,
  choose,
  close,
}: {
  lang: Lang
  choose: (l: Lang) => void
  close: () => void
}) {
  return (
    <Modal title={lang === 'fi' ? 'Kieli' : 'Language'} lang={lang} close={close} variant="language-picker">
      {(['en', 'fi'] as const).map((l) => (
        <button
          type="button"
          key={l}
          className="list-item"
          aria-pressed={lang === l}
          lang={l}
          onClick={() => choose(l)}
        >
          {l === 'fi' ? 'Suomi' : 'English'}
          {l === lang && <Check size={19} />}
        </button>
      ))}
    </Modal>
  )
}
export const normalized = (s: string) =>
  s
    .toLowerCase()
    .trim()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
export function LocationSearch({
  lang,
  current,
  saved,
  choose,
  close,
}: {
  lang: Lang
  current: Place
  saved: Place[]
  choose: (p: Place) => void
  close: () => void
}) {
  const [query, setQuery] = useState(''),
    [remote, setRemote] = useState<Place[]>([])
  const [loading, setLoading] = useState(false),
    [error, setError] = useState(false),
    [index, setIndex] = useState(0)
  const list = useId(),
    local = normalized(query),
    fi = lang === 'fi'
  useEffect(() => {
    setRemote([])
    setError(false)
    setIndex(0)
    if (local.length < 2) {
      setLoading(false)
      return
    }
    const request = new AbortController()
    setLoading(true)
    const timer = setTimeout(async () => {
      try {
        const items = await findPlaces(
          query,
          lang,
          AbortSignal.any([request.signal, AbortSignal.timeout(6000)]),
        )
        if (!request.signal.aborted) setRemote(items)
      } catch {
        if (!request.signal.aborted) setError(true)
      } finally {
        if (!request.signal.aborted) setLoading(false)
      }
    }, 230)
    return () => {
      request.abort()
      clearTimeout(timer)
    }
  }, [query, lang])
  const suggestions = useMemo(() => {
    const choices: Place[] = []
    const matches = cities.filter((c) => normalized(c.name).includes(local))
    if (local) {
      for (const { place, id, key } of pointStations) {
        const words = normalized(
          [place.name, 'FMI', id, 'station', 'asema', key === 'rovaniemi' ? 'railway' : ''].join(' '),
        )
        if (words.includes(local)) matches.push(place)
      }
    }
    const localFirst = matches.sort(
      (a, b) => normalized(a.name).indexOf(local) - normalized(b.name).indexOf(local),
    )
    for (const c of [...saved.filter((c) => normalized(c.name).includes(local)), ...localFirst, ...remote]) {
      if (!choices.some((d) => keyFor(d) === keyFor(c) || (d.name === c.name && distance(c, d) < 2)))
        choices.push(c)
    }
    if (local)
      choices.sort((a, b) => Number(normalized(b.name) === local) - Number(normalized(a.name) === local))
    return choices.slice(0, local ? 12 : Math.max(saved.length, 8))
  }, [local, saved, remote])
  useEffect(() => {
    document.getElementById(list + '-' + index)?.scrollIntoView({ block: 'nearest' })
  }, [index, list])
  const status = loading
    ? fi
      ? 'Haetaan…'
      : 'Searching…'
    : error
      ? fi
        ? 'Verkkohaku epäonnistui. Näytetään tallennetut paikat ja suurimmat kaupungit.'
        : 'Online search failed. Try a saved place or a major city.'
      : !suggestions.length
        ? local.length < 2
          ? fi
            ? 'Kirjoita vähintään kaksi merkkiä.'
            : 'Type at least two characters.'
          : fi
            ? 'Paikkaa ei löytynyt. Kokeile kunnan nimeä.'
            : 'No match. Try a town or another spelling.'
        : local
          ? fi
            ? 'Hakutulokset'
            : 'Search results'
          : saved.length
            ? fi
              ? 'Suosikit ja kaupungit'
              : 'Favourites & cities'
            : fi
              ? 'Suomen paikkakunnat'
              : 'Places in Finland'
  return (
    <Modal
      title={fi ? 'Valitse paikkakunta' : 'Choose a location'}
      lang={lang}
      close={close}
      variant="location-picker"
    >
      <div className="location-input">
        <Search size={19} />
        <input
          type="search"
          name="location"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(e) => setQuery(e.currentTarget.value)}
          placeholder={fi ? 'Esim. Helsinki, Inari…' : 'Try Helsinki, Inari…'}
          aria-label={fi ? 'Hae Suomesta' : 'Search Finland'}
          role="combobox"
          aria-expanded="true"
          aria-controls={list}
          aria-autocomplete="list"
          aria-activedescendant={suggestions[index] ? list + '-' + index : undefined}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || !suggestions.length) return
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              setIndex((index + (e.key === 'ArrowDown' ? 1 : -1) + suggestions.length) % suggestions.length)
            }
            if (e.key === 'Enter' && suggestions[index]) {
              e.preventDefault()
              choose(suggestions[index])
            }
          }}
        />
      </div>
      <p role="status" className="result-label">
        {status}
      </p>
      <div className="places" id={list} role="listbox" aria-label={fi ? 'Paikkakunnat' : 'Locations'}>
        {suggestions.map((p, i) => {
          const id = keyFor(p),
            isSaved = saved.some((x) => keyFor(x) === id)
          return (
            <button
              type="button"
              key={id}
              role="option"
              tabIndex={-1}
              aria-selected={i === index}
              id={list + '-' + i}
              className="list-item"
              onMouseMove={() => {
                if (index !== i) setIndex(i)
              }}
              onClick={() => choose(p)}
            >
              {isSaved ? <Star size={18} fill="currentColor" /> : <MapPin size={18} />}
              <span>
                {p.name}
                <small>{p.region}</small>
              </span>
              {keyFor(current) === id ? <Check size={18} /> : <ChevronRight size={16} />}
            </button>
          )
        })}
      </div>
      <p className="hint">
        {fi
          ? 'Viimeisin valinta avautuu automaattisesti tällä laitteella.'
          : 'Your last selection opens automatically on this device.'}
      </p>
    </Modal>
  )
}
