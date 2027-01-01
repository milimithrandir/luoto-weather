# Locked comparison plan for Luoto

Written on 1 January 2027, before extracting or scoring historical temperatures from MET Norway’s own archive and before the 04 UTC target in the January field test. All times below are UTC. This file records the design. Results and any deviations belong in a separate document.

## What was already known

The [frozen app](https://github.com/milimithrandir/luoto-weather/tree/dddf9231b6d5c3d23bcc31d62d53d65cdc507381) already has an [hourly historical test](verification.md) and a daily diagnostic. Those showed results for the same autumn, including an Open-Meteo series labelled MET Nordic at a nominal 24-hour lead. The 84 global cycles and the station weather are already known. The first January target hour and an earlier Helsinki pilot have been inspected. This is a new comparison on an existing historical period, with a separate forward test. It is not a blind new season.

The hourly fit used observations through 23 September 2026. Neither the coefficients nor the forecast code may be revised in response to any result below. No comparing versions to pick a winner. Retain all forecasts, misses and losses. A future revision needs a separate evaluation.

| Frozen input | SHA-256 |
| --- | --- |
| [Forecasts](../artifacts/evaluation/issued.json) | `c8a79c82ea2eb1e39a112f6eb1f425f1457bc10f0c2054463b5bba373b80d315` |
| [Hourly fit](../src/data/fit.json) | `e599c47af4beaa948f0adf2ba17829c89cf5e73ced2f250ab8dc230a46f3554c` |
| [Local calculation](../src/core/local.ts) | `6fc608eb65b8af8ce09294704a2886841150f9cf0dd6f86fa74799ee299a20c6` |
| [Forecast blend](../src/core/forecast.ts) | `0f0703e5e309bc32ea3778f624b26b23321fc550358f67b45a5516a9548bd813` |

## 1. Historical comparison with the Norwegian Meteorological Institute

**Primary question.** At the Helsinki city point, is the mean absolute air-temperature error lower for Luoto with archived inputs than for MET Norway’s operational 1 km Nordic forecast over the next 48 hourly targets?

- **Service definition.** [MET Norway](https://docs.api.met.no/doc/locationforecast/FAQ) identifies its post-processed Nordic temperature grid as a source of Locationforecast. Extract the actual [MET archive](https://thredds.met.no/thredds/catalog/metpparchive/catalog.html) variable `air_temperature_2m` from `met_forecast_1_0km_nordic`. Exclude analyses, reanalyses and observations from the forecast inputs. This is a comparison with an operational product. The archive alone cannot establish what an individual Yr user saw.
- **Same location and truth.** Both forecasts are for 60.1699° N, 24.9384° E. Use the nearest cell on MET’s native projection, checked against file coordinates. Convert kelvin to Celsius. Use the exact matching hour from FMI Helsinki Kaisaniemi, station 100971, 0.68 km from the city point. Never substitute a different station. No interpolation in time, no substituting the next observation and no rounding before scoring.
- **Same decision time.** Use 84 consecutive days, 1 October through 23 December 2026 inclusive. Freeze information at 00:55 each day. Compare 01:00 that day through 00:00 two days later. MET gets the same day’s 00 UTC forecast. Require its documented file creation by the cutoff. Luoto gets only the preceding day’s 12 UTC cycle, a 12 h 55 min allowance for delayed global releases. The archive preserves initialisation times but lacks a complete log of first public availability. This conservative replay gives MET the newer run. It cannot certify exact historical delivery to a device.
- **Luoto.** Use the product list, fields and omissions already frozen in the 84 [single runs](../scripts/initializations.mjs). Run the shipping `makeReport` at each cutoff with these inputs, no station data and no retrospective substitutes for missing native FMI, MET Norway, radar or ensemble feeds. The primary comparison covers this reproducible mode. No added calibration or tuning. Output predictions before joining observations.
- **Scoring.** Match only finite values for both predictions and the observation. Report counts for all 4,032 possible pairs and exclusion reasons. Use mean absolute error in °C, giving each pair equal weight. Primary difference is MET error minus Luoto error. Report mean signed error, RMSE, errors within 1°C, each 24-hour block and the full distribution of matched errors. No filtering by weather, direction, time of day or performance.
- **Uncertainty.** Resample the paired issue dates in 12 consecutive non-overlapping seven-day blocks, drawing 12 blocks with replacement, 10,000 times with NumPy PCG64 seed 20270101. Recompute the paired difference from the selected rows. Use the 2.5th and 97.5th percentiles. Repeat with six 14-day blocks as a sensitivity check. Only call a lower historical error well supported if at least 90% of possible pairs are available and both intervals lie above zero. The same rule with signs reversed favours MET. Otherwise report an unresolved difference. Nearby days and overlapping forecast windows share weather. Intervals are approximate and conditional on this season.
- **Sensitivity.** Check bilinear interpolation on the enclosing four cells and the nearest-cell estimate adjusted by −0.0065°C per metre from the grid altitude to the 40 m height returned by the Helsinki API call. Also check the corresponding nearest cell at Kaisaniemi. Show all three. No sensitivity result replaces the primary comparison. Where possible, check the grid against a contemporaneous Locationforecast response independently of the verification scores.

## 2. Five-day coverage

The MET archive above has fewer than 60 forecast hours. Report all available individual products in the same 84 Luoto input sets as separate five-day diagnostics, using the same clock, matched observations and missing-value rules. Use hours 1–24, 25–48, 49–72, 73–96, 97–120, the entire period, and hour 120 alone. An exact endpoint can be missing. Show that count.

Report both pairwise results and a common sample across products with at least 90% temperature coverage for the full horizon. Include a simple mean. Include all qualifying competitors together so an easy reference cannot be selected after seeing the results. Report wind speed and hourly precipitation amounts separately. Present descriptive comparisons for these many references and subgroups. Do not select one significant outcome from them to make a general superiority claim.

## 3. Forecasts issued before the weather

Use only the [published predictions](https://github.com/milimithrandir/luoto-weather/commit/786c3558852bc51fa50dbfbf87ddf193792d6cfd) at the eight January sites. Keep the December pilot separate. The first target, 03:00 on 1 January, was inspected before this plan. Keep it in the full ledger and report the still-future subset separately.

- Fixed future targets for this session run from 04:00 on 1 January through 02:00 on 2 January 2027. Count 23 temperature and wind targets per site. Use 22 complete precipitation periods ending by 02:00. No later outcomes may alter these comparisons.
- Check all three against the same originally selected station. Use actual FMI edited and MET Norway Locationforecast point values fetched for the same report. Use temperature MAE in °C as the main measure. Also report wind MAE in m/s and precipitation amount MAE in mm. The rain observation at the following hour verifies the preceding hourly accumulation. No temporal interpolation. No comparing probabilities with incompatible thresholds.
- Publish the number of comparable observations by site and variable, the pooled scores, and the same results for Helsinki. One episode across eight sites cannot support a claim about all Finnish weather. A single national weather system can affect several stations simultaneously.

## What would justify a comparison with Yle

[Yle’s study](https://yle.fi/a/74-20259000) and the weather services it uses are useful context. Regional summaries cannot be substituted for timestamped, location-specific predictions. Yle, Foreca, the Yr interface and the FMI interface must not be assigned another product’s scores. Any additional direct comparison requires the issued point forecasts, dates, locations, source and scoring rule to be documented separately.
