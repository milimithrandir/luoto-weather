# Helsinki forecast comparison

**Luoto had 17.4% lower mean absolute temperature error than MET Norway’s 1 km Nordic forecast in this 48-hour replay.** It also had lower temperature error than all eight qualifying model products on the hours shared across the full five days. These are historical results at one station. Wind and rain tell a different story at some leads.

This page distinguishes the historical replay from the [January forecasts published in advance](#issued-forecasts). [Yle’s published comparison](https://yle.fi/a/74-20259000) groups provider scores by region. We could not recover the individual forecast values and times needed for a direct, paired comparison with Yle from that chart. [Ilma’s Helsinki table](https://ilma.io/accuracy/helsinki/) and its [published statistics](https://ilma.io/api/stats) also summarise different samples. Comparing these averages to our own would mix dates, locations or forecast times. The scores here do not rank the Yle, Yr or FMI apps.

## How to audit the comparison

1. Check the [locked protocol](https://github.com/milimithrandir/luoto-weather/blob/72e549ab19186c406a22951acd838f96a3586565/docs/comparison-plan.md), including the forecast code hashes and all scoring rules.
2. Inspect the [10,080 replay targets and separate observations](https://github.com/milimithrandir/luoto-weather/tree/880fb15/artifacts/evaluation/archives) and [scorer](https://github.com/milimithrandir/luoto-weather/tree/d3e7785/calibration) committed before scoring.
3. See the [archived inputs, every forecast pair, and replay commands](../artifacts/evaluation/archives/). Run `npm run test:archive` for the independent JavaScript check. The [Python calculation](../calibration/comparison.py) also reproduces the uncertainty intervals.

The local temperature model was fit using observations through 23 September 2026. The test starts in October. We had already analysed this autumn in the [earlier calibration study](verification.md), including a nominal 24-hour MET Nordic series from Open-Meteo. The separate comparison against MET Norway’s own archive was specified before extracting its temperatures. The fixed plan lets readers check for changes to dates or metrics. The same autumn weather appears in both studies.

## A named operational forecast

[MET Norway’s forecast documentation](https://github.com/metno/NWPdocs/wiki/MET-Nordic-dataset) identifies its post-processed 1 km Nordic product as the basis for forecasts on Yr. This grid supplies short-range temperature guidance to [Locationforecast](https://docs.api.met.no/doc/locationforecast/FAQ). We used the original forecast grids from [the MET archive](https://thredds.met.no/thredds/catalog/metpparchive/catalog.html). The API and Yr can apply additional processing and use different updates or altitudes.

Both forecasts target central Helsinki at 60.1699° N, 24.9384° E. We checked them against the exact same hours at [FMI Helsinki Kaisaniemi](https://en.ilmatieteenlaitos.fi/open-data), station 100971, 0.68 km away. We sampled 84 consecutive forecast dates from 1 October through 23 December 2026. The cutoff on each date was 00:55 UTC. The first target was 01:00 UTC and the last was 00:00 UTC two days later.

MET Norway received the benefit of its newer 00 UTC forecast. It had to be created by the cutoff. Luoto used only the previous day’s 12 UTC cycle of archived products to allow time for slower global releases. Both forecasts were evaluated as of the same decision time. Initialisation times are known, but historical arrival times on a device cannot be reconstructed for every input. Luoto ran in its archived-input mode without current observations or the separate edited FMI, MET Norway, radar and ensemble feeds. The replay contains shared model information, including an older Nordic forecast.

| Hourly targets    | Matched pairs |   Luoto MAE | MET Norway MAE | Difference favouring Luoto |
| ----------------- | ------------: | ----------: | -------------: | -------------------------: |
| 1–24              |         1,942 |     0.519°C |        0.624°C |                    0.105°C |
| 25–48             |         1,942 |     0.610°C |        0.742°C |                    0.133°C |
| **1–48, primary** |     **3,884** | **0.564°C** |    **0.683°C** |                **0.119°C** |

MAE is the average absolute distance from the observed temperature. Luoto was closer on 2,207 cases (56.8%). MET Norway was closer on 1,677. Luoto lost the weeks beginning 8 October and 19 November. The [weekly scores](../artifacts/evaluation/archives/met-weeks.csv) include both.

| Error measure                     |    Luoto | MET Norway |
| --------------------------------- | -------: | ---------: |
| Within 1°C                        |    85.3% |      78.6% |
| Mean signed error                 | −0.145°C |   +0.240°C |
| Root mean square error            |  0.739°C |    0.933°C |
| 90th percentile of absolute error |  1.160°C |    1.508°C |
| Worst absolute error              |  4.691°C |    5.424°C |

**Coverage.** 3,884 of 4,032 possible pairs (96.3%) were scored. MET’s [1 October catalogue](https://thredds.met.no/thredds/catalog/metpparchive/2026/10/01/catalog.html) had no midnight run, excluding 48 pairs. Missing observed temperatures excluded another 100. No later forecast or alternative station filled a gap. There were 1,966 distinct valid hours across 83 matched forecast dates. A reading can verify forecasts issued on consecutive days.

**Uncertainty.** The estimated advantage was 0.119°C. The paired 95% resampling interval was **0.055 to 0.183°C** using seven-day blocks and **0.059 to 0.190°C** using 14-day blocks. Both cleared zero. We sampled whole blocks of issue dates 10,000 times, preserving all forecasts and observations together. There were only 12 weekly blocks or six two-week blocks. Shared weather patterns, repeated target hours and this particular autumn limit what the intervals say about future performance.

**Location sensitivity.** The difference stayed positive with all three pre-specified alternatives. It was 0.115°C using bilinear interpolation, 0.108°C adjusting from the 27 m grid cell to the 40 m height of the point API, and 0.093°C at the cell nearest the station. These checks do not replace the primary result. See the [complete statistics](../artifacts/evaluation/archives/comparison.json).

### What about wind and precipitation?

In the [three-variable follow-up](other-elements.md), the temperature difference remained clear after accounting for three tests. Only 88.2% of forecast pairs had wind readings, below the required 90%. Precipitation error was 0.0904 mm for Luoto and 0.0965 mm for the Nordic grid, with both intervals crossing zero. For hours with at least 1 mm of rain or water equivalent of snow, Luoto caught 18 of 118 events and MET Norway caught 38. Luoto made fewer false alarms at that threshold.

### Does the grid match the point forecast?

The separate [point service check](../artifacts/evaluation/archives/point/) uses the identical coordinate and 48-hour selection. Across the first three saved updates between 31 December and 1 January, **144 of 144** grid values agreed with the point API at its 0.1°C precision. The mean absolute gap before rounding was 0.024°C. These are recent live grids, outside the four daily cycles stored long term. This checks the choice of cell independently of the weather. It cannot establish exact reproduction of the historical point service, a user-selected altitude or Yr’s display.

**Direct archive check.** The 06 UTC operational file on 1 January 2027 was also available in the recent stream. The [point forecast](../artifacts/evaluation/archives/point/20270101T06Z.json.gz) and the [operational archive](../artifacts/evaluation/archives/elements/point/20270101T06Z.json.gz) agreed on 48/48 temperatures and 48/48 wind speeds to the service’s precision. Only 35/48 precipitation amounts agreed to within 0.05 mm. The [paired records](../artifacts/evaluation/archives/elements/point-values.csv) show why agreement on wind or temperature cannot justify calling the historical rain forecast a replay of the public point forecast.

### Can rounding or overlapping hours explain the result?

These are [additional checks specified after the primary result](https://github.com/milimithrandir/luoto-weather/blob/548fea2/docs/robustness-plan.md). The [26 rows](../artifacts/evaluation/archives/robustness.csv) use the same pairs. They describe this sample and cannot supply an independent confirmation.

| Check                                |           Units | Luoto MAE | MET Norway MAE |
| ------------------------------------ | --------------: | --------: | -------------: |
| Both to nearest tenth of a degree    | 3,884 forecasts |   0.564°C |        0.684°C |
| Both to nearest degree               | 3,884 forecasts |   0.618°C |        0.737°C |
| Only Luoto rounded to a whole degree | 3,884 forecasts |   0.618°C |        0.683°C |
| Equal weight per distinct hour       |     1,966 hours |   0.570°C |        0.690°C |
| Only newest forecast per hour        |     1,966 hours |   0.526°C |        0.634°C |
| Only oldest forecast per hour        |     1,966 hours |   0.613°C |        0.746°C |
| Alternate issue dates from 1 October | 1,918 forecasts |   0.548°C |        0.677°C |
| Alternate issue dates from 2 October | 1,966 forecasts |   0.580°C |        0.689°C |
| Equal weight per issue date          |        83 dates |   0.577°C |        0.696°C |

Each alternate-date sequence has no repeated observations. The third row intentionally puts Luoto at a precision disadvantage. Luoto was closer on average on 50 issue dates and MET on 33. Dropping any one of the twelve weeks left a difference of 0.099 to 0.135°C in Luoto’s favour.

A hypothetical recent bias correction used only [earlier observations](../artifacts/evaluation/archives/offsets.csv) at least a day old. Adjusting MET alone increased its average error from 0.683 to 0.704°C. The same procedure reduced Luoto’s error from 0.564 to 0.557°C. These are diagnostic variants. The comparison above still uses the original forecasts.

### What if an input is late or unavailable?

The [additional checks](input-sensitivity-plan.md) reused the original 3,884 pairs. The [full results](../artifacts/evaluation/archives/input-sensitivity.csv) show both days and all twelve weeks for every case. The primary forecast remains unchanged.

| Version of the forecast                         | Mean absolute error | Difference in Luoto’s favour versus MET Norway |
| ----------------------------------------------- | ------------------: | ---------------------------------------------: |
| Original                                        |             0.564°C |                                        0.119°C |
| Luoto from a day earlier for the same targets   |             0.671°C |                                        0.012°C |
| Excluding the earlier MET Nordic input          |             0.584°C |                                        0.100°C |
| Excluding all three short-range regional inputs |             0.620°C |                                        0.064°C |
| MET Norway’s 00 UTC forecast                    |             0.683°C |                                              — |

**A full day of extra delay erased 90% of the advantage.** The older forecast lost four weeks, including two by more than 0.20°C. This scenario uses the forecast as it stood 24 hours earlier, including the longer lead time. We do not have a record of the precise delivery times of each historical input.

The model still had lower average error after dropping any one current input family. Those checks retain the same training data and coefficients. The systems use some of the same upstream observations and models. None of these follow-ups is an independent replication.

### Below-zero air temperature

Luoto missed **31 of 484** forecasts verifying below 0°C, while MET Norway missed **88**. Luoto also produced **32 false alarms**, against **9** for MET. The [full counts](../artifacts/evaluation/archives/freezing.csv) give critical success indices of 0.878 and 0.803 respectively. This event uses unrounded air temperatures. It does not measure road icing.

## Five-day comparison on common hours

The Nordic archive has too short a horizon to answer this question. We used all products with temperature values for at least 90% of the 10,080 targets. For each variable we required a valid station reading, Luoto estimate and value from **every** qualifying product at that time. The simple average includes every available model for that hour. Lower is better.

| System               | Temperature °C | Wind speed m/s | Precipitation mm per hour |
| -------------------- | -------------: | -------------: | ------------------------: |
| Matched cases        |          8,977 |          8,285 |                     8,649 |
| **Luoto**            |      **0.741** |      **0.862** |                 **0.110** |
| Simple model average |          0.876 |          0.958 |                     0.116 |
| ECMWF IFS            |          0.963 |          1.220 |                     0.127 |
| DWD ICON             |          0.977 |          1.144 |                     0.123 |
| UK Met Office        |          1.078 |          1.082 |                     0.146 |
| ECMWF AIFS           |          1.109 |          1.020 |                     0.126 |
| NOAA GFS             |          1.233 |          1.266 |                     0.120 |
| NOAA AIGFS           |          1.285 |          1.287 |                     0.121 |
| AIFS ENS Europe      |          1.451 |          1.250 |                     0.128 |
| ECCC GEM             |          1.646 |          1.223 |                     0.153 |

Day five covers the last 24 hourly targets. Temperature MAE was **0.955°C** for Luoto, **1.143°C** for the simple average and **1.330°C** for ECMWF IFS, the strongest individual product on those hours. For day-five precipitation, **ECMWF IFS was better** at 0.138 mm per hour against 0.140 for Luoto. On the final wind target alone the simple average scored 1.164 m/s against Luoto’s 1.170 m/s. The final precipitation target lacked a complete following-hour forecast.

These are descriptive comparisons of the same hours. They use the full hourly tracks, distinct from the daily high and low estimates in the app. Each 24-hour block begins at 01 UTC. The 120th target is 119 hours and five minutes after the cutoff. The [full table of 525 comparisons](../artifacts/evaluation/archives/five-days.csv) includes every product and horizon, even those with sparse or absent coverage. Shared model inputs and multiple comparisons make these unsuitable for a blanket ranking.

## Outside Helsinki

A [separate test of seven fixed stations](regional.md) uses 54 nonoverlapping five-day forecasts from April through December 2026. We published all 45,360 predictions before retrieving the test observations. The new station adjustment had 17.6% lower hourly temperature error than MET Norway’s grid in the first 48 hours and 20.1% lower error than ECMWF IFS over five days. MET Norway did better on 10 of 54 issue dates. The adjustment applies to those seven instrument locations only.

## Issued forecasts

The [January field study](verification.md#3-forecasts-saved-before-verification) compares the app’s actual issued estimates with FMI’s edited forecast and MET Norway’s point API. The forecasts were [published before their first target](https://github.com/milimithrandir/luoto-weather/commit/786c3558852bc51fa50dbfbf87ddf193792d6cfd). [Helsinki results](../artifacts/evaluation/helsinki/) include all 68 scheduled measurements at Kaisaniemi and their three corresponding predictions. The [fixed window](../artifacts/evaluation/helsinki/forecast.csv) excludes the hour already seen when the comparison rules were written. The [scope change](helsinki-scope.md) kept all the original Helsinki times. One forecast cannot establish performance across seasons.

A second [issued forecast at seven exact instrument positions](https://github.com/milimithrandir/luoto-weather/tree/3815d58a77b8de6cd3c8170bd47c213be2bd1774/artifacts/evaluation/instruments) compares the additional station estimate, the unadjusted model blend, the complete Luoto report and both direct point feeds. It uses the [same thermometers over 21 overlapping hours](../artifacts/evaluation/instruments/). We keep it separate because the issue times and coordinates differ and the weather is shared.
