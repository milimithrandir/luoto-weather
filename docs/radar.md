# Can consecutive radar scans give useful short-range guidance?

MET Norway provides [a two-hour nowcast](https://docs.api.met.no/doc/nowcast/datamodel.html) for the Nordic region. Luoto can request it through its Mac app. A local HTML document has limited access to this service. The [FMI composites](https://en.ilmatieteenlaitos.fi/radar-data-on-aws-s3) provide an alternative source of information on precipitation motion.

## Evaluation plan

Before choosing any motion parameters, set aside the last six days. The [list of times and places](../scripts/radar-set.mjs) is fixed. Each initiation uses two scans 15 minutes apart. No future image enters the estimate. Use the same grid cells when evaluating both methods.

- Use 03, 09, 15 and 21 UTC daily. Develop on 17–25 December 2026. Check once on 26–31 December. The 14 Finnish points include inland, coastal and northern locations. No location or time was selected for having rain.
- At each location predict the mean RATE in the surrounding 3 × 3 km area at 15, 30, 45 and 60 minutes after the latest scan. Use the later FMI image as the reference. RATE measures radar-estimated precipitation in mm/h. A radar image cannot tell us exactly what a rain gauge measured.
- Compare to persistence, which holds the current local 3 × 3 km mean unchanged. Measure mean absolute error in mm/h and the critical success index at 0.1 mm/h. This index divides hits by the sum of hits, misses and false alarms. Correct dry cases have no influence on it. Use only matched, covered observations and report the counts.
- Require lower mean absolute error and a higher critical success index overall on the check period. Require both measures to improve on at least three of four leads. If this fails, keep the hourly fallback. Leave the official MET Norway nowcast as the primary source in covered areas. Never convert an uncovered pixel to a dry forecast.

These are short winter samples of precipitation seen by the radar. Adjacent locations can share the same weather. The test cannot establish performance in summer thunderstorms, detection of weak drizzle or superiority over MET Norway.

## Motion estimate

The [calculation](../src/data/motion.ts) uses the native 1 km Finnish projection. It estimates the translation of precipitation over 15 minutes by maximizing normalized cross-correlation of log-transformed rates. A coarse search over a 56 km radius is followed by a finer local search and subpixel refinement. The search radius for the translation is 30 km. Low signal or poor correlation falls back to the local observation in the comparison. Missing data can shorten a trajectory.

For each future time, trace the position back into the latest image. Sample the upstream field with a Gaussian kernel whose width grows with lead. The starting width is 0.85 km. The additional width is 0.10 km per minute, combined in quadrature. This represents uncertainty in motion. It cannot predict formation or dissipation of precipitation.

Across the development dates there were 1,872 matched site and lead combinations. The original 0.10 setting had 0.0277 mm/h mean absolute error and a critical success index of 0.654. Keeping the last observation gave 0.0529 and 0.445. A wider kernel improved detection slightly, while a narrower one reduced average error slightly. The original setting is retained for the check. A second reference widens the sampling area without moving it.
