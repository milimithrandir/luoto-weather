# Helsinki gust forecasts

The [test plan](https://github.com/milimithrandir/luoto-weather/blob/8499db2/docs/helsinki-gust-plan.md) was published before acquiring the archived gust forecasts. It describes the two decisions and specifies when a new estimate must stay out of the report. The [first manifest](fixed.sha256) identifies the original protocol and inputs. The [second](methods.sha256) covers training, prediction, scoring and the independent checks.

**Both candidate estimates failed their release criteria.** The hourly adjustment had lower mean absolute error across all five leads, yet detected just 59 of 407 forecast cases with a gust of at least 15 m/s. The original detected 139. The three-hour probability calculation had insufficient complete observations for the prespecified coverage rule. The app keeps its original gust display and warnings.

- [Forecast ledger published before verification](https://github.com/milimithrandir/luoto-weather/commit/09c09b0) · [checksums](predictions.sha256) · [gust measurements](observations.json.gz)
- [Primary results, all days and decisions](results.json) · [paired hourly forecasts](hourly-pairs.csv.gz) · [paired three-hour forecasts](windows-pairs.csv.gz)
- [Weekly results](weeks.csv) · [probability calibration](reliability.csv) · [common hours](common.csv) · [pairwise scores](pairwise.csv) · [model detection counts](detections.csv)

## Reconstructing the peaks

Readings come from the Finnish Meteorological Institute's [open data service](https://en.ilmatieteenlaitos.fi/open-data) for Helsinki Kaisaniemi, identifier 100971. [Each gust covers the previous ten minutes](https://www.ilmatieteenlaitos.fi/neuvoja-havaintosuureisiin). A forecast for 14:00–15:00 uses the largest measurement at **14:10, 14:20, 14:30, 14:40, 14:50 and 15:00**. Missing readings remove the whole peak from scoring. The six records are consecutive and the 14:00 reading belongs to the previous hour. Three hours require all 18 readings.

Forecast inputs are from [Open-Meteo](https://open-meteo.com/). Gusts are in m/s and stamped with the **end** of the hour. The archived runs target 60.1699° N, 24.9384° E. This is the city-centre forecast point used throughout the project, a short distance from the instrument. All timestamps in this study are UTC. Both sources are available under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). [Full data credits](../../../DATA.md) cover the model producers, subsetting, unit conversion and forecast processing.

## Reproduction

The Python fit needs the original Helsinki model inputs from the [verification bundle](https://github.com/milimithrandir/luoto-weather/releases/tag/v1.0.0). Extract the bundle at the project root and use the exact [calibration dependencies](../../../calibration/requirements.txt). Prediction uses the 266 [original archives](../rain-wind/) and adds only gusts for the same model initialisations. It never substitutes recent official forecasts or uses the verification readings.

- `python calibration/gust_inputs.py` checks the forecasts, coverage and training measurements. Its optional `--download` reconstructs missing raw inputs, consuming a public API allowance. No other step requires that option.
- `python calibration/gust_fit.py` refits the hourly and three-hour models. A zero-based entry in a training gap list marks an hour where no eligible product supplied that covariate. The origin is 00 UTC on 1 January 2024. The list is separate for each covariate and lead.
- `python calibration/gust_predict.py` reproduces the forecasts at all scheduled times without opening the test observations. Each hourly prediction records whether the original estimate had to be retained. No incomplete probability is filled.
- `node scripts/verify-gusts.mjs` checks each training count and repeats inference with the application code. It reads no test observations.
- `python calibration/gust_readings.py` verifies the three manifests and checks the published verification data for exact station identity and timestamps. Its optional `--download` fetches missing gust readings only after checking the prediction files.
- `python calibration/gust_score.py` computes the paired comparisons from the separate verification file. `node scripts/verify-gust-scores.mjs` calculates every peak from the ten-minute measurements and independently checks the reported scores and decisions.

Training, prediction and scoring compare with archived outputs by default. Their `--write` flag can create missing outputs during reproduction, but will not overwrite a different result. Forecast dates, station, thresholds, missingness and statistical procedure stay fixed regardless of which system has a lower error.
