# HARMONIE MEPS temperatures

## How closely does the archive follow the Finnish model point service?

FMI’s public MEPS model is one option in Luoto’s **Compare** view. The separately edited FMI forecast is another. See the [operational model description](https://www.ilmatieteenlaitos.fi/avoin-data-saaennustedata), [MEPS archive documentation](https://github.com/metno/NWPdocs/wiki/MEPS-AA-archive-strategy), [comparison plan](../../../docs/meps-plan.md) and [source licences](../../../DATA.md).

The [432 individual values](point.csv) compare archived 2 m temperature to the original FMI HARMONIE point responses at nine city and village coordinates. All times are UTC. The [input archive](point.json.gz) includes the XML responses, grid subsets, metadata and source URLs. We used the first 48 hours after 00 UTC on 1 January 2027, including times before the requests. Both inputs used the same initialization at each location, 00 UTC in Helsinki and the prior evening’s 21 UTC cycle at the eight other locations. This checks correspondence of two products, without any weather observations.

| Forecast point        | Bilinear gap, °C | Nearest gap, °C |
| --------------------- | ---------------: | --------------: |
| Helsinki              |            0.053 |           0.084 |
| Turku                 |            0.064 |           0.189 |
| Tampere               |            0.048 |           0.049 |
| Kuopio                |            0.036 |           0.052 |
| Vaasa                 |            0.060 |           0.079 |
| Oulu                  |            0.062 |           0.080 |
| Rovaniemi             |            0.054 |           0.109 |
| Kilpisjärvi           |            0.269 |           0.719 |
| Utsjoki               |            0.535 |           0.614 |
| **Mean absolute gap** |        **0.131** |       **0.219** |

Bilinear interpolation was within 0.05°C of the reported point value for 186 of 432 hours and differed by as much as 1.476°C. The nearest grid node was within 0.05°C for 115 of 432 and differed by up to 1.633°C. One issue per location cannot establish equivalence. The study compares Luoto with the control member in the archive and treats the FMI model point service separately.

Reproduce this check offline from the project root using `.venv/bin/python calibration/meps_points.py` with the [calibration dependencies](../../../calibration/requirements.txt).

## Historical verification

**Only Helsinki was scored.** See the [Helsinki-only scope decision](../../../docs/helsinki-scope.md) and [results and limitations](../../../docs/meps.md). The earlier multi-location point check above is about grid correspondence. It contributes no extra weather observations.

The [published protocol](https://github.com/milimithrandir/luoto-weather/blob/094082f9ec3c96ac0a50edc99ce1076868101a8b/docs/meps-plan.md) and [fixed inputs](fixed.sha256) precede extraction of the MEPS temperatures on the comparison dates. The [archive reader](../../../calibration/meps_archive.py) makes a local copy of each requested field. An HTTP 404 is recorded as a missing file. Transient errors cause retries or stop the download. They never turn into omitted samples.

The day-level catalogue identifies the 21 UTC surface control member for the previous evening. Inside the member catalogue we check the time each individual lead file was last modified. Using the aggregate catalogue alone might miss a late forecast step. Consecutive leads 4 through 51 must all pass the check, alongside the member’s creation time. The [reader](../../../calibration/meps.py) validates the projection, native coordinates, units, initialization and all 48 timestamps before interpolation.

The [scoring program](../../../calibration/meps_score.py) reads the old dated forecast ledgers. It compares the preselected Helsinki forecasts with the control member. We include the postprocessed Nordic product for context on their shared hours. The [Helsinki draws](draws.bin.gz) are one byte per zero-based chronological block, 10,000 rows of 12 seven-day blocks followed by 10,000 rows of six fourteen-day blocks. The regional comparison was cancelled before scoring.

The offline tests intentionally shift the timestamp, remove a forecast step, submit a late update, corrupt the coordinate and change a unit or member. They also exercise the entire selection with all reference hours missing.

```sh
.venv/bin/python calibration/test_meps.py
.venv/bin/python calibration/test_meps_score.py
.venv/bin/python calibration/meps_archive.py
.venv/bin/python calibration/meps_score.py
npm run test:meps
```

[Saved responses](archive.json.gz) · [Issue eligibility](manifest.csv) · [Every target](pairs.csv.gz) · [By date](by-date.csv) · [Variants](scores.csv) · [Decision](results.json)
