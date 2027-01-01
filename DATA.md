# Data sources and credits

The report, examples, validation files and test fixtures use public data. Luoto converts units, aligns timestamps, selects stations and map areas, estimates missing continuous fields for the blend, combines forecasts, computes statistics and redraws radar imagery. Luoto’s experimental short-range projection tracks motion between two FMI radar scans. The [radar comparisons](docs/radar.md) are derived from RATE composites on 17–31 December 2026. The original providers have no responsibility for these changes. Provider data remain subject to their own terms.

## Forecasts and observations

- [Finnish Meteorological Institute (FMI)](https://en.ilmatieteenlaitos.fi/open-data) supplies observations, the edited forecast, MEPS, [radar composites on AWS](https://en.ilmatieteenlaitos.fi/radar-data-on-aws-s3) and [official warnings](https://en.ilmatieteenlaitos.fi/warnings). [FMI open data licence](https://en.ilmatieteenlaitos.fi/open-data-licence) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The CAP text comes from FMI. Luoto filters it by time and geographic coverage. The official warning map is authoritative.
- Based on data from the Norwegian Meteorological Institute, **MET Norway**. [Locationforecast](https://api.met.no/weatherapi/locationforecast/2.0/documentation) and [Nowcast](https://api.met.no/weatherapi/nowcast/2.0/documentation) · [licensing](https://docs.api.met.no/doc/License) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Follow the [service terms](https://docs.api.met.no/doc/TermsOfService), including identification and caching. Forks that make their own requests should use their own contact address in the user agent.
- Weather and historical forecasts by [Open-Meteo](https://open-meteo.com/), used under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). This app uses the [forecast](https://open-meteo.com/en/docs), [ensemble](https://open-meteo.com/en/docs/ensemble-api), [previous runs](https://open-meteo.com/en/docs/previous-runs-api) and [single runs](https://open-meteo.com/en/docs/single-runs-api) APIs. The free endpoint has [non-commercial use conditions and request budgets](https://open-meteo.com/en/terms). A model or variable can increase the accounting cost of a call. The calibration scripts cache results and pace requests.
- Underlying forecast centres and projects include ECMWF (IFS and AIFS), DWD (ICON and AICON), NOAA/NCEP (GFS, AIGFS and GEFS), UK Met Office, Environment and Climate Change Canada (GEM and GEPS), JMA, Météo-France, DMI, KNMI, MET Norway and MetCoOp. The [forecast registry](src/core/types.ts) lists the API identifiers. Availability varies by cycle, variable, range and location.
- Air quality, ultraviolet radiation and pollen use [Copernicus Atmosphere Monitoring Service (CAMS) ENSEMBLE](https://confluence.ecmwf.int/spaces/CKB/pages/202173092/CAMS+Regional+European+air+quality+analysis+and+forecast+data+documentation) and CAMS products via [Open-Meteo](https://open-meteo.com/en/docs/air-quality-api). Contains modified Copernicus Atmosphere Monitoring Service information. The model grid can miss local pollution. The European Commission and ECMWF have no responsibility for any use of this information.
- The independent archive check uses NOAA NCEI [Global Historical Climatology Network hourly](https://www.ncei.noaa.gov/products/global-historical-climatology-network-hourly), station FIM00002978, via [NOAA Open Data on AWS](https://registry.opendata.aws/noaa-ghcnh/). Published historical scores use the direct FMI Kaisaniemi record.

## Locations and maps

- Location search is based on [GeoNames](https://www.geonames.org/) via [Open-Meteo Geocoding](https://open-meteo.com/en/docs/geocoding-api) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- Basemap tiles by [OpenFreeMap](https://openfreemap.org/), © [OpenMapTiles](https://openmaptiles.org/), © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). OpenStreetMap data are available under the [ODbL](https://opendatacommons.org/licenses/odbl/1-0/). Tiles are fetched as needed. The map drawing and Helsinki panorama are part of Luoto.

## Examples and validation

The compressed fixtures in `test/data` contain data retrieved on 31 December 2026. They include FMI station, WFS, CAP and radar data, MET Norway forecast and radar guidance, and Open-Meteo numerical, ensemble and CAMS data. The normalized Helsinki fixture combines those public sources. The stored radar scans are unmodified examples. Test-only synthetic cases are created in memory.

Historical verification covers data between 1 January 2024 and 27 December 2026. Live comparisons are identified by their issue and verification times. Forecast CSV files use UTC timestamps. Calendar-day results use the Europe/Helsinki time zone.

The data licences above apply to their respective datasets. Bundled library and font terms appear in [THIRD_PARTY_NOTICES.txt](THIRD_PARTY_NOTICES.txt).
