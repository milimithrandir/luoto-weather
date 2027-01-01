# Why Luoto kept its original gust forecast

**The test correction missed more strong gusts.** The average miss fell from 1.56 to 1.42 m/s, and the correction overestimated gusts less on average. On the first forecast day alone, the original detected 42 of the 79 hourly peaks that reached 15 m/s. The correction detected only 20. Both forecasts were far from reliable for the strongest gusts. The separate three-hour probability experiment lacked enough complete observations.

The five-day report keeps its original gust estimates, conservative planning limits and links to [official warnings](https://en.ilmatieteenlaitos.fi/warnings). These are tests of the model blend in Helsinki. They do not compare warning services or reproduce a complete forecast from Yle, Yr or FMI.

## What was known and when

We [published the protocol](https://github.com/milimithrandir/luoto-weather/blob/8499db2/docs/helsinki-gust-plan.md) before gathering the gust inputs. We already knew the results for sustained wind and precipitation in the same period. The test period was new for gust verification, but it was familiar weather in a familiar city.

1. Fit lead-specific corrections to earlier forecasts and complete observations ending by 25 March 2026 at 23 UTC. The [training files](https://github.com/milimithrandir/luoto-weather/tree/d1e4c09/artifacts/evaluation/gusts) include 19,097 complete hours out of 19,559.
2. Keep the 266 starts from 3 April through 24 December 2026. Use only the previous day's noon model runs, a decision at 00:55 UTC and the same 120 hourly targets. [Publish every forecast](https://github.com/milimithrandir/luoto-weather/commit/09c09b0) and its checksum before retrieving the test gusts. This retrospective replay cannot tell us what appeared on a phone on those dates.
3. For each hour at FMI Helsinki Kaisaniemi, find the largest of the [six consecutive ten-minute peak gusts](https://www.ilmatieteenlaitos.fi/neuvoja-havaintosuureisiin). Omit the hour if any reading is missing. Require all 18 readings for three hours. The general wind score uses a **ten-minute mean** taken once an hour. It answers a different question.
4. Calculate both sets of results in Python and independently repeat the forecast and scoring calculations in JavaScript. Keep the release decision for each estimate separate.

## Peak speed over the next hour

Of 31,920 scheduled hourly forecast cases, 29,275 had a complete measurement (91.7%). They represented 5,950 distinct hours. The same hour may be forecast at five leads. All 576 fallbacks to the original forecast stayed on the ledger, including 464 with a complete observation. Both kinds of error below are in m/s. Lower is better.

| Forecast                 | Average absolute miss | Root mean square error | Mean forecast minus observation | Largest absolute miss |
| ------------------------ | --------------------: | ---------------------: | ------------------------------: | --------------------: |
| Original provider median |                 1.560 |                  2.072 |                          +0.363 |                 12.40 |
| Simple offset            |                 1.561 |                  2.100 |                          +0.137 |                 12.73 |
| Test correction          |                 1.416 |                  1.893 |                          +0.064 |                 11.03 |

The test correction had lower average error on all five forecast days and 35 of the 38 issue weeks. The average difference was 0.144 m/s. Paired 97.5% intervals for the reduction were 0.102–0.191 m/s under seven-day blocks and 0.099–0.196 m/s under fourteen-day blocks. We resampled issue dates in blocks 20,000 times per block length and used the prespecified adjustment for two primary questions.

| Forecast day | Cases | Original average miss | Test average miss | Original hits ≥15 m/s | Test hits ≥15 m/s | Observed cases ≥15 m/s |
| ------------ | ----: | --------------------: | ----------------: | --------------------: | ----------------: | ---------------------: |
| 1            | 5,854 |                 1.257 |             1.011 |                    42 |                20 |                     79 |
| 2            | 5,854 |                 1.367 |             1.200 |                    42 |                14 |                     79 |
| 3            | 5,854 |                 1.514 |             1.410 |                    24 |                13 |                     79 |
| 4            | 5,856 |                 1.748 |             1.626 |                    18 |                 9 |                     85 |
| 5            | 5,857 |                 1.914 |             1.831 |                    13 |                 3 |                     85 |

**Two safeguards failed.** At 10 m/s the critical success index fell from 50.9% to 49.9%. This is hits divided by hits, misses and false alarms combined. At 15 m/s the share detected dropped from 34.2% to 14.5%. There were just 85 distinct hours reaching 15 m/s and only three reaching 20 m/s.

| Threshold | Original hits / misses / false alarms | Test hits / misses / false alarms |
| --------- | ------------------------------------: | --------------------------------: |
| ≥8 m/s    |                 8,877 / 2,192 / 3,415 |             8,191 / 2,878 / 2,410 |
| ≥10 m/s   |                 4,099 / 1,575 / 2,373 |             3,371 / 2,303 / 1,084 |
| ≥12 m/s   |                   1,412 / 912 / 1,401 |                 913 / 1,411 / 402 |
| ≥15 m/s   |                       139 / 268 / 255 |                     59 / 348 / 18 |
| ≥20 m/s   |                            0 / 15 / 0 |                        0 / 15 / 0 |

The common set for the separate model check contained 28,837 forecasts. The test correction averaged 1.404 m/s error there, versus 1.549 for the original, 1.498 for the product mean and 1.734 for the UK Met Office model, the lowest-error individual product with sufficient coverage on that common set. The [pairwise scores](../artifacts/evaluation/gusts/pairwise.csv) include products with lower coverage. This secondary result cannot reverse the two failures.

## Will a gust reach 10 m/s in three hours?

**Insufficient coverage.** We could check 8,932 of 10,640 windows (83.9%). The minimum was 90%. Of the 1,708 missing comparisons, 192 lacked a forecast and 1,516 more lacked complete measurements. The gaps were uneven. In November only 440 of 720 hours had all six readings, compared with 718 of 720 in June. It would be misleading to assume the missing weather was calm.

The available comparisons covered 1,841 distinct periods. Of 8,932 forecast cases, 2,333 reached 10 m/s. The Brier score averages squared probability errors. It improved from 0.1164 for the provider vote to 0.1040 for the local estimate. The simpler calibration scored 0.1078 and the training frequency 0.1938. The 97.5% intervals for the improvement over the vote were 0.0088–0.0161 and 0.0090–0.0164 for seven- and fourteen-day blocks.

A probability can improve while missing more events at a particular decision threshold. At a 25% cutoff, the local estimate had 1,869 hits, 464 misses and 1,024 false alarms. The vote had 2,016 hits, 317 misses and 1,789 false alarms. We retained the original cutoffs, the [per-bin frequencies](../artifacts/evaluation/gusts/reliability.csv) and the coverage requirement.

[Raw data and reproduction commands](../artifacts/evaluation/gusts/) · [All thresholds and decisions](../artifacts/evaluation/gusts/results.json) · [Data credits](../DATA.md)
