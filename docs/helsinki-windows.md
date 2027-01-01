# Will it be wet or windy for the next three hours?

**The three new Helsinki probabilities passed the [published release tests](https://github.com/milimithrandir/luoto-weather/blob/d6d1f8b/docs/helsinki-windows-plan.md).** Compared with taking a vote across providers, the estimates cut probability error by 16% for measurable precipitation, 8% for a total of 1 mm and 10% for sustained wind reaching 6 m/s. They also made fewer false alarms and missed more events at a 25% cutoff. A lower probability score need not mean better detection at every threshold.

A three-hour period needs a forecast and three actual readings at Helsinki Kaisaniemi. Precipitation is the **sum** over three hours, in mm of water including melted snow. Wind is the **maximum of the three hourly readings** of 10-minute average wind speed. A gust can be much faster. These are separate questions from the [accuracy of hourly amounts](other-elements.md). We cannot measure which forecast app is best with this comparison.

## What changed

We replaced a simple vote with a statistical estimate based on the forecast amounts, agreement across sources, season and time of day. The model learned only from January 2024 through 25 March 2026. A second check gave a simpler method access to the same history and average amount. We reused no coefficients from the [unsuccessful hourly experiment](rain-risk.md).

The score is the mean squared distance between the predicted probability from 0 to 1 and what actually happened, 0 or 1. This is called the Brier score. Lower is better. A reduction in this score is not a percentage of newly correct forecasts.

| Three-hour event | Observed / paired |   Luoto | Equal provider vote | Simpler calibration | Training frequency | Equal product vote |
| ---------------- | ----------------: | ------: | ------------------: | ------------------: | -----------------: | -----------------: |
| At least 0.1 mm  |    2,023 / 10,448 | 0.10193 |             0.12173 |             0.11018 |            0.15666 |            0.12337 |
| At least 1 mm    |      732 / 10,448 | 0.05121 |             0.05589 |             0.05205 |            0.06523 |            0.05541 |
| At least 6 m/s   |     1,834 / 9,910 | 0.09049 |             0.10006 |             0.09501 |            0.15089 |            0.09825 |

The improvement over the simple calibration was 7.5%, 1.6% and 4.8% respectively. The 1 mm advantage was small, especially on day five. Average estimates were a little low. For measurable precipitation Luoto averaged 17.7% against 19.4% observed. For 1 mm it gave 6.8% against 7.0%, and for wind 17.5% against 18.5%. See the [reliability tables](../artifacts/evaluation/windows/reliability.csv) for each day, event and probability range.

| Relative reduction vs provider vote | Day 1 | Day 2 | Day 3 | Day 4 | Day 5 |
| ----------------------------------- | ----: | ----: | ----: | ----: | ----: |
| At least 0.1 mm                     | 19.2% | 17.1% | 16.0% | 15.8% | 14.6% |
| At least 1 mm                       |  9.2% |  7.5% |  7.8% |  8.6% |  8.9% |
| At least 6 m/s                      | 13.8% |  8.4% |  9.5% |  7.5% |  9.1% |

## False alarms and misses

Suppose you take an umbrella when the chance of at least 0.1 mm reaches 25%. Over all the paired forecast windows, you would have carried it unnecessarily 1,523 fewer times than with the provider vote. You would also have been caught without one **398 more times**. The app displays probabilities so people can judge that tradeoff. It issues no warnings from these cutoffs.

| Event  | Forecast at 25% |  Hits | Misses | False alarms |
| ------ | --------------- | ----: | -----: | -----------: |
| 0.1 mm | Luoto           | 1,401 |    622 |        1,075 |
| 0.1 mm | Vote            | 1,799 |    224 |        2,598 |
| 1 mm   | Luoto           |   314 |    418 |          471 |
| 1 mm   | Vote            |   431 |    301 |          938 |
| 6 m/s  | Luoto           | 1,351 |    483 |          980 |
| 6 m/s  | Vote            | 1,385 |    449 |        1,355 |

These examples count **forecast windows**. A single wet period can appear at several leads. See [all thresholds](../artifacts/evaluation/windows/detection.csv) and [all scores](../artifacts/evaluation/windows/scores.csv).

## How strong is the evidence?

The 266 simulated reports cover every date from 3 April through 24 December 2026, using the preceding noon UTC initialisation. All product inputs in a window come from that cycle. There are 40 three-hour windows per issue. Of 10,640 windows for each event, 32 lacked eligible predictions. Among the rest, 160 lacked complete rain totals and 698 lacked wind readings. Matching coverage was 98.2% for rain and 93.1% for wind. An unavailable observation cannot count as a dry or calm hour. In 34 windows the predicted 1 mm probability was reduced to the 0.1 mm probability to preserve the ordering of the two risks.

The table shows absolute Brier score improvements over the provider vote and **98.33% paired intervals**. Each interval uses 20,000 chronological block resamples. Both intervals for every event exclude zero. Both coverage and skill thresholds passed, and no lead day lost against the provider vote.

| Event  | Difference |       7-day blocks |      14-day blocks |
| ------ | ---------: | -----------------: | -----------------: |
| 0.1 mm |    0.01979 | 0.01356 to 0.02628 | 0.01286 to 0.02646 |
| 1 mm   |    0.00468 | 0.00294 to 0.00656 | 0.00273 to 0.00658 |
| 6 m/s  |    0.00957 | 0.00562 to 0.01347 | 0.00502 to 0.01373 |

These are retrospective development results. Much of this weather had already been studied. The paired intervals apply only to the provider-vote comparison, and cannot account for every previous experiment or the lack of a full winter. New forecasts can have a different mix of sources and run times. The label is one central Helsinki instrument. A sudden shower or wind at the shoreline can differ considerably.

The [full predictions](https://github.com/milimithrandir/luoto-weather/tree/0858490/artifacts/evaluation/windows) and [scorer](https://github.com/milimithrandir/luoto-weather/blob/7d28b02/calibration/window_scores.py) were public before calculating these scores. The [archive](../artifacts/evaluation/windows/) includes every window and the observed and predicted values. The code used by the app reproduced each available estimate within 10⁻¹² of the original calculation. A separate TypeScript check verified the station alignment, 90 score rows, 630 probability bins, 270 contingency tables, both intervals for all three events and all release rules.
