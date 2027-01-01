# Hourly precipitation probabilities

The [test design](https://github.com/milimithrandir/luoto-weather/blob/b917e4b/docs/rain-risk-plan.md) was published before obtaining the regional precipitation histories. Sources and licences are listed in [the credits](../../../DATA.md). This comparison concerns the chance of crossing an amount at an instrument. The [earlier Helsinki study](../../../docs/other-elements.md) tested amounts against MET Norway. It still stands.

## Selecting gauges without looking at forecast errors

The only screen is availability of the precipitation field in the [training data](training-gauges.json.gz), 1 January 2025 through 25 March 2026. A site with fewer than 75% of 10,776 on-the-hour amounts available is ineligible. No other gauge takes its place. All seven sites were previously fixed for the temperature study.

| Station                   | Valid training amounts | Use              |
| ------------------------- | ---------------------: | ---------------- |
| Turku Artukainen          |                 10,752 | Evaluation       |
| Tampere Siilinkari        |                      0 | No gauge data    |
| Oulu Kaukovainio          |                 10,709 | Evaluation       |
| Kuopio Savilahti          |                 10,725 | Evaluation       |
| Vaasa Klemettilä          |                 10,775 | Evaluation       |
| Rovaniemi railway station |                      0 | No gauge data    |
| Enontekiö Kilpisjärvi     |                 10,776 | Evaluation       |
| Helsinki Kaisaniemi       |                 10,774 | Descriptive only |

This yields five primary locations and 32,400 scheduled station-hours. There are also 6,480 separate Helsinki targets. At Helsinki we use the app’s central coordinates (60.1699, 24.9384) and the original Kaisaniemi target. Elsewhere we request forecasts at the instrument positions. The Helsinki evaluation period overlaps previously inspected data and is excluded from all primary scores and resampling.

## Reading the files

Files ending in `.json.gz` are GZIP-compressed JSON. The gauge inputs retain the original FMI query and identifiers for each site-month. The existing Helsinki observations and Previous Runs were reduced to the specified training dates, hours and fields. In all cases a reading timestamp denotes the end of a one-hour interval. Trace and dry codes between −1 and zero count as zero. Missing readings stay missing.

Run commands from the project root using the [calibration dependencies](../../../calibration/requirements.txt). These first checks need no network access.

```sh
.venv/bin/python calibration/risk_inputs.py coverage
.venv/bin/python calibration/test_risk.py
node --test test/station-rain.test.mjs
```

The two implementations are checked against 320 sets of synthetic inputs. These include the end of the year, a leap day, missing coverage, dry hours, exactly 0.1 and 1 mm, implausible values and crossing probabilities. These cases are separate from all real forecasts and error estimates.

To rebuild the earlier inputs from scratch, put the original Helsinki verification archive in the project as described [here](../../../docs/verification.md). The following optional commands require network access, use the public services and cache each successful response. Only use them in a separate checkout without the corresponding outputs.

```sh
.venv/bin/python calibration/risk_inputs.py stations
.venv/bin/python calibration/risk_forecasts.py training
.venv/bin/python calibration/risk_forecasts.py cycles
```

The fitting and forecast programs do not request evaluation-period gauge readings. A separate command is required to collect them after forecasts are public.
