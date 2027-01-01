# Helsinki wind speed and precipitation

A follow-up in the [same test period](../) as the temperature study. The [comparison rules](https://github.com/milimithrandir/luoto-weather/blob/f631646/docs/other-elements-plan.md) were published before extracting the new fields. These MET Norway data are available under [CC BY 4.0](../../../../DATA.md).

## Grid and point service

Before acquiring historical fields we checked the three [saved Locationforecast responses](../point/) against the same Helsinki grid point. [The MET Nordic documentation](https://github.com/metno/NWPdocs/wiki/MET-Nordic-dataset) specifies a ten-minute wind average and precipitation over the hour leading up to the timestamp. [Locationforecast](https://docs.api.met.no/doc/locationforecast/datamodel.html) groups amounts by forecast period. We compare wind at time t and the grid amount ending one hour later with the point forecast for the hour starting at t.

For 31 December 2026 at 14 UTC and 1 January 2027 at 02 and 03 UTC, **144 of 144 winds** and **104 of 144 hourly precipitation amounts** were within 0.05 of one another at the API's displayed precision. Mean absolute differences were 0.025 m/s and 0.039 mm. Eleven pairs disagreed on whether at least 0.1 mm was forecast. At hourly resolution the series can fall as well as rise, consistent with the documented interval totals. As a timing check, moving the grid amounts one hour earlier or later increased the average gap to 0.091 or 0.104 mm on adjacent hours. This is a diagnostic using the three saved forecasts alone. No observations entered it.

The precipitation differences are too large to attribute solely to simple rounding. This limits conclusions to the grid. It does not justify choosing a different cell or time to approximate the point API. The history test keeps the documented alignment and city cell.

[Each point record](point/) contains the additional raw OPeNDAP response and query for the associated [temperature record](../point/). That record supplies the original API response, file URL and metadata. [point-values.csv](point-values.csv) includes one comparison per variable, valid time and stream. The recent and operational archive streams can describe the same forecast. Never pool them as separate issues.

### Checks after the initial three captures

For the 05 UTC update on 1 January, the recent grid agreed with 48 of 48 wind speeds and 39 of 48 precipitation amounts within 0.05 in their respective units. Four rain totals disagreed at 0.1 mm.

For the [06 UTC update](../point/20270101T06Z.json.gz), the recent and archived grid values were identical to one another on both variables. Comparing the archive against the service gave **48/48** wind speeds within 0.05 m/s and **35/48** hourly amounts within 0.05 mm. Two cases differed on the 0.1 mm threshold. Mean absolute differences from the point service were 0.0193 m/s and 0.0562 mm. The largest amount gap occurred in the hour beginning at 13 UTC, when the grid gave 2.292 mm and the point service 1.3 mm. None of these comparisons involves the actual weather. Treat those 48 targets as one forecast cycle.

## Reproduction

From the repository root run `.venv/bin/python calibration/met_elements.py` to verify the supplied selections offline. The files are immutable inputs to the score calculation. Use `--add-points` only after collecting a new public point response and verifying its temperature, while the corresponding recent forecast file still exists. The optional `--download` operation retrieves the historic grid subsets, reusing cached station-sized responses. It is unnecessary to reproduce the comparison.

Run `node scripts/verify-elements.mjs --points-only` to recheck the timestamp and value of every wind and rain comparison in the API sample and the [app counts](../../../../src/data/pointAgreement.json). When intentionally extending the sample, regenerate that small table with `--update-points`. Use the same extension procedure for every captured cycle.

The [secondary scorer](../../../../calibration/other_elements.py) and [independent calculation](../../../../scripts/verify-elements.mjs) use the same [block draws](draws.bin.gz). After decompression, the first 120,000 bytes contain 10,000 rows of 12 weekly block selections. The final 60,000 contain 10,000 rows of six fortnightly selections. Each byte gives the zero-based chronological block index. Python regenerates the samples from the original seed. JavaScript checks the file hash before using it. Run `.venv/bin/python calibration/test_elements.py` for tests using synthetic data.

## Historical verification

See the [interpretation](../../../../docs/other-elements.md) for all three outcomes and limits. [Raw grid selections](met-elements.json.gz) hold each requested field. [Paired cases](pairs.csv.gz) preserve all 4,032 scheduled targets for each variable, including exclusions. [Weeks](weeks.csv) and [results](results.json) give the errors, uncertainty and event counts. The earlier [prediction file](../predictions.csv.gz), [station readings](../station.csv.gz) and [temperature grid](../met-nordic.json.gz) supply the remaining inputs.

```sh
.venv/bin/python calibration/test_elements.py
.venv/bin/python calibration/met_elements.py
.venv/bin/python calibration/other_elements.py
node scripts/verify-elements.mjs
```

These commands read the committed data only. The last one is also part of `npm run test:archive`. It checks all timestamp joins, event tables and both resampling intervals without the Python scorer. Historical scores always use the selected operational archive grid.
