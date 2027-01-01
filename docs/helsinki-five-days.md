# Helsinki wind and precipitation over five days

**Wind was a more convincing result than rain.** Over 266 forecast dates, Luoto’s average wind error at Kaisaniemi was 0.82 m/s versus 0.93 m/s for the simple average of available models. The improvement held on each of the five lead days. The hourly amount missed most instances of heavier precipitation. For deciding whether to take rain gear, also check the [three-hour probability results](helsinki-windows.md).

These are **descriptive** comparisons against numerical weather models. No Yle, Foreca, edited FMI or Yr app ranking is possible from them. They use the full [preselected sample](https://github.com/milimithrandir/luoto-weather/blob/900c75e/docs/helsinki-weather-plan.md) of 266 simulated forecasts from 3 April through 24 December 2026. A report issues at 00:55 UTC with input from the previous day’s 12 UTC cycle. The retrospective forecasts omit live service feeds, observations and radar. The wind fit uses only earlier measurements through 25 March 2026. Parts of this weather had been studied previously.

## Wind speed

Each entry is the mean absolute error in m/s. Lower is better. These are hourly wind speeds, separate from the gust forecast.

| Lead         | Shared forecast hours | Luoto | Model average | Lowest-error single product |
| ------------ | --------------------: | ----: | ------------: | --------------------------- |
| 1            |                 5,603 | 0.718 |         0.851 | UK Met Office 0.827         |
| 2            |                 5,507 | 0.725 |         0.892 | UK Met Office 0.909         |
| 3            |                 5,791 | 0.795 |         0.915 | ECMWF AIFS 0.986            |
| 4            |                 5,813 | 0.888 |         0.983 | ECMWF AIFS 1.096            |
| 5            |                 5,790 | 0.957 |         1.025 | ECMWF AIFS 1.191            |
| Full horizon |                29,055 | 0.816 |         0.933 | ECMWF AIFS 1.008            |

At 6 m/s or higher, Luoto detected 1,581 of 3,333 cases and produced 784 false alarms. The mean detected 1,922 with 1,688 false alarms. At 8 m/s Luoto caught only 82 of 474 cases. A small average miss can still leave large errors on the windiest hours. These results describe one urban anemometer and should not be extrapolated to exposed islands.

## Hourly precipitation

Mean absolute error is in mm for the hour, including snow as water equivalent. Amounts are for the hour beginning at the listed time. The observation is the gauge total at the end of that hour.

| Lead         | Shared forecast hours |   Luoto | Model average | Lowest-error single product |
| ------------ | --------------------: | ------: | ------------: | --------------------------- |
| 1            |                 5,754 | 0.08296 |       0.09180 | Météo-France ARPEGE 0.09859 |
| 2            |                 5,648 | 0.10132 |       0.11090 | NOAA GFS 0.10954            |
| 3            |                 5,923 | 0.09926 |       0.10705 | NOAA GFS 0.11246            |
| 4            |                 5,948 | 0.10942 |       0.11928 | DWD ICON 0.12230            |
| 5            |                 5,940 | 0.12081 |       0.13114 | NOAA GFS 0.12069            |
| Full horizon |                29,722 | 0.10266 |       0.11196 | NOAA GFS 0.11371            |

On day five, NOAA GFS was narrowly ahead. On the full comparison Luoto’s precipitation amount missed 712 of the 788 cases with at least 1 mm in the hour. The model average missed 703. At 0.1 mm, Luoto caught 2,386 of 3,592 cases, with 3,482 false alarms. The average caught 2,628 with 4,381 false alarms. These are threshold tests of the amounts. They do not measure forecast probabilities.

### How an unhelpful forecast could win on average error

We added a diagnostic **after seeing the aggregate errors**. Just predicting zero would have an absolute error of **0.07897 mm** per hour, smaller than every full-horizon product in the table. It would also miss all 3,592 wet cases. Root mean squared error puts more emphasis on large misses. That was 0.34207 mm for Luoto, 0.34351 for the mean and 0.37065 for always dry. Neither statistic alone describes whether a shower is caught at the right time. See [every diagnostic including the zero forecast](../artifacts/evaluation/rain-wind/diagnostics.csv).

## Which hours counted?

For each variable and lead period, start with the actual prediction and instrument reading. Include every product that has matched forecasts on at least 90% of scheduled targets. Then keep only the hours shared by all those products, Luoto and the model average. The average itself uses all available screened model values at each hour. This makes the comparison identical within each row. The eligible models vary by lead. The common sample may shrink below 90% after intersection. The full five-day row is calculated independently using the products with sufficient five-day coverage, so its counts do not equal the sum of the separate day rows.

There are 6,384 scheduled pairs per day and 31,920 over all five days. Repeated forecasts can share one observation. The [pairwise table](../artifacts/evaluation/rain-wind/pairwise.csv) covers all 15 products plus the average, including limited and missing products. The [common comparison](../artifacts/evaluation/rain-wind/common.csv) includes signed bias, median error, maximum error and RMSE. The [forecast ledger](https://github.com/milimithrandir/luoto-weather/tree/0858490/artifacts/evaluation/rain-wind) was published before scoring. The app code and a second [verification program](../scripts/verify-products.mjs) reproduce the estimates and comparisons.
