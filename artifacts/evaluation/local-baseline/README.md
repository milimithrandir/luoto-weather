# Give the competing forecast the same local training history

The main comparison uses the unadjusted operational grid. Wind over central Helsinki and at an urban anemometer can differ systematically. To test how much that matters, we also fit **Luoto's own adjustments to the one Nordic grid point**. MET Norway did not produce or endorse these alternative forecasts.

The [temperature protocol](../../../docs/local-baseline-plan.md), [wind protocol](../../../docs/helsinki-weather-plan.md) and [probability protocol](../../../docs/helsinki-windows-plan.md) precede extraction. See the [implementation details](../../../docs/local-baseline-details.md) for precise lead groups and fallback rules. The operational grid is about 1 km across. These tests use its nearest cell to 60.1699° N, 24.9384° E. All readings come from FMI Helsinki Kaisaniemi, identifier 100971.

## Training readings

[training.csv.gz](training.csv.gz) has one line for every full UTC hour from 1 January 2024 through 23 September 2026 inclusive. There are 23,928 timestamps, including the leap day. Air temperature is in °C, speed is the ten-minute mean in m/s, and precipitation is the total water in mm for the hour **ending** at the timestamp. A dry code becomes zero. Blanks are unavailable or outside the training window.

| Measurement | Last eligible hour, UTC | Scheduled | Present |
| --- | --- | ---: | ---: |
| Temperature | 23 Sep 2026 23:00 | 23,928 | 23,926 |
| Wind speed | 25 Mar 2026 23:00 | 19,560 | 19,448 |
| Precipitation | 25 Mar 2026 23:00 | 19,560 | 19,556 |

These counts describe the available measurements **before** checking the presence of the forecast for each lead. To verify the station table from the original FMI data, unpack the [verification bundle](https://github.com/milimithrandir/luoto-weather/releases/tag/v1.0.0) at the repository root and run `.venv/bin/python calibration/local_training.py`. The table can be used directly for the fit.

## Forecast sources

The [operational Nordic archive](https://thredds.met.no/thredds/catalog/metpparchive/catalog.html) is from MET Norway. Each issue has one field subset in its original units and its metadata or catalogue evidence of a gap. The earliest two starts allow a prediction exactly at midnight on 1 January 2024. The later 266 starts also serve the [wind and rain comparison](../rain-wind/). An evaluation date for wind can be a temperature training date. The target windows, parameters and fitted coefficients are separate.

Weather observations by the Finnish Meteorological Institute and forecasts by MET Norway are adapted and redistributed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). [Source details and modifications](../../../DATA.md) cover the subsets, clock checks, conversions, joining and analysis.
