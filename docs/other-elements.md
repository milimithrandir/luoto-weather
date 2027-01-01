# Wind and precipitation at Helsinki Kaisaniemi

**The temperature result holds under the stricter three-test rule. Wind coverage fell short. Hourly precipitation was inconclusive.** The two rain forecasts made different errors. Luoto missed fewer small events but many more hours with at least 1 mm of rain or water equivalent of snow.

We used the same 84 dates and Luoto inputs as the [Helsinki temperature replay](comparison.md). Earlier model comparisons and the temperature result were already known. We [published the additional rules](https://github.com/milimithrandir/luoto-weather/blob/f631646/docs/other-elements-plan.md), [Python scorer](https://github.com/milimithrandir/luoto-weather/blob/888ca9c/calibration/other_elements.py) and [independent check](https://github.com/milimithrandir/luoto-weather/blob/6be19e8/scripts/verify-elements.mjs) before matching the wind and precipitation fields to observations. This follow-up covers the same weather as the first test.

## Hourly error

Each row compares mean absolute error over the hours shared by both forecasts and the corresponding instrument. Different measures have different units, so they cannot be added into one overall score.

| Measure                      | Pairs out of 4,032 | Coverage |  Luoto | MET Norway | Difference | Decision              |
| ---------------------------- | -----------------: | -------: | -----: | ---------: | ---------: | --------------------- |
| Air temperature, °C          |              3,884 |    96.3% | 0.5645 |     0.6831 |    +0.1186 | Lower error for Luoto |
| Wind speed, m/s              |              3,556 |    88.2% | 0.7322 |     1.6666 |    +0.9344 | Insufficient coverage |
| Precipitation, mm in an hour |              3,794 |    94.1% | 0.0904 |     0.0965 |    +0.0061 | Inconclusive          |

Positive differences favour Luoto. The following paired uncertainty intervals account for all three comparisons. The original temperature report also retains its original 95% intervals.

| Measure             | 98.33% interval using weeks | 98.33% interval using fortnights |
| ------------------- | --------------------------: | -------------------------------: |
| Air temperature, °C |          +0.0416 to +0.1980 |               +0.0443 to +0.2051 |
| Wind speed, m/s     |          +0.6168 to +1.3679 |               +0.6515 to +1.2958 |
| Precipitation, mm   |          −0.0018 to +0.0140 |               −0.0021 to +0.0116 |

Only if at least 90% of all targets were paired and both intervals excluded zero on the same side could we report a clear difference. This rule applied in either direction. We resampled all hours in each block together 10,000 times. Only six fortnightly blocks are available. Adjacent forecasts can verify against the same hour. The counts correspond to 1,966 different observed times for temperature, 1,802 for wind and 1,921 for precipitation.

## Missed rain and false alarms

The two thresholds were fixed before this comparison. Water equivalent includes snow. For each threshold we count an event when the **predicted amount** reaches the threshold, in exactly the same way for both forecasts. This does not evaluate probability forecasts.

| Threshold | Forecast   | Hits | Misses | False alarms | Correct below | Critical success index |
| --------- | ---------- | ---: | -----: | -----------: | ------------: | ---------------------: |
| ≥ 0.1 mm  | Luoto      |  626 |    164 |          376 |         2,628 |                  0.537 |
| ≥ 0.1 mm  | MET Norway |  531 |    259 |          229 |         2,775 |                  0.521 |
| ≥ 1 mm    | Luoto      |   18 |    100 |            9 |         3,667 |                  0.142 |
| ≥ 1 mm    | MET Norway |   38 |     80 |           41 |         3,635 |                  0.239 |

At the lower threshold Luoto caught 95 more wet cases and generated 147 more false alarms. At 1 mm it missed 100 of the 118 events. MET Norway missed 80. The critical success index divides hits by hits plus misses plus false alarms. A higher index is better.

Across precipitation amounts, MET Norway was closer on 1,837 pairs, Luoto on 1,176 and 781 were tied. Luoto’s smaller average absolute error can coexist with more individual losses because the **size** of each error matters. The first 24-hour block narrowly favoured MET Norway, 0.0820 versus 0.0824 mm. In the next 24 hours it was 0.1110 versus 0.0985 mm. MET Norway had lower error in four of twelve [individual weeks](../artifacts/evaluation/archives/elements/weeks.csv).

## Measurement and timing

- Both systems target Helsinki city centre and the same FMI instrument, Kaisaniemi. All three comparisons use the [MET Nordic operational grid](https://github.com/metno/NWPdocs/wiki/MET-Nordic-dataset) at the same nearest cell, from the 00 UTC run available by the 00:55 cutoff. Luoto uses the preceding day’s 12 UTC cycles. The historical replay has no live point forecasts, nowcasts or observations. It uses older local data for calibration.
- The missing 1 October run accounts for 48 absent forecasts in each variable. An additional 100 temperature, 428 wind and 190 precipitation cases lacked a valid matching reading. No replacement station or interpolation was used. The lower wind coverage could distort the sample, and errors at this urban anemometer do not represent the whole city. The station measures 10-minute mean wind at 10 m. The grid speed uses the matching valid time. Its average signed error was +1.488 m/s and Luoto’s was −0.070 m/s.
- For precipitation we pair Luoto’s following hour with MET Norway’s one-hour amount ending an hour later and FMI’s preceding-hour gauge total at the same end. We keep calm and dry readings. A point measurement and a grid covering an area may differ during showers.
- The [point forecast check](../artifacts/evaluation/archives/elements/) shows that MET Norway’s Locationforecast point values for precipitation can differ from its own grid even for the same hour and coordinates. The result cannot rank Yr or the other weather apps.
- On the 3,366 rows with all variables available, the Luoto and MET Norway errors respectively were 0.547 and 0.682°C, 0.724 and 1.687 m/s, and 0.099 and 0.104 mm. This smaller intersection is descriptive.

The [complete measurements, forecasts, reasons for gaps, and instructions](../artifacts/evaluation/archives/elements/) allow independent reproduction. No part of this follow-up changes the original model or the pre-issued forecasts.
