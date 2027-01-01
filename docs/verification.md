# How Luoto is checked

A five-day forecast has several jobs. Predicting an hourly temperature, finding the coldest part of a day and estimating how much rain will fall are different tests. Luoto keeps their evidence separate.

For direct comparisons with a named provider, read the [locked protocol](comparison-plan.md), [results and limitations](comparison.md) and [original rows](../artifacts/evaluation/archives/). They use a separate design from the hourly test below.

## 1. Hourly tests in central Helsinki

We paired archived model output from [Open-Meteo Previous Runs](https://open-meteo.com/en/docs/previous-runs-api) at 60.1699° N, 24.9384° E with direct [FMI station readings](https://en.ilmatieteenlaitos.fi/open-data) from Helsinki Kaisaniemi, station 100971. Valid times are UTC. A nominal lead of 120 hours represents an hourly forecast from the five-day archive. Actual model cycles and availability differ across providers.

- The archive spans 1 January 2024 to 27 December 2026. Of 26,208 hourly timestamps, 26,156 have temperature, 25,830 have wind and 26,109 have precipitation readings. No model values fill station gaps.
- We evaluated candidate models in two forward splits. The first used data through 24 December 2025 and checked January through April 2026. The second used data through 23 April 2026 and checked 1 May through 23 September. Seven days separate training and evaluation. This exceeds the longest prediction lead.
- The final fit used data through 23 September. The table covers the subsequent **1 October to 27 December 2026** test. Matched samples per lead were 2,062 temperatures, 1,898 winds and 2,017 precipitation observations. Multiple leads repeat the same valid times. The 29,885 scores do not represent independent weather events.
- The comparison uses the unweighted average of available model products on exactly the same hours. It excludes the published FMI and MET Norway point forecasts. The rain comparison uses the fraction of model families predicting a wet hour. Lower scores are better.

| Lead | Temperature MAE °C | Model mean | Wind MAE m/s | Model mean | Rain Brier | Raw vote |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 24 h | 0.527 | 0.591 | 0.676 | 0.894 | 0.080 | 0.090 |
| 48 h | 0.635 | 0.768 | 0.755 | 0.860 | 0.107 | 0.122 |
| 72 h | 0.742 | 0.896 | 0.875 | 0.993 | 0.119 | 0.131 |
| 96 h | 0.903 | 1.038 | 0.980 | 1.034 | 0.136 | 0.161 |
| 120 h | 0.992 | 1.199 | 1.032 | 1.068 | 0.147 | 0.174 |

MAE is the average absolute error. Brier score averages squared differences between the forecast probability and a binary observation of at least 0.1 mm in the hour. The rain gauge reports the preceding hour. Luoto uses the observation at 14:00 to check a 13:00–14:00 forecast.

The 120-hour temperature advantage over the product mean was 0.207°C, with an approximate paired 95% interval of 0.083 to 0.334°C. The corresponding wind interval was −0.007 to 0.079 m/s, which includes zero. We resampled seven-day blocks together 3,000 times. There are only 13 blocks, including the final partial week. Results depend on this season, region, sources and missing data.

The [summary CSV](../artifacts/benchmark.csv), [paired results](../src/data/verification.json) and [error tails](../src/data/tails.json) include the underlying numbers. The [Node replay](../scripts/replay.mjs) compares the app’s actual inference with Python, including individual references, uncertainty coverage and precipitation scores.

### What changes in the live product

Within 2.5 km of Helsinki’s centre, Luoto uses constrained regression on model deviations and calendar, humidity, wind and coastal-direction features. The 24- and 48-hour temperature corrections also include a boosted-tree estimate. The local estimator interpolates lead-specific coefficients’ predictions. Elsewhere in Finland, Luoto groups related products, then blends family medians with Finnish and Norwegian guidance.

The first day also includes regional guidance. Recent observations adjust near-term temperature. Live precipitation combines statistical guidance, ensembles and, where available, MET Norway. The historical table isolates the local model. It does not evaluate these live adjustments, the warning service or radar. An interval from historical errors or model spread is an indication of uncertainty, with no guaranteed coverage.

### Checks that changed the method

- The newer FM94_1 precipitation field in a second international archive differed from FMI's hourly gauge in about 19% of 5,460 overlapping records. The largest disagreement was 20.2 mm. The final fit and test use the direct FMI measurements.
- The archived AIFS European ensemble mean contained implausible hourly precipitation early in the series. Its July 2026 mean was about 66.5 mm per hour. This field is excluded before September 2026. Other variables are retained. The [live quality check](../src/core/quality.ts) also guards against sustained scaling errors. It requires a six-hour sum of at least 200 mm with four or more hours of at least 25 mm each, complete data from at least four other centres, and no product from the comparison set above 10 mm within the window including a two-hour margin. The check uses the median for ensembles. It keeps official forecasts, preserves raw comparisons and displays any exclusion under Data sources.
- The [amount trials](../artifacts/evaluation/rain-validation.txt) compared the family mean/median blend against alternative statistical estimates. The existing blend had lower daily absolute error in all five lead groups. The [temperature and wind trials](../artifacts/evaluation/validation.txt) support additional model complexity primarily at short temperature leads.

### Separate precipitation probability test

We [published the predicted probabilities first](https://github.com/milimithrandir/luoto-weather/tree/424d84ffe5c32492a968f96b80b6b76657e8c796/artifacts/evaluation/rain-risk). The [five-gauge study](rain-risk.md) compared the trial with a family vote and three additional references on 32,230 hours. A simpler calibrated model scored better on both events. The trial stays out of the live forecast. The [reproduction guide](../artifacts/evaluation/rain-risk/README.md) lists the separate Python and JavaScript checks.

## 2. Calendar-day test

The [single-run replay](../scripts/daily.mjs) takes 84 consecutive 12 UTC initialisations, 30 September through 22 December 2026, from [Open-Meteo Single Runs](https://open-meteo.com/en/docs/single-runs-api). Each report starts at the following Finnish midnight and covers five local calendar days. It uses only one initialisation per report. Missing products are omitted. The replay omits live station corrections, the edited national forecasts, alerts and radar. These are historical simulations of the numerical blend.

Highs and lows are extrema of hourly samples. Peak wind is the largest hourly sample of sustained wind, not an instantaneous gust. Totals cover all the hourly gauge intervals for that local day. A missing measurement removes the whole day for that variable. The baseline uses the same daily operation on the hourly product mean. Autumn clock change days contain 25 hours. Target days overlap across cycles, so 420 daily rows are not 420 independent events.

The [daily scores](../src/data/daily.json) and [every matched day](../artifacts/evaluation/daily.csv) retain the original hourly aggregation. Day five’s mean high error was 0.91°C against 1.27°C for the product mean. The low error was 1.03°C against 1.01°C. The total precipitation error was 1.78 mm against 1.84 mm. Peak wind was the weak point, with 1.64 m/s against 1.38 m/s. The stronger performance for hourly wind did not carry over to the daily maximum.

### A separate test for extremes

We first diagnosed the problem on the October–December period. This makes any improvement on this period a diagnostic result. To decide whether to adopt a correction we use an earlier experiment with no October–December data. The hourly coefficients for that experiment are refitted using only observations through 25 March 2026.

- Retrieve the 170 daily 12 UTC cycles from 2 April to 18 September. Fit an adjustment for each day number using cycles through 23 June. The last fitting target is 28 June.
- Check on cycles from 1 July through 18 September. For each variable, retain a correction only if it reduces pooled absolute error by at least 2% and improves at least three of five day numbers.
- The correction takes the median of observed minus predicted extrema, with one fifth of the weight on the median pooled over leads. Corrections can only expand the range of hourly temperatures or raise the maximum wind. Refit accepted adjustments on the combined development period, ending 23 September.

All three estimates passed the July–September check at each of the five day numbers. Mean absolute error fell from 0.959°C to 0.899°C for highs, from 0.946°C to 0.804°C for lows and from 0.944 to 0.620 m/s for peak sustained wind. The first two comparisons use 400 matched daily values each. Wind has 313. The [fitted adjustments and validation results](../src/data/extremes.json) keep both sets of coefficients.

The October–December diagnostic showed a problem with transferring a summer fit to autumn. The average low error **increased** from 0.796°C to 0.884°C. The high error fell from 0.678°C to 0.571°C and the peak wind error fell from 1.281 to 0.724 m/s. These figures apply the fitted offsets by day number to the [original daily estimates](../artifacts/evaluation/daily.csv).

Before extending any correction to October through March we also require at least 2% improvement and wins on at least three leads on a separate check covering 1 October 2025 to 25 March 2026, plus no pooled regression on the October–December 2026 diagnostic. The low adjustment therefore stays out of the dark half of the year. [Single Runs](https://open-meteo.com/en/docs/single-runs-api) lacks multi-model coverage before April 2026. The earlier seasonal check must group Previous Runs by Finnish date at constant nominal lead. This differs from a single forecast issue, so it only tests whether corrections transfer. The base model in that check is refitted through 23 September 2025. All these decisions are exploratory and need another future winter for confirmation.

The [earlier winter check](../artifacts/evaluation/winter.csv) supported adjustments to highs and peak wind at all five leads. Over 875 valid day and lead combinations per temperature metric, the error for highs fell from 1.058°C to 0.948°C and the error for lows rose from 1.206°C to 1.246°C. On 760 combinations, peak wind error fell from 1.252 to 0.824 m/s. See the [transfer decision](../src/data/winter.json) for all three tests.

Luoto only adjusts complete days in central Helsinki with a local estimate for every hour. It linearly interpolates between lead groups using the remaining fraction of the current Finnish day. A fully observed set of forecast gusts bounds the sustained wind estimate from above. Adjustments to lows are limited to April through September. Temperatures and winds on the hourly chart stay unchanged. These full-day estimates can therefore differ from the highest or lowest points on the chart.

The [new daily scores](../src/data/adjusted.json) and [full comparison](../artifacts/evaluation/adjusted.csv) are beside the original results. Day-five error for the daily high fell to 0.82°C and for peak wind to 1.00 m/s on the October–December diagnostic period. Day-five lows still trailed the simple average. The [forecast tests](../src/ui/Scores.tsx) show both versions wherever they differ.

The original hourly test stays separate. Reproduce this experiment with the following additional commands after the main archive download.

```sh
.venv/bin/python calibration/early.py
node scripts/initializations.mjs --validation
node scripts/daily.mjs --validation
.venv/bin/python calibration/extremes.py
.venv/bin/python calibration/winter.py
```

## 3. Forecasts saved before verification

**Helsinki is the only ongoing comparison.** The [original 68 Helsinki targets](../artifacts/evaluation/helsinki/forecast.csv) are an exact extract of the schedule published before 04 UTC. They use the forecast saved at 02:29:49 UTC on 1 January 2027, unchanged. The [scope update](helsinki-scope.md) was made after two scheduled temperature and wind readings and one hour of precipitation were visible. No target was added or removed from the Helsinki result.

[Helsinki results and original readings](../artifacts/evaluation/helsinki/) include every matched, missing and pending row. Run `npm run test:helsinki` for the offline JavaScript check and `.venv/bin/python calibration/kaisaniemi_check.py` for an independent calculation from the issued file and raw readings. The explicit `npm run field:refresh` command now contacts FMI for station 100971 alone, with an end time no later than 02 UTC on 2 January. A later retrieval may include delayed observations or corrections. Git preserves earlier versions.

### Earlier field sample

The [fixed forecast file](../artifacts/evaluation/issued.json) contains the original values and issue times for a Helsinki pilot on 31 December 2026 and a separate eight-location sample on 1 January 2027. The pilot used the earlier calibration. The January sample uses the updated FMI fit. The overlapping cases remain separate. Utsjoki was excluded before scoring because the station was farther than 10 km away.

The comparison requires actual Luoto, edited FMI and MET Norway values for the same valid hour and the same station. No interpolation fills a missing competitor. The model inputs overlap, including public guidance used by Luoto. A short field sample is a check on behaviour in a particular weather pattern. It cannot settle whether one service is better across seasons or all of Finland. Yle [sources weather from FMI and Foreca](https://yle.fi/a/74-20259000). A comparison with MET Norway’s public API cannot establish an exact score for the Yr app.

The [initial public commit](https://github.com/milimithrandir/luoto-weather/commit/786c3558852bc51fa50dbfbf87ddf193792d6cfd) fixed the eight January forecasts before their first target hour. The [archived inputs](../artifacts/evaluation/inputs/) include normalized observations, public forecasts and receipt timestamps. On this release, `node scripts/issued-replay.mjs` reconstructs all 504 common forecast hours and 4,440 available values at the original issue times, including missing MET Norway totals on longer leads. It excludes the separate pilot, which predates the current fit.

The field comparison uses hourly precipitation totals in millimetres. Neither the [MET Norway data model](https://docs.api.met.no/doc/locationforecast/datamodel) nor the [FMI FAQ](https://www.ilmatieteenlaitos.fi/saaennustekysymyksia) establishes the same hourly threshold as the 0.1 mm event used in Luoto’s historical rain test. No ranking is based on those native probability percentages. The lead groups use hours since issuance, with the upper limit included. A group can have fewer gauge readings because the hour must end before its total can be checked.

The [summary and retrieval time](../artifacts/evaluation/field.json), [matched readings](../artifacts/evaluation/paired.csv) and [station inputs](../artifacts/evaluation/measurements.json) record the initial multi-location evaluation, stopped at the 05:09 UTC retrieval. Counts of zero mean there is no completed match. Run `node scripts/field.mjs` to verify these files offline. This unfinished sample does not count towards the Helsinki result.

We also fixed [544 individual targets](https://github.com/milimithrandir/luoto-weather/blob/03fa982/artifacts/evaluation/fixed-window.csv) before 04 UTC on 1 January. This [station-by-station check](../artifacts/evaluation/fixed-window.csv) excludes the first target hour, already examined before the [rules](comparison-plan.md) were published. The last measurement time is 02 UTC on 2 January. The file keeps the prediction for a missing reading and marks that case explicitly. Run `npm run test:field` to check the forecasts and both ledgers offline.

### Issued at the instruments

Collection was stopped before the first verifying hour in this separate study. Its predictions and methods remain available for transparency.

After developing the regional estimate, we [published an additional issue](https://github.com/milimithrandir/luoto-weather/tree/3815d58a77b8de6cd3c8170bd47c213be2bd1774/artifacts/evaluation/instruments) at the seven fixed thermometer positions on 1 January. Collections ran from 05:14:53 to 05:15:50 UTC. The [plan](instruments-plan.md) fixes 147 cases from 06 UTC through 02 UTC the next day. A match needs a temperature from all five systems at the same target time and the same valid station reading. The native MET Norway service includes only 65 of 120 hourly targets per site. The full five-day tally can therefore match at most 455 of 840 cases. The 147 cases in the fixed window all have complete forecasts.

The [tables](../artifacts/evaluation/instruments/) show signed bias and mean absolute error for both windows. The [independent Python check](../calibration/instrument_check.py) reads the original point responses directly, verifies the coordinates and target hours, then checks every pairing and score. This is one episode of the same weather as the city test. Both forecasts keep their own issue times, forecast rules and ledgers.

### Personal scorecard

In the app, the local scorecard separately tracks forecasts issued on the device. It keeps up to 35 days of samples. Reopening within six days lets it match missed observations. A score requires Luoto, edited FMI and MET Norway forecasts for a common hour and an FMI station within 10 km. No scheduled tasks run.

- Keep at most one comparison per variable, valid hour and target lead of 6, 24, 48, 72, 96 or 120 hours. Choose the saved forecast nearest that lead, within two hours at 6 hours or three hours for the other leads. Ties keep the earlier saved comparison. The issue time here is the time Luoto produced the user’s report. The providers' own updates may be earlier. The shared observation station is fixed when the comparison is recorded.
- Choose separately for each variable. A later temperature forecast cannot erase an earlier complete rain comparison. If a target uses different issues for different fields, the CSV contains separate rows with blanks for the other fields. There is no interpolation across an unavailable provider or station reading. Different leads can reuse a station reading.
- Verify wind and temperature at the valid hour. Match precipitation to the gauge reading one hour later, including melted snow. Count a hit when both the forecast and reading reach the selected threshold. A missed threshold is an observed event that was not forecast. A false alarm is a predicted event below the threshold in the observations. These definitions concern numeric forecasts, independently of official warnings.
- Personal comparisons originally rounded forecasts to two decimal places. They remain in the average errors. Only unrounded forecasts can enter the new event table, since 0.0997 mm would otherwise become 0.10 mm. The CSV keeps the original 17 columns and appends `forecast_precision` and `precip_gauge_utc`. The app shows how many older pairs were set aside.

Device usage affects sampling. The [local scorecard](../src/core/score.ts) can help inspect the times you queried. It cannot establish an all-season winner.

## Reproduce the historical analysis

The [release downloads](https://github.com/milimithrandir/luoto-weather/releases/latest) include `Luoto-verification.zip`. This optional archive contains the 296 weather inputs used for both Helsinki replays, with credits and a per-file checksum list. It keeps reproducibility independent of changing archives and avoids repeat calls to public services.

From the corresponding source checkout, install the Node and Python dependencies, extract the archive at the project root and run the checks. The Node scripts use the model committed with this release.

```sh
npm ci
python3.13 -m venv .venv
.venv/bin/python -m pip install -r calibration/requirements.txt
unzip Luoto-verification.zip
(cd calibration/cache && shasum -a 256 -c SHA256SUMS)
node scripts/compare-inputs.mjs --check
.venv/bin/python calibration/test_comparison.py
.venv/bin/python calibration/comparison.py
.venv/bin/python calibration/locationforecast.py
npm run test:archive
.venv/bin/python calibration/replay.py
node scripts/daily.mjs
.venv/bin/python calibration/early.py
node scripts/daily.mjs --validation
.venv/bin/python calibration/extremes.py
.venv/bin/python calibration/winter.py
```

The archive covers temperature, wind and precipitation. The radar and field replays read their paired records from the source checkout. The optional NOAA cross-check needs the separate download below.

### Retrieve from providers and retrain

Use a Python 3.13 environment and the same versions of the numerical libraries. A fresh archive download can take time and use a substantial part of a personal API allowance. Keep the local cache. Upstream archives may be corrected or retired.

```sh
python3.13 -m venv .venv
.venv/bin/python -m pip install -r calibration/requirements.txt
.venv/bin/python calibration/download.py
.venv/bin/python calibration/europe.py
.venv/bin/python calibration/stations.py
.venv/bin/python calibration/fit.py --trees
.venv/bin/python calibration/rainfall.py
.venv/bin/python calibration/fit.py --freeze
.venv/bin/python calibration/replay.py
node scripts/initializations.mjs
node scripts/daily.mjs
```

The freeze and replay commands regenerate the coefficients, checks and summary files. A clean checkout can run the app with its committed model and fixtures without downloading any training data.
