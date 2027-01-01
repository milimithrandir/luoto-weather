# Helsinki forecast alignment

The 1 January 2027 comparison checks the **timing and extraction** of wind and precipitation before evaluating 38 weeks of forecasts. Both sides are predictions from the same 00 UTC HARMONIE MEPS cycle. No measured weather is involved.

- The original [FMI model response](../meps/point.json.gz) for 60.1699° N, 24.9384° E has result time 03:03:07 UTC and server timestamp 04:01:51 UTC. It came from the HARMONIE endpoint, separate from the edited point forecast.
- [MET Norway's archive](https://github.com/metno/NWPdocs/wiki/MEPS-AA-archive-strategy) supplies the raw [2 × 2 subset and query URL](point.json.gz) for control member 00. The [extraction code](../../../calibration/meps_weather.py) checks the projected cell, fields, levels and timestamps. We chose the interpolation in the [published plan](https://github.com/milimithrandir/luoto-weather/blob/ba8c4b3/docs/meps-weather-plan.md) before downloading the wind and precipitation values.
- Each [CSV row](point.csv) starts at the stated UTC time. It compares speed at that time, in m/s, and precipitation over the following hour, in mm of water. For the latter, use the FMI field at the end of the hour and the grid increase in accumulated precipitation. Shifts compare a row to the preceding or following grid interval, wherever both exist.

| Field | Paired | Mean absolute difference | Maximum | Grid 1 h earlier, mean | Grid 1 h later, mean |
| --- | ---: | ---: | ---: | ---: | ---: |
| Wind speed (m/s) | 48/48 | 0.1655 | 0.2745 | 0.6274 | 0.6331 |
| Precipitation (mm) | 47/48 | 0.0207 | 0.1146 | 0.0829 | 0.0906 |

Both unshifted series agree more closely with the point forecast than either shift. **The archive and point forecasts differ.** Interpolating wind vectors gave a mean difference of 0.1660 m/s. Using only the nearest grid value gave 0.5639 m/s and 0.0123 mm. We retain bilinear interpolation of speed and of the four precipitation increments.

At 00–01 UTC on 2 January, two corner accumulations decreased by about 0.001 mm. Such a tiny decrease could be a quantisation effect. The locked rule treats any negative increment as missing, so the rain comparison omits this hour. Wind remains available. No clipping, replacement or timing changes.

To reproduce from the repository root, run `.venv/bin/python calibration/meps_weather.py`. The no-argument command checks the stored files offline. [Source credits and terms](../../../DATA.md) apply. The forecasts have been subsetted and interpolated. No endorsement by FMI or MET Norway is implied.
