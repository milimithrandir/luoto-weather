# Luoto

A five-day weather report for Finland. Luoto opens in Helsinki in English. Search for a Finnish town, save favourite places with the star, or switch to Finnish. Your choices stay on the device.

**[Download the latest release](https://github.com/milimithrandir/luoto-weather/releases/latest)** · [Paired forecast comparison](docs/comparison.md) · [Verification](docs/verification.md) · [Data, terms and credits](DATA.md)

![Helsinki forecast with a five-day outlook, traffic weather warning and local radar](docs/luoto.png)

Helsinki on 1 January 2027. Radar from FMI, map from OpenFreeMap and OpenMapTiles, © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). [Full credits](DATA.md).

## Read the forecast

- **Forecast** shows station conditions, a short outlook and five Finnish calendar days. Today covers the hours left until midnight. Each day shows the precipitation total, the share of wet scenarios and two peak speeds in m/s. Sustained wind comes first, then the strongest gust. Pick a day to see the wettest period, wind, daylight, air quality and a suggested one-, two- or three-hour window. Select **Daylight only** to keep the whole period between sunrise and sunset. Open **Rain and wind limits** to set a maximum total precipitation, wind speed and gust speed. The whole period must be below each limit, with no missing values for that limit. Luoto excludes known warning times, heavy rain, heavy snow, freezing rain, thunderstorms, hail and tornadoes. It also skips forecast winds or gusts reaching 15 m/s in May–October or 20 m/s in November–April. These are planning filters inspired by [FMI’s inland wind guidance](https://www.ilmatieteenlaitos.fi/tuulivaroitukset). Official warnings depend on more than one hourly forecast. When no personal gust limit is set, periods with missing gust information are labelled. When freezing rain is possible, the five-day panel lists the affected hours. Select a date there to see the hourly forecast. Where available, you can also check air quality measurements from a nearby station against the model outlook.
- **Station temperature forecast** is available at the seven exact measurement sites from the [regional trial](docs/regional.md). Search `FMI` to see the list, or open a station from its observation card. The expandable chart and CSV compare its separate temperature estimate with the unadjusted model blend and the main Luoto forecast. Only the main forecast uses new local observations and point services. A station estimate can be far off during extreme cold.
- **Forecast changes** appears in the planning panel once you have saved forecasts at least three hours apart. It compares with the closest available view to six hours ago. Today’s comparison uses exactly the same remaining full hours in both forecasts. Other dates use the displayed daily estimates.
- **Weather risks** shows how many simulations predict measurable precipitation, a heavy burst, subzero temperatures or strong wind. The daily percentages are model shares. Choose **Ranges** to compare Luoto’s forecast to the 10th to 90th percentiles of simulated highs, lows, precipitation totals and peak wind speeds. Each system carries equal weight.
- **Radar** plays the last hour of FMI scans. Select any point to inspect the rate in mm/h. Lightning symbols mark recent FMI detections within 60 km. The short-range panel shows MET Norway’s five-minute guidance when available. Luoto also [tracks the motion of precipitation](docs/radar.md) in successive FMI images to estimate the next hour, including in the browser edition.
- **Road weather** shows nearby road-surface measurements and the next forecast times for a named road segment. It’s separate from the air-temperature forecast. Check [Fintraffic’s current traffic map](https://liikennetilanne.fintraffic.fi/kartta/?lang=en) for your route.
- **Sea level** appears within 25 km of an FMI coastal gauge. Check the latest measurement, water temperature and the next day’s forecast high and low. Move along the chart to inspect hourly values. Choose N2000 or theoretical mean water, the two [height references](https://en.ilmatieteenlaitos.fi/sea-level-height-systems) used by FMI.
- **Compare** plots temperature, precipitation, wind and gusts over the next 120 hours. Choose 24, 48 or 120 hours. Jump to Luoto’s wettest, warmest or windiest hour in that window. Choose up to five products alongside Luoto and export that time range as CSV. The chart includes Sweden’s SMHI SNOW for comparison. On **Gusts**, MET Norway and SMHI use the selected timestamp, while Luoto shows the peak in the following hour. The CSV labels these two conventions separately. Missing hourly values stay blank, including at times covered only by multi-hour rain totals.
- **Accuracy** opens on [Helsinki’s three-hour rain and wind probabilities](docs/helsinki-windows.md). Choose **Issued · Helsinki** for the forecasts published before the Kaisaniemi readings arrived. Open the hourly table to see what Luoto, FMI and MET Norway predicted and what happened. **Rain and wind · 5 days** shows [model comparisons for 266 Helsinki forecasts](docs/helsinki-five-days.md). Choose a forecast day and threshold to compare hits, misses and false alarms. Switch to average error or give larger misses more weight. The older 84-date comparison is under **Models · autumn 2026**. The rain, hourly and daily studies explain the limits of the estimates. The [on-device scorecard](docs/verification.md#personal-scorecard) checks saved predictions against edited FMI and MET Norway forecasts at the same hours. It opens on rain. Check event counts by lead time or export the unrounded forecasts and their station readings.

Choose **Print forecast** at the bottom of the page to print the five-day table, 24 hours of precipitation, wind, gusts and warnings on one sheet. The print dialog can also save a PDF. The printed suggestions follow the length, daylight and weather limits selected in the current session.

Press `/` or `⌘K` to search. Use the arrow keys to inspect hours. On the radar map, use the arrows to pan and Space to inspect the centre.

## Run it

**macOS 14.5 or later** — Unzip `Luoto-mac.zip` and open Luoto. The app contains the interface and a narrow network bridge for MET Norway and FMI warnings. The build has an ad hoc signature and lacks Apple notarization. CSV downloads use a temporary file before replacing a previous export. You can also build from source with the Apple command line tools.

**Other platforms** — Open `Luoto.html` in a modern browser. It can update most feeds directly. A file opened locally cannot refresh MET Norway or the official warning feed. Check [FMI warnings](https://en.ilmatieteenlaitos.fi/warnings) directly. Run the snapshot command below to embed a new set of forecasts and rebuild the file.

The forecast uses Finnish local time, °C, m/s and millimetres of water equivalent. It needs internet access to refresh. A dated saved view appears when a current report cannot be retrieved.

## Build from source

Use Node.js 22.18 or newer and npm. No server, API key or user account is required for the personal build.

```sh
npm ci
npm run snapshot
npm run build
npm start
```

`npm run build` writes a self-contained `index.html`. The snapshot command refreshes Helsinki and respects each provider’s cache times. On macOS, `npm run mac:universal` builds `Luoto.app` and an archive for Intel and Apple silicon. It extracts the ZIP again to check the signature, architectures and embedded HTML. The `artifacts` directory includes `Luoto.sha256` so you can verify both downloaded files with `shasum -a 256 -c Luoto.sha256`. `npm start` opens the app when it exists and the HTML file otherwise.

```sh
npm run check
npm test
npx playwright-core install chromium --only-shell
npm run verify
npm run report
```

`npm run report` renders the saved Helsinki snapshot as English and Finnish A4 PDFs in `artifacts/reports`. Refresh the snapshot first for the latest conditions.

The interface tests use saved public feed responses and a fixed clock. The verification command also runs `npm run test:field`. It reconstructs the eight issued forecasts from frozen inputs, replays 840 additional station forecasts and recalculates the error tables and hourly pairs from archived measurements. `npm run test:archive` independently checks 4,032 Nordic forecast cases and all 525 five-day comparisons. `npm run test:stations` regenerates both forecasts for every station and hour, independently checks the results including both uncertainty intervals and verifies the 984 rows behind the station view. `npm run test:rain` checks 38,880 rain predictions and reproduces the decision to keep the trial separate. These checks work offline. To use an existing Chromium installation, set `CHROME_BIN` to its executable. On macOS, `npm run test:mac` checks the native app. The `-- --cold` option exercises a fresh network load.

## What the numbers mean

**Helsinki rain and wind come first.** [The five-day replay](docs/helsinki-five-days.md) found an average wind speed error of 0.82 m/s on the common sample. Hourly precipitation amounts were harder. The model blend caught only 76 of 788 forecast cases reaching 1 mm in an hour. [Three-hour chances](docs/helsinki-windows.md) had lower probability errors than a raw vote across providers, by 16.3% for measurable precipitation and 9.6% for wind of 6 m/s or more.

[The gust test](docs/helsinki-gusts.md) shows why the smallest average miss can be misleading. A correction reduced average error by 9.3% but missed more strong gusts. Luoto kept the original estimate. In **Accuracy**, select **Gusts · 1 h and 3 h** to inspect all five forecast days and the false alarms at each threshold.

For 84 forecast dates from 1 October to 23 December 2026, Luoto’s historical replay had **17.4% lower mean absolute temperature error** than MET Norway’s post-processed 1 km Nordic forecast. On 3,884 matched forecasts over the next 48 hourly targets in Helsinki, errors averaged **0.564°C** for Luoto and **0.683°C** for MET Norway. The estimated reduction was 0.119°C, with a 95% block resampling interval of 0.055 to 0.183°C. MET Norway did better in two of the twelve weeks.

The [wind and precipitation check](docs/other-elements.md) found insufficient matched wind coverage and an inconclusive difference in precipitation error. Luoto missed 100 of 118 cases with at least 1 mm in an hour, against 80 misses for MET Norway. A [separate probability trial](docs/rain-risk.md) also failed to beat a simpler model at either threshold on the 6,385 Helsinki gauge readings. Those readings were a descriptive check. The trial stays out of the forecast.

Over the full five days, temperature errors on 8,977 common hours averaged **0.741°C** for Luoto, **0.876°C** for the simple mean and **0.963°C** for ECMWF IFS, the strongest single model on that sample. IFS did better on day-five precipitation.

These tests apply to the historical model at one station, FMI Helsinki Kaisaniemi. The Helsinki adjustment was fitted to earlier readings from that same thermometer. We used MET Norway’s published grid directly, so part of the difference may reflect local calibration. We had already used this autumn in an earlier evaluation. The [locked plan](docs/comparison-plan.md), [complete results](docs/comparison.md) and [verification notes](docs/verification.md) describe the timing, shared model inputs and gaps. They cannot establish what Yle, Yr or FMI displayed in their apps. The separate [issued forecast test](artifacts/evaluation/helsinki/) compares three original live forecasts with Kaisaniemi readings. Run `npm run test:helsinki` or `.venv/bin/python calibration/kaisaniemi_check.py` to verify every pairing offline.

<details>
<summary>Archived comparisons outside Helsinki</summary>

The [seven-station study](docs/regional.md) used 54 nonoverlapping forecasts from April through December. We [published the predictions first](https://github.com/milimithrandir/luoto-weather/tree/925bf7e1f56497e0bbe361ee98da548bb0eb91e4/artifacts/evaluation/stations), then collected the test readings. The new station estimate reduced 48-hour temperature error by 17.6% against MET Norway’s grid and five-day error by 20.1% against ECMWF IFS. Both references had smaller worst-case misses. This study applies to the seven exact measurement sites outside Helsinki. The [winter check](artifacts/evaluation/instruments/) was [discontinued](docs/helsinki-scope.md) when verification focused on Helsinki alone.

**How did the general blend do outside Helsinki?** It uses neither the Helsinki adjustment nor the separate station estimate. At the same seven stations it averaged 1.001°C over 48 hours, against 1.078°C for MET Norway. MET Norway was narrowly better on the first day (0.962°C against 0.966°C) and at Tampere over both days (0.888°C against 0.963°C). Over five days the general blend averaged 1.228°C, against 1.220°C for the simple model mean and 1.357°C for ECMWF IFS. The replay left out the live station readings and point forecasts that the app also uses, so it does not measure their effect.

</details>

## Data and privacy

Luoto sends selected coordinates to weather services, location search text to Open-Meteo, a local search area to Fintraffic and requested map tiles to OpenFreeMap. It keeps recent reports, favourites, language and the scorecard locally. The forecast comparison uses up to 36 hours of compact local copies for each of the ten most recent locations. There are no analytics or background jobs.

This personal build uses the non-commercial Open-Meteo service and public data from the Finnish Meteorological Institute, MET Norway and others. Consult [data credits and service terms](DATA.md) before hosting or redistributing it. See [third-party software notices](THIRD_PARTY_NOTICES.txt) for bundled libraries and fonts. For safety decisions, use [current official warnings](https://en.ilmatieteenlaitos.fi/warnings).

**Suomeksi** — Valitse oikeasta yläkulmasta **EN** ja sitten **Suomi**. Hae paikkakunta ja lisää se suosikkeihin tähdestä. Valittu paikkakunta ja kieli säilyvät laitteella.
