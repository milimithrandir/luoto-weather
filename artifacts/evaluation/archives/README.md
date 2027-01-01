# Helsinki forecast pairs

See the [comparison plan](../../../docs/comparison-plan.md) and [data credits](../../../DATA.md). Times are UTC. Each GZIP download can be decoded with `gzip -dc`.

- [Predictions](predictions.csv.gz) contains all 84 cutoffs and 120 target hours. The [replay](../../../scripts/compare-inputs.mjs) generates this file before reading any station measurements. Each system has temperature in °C, sustained wind speed in m/s and precipitation in mm for the hour starting at the target. An empty field indicates missing data. Model identifiers are defined in the [product table](../../../src/core/types.ts). Some are absent from this archive.
- [Station readings](station.csv.gz) holds the original, hour-ending FMI observations for Kaisaniemi. Temperature and wind match at the target. Precipitation uses the measurement one hour later.
- The [retrieval script](../../../calibration/met_archive.py) selects original MET Norway forecast cells. Never use analysis grids as forecasts.

Use the historical input ZIP described in [the verification notes](../../../docs/verification.md) to check the first two files from the original observations and model runs. Then run `node scripts/compare-inputs.mjs --check`. The program checks the model and code hashes first. It compares decompressed data byte for byte.

## Check the scores offline

- [MET Norway extracts](met-nordic.json.gz) include the metadata, the OPeNDAP response for the six cells around Helsinki, and the catalogue for any missing midnight run. The [manifest](met-manifest.csv) gives file paths and creation times.
- [All 4,032 Nordic targets](met-pairs.csv.gz) include the observed temperature, both forecasts, differences and a reason for every exclusion. The [weekly groups](met-weeks.csv) preserve serial dependence. [Summary and uncertainty](comparison.json) includes the three additional cell and height checks.
- [All five-day comparisons](five-days.csv) lists every variable, product and window. Positive differences favour Luoto. A blank cell indicates an unavailable score. A common set of hours and separate pairwise comparisons are both provided.

The [point check](point/) compares recent operational grid cells against actual Locationforecast values. Supplemental [robustness results](robustness.csv), [prior offsets](offsets.csv) and [below-zero counts](freezing.csv) follow a [separate plan](../../../docs/robustness-plan.md), written after the original results were known.

The [availability experiment](../../../docs/input-sensitivity-plan.md) provides [hourly forecasts under each input condition](available-inputs.csv.gz) and [scores for every time window](input-sensitivity.csv). Run `node scripts/input-sensitivity.mjs --replay` with the historical input ZIP unpacked in the root to recalculate the forecast variants. The normal offline check uses the sealed variant file and repeats all pairings without that ZIP.

Run `npm run test:archive` to repeat the independent JavaScript check. For the Python scoring and weekly resampling, use the [environment instructions](../../../docs/verification.md), then run `.venv/bin/python calibration/test_comparison.py` and `.venv/bin/python calibration/comparison.py`. These checks use the data committed here. Neither needs a network connection or the larger input ZIP.
