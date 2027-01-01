# Seven-station temperature study

The [study plan](../../../docs/regional-plan.md) and [sampling dates](sample.json) were [published before retrieving the regional series](https://github.com/milimithrandir/luoto-weather/commit/a793b6754d476369fa33fa31b266de82cd33d935). Locations are the exact FMI station coordinates rounded to four decimals. A station may be near water, at a different elevation or several kilometres from the city it serves. Luoto’s Helsinki fitting data and the eight January forecasts are outside the comparison.

## Sequence

1. Collect only training data and forecast products. Previous Runs temperature predictors for January 2025 through 25 March 2026 come from Open-Meteo. The training targets are hourly FMI thermometer readings at those stations. The multi-model comparison cycles begin on 2 April 2026 at 12 UTC. MET Norway’s post-processed operational grids begin on 3 April at 00 UTC. The preceding Gregorian day’s cycle gives the slower global models 12 hours and 55 minutes to be published.
2. Fit each station from its own historical data using the [fixed feature set](../../../calibration/regional_fit.py). Check the numerical implementation against [independent TypeScript inference](../../../src/core/stationTemperature.ts). Generate both sets of predictions and publish them before fetching the observations for the comparison period.
3. Pair to station temperatures only on exact UTC hours, and evaluate all three comparisons from the plan. A missing product, absent field and a measured zero must be distinguished. The [data credits and terms](../../../DATA.md) cover the inputs.

## Retrieving data

The following operations access external services. Use only if rebuilding raw input caches is necessary. Cache files are reused. The station observation command stops on 25 March 2026. A separate command is needed to retrieve later observations. Install the [calibration dependencies](../../../calibration/requirements.txt) first and run from the project root.

```sh
.venv/bin/python calibration/regional.py
.venv/bin/python calibration/regional_inputs.py stations
.venv/bin/python calibration/regional_inputs.py training
.venv/bin/python calibration/regional_inputs.py cycles
.venv/bin/python calibration/regional_met.py --download
```

The forecast archive sometimes rejects one model for a particular cycle. The downloader records the server’s reason, removes only the named product and retries the same issue. At high latitudes some regional arrays may be absent from an otherwise valid multi-location response. Those fields remain missing and are logged by station. The [MET reader](../../../calibration/regional_met.py) checks projection, nearest grid point, forecast time axis, units and creation time separately.

## Offline implementation tests

```sh
node --test test/station-temperature.test.mjs
.venv/bin/python calibration/test_regional.py
```

The cross-language test uses 200 synthetic input sets. They exercise missing coverage, calendar effects, lead interpolation and caps, and are excluded from weather scores.

## Scoring and resampling

[Forecast generation](../../../scripts/station-inputs.mjs) has no dependency on the later readings. The [observation reader](../../../calibration/regional_readings.py) and [scorer](../../../calibration/regional_score.py) are separate. Check the rules on synthetic wins, losses, ties, missing values and coverage failures with `.venv/bin/python calibration/test_station_scores.py`.

[draws.bin.gz](draws.bin.gz) fixes the random block selections ahead of the comparison. Decompress to 540,000 unsigned single bytes. The first 360,000 are a 20,000 × 18 matrix of block numbers from 0 to 17 for 15-day blocks. The last 180,000 form a 20,000 × 9 matrix from 0 to 8 for 30-day blocks. Both are in row order, starting at the first forecast date. Each selected block contributes all paired observations across all seven sites, with multiplicity. NumPy regenerates and checks the exact draws from seed 20270102 before scoring. The gain is reference MAE minus station MAE. Negative values mean the reference was better.

A [second implementation](../../../scripts/station-verify.mjs) in JavaScript reads the unrounded predictions and original station and grid responses. It checks which forecasts arrived in time by file creation, resolves the nearest grid locations, recomputes both block intervals, and checks every published comparison and the decision about offering a separate station estimate. Its agreement with the Python program checks the calculation. It is not a second dataset.

## Sealed input set

These files contain forecasts or training information. None needs an observation after 25 March 2026.

- [training.json.gz](training.json.gz) contains the original Previous Runs inputs and FMI readings in 105 monthly groups per service. [training.csv](training.csv) lists every site, lead, product, coverage count and input choice. [fit.json](fit.json) contains the fitted coefficients.
- [cycles.json.gz](cycles.json.gz) records each multi-model response with its query, product list and unavailable model messages. [coverage.csv](coverage.csv) records the disposition of every scheduled product for every station and issue. No submitted model identifier is silently omitted.
- [met.json.gz](met.json.gz) contains MET Norway’s actual reference grids. Each time axis and grid cell is checked against the requested location. Use the [grid reader](../../../calibration/regional_met.py) to verify it.
- [forecasts.csv.gz](forecasts.csv.gz) has one line per issue, station and target. `candidate` and `general` are in °C, `fitted` is 1 when the station adjustment was available and 0 for a fallback. `mean` is the simple average of all available products, followed by every individual estimate. An empty field means unavailable. [Checksums](inputs.sha256) cover the files as stored, before decompression.

Run these from the root of the source checkout. The default commands load local data only.

```sh
shasum -a 256 -c artifacts/evaluation/stations/frozen.sha256
shasum -a 256 -c artifacts/evaluation/stations/inputs.sha256
.venv/bin/python calibration/regional_fit.py
.venv/bin/python calibration/regional_met.py
node scripts/station-inputs.mjs
```

To create these files from scratch, first retrieve the raw inputs in a checkout without the generated outputs. Run the fitting command with `--pack --write`, the MET reader with `--pack` and the prediction program with `--pack --write`. The writing modes refuse to replace the original data. Numerical solvers can differ slightly across processors. The fitting check tolerates small floating-point differences and inference always uses the public coefficient file.

The [Linux replay](https://github.com/milimithrandir/luoto-weather/actions/runs/53091171582) detected a byte difference after two versions of Node on macOS regenerated identical forecasts. The check now verifies the original bytes using the [published hashes](inputs.sha256), reports the number and maximum of any replay differences, and requires exact equality for every field except the regenerated station estimate. Only for that calculation, which includes trigonometric functions, is an absolute difference up to 10⁻¹² °C allowed. Any missing or changed nonnumeric value still fails. Scoring always uses the exact stored forecast bytes. This numerical check does not alter a score, pair or threshold. The [Linux check](https://github.com/milimithrandir/luoto-weather/actions/runs/53091490054) found 31 numerical differences out of 45,360, with a maximum of 1.78 × 10⁻¹⁵ °C.

## Test readings and results

The [public seal](https://github.com/milimithrandir/luoto-weather/tree/925bf7e1f56497e0bbe361ee98da548bb0eb91e4/artifacts/evaluation/stations) contains the inputs and both sets of forecasts. Only after verifying this commit on the remote branch did we retrieve the later observations. The [readings](observations.json.gz) include the original hourly responses and query parameters, grouped by site and month. FMI may make corrections in its public database later.

- [Joined forecast pairs](pairs.csv.gz) preserve all scheduled cases. Blank cells indicate missing values. The [operational grid manifest](met-manifest.csv) records the source of the short-range reference.
- [Results](results.json) contains the formal comparisons, interval limits and the decision on offering the estimate. [All 984 summaries](all-references.csv) include every reference at each site and lead window. Each score uses a matched sample for the reference on that row. Different references can have different sets of valid hours.
- [Interpretation and limitations](../../../docs/regional.md) explain what these results can support.

The following commands work **offline** in the project root after installing the [dependencies](../../../docs/verification.md). The published files here suffice for the entire seven-station study. No additional ZIP is needed.

```sh
.venv/bin/python calibration/test_station_scores.py
.venv/bin/python calibration/regional_readings.py
.venv/bin/python calibration/regional_score.py
npm run test:stations
```

To reconstruct the results from raw forecast inputs, run the earlier commands in a new copy. With no existing observations file, run the reading command with `--download`. Add `--write` to the scoring command only when creating new result files. New requests may include station corrections. Comparisons with the published result should use the committed readings.
