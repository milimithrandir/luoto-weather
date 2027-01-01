# Helsinki forecast pairs

See the [comparison plan](../../../docs/comparison-plan.md) and [data credits](../../../DATA.md). Times are UTC. Each GZIP download can be decoded with `gzip -dc`.

- [Predictions](predictions.csv.gz) contains all 84 cutoffs and 120 target hours. The [replay](../../../scripts/compare-inputs.mjs) generates this file before reading any station measurements. Each system has temperature in °C, sustained wind speed in m/s and precipitation in mm for the hour starting at the target. An empty field indicates missing data. Model identifiers are defined in the [product table](../../../src/core/types.ts). Some are absent from this archive.
- [Station readings](station.csv.gz) holds the original, hour-ending FMI observations for Kaisaniemi. Temperature and wind match at the target. Precipitation uses the measurement one hour later.
- The [retrieval script](../../../calibration/met_archive.py) selects original MET Norway forecast cells. Never use analysis grids as forecasts.

Use the historical input ZIP described in [the verification notes](../../../docs/verification.md) to check the first two files from the original observations and model runs. Then run `node scripts/compare-inputs.mjs --check`. The program checks the model and code hashes first. It compares decompressed data byte for byte.
