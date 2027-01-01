# A winter check at the seven instruments

This is a **single new forecast in advance** for the [same seven measurement sites](regional-plan.md) that qualified for an additional station estimate. We have already seen the historical results and the start of the [January city test](../artifacts/evaluation/field-results.md). The weather overlaps. Do not combine the two experiments, select a subset of stations, change the January city issue or tune the adjustment using these readings. Use the same seven-site model and coefficients as in the [public prediction archive](https://github.com/milimithrandir/luoto-weather/tree/925bf7e1f56497e0bbe361ee98da548bb0eb91e4/artifacts/evaluation/stations).

## Forecasts

Use UTC. On 1 January 2027, between 05:10 and 05:50, collect a new app forecast at each of the seven instrument positions rounded to four decimal places. Use one fresh collection per site, in the order of the [station file](../artifacts/evaluation/stations/sample.json). Record request start and completion. Use the same collected inputs to extract all five estimates. The cutoffs are before 06:00. Publish the entire prediction set in GitHub before retrieving the verification readings and before 06:00. A failed collection at a site is a gap. Do not choose among snapshots by looking at predictions.

- **Station** is the new temperature estimate specific to this instrument. Match the historical experiment by falling back to the unadjusted model blend when necessary. Indicate the method on every row.
- **General** is the unadjusted model blend using only gridded model temperatures. It contains neither of the direct point forecasts.
- **Luoto** is the ordinary report at that position, including available live products and eligible observations. It can use the FMI and MET Norway feeds below.
- **FMI** is FMI’s edited Scandinavia forecast at the same requested location. **MET Norway** is the original Locationforecast service response at those coordinates. These are provider point products. Specific apps may differ. Never interpolate a missing hour in either product.

Save all 120 forecast hours for all seven sites, with full-precision values before display rounding. Keep the original API point responses and normalized app inputs so the stored forecasts can be checked. Retain the issue even if coverage or performance is poor.

## Scoring

The preselected short window is **1 January 2027 06 UTC through 2 January 2027 02 UTC inclusive**. It contains 21 hours per site and 147 possible station-hours before the end of this work period. The first target has less than one hour of lead. Score the temperature at each exact UTC hour against the same fixed FMI station identifier used in the historical study. Reuse readings from the [field observation archive](../artifacts/evaluation/measurements.json), updated independently from predictions. Earlier releases of that archive can include provisional observations. Missing values and readings outside −70 to +55°C remain missing.

Include an hour only when all five forecasts and the observation are finite. Keep pending, missed and incomplete cases visible. Show the matched count, mean absolute error in °C and signed bias by site and overall. Weight all eligible station-hours equally. Report all systems in the order above. **Do not declare a winner or construct confidence intervals from one winter episode.** An optional tally of all five days as the remaining observations become available must be separate, and will use only mutually available hours. Neither tally changes the historical result.
