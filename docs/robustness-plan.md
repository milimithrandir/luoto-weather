# Additional checks on the historical score

These checks were proposed **after** the results in [the main study](comparison.md) were known. They test concerns about that comparison on the same weather. They do not change the main result, its decision rule, the published forecasts or the shipping model. We specify them here before computing these additional numbers and will show every row.

## Display precision

Use all 3,884 primary pairs. Keep the observations exactly as reported. Round both predictions to the nearest 0.1°C and then both to the nearest whole degree, with halfway values rounded away from zero. Report MAE, closer counts and ties. Include an intentionally conservative scenario of the MET grid at full precision and Luoto shown at whole degrees. This last scenario is asymmetrical and is only a stress test.

## Repeated observations

Adjacent forecasts share target hours. Give each distinct valid hour equal total weight, by averaging all absolute errors for that hour before averaging hours. Also show the newest and oldest prediction separately for each unique timestamp, and both phases of taking every second forecast date in calendar order starting 1 October. Neither phase can include an observation more than once. Give each forecast date equal weight as one additional check. Show the range of gains when leaving out each of the twelve weeks in turn.

## Would a simple correction suffice?

For each cutoff, use previous eligible forecast pairs issued in the preceding 14 calendar days, with **valid time at least 24 hours before the cutoff**. The extra day allows for a delay in station reporting. Use all prior lead times together and require at least 48 such pairs. Apply the median observed-minus-predicted error separately to each service’s current 48 hours. If there are insufficient earlier pairs, apply zero to both. The same history is available to both. Never use an observation from the current forecast window to adjust that forecast.

Report raw Luoto against this adjusted MET estimate and both adjusted estimates against one another. Keep the full set of hours and separately show the subset with enough earlier data for a correction. For transparency, publish the observation cutoff, count, last observation time and two corrections used for every issue. The adjusted references are hypothetical. Neither the MET service nor Luoto issued these versions.

## A practical event

Use every matched pair to test whether the air temperature is below 0°C. Use the same strict unrounded threshold for both forecasts and observations. Publish complete counts for hits, false alarms, missed events and correct negatives. Report the critical success index (hits divided by hits plus misses plus false alarms) and missed events as a fraction of all observed events. A below-zero air temperature is not a forecast of road icing.

These secondary comparisons describe sensitivity only. They are related and were motivated by the original result. No test can convert a single autumn at one site into an estimate of performance for the rest of Finland.
