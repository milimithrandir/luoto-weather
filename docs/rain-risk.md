# Why we kept the rain trial out of the forecast

**The trial failed the release rules.** A simpler probability model scored better at both thresholds. For 1 mm in an hour the proposed model had higher average error than even the uncalibrated family vote, although uncertainty includes both directions. The app shows the experiment under **Accuracy → Rain probabilities**. Neither fitted model changes the forecast.

We were concerned that the [Helsinki amount forecast](other-elements.md) missed most hours with at least 1 mm. This separate experiment asked whether giving the probability of an event would help. Snow counts as its liquid equivalent. A probability cannot replace a predicted amount when ranking services.

## What was fixed first

We [published the plan](https://github.com/milimithrandir/luoto-weather/blob/b917e4b/docs/rain-risk-plan.md), selected [all five eligible gauges using earlier coverage](../artifacts/evaluation/rain-risk/README.md), published the [twenty fitted models](https://github.com/milimithrandir/luoto-weather/tree/746f40a/artifacts/evaluation/rain-risk), then [published all 38,880 predictions](https://github.com/milimithrandir/luoto-weather/tree/424d84ffe5c32492a968f96b80b6b76657e8c796/artifacts/evaluation/rain-risk) **before requesting the regional test readings**. Only data through 25 March 2026 entered training. Central Helsinki contributed to training but we already knew its weather in the test period, so it has a separate descriptive result.

The test used 54 nonoverlapping five-day forecasts from April through December 2026. A forecast for the hour starting at 01 UTC is matched to the gauge’s accumulation ending at 02 UTC. All methods forecast every target. Missing measurements cost 170 of 32,400 primary hours, leaving **32,230 paired hours** (99.5%). The stations share weather. Most of the Finnish winter is outside the sample.

## Comparing probabilities

The Brier score averages the squared gap between a forecast probability from 0 to 1 and an outcome of 0 or 1. Smaller is better. The family vote gives each provider one vote in total, shared across its available products. The simpler fit learns from that vote, mean amount, season and place. The trial adds individual models, time of day and other features. These are probabilities calculated from model forecasts. No service supplied the same probabilities for comparison.

| Forecast or outcome | At least 0.1 mm | At least 1 mm |
| --- | ---: | ---: |
| Observed events | 3,905 (12.12%) | 754 (2.34%) |
| Trial mean probability | 15.49% | 3.82% |
| Simpler mean probability | 11.70% | 2.35% |
| Family vote mean probability | 19.66% | 2.13% |
| Trial Brier score | 0.081133 | 0.021781 |
| Simpler fit | **0.078823** | **0.020521** |
| Family vote | 0.099994 | 0.021341 |
| Vote of all products | 0.101286 | 0.021121 |
| Frequency in earlier site history | 0.106618 | 0.022892 |

The trial gave an 18.9% lower score than the family vote for the smaller threshold. Its score was 2.1% higher for 1 mm. The higher event probability was capped at the probability of the smaller amount wherever the estimates crossed. Across 32,400 forecasts this occurred 13 times for the trial and 29 times for the simpler fit.

| Family vote score minus trial score | Difference | 97.5% interval, 15-day blocks | 97.5% interval, 30-day blocks |
| --- | ---: | ---: | ---: |
| At least 0.1 mm | +0.018861 | +0.014549 to +0.023136 | +0.013845 to +0.024329 |
| At least 1 mm | −0.000440 | −0.001322 to +0.000458 | −0.001524 to +0.000676 |

The intervals use 20,000 paired block draws and account for two comparisons. At 1 mm both include zero. At 0.1 mm both favour the trial over the family vote. **Neither threshold beat the simpler fit**, which was a required check. Choosing the simpler version after seeing the results would change the experiment. It remains a candidate for another test.

## Misses and false alarms

To see the trade-off, count a predicted event whenever its probability reaches 25%. Of the 754 hours with at least 1 mm, the trial caught 276 and missed 478. It also predicted 856 such events that didn't happen. The family vote caught 234, missed 520 and produced 650 false alarms. The simpler version caught 161, missed 593 and produced 334 false alarms. This is one of three published diagnostic thresholds. The release rules use the probability scores.

In Helsinki alone, 6,385 hours had gauge data. There were 824 events at 0.1 mm and 175 at 1 mm. The trial scored 0.082847 and 0.025022 respectively, against 0.095444 and 0.023751 for the family vote and 0.080459 and 0.023410 for the simpler model. Helsinki did not enter the regional intervals.

The [complete tables](../artifacts/evaluation/rain-risk/all-results.csv) cover every site and lead group. The [probability ranges](../artifacts/evaluation/rain-risk/reliability.csv), [detection results](../artifacts/evaluation/rain-risk/detections.csv) and [release decisions](../artifacts/evaluation/rain-risk/results.json) include all five alternatives. Follow the [offline verification instructions](../artifacts/evaluation/rain-risk/README.md) to reproduce them.
