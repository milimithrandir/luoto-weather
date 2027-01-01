# Can radar see the rain coming to Helsinki?

Four chances each day, every day from 26 December 2025 to 24 December 2026. A forecast at 12:55 UTC estimates the whole 13:00–14:00 UTC period. The gauge measures that hour at 14:00. In winter this example runs from 15:00 to 16:00 Helsinki time. The [plan](../../../docs/helsinki-radar-plan.md) names the location, times, conversion and decision criteria. No adjustment to these 1,456 forecasts uses the gauge.

The comparison separates two questions. Does the [tracker](../../../src/data/motion.ts) predict the amount better than leaving the last radar image still? Does it improve detection of at least 0.1 mm, after counting both misses and false alarms? A separate check on the 266 overlapping hours puts these estimates alongside the two [model forecasts](../rain-wind/). An hour can only count once in each comparison.

## Files and clocks

- `fixed.sha256` records the protocol and original implementation. `methods.sha256` records the additional extraction, scoring and verification code. `draws.bin.gz` contains the two chronological block samples as unsigned bytes, 20,000 rows of 52 indices followed by 20,000 rows of 26.
- Each `cells/*.json.gz` groups 28 consecutive UTC dates. Each day records the exact catalogue URL, candidate objects and their original service timestamps. If the catalogue has fewer than 24 candidates, the original listing is retained too. Check the newest pair first. Requiring publication by the cutoff can exclude an apparently recent scan.
- Each corresponding `.u16.gz` concatenates the cells of the frames in that order. The earlier frame has 173 × 173 cells and the latest has 279 × 279. Numbers are little-endian unsigned 16-bit integers, row by row from the northwest corner. Divide by 1,000 for mm/h. The code 65,535 means missing. Hashes apply to each uncompressed frame. These are local 1 km averages of rates converted from 250 m reflectivity, not copies of the original GeoTIFFs.
- `forecasts.csv` holds all issue and verification times, scan times and ages, motion and confidence, six ten-minute estimates, and the two hourly totals. Age is minutes between the latest scan and the decision. Unresolved motion uses the same total as the stationary image. Unavailable estimates remain empty. All clocks are UTC.
- `gauge.json.gz` is the one-hour precipitation subset from Helsinki Kaisaniemi. `pairs.csv.gz` joins it to the forecasts without discarding gaps. `common` identifies hours with valid data for both methods, Luoto, MET Nordic and the gauge. `results.json` includes the primary differences and uncertainty. `groups.json` splits the same rows by month, UTC hour and whether motion was resolved.

## Offline verification

From the repository root with project dependencies installed, the first command verifies the documents and code, the second reproduces the forecasts and the third independently reconstructs the evidence. The final command repeats the scientific calculation with the [Python dependencies](../../../calibration/requirements.txt).

```sh
shasum -a 256 -c artifacts/evaluation/helsinki-radar/methods.sha256
node scripts/radar-replay.mjs
node scripts/verify-radar-skill.mjs
python calibration/radar_skill.py
```

There is no need to redownload the scans. To inspect the extraction, see [catalogue selection](../../../scripts/radar-collect.mjs), [GeoTIFF range reads](../../../scripts/radar-crop.mjs) and [the conversion and time alignment](../../../src/data/firstHour.ts). Public objects can be replaced. The reader checks object versions and rejects inconsistent byte ranges.

The Finnish Meteorological Institute provides [radar composites](https://en.ilmatieteenlaitos.fi/radar-data-on-aws-s3) and [station measurements](https://en.ilmatieteenlaitos.fi/open-data) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Luoto crops and converts the radar data, predicts future rates and aggregates measurements and scores. The liquid-rain conversion can be inaccurate for snow. Further data credits for MET Norway and Open-Meteo are in [DATA.md](../../../DATA.md).
