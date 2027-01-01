# Helsinki compared with the HARMONIE MEPS control member

**In this historical test the local model-only Luoto forecast had 18.5% lower mean absolute temperature error over 48 hours.** We compared it with the control member of [HARMONIE MEPS, a model used by FMI](https://www.ilmatieteenlaitos.fi/avoin-data-saaennustedata). The edited FMI forecast and the forecasts delivered by Yle or Yr can differ. This result is for temperature. It says nothing about which forecast is best for rain or wind.

Both forecasts target central Helsinki. For each of 84 dates from 1 October through 23 December 2026 the cutoff was 00:55 UTC. Luoto used models initialised at noon the previous day, without live service forecasts or current readings. MEPS used the control forecast from 21 UTC, nine hours newer. The test matched each prediction to the same thermometer at Helsinki Kaisaniemi. Only Helsinki was scored, following the [change of scope](helsinki-scope.md) before acquiring the Helsinki test fields.

| Period       | Matched |   Luoto |    MEPS | Lower error by |
| ------------ | ------: | ------: | ------: | -------------: |
| 1–24 hours   |   1,942 | 0.519°C | 0.642°C |        0.122°C |
| 25–48 hours  |   1,942 | 0.610°C | 0.744°C |        0.134°C |
| All 48 hours |   3,884 | 0.564°C | 0.693°C |        0.128°C |

The average difference uses unrounded forecasts. Luoto was closer on 2,174 hours and MEPS on 1,710. When grouped by forecast date the split was 56 to 27. Luoto averaged 0.145°C too cold and MEPS 0.099°C too warm. The largest errors were 4.69°C and 7.07°C respectively. The same 3,884 pairs were available for the [MET Nordic comparison](comparison.md). Related systems and overlapping weather mean these do not constitute two independent tests.

## How robust is the difference?

- The 21 UTC run for the first cutoff was late. The latest modification in its set of individual forecast steps was 03:17 UTC, after the 00:55 cutoff. We excluded all 48 targets. Another 100 pairs had missing observations. Coverage was 96.3% of the 4,032 scheduled targets.
- The [published rules](https://github.com/milimithrandir/luoto-weather/blob/094082f9ec3c96ac0a50edc99ce1076868101a8b/docs/meps-plan.md) require 90% coverage and both paired block intervals on the same side of zero. We kept the conservative 97.5% intervals. The estimated gain was 0.043 to 0.223°C in seven-day blocks and 0.040 to 0.252°C in 14-day blocks. There are just six distinct 14-day blocks. The intervals reflect sampling variation within this season.
- The primary comparison interpolates between the four neighbouring 2.5 km grid nodes. Using only the nearest grid point reduced the gain to 0.124°C. Rounding both main forecasts to a tenth of a degree gave a gain of 0.128°C.
- Luoto had earlier local calibration data. The MEPS control is one numerical forecast used in a wider system. Its fields can differ from the [FMI model point service](../artifacts/evaluation/meps/) and the public weather report. On one January issue in Helsinki the mean absolute temperature difference between the archived grid estimate and the model point forecast was 0.053°C.

The weather and Luoto predictions were known before we specified this extra comparison. We [fixed the protocol](meps-plan.md), [implementation](https://github.com/milimithrandir/luoto-weather/tree/b05f1e1/calibration) and [Helsinki scope](https://github.com/milimithrandir/luoto-weather/blob/d5d39fa/docs/helsinki-scope.md) before scoring the archived fields. A separate [verification program](../scripts/verify-meps.mjs) checked the original responses, timestamps, 4,032 targets and all variants. The [archive](../artifacts/evaluation/meps/) includes source data and replication instructions.
