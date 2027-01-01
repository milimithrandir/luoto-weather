export type Lang = 'en' | 'fi'
export type Place = { name: string; region: string; lat: number; lon: number }
export const HELSINKI: Place = { name: 'Helsinki', region: 'Uusimaa', lat: 60.1699, lon: 24.9384 }
export const cities: Place[] = [
  HELSINKI,
  { name: 'Espoo', region: 'Uusimaa', lat: 60.2055, lon: 24.6559 },
  { name: 'Tampere', region: 'Pirkanmaa', lat: 61.4978, lon: 23.761 },
  { name: 'Turku', region: 'Varsinais-Suomi', lat: 60.4518, lon: 22.2666 },
  { name: 'Oulu', region: 'Pohjois-Pohjanmaa', lat: 65.0121, lon: 25.4651 },
  { name: 'Vantaa', region: 'Uusimaa', lat: 60.2934, lon: 25.0378 },
  { name: 'Rovaniemi', region: 'Lappi', lat: 66.5039, lon: 25.7294 },
  { name: 'Lahti', region: 'Päijät-Häme', lat: 60.9827, lon: 25.6615 },
  { name: 'Jyväskylä', region: 'Keski-Suomi', lat: 62.2415, lon: 25.7209 },
  { name: 'Kuopio', region: 'Pohjois-Savo', lat: 62.8924, lon: 27.677 },
  { name: 'Vaasa', region: 'Pohjanmaa', lat: 63.0951, lon: 21.6165 },
  { name: 'Joensuu', region: 'Pohjois-Karjala', lat: 62.601, lon: 29.7636 },
  { name: 'Lappeenranta', region: 'Etelä-Karjala', lat: 61.0587, lon: 28.1887 },
  { name: 'Porvoo', region: 'Uusimaa', lat: 60.3923, lon: 25.6653 },
  { name: 'Mariehamn', region: 'Åland', lat: 60.0973, lon: 19.9348 },
  { name: 'Inari', region: 'Lappi', lat: 68.9059, lon: 27.0288 },
  { name: 'Utsjoki', region: 'Lappi', lat: 69.909, lon: 27.0287 },
  { name: 'Levi', region: 'Lappi', lat: 67.8059, lon: 24.7966 },
  { name: 'Kilpisjärvi', region: 'Lappi', lat: 69.0493, lon: 20.7903 },
]
export const MODEL_INFO = {
  ifs: ['ecmwf_ifs', 'ECMWF IFS', 'ecmwf'],
  aifs: ['ecmwf_aifs025_single', 'ECMWF AIFS', 'ecmwf'],
  icon: ['icon_seamless', 'DWD ICON', 'dwd'],
  gfs: ['gfs_seamless', 'NOAA GFS', 'noaa'],
  ukmo: ['ukmo_global_deterministic_10km', 'UK Met Office', 'ukmo'],
  gem: ['gem_global', 'ECCC GEM', 'canada'],
  jma: ['jma_seamless', 'JMA GSM', 'japan'],
  arpege: ['meteofrance_seamless', 'Météo-France ARPEGE', 'france'],
  nordic: ['metno_nordic', 'MET Nordic', 'metcoop'],
  dmi: ['dmi_harmonie_arome_europe', 'DMI HARMONIE', 'dmi'],
  knmi: ['knmi_harmonie_arome_europe', 'KNMI HARMONIE', 'knmi'],
  aigfs: ['ncep_aigfs025', 'NOAA AIGFS', 'noaa'],
  aicon: ['dwd_aicon_global_native', 'DWD AICON', 'dwd'],
  ifsmean: ['ecmwf_ifs_europe_ensemble_mean', 'IFS ENS Europe', 'ecmwf'],
  aifsmean: ['ecmwf_aifs_europe_ensemble_mean', 'AIFS ENS Europe', 'ecmwf'],
} as const
export type Model = keyof typeof MODEL_INFO
export const models = Object.keys(MODEL_INFO) as Model[]
export const globals = ['ifs', 'icon', 'gfs', 'ukmo', 'gem', 'jma', 'arpege'] as const
export const regional = ['nordic', 'dmi', 'knmi'] as const
export const machine = ['aifs', 'aigfs', 'aicon', 'ifsmean', 'aifsmean'] as const
export type Source = Model | 'fmi' | 'met' | 'meps'
export const groups = { fmi: ['fmi'], meps: ['meps'], met: ['met'], globals, regional, machine } as const
export const ensembleLists = {
  ensemble: ['ecmwf_ifs_europe_ensemble', 'icon_seamless', 'gfs_seamless'],
  supplement: ['ecmwf_aifs_europe_ensemble', 'ukmo_global_ensemble_20km', 'cmc_gem_geps'],
} as const
export type EnsembleKey = keyof typeof ensembleLists
export const sourceNames = {
  fmi: 'FMI',
  met: 'MET Norway',
  meps: 'FMI MEPS',
  ...Object.fromEntries(models.map((m) => [m, MODEL_INFO[m][1]])),
} as Record<Source, string>
export type Condition =
  | 'clear'
  | 'fair'
  | 'partly'
  | 'cloudy'
  | 'overcast'
  | 'mist'
  | 'fog'
  | 'drizzle'
  | 'rain'
  | 'heavy'
  | 'sleet'
  | 'snow'
  | 'snowfall'
  | 'freezing'
  | 'thunder'
  | 'hail'
  | 'pellets'
  | 'tornado'
  | 'unknown'
// Times are UTC milliseconds. A forecast row at time t gives instantaneous
// values at t and the precipitation total and gust for [t, t + 1 hour).
export interface Fields {
  temp?: number
  wind?: number
  dir?: number
  gust?: number
  rh?: number
  pressure?: number
  cloud?: number
  rain?: number
  pop?: number
  snow?: number
  vis?: number
  thunder?: number
  symbol?: number
  form?: number
  fog?: number
  low?: number
  high?: number
}
export type ForecastTable = Record<number, Fields>
export type Members = Partial<Record<Source, ForecastTable>>
export type Station = { id: number; name: string; lat: number; lon: number; distance: number }
export interface Observation extends Fields {
  time: number
  station: Station
  temp: number
  wawa?: number
  rate?: number
  depth?: number
  dew?: number
  // Gauge total for the PRECEDING hour, unlike forecast rain.
  previousRain?: number
}
export type Nowcast = {
  radar: string
  points: { time: number; rate: number }[]
  amount?: number
  symbol?: string
}
export type EnsembleGroup = {
  name: string
  count: number
  feed?: EnsembleKey
  temp: Record<number, number[]>
  rain: Record<number, number[]>
  wind?: Record<number, number[]>
}
export type AlertInfo = {
  headline: string
  description: string
  instruction?: string
  event: string
  area: string
}
export type Warning = {
  id: string
  start: number
  end: number
  severity: string
  en: AlertInfo
  fi: AlertInfo
}
export const airKeys = [
  'european_aqi',
  'pm2_5',
  'pm10',
  'ozone',
  'nitrogen_dioxide',
  'uv_index',
  'birch_pollen',
  'grass_pollen',
  'mugwort_pollen',
  'alder_pollen',
] as const
export type AirKey = (typeof airKeys)[number]
export type AirSample = Partial<Record<AirKey, number>>
export type AirTable = Record<number, AirSample>
export type AirReading = {
  station: string
  distance: number
  time: number
  pm2_5?: number
  pm10?: number
  nitrogen_dioxide?: number
  ozone?: number
}
export type Flash = { lat: number; lon: number; time: number; distance: number }
export type Lightning = { from: number; through: number; flashes: Flash[] }
export type FeedKey =
  | 'stationAir'
  | 'lightning'
  | 'air'
  | 'obs'
  | 'fmi'
  | 'met'
  | 'meps'
  | 'globals'
  | 'regional'
  | 'machine'
  | EnsembleKey
  | 'nowcast'
  | 'alerts'
export type Receipt = {
  globalIFS?: boolean
  partial?: boolean
  at: number
  issued?: number
  error?: string
  cached?: boolean
  next?: number
}
export type Feeds = Partial<Record<FeedKey, Receipt>>
export type RunInfo = { checked: number; init?: number; available?: number; stale?: boolean }
export interface Bundle {
  runs?: Partial<Record<Model | 'ensIFS' | 'ensIcon' | 'ensGfs' | 'ensCanada' | 'ensUK', RunInfo>>
  place: Place
  at: number
  feeds: Feeds
  members: Members
  observations: Observation[]
  nowcast?: Nowcast
  warnings?: Warning[]
  ensemble?: EnsembleGroup[]
  air?: AirTable
  stationAir?: AirReading
  lightning?: Lightning
}
export interface Hour extends Fields {
  time: number
  temp: number
  condition: Condition
  day: boolean
  count: number
  localModel: boolean
  localWind?: boolean
  feel?: number
  band?: [number, number]
  spread?: number
  observed?: boolean
  agreement: 'high' | 'mixed' | 'low' | 'limited'
}
export type Sun = { rise?: number; set?: number; polar?: 'up' | 'down'; minutes?: number }
export interface Day {
  date: string
  start: number
  end: number
  hours: Hour[]
  high: number
  low: number
  hourlyPeaks?: { high: number; low: number; wind?: number }
  condition: Condition
  rain?: number
  pop?: number
  popMembers: number
  wind?: number
  gust?: number
  sun: Sun
  uncertainty?: number
  partial: boolean
  isToday: boolean
  peakPop?: number
}
export interface Report {
  place: Place
  at: number
  asOf: number
  current: Hour
  station?: Observation
  days: Day[]
  hours: Hour[]
  sources: Source[]
  warnings?: Warning[]
  nowcast?: Nowcast
  ensembleSize: number
  omittedRain: string[]
  stale: boolean
}
