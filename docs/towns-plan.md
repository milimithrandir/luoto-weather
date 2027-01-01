# Do the forecasts work in places we have never trained on?

We have seen the [Helsinki](comparison.md) and [seven-station](regional.md) results, including the general blend’s losses. A model fitted to one thermometer can learn that thermometer’s surroundings. This additional study uses **other towns, with no training on their measurements**. All forecasts are for the locations that people actually get by selecting these towns. The nearest eligible thermometer can be some distance away.

This tests new locations during familiar weather. It reuses the 54 issue times and many of the same weather systems as the seven-station study. Some of these towns were part of the radar study, and we have seen some recent measurements, including a distant instrument at Utsjoki. We have not matched the historical temperature observations at the new sites to these forecasts. All existing results and settings stay fixed. Report losses even if the new estimate is never offered.

## Select stations without looking at test temperatures

1. Start with **all** [built-in places at commit 411b1c8](https://github.com/milimithrandir/luoto-weather/blob/411b1c8/src/core/types.ts) outside the original eight. In list order these are Espoo, Vantaa, Lahti, Jyväskylä, Joensuu, Lappeenranta, Porvoo, Mariehamn, Inari, Utsjoki and Levi. Use the exact four-decimal coordinates of each place throughout. No replacements.
2. Use the app's FMI observation provider, `opendata`. Request up to five stations within 55 km with `t2m`, position, identifier, name and time. Use only 1 January 2027, 04:30 through 05:00 UTC, at 10-minute intervals. This is after the study. For each station with at least one valid temperature (finite and from −70 to +55°C inclusive), use its latest such position. Choose the closest in great-circle distance using a 6,371 km sphere. Break ties by lower station identifier.
3. Exclude the town if no station qualifies, the distance exceeds 10 km, the selected identifier was used in either earlier temperature study, or it duplicates an earlier included town. Never take the next station instead. Publish the entire selection, distances, source records and any exclusions before looking up historical outcomes. An unresolved network failure must be retried or reported as a blocker. Do not silently drop the town.
4. Use FMI `t2m` from the selected identifier at the exact UTC hour with the same validity bounds. Keep the identifier fixed. Record any position changes. Retain all gaps. Compare each forecast for the **town** with the same observation, even if a different location better represents that particular model.

## Forecasts

Use [all 54 cutoffs](../artifacts/evaluation/stations/sample.json) in the [regional study](regional-plan.md). The first is 3 April 2026 at 00:55 UTC and the last is 24 December, spaced five days apart. For each town use all 120 hourly targets starting at 01 UTC on the issue day, ending at midnight five days later. The same hour never repeats within one town. The first 48 targets are the short-range sample. This archive misses most of the Finnish winter.

- **General.** Run the same unaltered [Luoto model blend](../src/core/forecast.ts) as in the seven-station study. It gets temperatures only, from archived Single Runs initialised at noon the previous day, without point services, observations, radar or live corrections. Use the same product registry, availability exclusions for those dates, coordinate precision, units and [parsing](../src/data/parsers.ts). Log any further unavailability. Keep missing predictions and never substitute a newer cycle.
- **Pooled.** Fit a single set of five lead estimates across the original seven instruments. Exclude Helsinki. Use only the earlier [published training data](../artifacts/evaluation/stations/training.json.gz), 1 January 2025 through 25 March 2026. Concatenate all seven sites in their original order with one row per station-hour. Apply the [same training steps](../calibration/regional_fit.py) including the 20% product coverage rule on that pooled matrix at each lead. Use the same seasonal and daily features, centring, missing-input rules, regularisation 300, robust scale 0.85 and coefficient rounding. No indicators for place or local fit. Retain the same [hourly interpolation and ±4°C adjustment limit](../src/core/stationTemperature.ts). Use the general estimate if the pooled prediction is unavailable and count these fallbacks. No tuning.
- **References.** The short-range reference is MET Norway’s postprocessed operational Nordic 1 km forecast, nearest grid point to the **town**, initialised at 00 UTC, created by 00:55. Use the original regional archive checks. It has a 12-hour initialisation advantage. The five-day reference is the simple mean of all available products parsed at that hour. In the previous study this beat the general blend. Also report ECMWF IFS separately on the same terms as before. Both the mean and IFS share information with Luoto. A forecast’s timestamps cannot establish the exact time someone could download it.
- Publish all Luoto predictions, individual inputs, source code and precomputed weights **before downloading the test readings or extracting the Nordic values at the new points**. Retain enough data for an offline check. The seven sites’ Nordic archive metadata and reference grid points are already public.

## Decisions fixed in advance

Use the mean absolute temperature error in °C, giving equal weight to all eligible station-hours. Require both predictions and a valid observation on the same hour. Report possible and matched counts, aggregate, site and 24-hour results, signed bias, number of wins and losses and worst errors. Keep the same matched hours for each paired difference. There are five primary comparisons.

| Forecast | Reference | Hours |
| --- | --- | ---: |
| General | MET Nordic | 1–48 |
| General | Simple mean | 1–120 |
| Pooled | MET Nordic | 1–48 |
| Pooled | Simple mean | 1–120 |
| Pooled | General | 1–120 |

Positive differences (reference error minus forecast error) favour the named forecast. Use the [same precomputed paired block draws](../artifacts/evaluation/stations/draws.bin.gz) as the regional study. Retain every site and lead together within each issue date. Divide each resampled sum by its matched count. Use 20,000 draws each at 15 and 30 days. For five comparisons report **99% intervals** using linear quantiles 0.005 and 0.995. A supported direction needs at least six distinct eligible stations, 90% paired coverage overall, 75% at every station and both intervals strictly on that side of zero. These rules apply in both directions. Other breakdowns are descriptive.

Offer the pooled estimate as a **separate** option at all included town coordinates only if it passes all three of its primary comparisons with lower error, improves on both the general blend and the simple mean by at least 2% over 120 hours, and is never more than 5% worse than the general blend at any included town over 120 hours. Otherwise leave it as research only. Never change which of the general or pooled forecasts is called the main Luoto forecast based on these results. This is a geographic check of temperature alone. It cannot rank full weather services.
