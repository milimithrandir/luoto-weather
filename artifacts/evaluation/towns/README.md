# New town locations

The [test design](https://github.com/milimithrandir/luoto-weather/blob/d01c64b/docs/towns-plan.md) and [station selection code](https://github.com/milimithrandir/luoto-weather/blob/d01c64b/scripts/town-selection.mjs) were published before the station lookup. The built-in coordinates and selected instruments are in [sample.json](sample.json). [stations.json.gz](stations.json.gz) contains all eleven FMI responses, restricted to 04:30–05:00 UTC on 1 January 2027, after the last historical target. The test period could not influence station selection through that file.

| Place | Nearest available thermometer | FMI ID | Distance (km) | Decision |
| --- | --- | ---: | ---: | --- |
| Espoo | Espoo Tapiola | 874863 | 7.89 | Include |
| Vantaa | Helsinki-Vantaa airport | 100968 | 5.37 | Include |
| Lahti | Lahti Sopenkorpi | 104796 | 2.40 | Include |
| Jyväskylä | Jyväskylä airport | 137208 | 16.96 | Too far |
| Joensuu | Joensuu Linnunlahti | 101632 | 1.87 | Include |
| Lappeenranta | Lappeenranta airport | 101237 | 3.80 | Include |
| Porvoo | Porvoo Harabacka | 101028 | 3.19 | Include |
| Mariehamn | Mariehamn West Harbour | 151029 | 0.73 | Include |
| Inari | Inari Kaamanen | 102047 | 27.78 | Too far |
| Utsjoki | Utsjoki Kevo Kevojärvi | 126737 | 16.91 | Too far |
| Levi | Kittilä airport | 101986 | 12.94 | Too far |

The 10 km limit leaves seven towns. The selection skews south. The maximum possible sample is 45,360 town-hours in five days of lead time and 18,144 in the first two days. The readings are proxies for conditions in each town. Even a small offset can matter near the sea.

Reproduce the selection from the repository root with `node scripts/town-stations.mjs`. The 54 historical forecast runs reuse the original seven-station protocol, dates and provider error messages for previously unavailable products. Only locations change. The new requests appear in [the separate reader](../../../calibration/towns.py).

[FMI open data](https://en.ilmatieteenlaitos.fi/open-data) and model providers via [Open-Meteo](https://open-meteo.com/en/docs/single-runs-api) · [Credits and terms](../../../DATA.md).

## One fit for all towns

The [earlier instrument data](../stations/training.json.gz) supplied 75,021 valid temperatures at 75,432 possible station-hours from January 2025 through 25 March 2026. All five training leads used those same hours. The [training coverage](training.csv) lists every site’s contribution and model eligibility. The [coefficients](fit.json) have no parameters for any test town. The direct relationships between the predictors and observations were fixed on the earlier seven stations. The app’s [general estimate](../../../src/core/forecast.ts) and the pooled estimate use [the same replay](../../../scripts/temperature-ledger.mjs) as the previous evaluation.

Inspect the [list of frozen inputs and code](frozen.sha256). Check the selection, fit and shared replay from the repository root without a network connection.

```sh
node scripts/town-stations.mjs
.venv/bin/python calibration/town_fit.py
node scripts/town-inputs.mjs --fit-only
node scripts/station-inputs.mjs
```

## Checking the calculations

The [Python](../../../calibration/test_towns.py) and [JavaScript](../../../test/town-audit.test.mjs) tests use artificial errors and missing values to check sample pairing, coverage boundaries, resampling, site exclusions, wins and losses and the release decision. Run `.venv/bin/python calibration/test_towns.py` and `node --test test/town-audit.test.mjs`. The two score implementations use the same frozen sequences of selected blocks. They recompute the 99% intervals separately. For counting wins and losses only, differences smaller than or equal to 0.0000000001°C count as ties to avoid numerical rounding effects. Every error keeps its full precision for averaging and resampling.

Each missing target gets exactly one reason. Check for an unavailable trial forecast first, then a missing reference, then an unavailable thermometer reading. The evaluation retains the original measurements and all forecast rows to allow a different missing-data analysis.
