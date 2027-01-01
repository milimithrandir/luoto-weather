# Temperature at seven Finnish stations

**Over 48 hours, the new station forecast had 17.6% lower mean absolute error than MET Norway’s 1 km Nordic forecast. Over five days it had 20.1% lower error than ECMWF IFS.** This replay covers 54 forecasts at each of seven fixed instruments outside Helsinki. The measured improvement over Luoto’s general forecast was 11.7% across five days. The result qualifies the station estimates for separate display at those seven locations under the [published rules](regional-plan.md).

These numbers describe hourly **air temperatures at the instruments**. The forecast for a nearby town can be different, especially at a lakeside or offshore site. The study does not test the Yle, Yr or FMI apps, a live combination with radar and station feeds, or Helsinki. See the [Helsinki comparison](comparison.md) and [separate forecasts issued in advance](../artifacts/evaluation/field-results.md).

## Using the estimate

Search **FMI**, a station name or its numeric identifier. Select a station and open **Station temperature forecast** below current conditions. Inspect the next 120 hours with the slider or arrow keys. You can also download the CSV. Each row says whether the estimate used the adjustment, fell back to the general blend, or was missing. The live chart uses whatever model runs are available at retrieval. The historical study used a fixed schedule.

The unadjusted blend and the separate station estimate use model inputs only. The main Luoto forecast can also use native point services and recent observations. It remains unchanged. Selecting a city, even one close to a study instrument, does not transfer the station adjustment to its centre. The [chart test](../test/point-stations.test.mjs) passes the original archived models through the application and checks every displayed estimate and exported value against the pre-published predictions.

## What was fixed before measuring the errors?

1. [Sites, dates and rules](https://github.com/milimithrandir/luoto-weather/blob/a793b6754d476369fa33fa31b266de82cd33d935/docs/regional-plan.md) were specified before retrieving these regional histories. We chose the seven places already in our January field test outside Helsinki. Locations were fixed to the coordinates of the actual thermometers, rounded to four decimal places. Helsinki results and some live winter weather were already known. Regions share weather.
2. The [fitting rules and inference code](../artifacts/evaluation/stations/frozen.sha256) were frozen. Each station used only its own earlier measurements from January 2025 through 25 March 2026. We checked the two implementations with synthetic examples. The [Python scorer](https://github.com/milimithrandir/luoto-weather/tree/dc27a51/calibration) and an [independent JavaScript check](https://github.com/milimithrandir/luoto-weather/blob/a2b1705/scripts/station-verify.mjs) were published before the test readings were collected.
3. On 1 January 2027, we [published the 45,360 predictions and their inputs](https://github.com/milimithrandir/luoto-weather/tree/925bf7e1f56497e0bbe361ee98da548bb0eb91e4/artifacts/evaluation/stations). Two versions of Node reproduced the same values. Only after verifying this public commit did we retrieve the [held-out FMI thermometer observations](../artifacts/evaluation/stations/observations.json.gz). These are historical forecasts reconstructed in January. They were never issued to users in 2026.
4. The [results archive](../artifacts/evaluation/stations/) includes 82 missing observations, every product and both forecasts. Neither forecast required a fallback. The offline checks reproduce all scores, both uncertainty intervals and the decision about offering the forecast. Reproducing the arithmetic does not supply independent weather.

## Three specified comparisons

All errors and differences are in °C. For each comparison we average absolute error over the **identical site-hours** for both methods. A positive difference means the station estimate has lower error. The last two columns give the 98.33% paired intervals for the difference, adjusted for the three tests. Differences use values before rounding.

| Reference     |    Paired hours | Station | Reference | General Luoto | Difference |    15-day blocks |    30-day blocks |
| ------------- | --------------: | ------: | --------: | ------------: | ---------: | ---------------: | ---------------: |
| MET Norway    | 18,103 / 18,144 |   0.889 |     1.078 |         1.001 |     +0.190 | +0.136 to +0.248 | +0.129 to +0.256 |
| ECMWF IFS     | 45,278 / 45,360 |   1.084 |     1.357 |         1.228 |     +0.273 | +0.226 to +0.318 | +0.225 to +0.324 |
| General Luoto | 45,278 / 45,360 |   1.084 |     1.228 |         1.228 |     +0.144 | +0.100 to +0.193 | +0.096 to +0.197 |

MET Norway covers hours 1–48. ECMWF IFS and general Luoto cover hours 1–120. The three comparisons all exceeded the 90% pooled and 75% per-site coverage requirements. In all three, both intervals stayed above zero. The test kept all stations together when drawing whole weather periods, using 20,000 draws each at 15 and 30 days. There are only nine sampling units at the longer block length. Weather can persist across boundaries. The observations are not 45,278 independent trials.

## Where the forecast struggled

- **MET Norway had lower error on 10 of 54 issue dates** over the first 48 hours. It was closer on 7,708 of 18,103 individual pairs. The station estimate lost the first day in Rovaniemi by 0.009°C on average.
- ECMWF IFS was closer on 17,900 of 45,278 pairs across five days and won the 20 September issue. General Luoto did better than the station adjustment on three issue dates. These [date breakdowns](../artifacts/evaluation/stations/by-date.csv) are descriptive follow-ups calculated after the formal tests.
- **The largest misses were worse than the named references’ largest misses.** In the 48-hour sample the worst absolute error was 10.98°C against MET Norway’s 10.37°C. In the five-day sample it was 12.59°C against IFS’s 11.80°C. At Kilpisjärvi on 12 December at 18 UTC, the station estimate at hour 90 was −16.9°C, IFS forecast −18.4°C and the station recorded −29.5°C.
- The general Luoto blend, before this station adjustment, averaged 1.001°C over 48 hours. At Tampere Siilinkari it lost to MET Norway. On day one pooled across sites it also narrowly lost, 0.966°C against 0.962°C.

## All sites

Here “Station” means the estimate learned for that instrument. The references and general blend had the same coverage over their respective windows. The 48-hour difference is MET Norway’s error minus the station estimate’s. These are descriptive site breakdowns.

| Station                   | 48 h pairs | Station |   MET | Difference | 120 h pairs | Station |   IFS | General Luoto |
| ------------------------- | ---------: | ------: | ----: | ---------: | ----------: | ------: | ----: | ------------: |
| Turku Artukainen          |      2,563 |   0.771 | 1.012 |     +0.241 |       6,423 |   0.949 | 1.232 |         1.113 |
| Tampere Siilinkari        |      2,592 |   0.682 | 0.888 |     +0.206 |       6,480 |   0.805 | 1.196 |         1.139 |
| Oulu Kaukovainio          |      2,591 |   1.036 | 1.171 |     +0.135 |       6,479 |   1.261 | 1.490 |         1.341 |
| Kuopio Savilahti          |      2,584 |   0.729 | 0.885 |     +0.156 |       6,466 |   0.907 | 1.176 |         1.033 |
| Vaasa Klemettilä          |      2,592 |   0.765 | 0.956 |     +0.191 |       6,479 |   0.975 | 1.204 |         1.097 |
| Rovaniemi railway station |      2,589 |   1.065 | 1.180 |     +0.114 |       6,471 |   1.215 | 1.577 |         1.322 |
| Enontekiö Kilpisjärvi     |      2,592 |   1.169 | 1.454 |     +0.285 |       6,480 |   1.475 | 1.622 |         1.551 |

## All 24-hour windows

Each row contains one set of nonoverlapping target hours at each site. A dash indicates a lead beyond the specified Nordic comparison.

| Hours  | Paired | Station |   IFS | General Luoto |   MET |
| ------ | -----: | ------: | ----: | ------------: | ----: |
| 1–24   |  9,050 |   0.861 | 1.127 |         0.966 | 0.962 |
| 25–48  |  9,053 |   0.916 | 1.095 |         1.035 | 1.194 |
| 49–72  |  9,062 |   1.077 | 1.328 |         1.250 |     — |
| 73–96  |  9,060 |   1.202 | 1.527 |         1.382 |     — |
| 97–120 |  9,053 |   1.365 | 1.707 |         1.508 |     — |

The full [reference table](../artifacts/evaluation/stations/all-references.csv) shows all 984 combinations of location, lead window and reference, including missing estimates and individual last hours. On all 45,278 five-day pairs, the simple model mean scored 1.220°C and ECMWF AIFS scored 1.284°C, better than IFS. The three formal references were fixed in advance. We report the other models for context. They can have different sets of valid hours.

## Timing and limitations

- The first cutoff was 3 April 2026 at 00:55 UTC, then once every five days through 24 December. The last target was 29 December at 00 UTC. No target at a station appears twice within a comparison. The first target is only five minutes beyond the cutoff. The final target is 119 hours and five minutes ahead. Forecast **hours** are counted after 00 UTC. Much of the coldest season is outside the available multi-model archive.
- Luoto replayed the previous noon’s actual [archived model cycles](https://open-meteo.com/en/docs/single-runs-api) without live observations. ECMWF IFS and an earlier MET Nordic product can contribute to the blend. The newer midnight [MET Norway forecast](https://github.com/metno/NWPdocs/wiki/MET-Nordic-dataset) had a 12-hour initialisation advantage. Its [creation timestamps](../artifacts/evaluation/stations/met-manifest.csv) were checked against each cutoff. Creation and initialisation times cannot establish precisely when a provider first served each request.
- We kept the nearest native grid cell for MET Norway. Even a fine grid differs in terrain, land cover or height from a thermometer. The independent [Helsinki point check](../artifacts/evaluation/archives/point/) cannot establish what an app would have shown at these other sites.
- The [coverage table](../artifacts/evaluation/stations/coverage.csv) records every requested model. The archive lacked IFS ensemble mean on all 54 dates, AICON on 41, AIFS ensemble mean on 17, GEM on 13, JMA on nine, and UK Met Office and the older Nordic product on one each. Some responses also lacked individual fields. KNMI was absent at Rovaniemi and Kilpisjärvi and DMI at Kilpisjärvi. GFS lacked two complete dates and JMA one additional date. Short-range models cover only part of each five-day period.
- These results apply to the historical model inputs and versions available then. The [previously published field issue](../artifacts/evaluation/issued.json) retains its original estimates. The station adjustment was developed afterwards and never changes those scores.

## Which score applies to my location?

In **Accuracy → Stations · temperature**, choose **General Luoto** to see how the ordinary model blend performed. Use **Station estimate** for the separate adjustment at one of the instruments. The instrument menu selects all seven together or an individual location. Only the three prespecified pooled comparisons for the station estimate show the original confidence intervals and verdict. Scores by instrument, individual day and general blend are descriptive.

Choosing Tampere opens the general blend, with the seven sites pooled. Choosing Tampere Siilinkari opens the specific station adjustment. In the 48-hour sample at that instrument, the general blend had 0.963°C of error, MET Norway had 0.888°C, and the station adjustment had 0.682°C. This result cannot predict the errors at a nearby address.

## Check in winter

We [issued the new forecast at all seven instruments](https://github.com/milimithrandir/luoto-weather/tree/3815d58a77b8de6cd3c8170bd47c213be2bd1774/artifacts/evaluation/instruments) on 1 January 2027, before the first verification reading. The [plan](instruments-plan.md) specifies 21 hours and five forecasts at each site. The [new results](../artifacts/evaluation/instruments/) use the direct FMI and MET Norway point products. These 147 scheduled cases describe one episode and cannot establish how the station adjustment performs across a whole winter.
