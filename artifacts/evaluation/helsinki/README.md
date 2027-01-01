# Helsinki forecast issued in advance

Helsinki Kaisaniemi · FMI 100971 · Forecast saved 2027-01-01 02:29 UTC. Measurements retrieved 2027-01-01 05:59 UTC.

The original forecasts were [published before the observations](https://github.com/milimithrandir/luoto-weather/tree/786c3558852bc51fa50dbfbf87ddf193792d6cfd/artifacts/evaluation). These are all Helsinki targets from the [fixed schedule](https://github.com/milimithrandir/luoto-weather/blob/03fa982/artifacts/evaluation/fixed-window.csv). The [change of scope](../../../docs/helsinki-scope.md) followed the first two scheduled hours. One winter forecast cannot establish long-term accuracy.

The table shows mean absolute error. Lower is better. Each hour needs three original forecast values and the same station reading. The references are FMI’s edited forecast and MET Norway’s Locationforecast. Luoto can use both as inputs.

| Quantity | Matched | Pending | Missing | Luoto | FMI | MET Norway |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Air temperature (°C) | 2 / 23 | 21 | 0 | 0.2362 | 0.3900 | 0.3500 |
| Wind speed (m/s) | 2 / 23 | 21 | 0 | 1.3281 | 1.8500 | 3.0000 |
| Precipitation (mm per hour) | 1 / 22 | 21 | 0 | 0.2114 | 0.2260 | 0.2000 |

Temperature and wind cover 1 January 2027 at 04:00 UTC through 2 January at 02:00 UTC. Precipitation covers the next hour and requires a gauge reading at its end. Negative trace or dry codes down to −1 mm are mapped to zero. A missing reading remains missing. The first target at 03:00 UTC and the older pilot are excluded.

[Original predictions](forecast.csv) · [Raw FMI data](observations.json) · [Hourly values](pairs.csv) · [Scores, signed bias and worst errors](results.json) · [Sources](../../../DATA.md)

Run `npm run test:helsinki` to verify the result offline. The optional `npm run field:refresh` retrieves readings for Kaisaniemi alone.
