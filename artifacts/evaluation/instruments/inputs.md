# Forecasts at seven instrument locations

See the [study plan published in advance](https://github.com/milimithrandir/luoto-weather/blob/324d15b2ed873c03fa3b6025540909a0a2ffdd6b/docs/instruments-plan.md) and [data credits and terms](../../../DATA.md). This issue is separate from the earlier city forecast. Both verify against the same thermometers during overlapping hours.

The [collection and replay script](../../../scripts/instruments.mjs) uses Luoto’s ordinary forecast loader at each [exact station position](../stations/sample.json). A single collection is made per location. The saved files include the normalized inputs, retrieval times, the FMI edited forecast XML and the full MET Norway Locationforecast response where available. Timestamps are UTC. The station adjustment uses the [same coefficients](../stations/fit.json) as the regional test.

The [public issue](https://github.com/milimithrandir/luoto-weather/tree/3815d58a77b8de6cd3c8170bd47c213be2bd1774/artifacts/evaluation/instruments) was collected from 05:14:53 to 05:15:50 UTC on 1 January and published before 06 UTC. All 840 station adjustments and FMI values are present. MET Norway supplied temperatures at 455 exact target hours, including all 147 in the fixed verification window. Its coarser time steps later in the forecast remain gaps between supplied values.

- `forecasts.csv` holds all 840 scheduled forecasts. The columns after `method` are temperatures in °C, before display rounding. The last two columns contain only direct, unmodified point-feed temperatures at their original target times. A blank is missing. The first target for each station is at 06 UTC on 1 January 2027, and the final one is at 05 UTC on 6 January.
- `method` describes how the separate station estimate was produced. The value `adjusted` means the station-specific calculation was available. The value `general` means it fell back to the general blend. A missing estimate is marked `missing`.
- `manifest.json` contains site coordinates and identifiers, input hashes, point retrieval hours, issue times when available, the station supplying the latest local observation, counts of adjustments and the forecast CSV hash.
- Each `<site>.json.gz` is a GZIP-compressed JSON record. The `point` section retains the two point responses and their URLs. The `bundle` section is the app input with the original 1 January retrieval time and public model fields.
- Verification uses the existing [FMI readings](../measurements.json). `pairs.csv` retains each original prediction and adds the pairing status and observed temperature, if available. `scores.json` reports the preselected 21-hour window and the full issue separately. A value of `null` means there is no matched score yet. Raw observations may change when the provider issues corrections.

## Offline checks

From the repository root with dependencies installed, run the following.

```sh
node --test test/instrument-score.test.mjs
node scripts/instruments.mjs
node scripts/instrument-score.mjs
python3 calibration/instrument_check.py
```

The first command exercises the score rules with synthetic cases. The second verifies input hashes and re-parses the two direct forecasts, repeats all three Luoto calculations and compares the values to the issued file. The third rebuilds the pairing ledger and both score tables. The fourth command independently parses the original XML and JSON point forecasts and checks the coordinates, observation choice, missing values, bias and absolute errors. It needs only Python 3.11 or newer. All scores use the immutable forecast CSV, even on a processor where trigonometric functions differ very slightly.

Only the original collection needs `capture` and `seal`. These commands refuse to overwrite forecasts or issue a forecast after its deadline. The [score calculation](../../../scripts/instrument-score.mjs) accepts `--write` to refresh verification output from a later observation file. It cannot change the predictions.
