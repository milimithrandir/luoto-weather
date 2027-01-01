# Forecasts published before the weather

One forecast issue across eight locations. [Predictions saved before the first target](https://github.com/milimithrandir/luoto-weather/commit/786c3558852bc51fa50dbfbf87ddf193792d6cfd) · [Test rules](../../docs/comparison-plan.md) · [Every scheduled target](fixed-window.csv) · [Observations](measurements.json)

The window runs from 1 January 2027 at 04:00 UTC through 2 January at 02:00 UTC. Observations retrieved 2027-01-01 05:09 UTC. Precipitation uses 22 complete intervals per site. The first target seen before the rules were written and the earlier pilot appear only in the [full ledger](paired.csv).

Numbers are mean absolute errors, so lower is better. Each row uses only hours where all three forecasts and a reading from the designated station are present. FMI is the edited forecast and MET Norway is Locationforecast. Luoto can use both as inputs. Missing forecasts or readings are excluded for every system. A dash means no comparison is available.

**One episode cannot establish which service is usually better.** Lead times, weather and neighbouring stations are correlated. Some stations are several kilometres from the forecast point.

## Air temperature (°C)

| Station | Checked | Pending | No reading | No forecast | Luoto | FMI | MET Norway |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **All locations** | 16 / 184 | 168 | 0 | 0 | 0.490 | 0.718 | 0.731 |
| Helsinki Kaisaniemi | 2 / 23 | 21 | 0 | 0 | 0.236 | 0.390 | 0.350 |
| Turku Artukainen | 2 / 23 | 21 | 0 | 0 | 0.212 | 0.390 | 1.000 |
| Tampere Siilinkari | 2 / 23 | 21 | 0 | 0 | 0.312 | 0.340 | 0.400 |
| Oulu Kaukovainio | 2 / 23 | 21 | 0 | 0 | 0.405 | 0.145 | 0.750 |
| Kuopio Savilahti | 2 / 23 | 21 | 0 | 0 | 0.578 | 0.640 | 0.600 |
| Vaasa Klemettilä | 2 / 23 | 21 | 0 | 0 | 0.138 | 0.100 | 0.450 |
| Rovaniemi railway station | 2 / 23 | 21 | 0 | 0 | 0.464 | 0.655 | 0.150 |
| Enontekiö Kilpisjärvi | 2 / 23 | 21 | 0 | 0 | 1.579 | 3.085 | 2.150 |

## Wind speed (m/s)

| Station | Checked | Pending | No reading | No forecast | Luoto | FMI | MET Norway |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **All locations** | 12 / 184 | 168 | 4 | 0 | 1.141 | 1.133 | 1.550 |
| Helsinki Kaisaniemi | 2 / 23 | 21 | 0 | 0 | 1.328 | 1.850 | 3.000 |
| Turku Artukainen | 2 / 23 | 21 | 0 | 0 | 1.523 | 1.800 | 1.650 |
| Tampere Siilinkari | 2 / 23 | 21 | 0 | 0 | 0.180 | 0.250 | 0.100 |
| Oulu Kaukovainio | 0 / 23 | 21 | 2 | 0 | – | – | – |
| Kuopio Savilahti | 2 / 23 | 21 | 0 | 0 | 1.535 | 0.950 | 2.150 |
| Vaasa Klemettilä | 2 / 23 | 21 | 0 | 0 | 0.732 | 0.500 | 1.300 |
| Rovaniemi railway station | 0 / 23 | 21 | 2 | 0 | – | – | – |
| Enontekiö Kilpisjärvi | 2 / 23 | 21 | 0 | 0 | 1.545 | 1.450 | 1.100 |

## Precipitation (mm in the hour)

| Station | Checked | Pending | No reading | No forecast | Luoto | FMI | MET Norway |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **All locations** | 6 / 176 | 168 | 2 | 0 | 0.091 | 0.070 | 0.117 |
| Helsinki Kaisaniemi | 1 / 22 | 21 | 0 | 0 | 0.211 | 0.226 | 0.200 |
| Turku Artukainen | 1 / 22 | 21 | 0 | 0 | 0.013 | 0.000 | 0.000 |
| Tampere Siilinkari | 0 / 22 | 21 | 1 | 0 | – | – | – |
| Oulu Kaukovainio | 1 / 22 | 21 | 0 | 0 | 0.114 | 0.086 | 0.200 |
| Kuopio Savilahti | 1 / 22 | 21 | 0 | 0 | 0.059 | 0.070 | 0.000 |
| Vaasa Klemettilä | 1 / 22 | 21 | 0 | 0 | 0.150 | 0.035 | 0.300 |
| Rovaniemi railway station | 0 / 22 | 21 | 1 | 0 | – | – | – |
| Enontekiö Kilpisjärvi | 1 / 22 | 21 | 0 | 0 | 0.001 | 0.000 | 0.000 |

Recalculate with `npm run test:field`. See [methods and data sources](../../docs/verification.md#3-forecasts-saved-before-verification) for details.
