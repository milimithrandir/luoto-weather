# Forecasts published before the weather

One forecast issue across eight locations. [Predictions saved before the first target](https://github.com/milimithrandir/luoto-weather/commit/786c3558852bc51fa50dbfbf87ddf193792d6cfd) · [Test rules](../../docs/comparison-plan.md) · [Every scheduled target](fixed-window.csv) · [Observations](measurements.json)

The window runs from 1 January 2027 at 04:00 UTC through 2 January at 02:00 UTC. Observations retrieved 2027-01-01 04:09 UTC. Precipitation uses 22 complete intervals per site. The first target seen before the rules were written and the earlier pilot appear only in the [full ledger](paired.csv).

Numbers are mean absolute errors, so lower is better. Each row uses only hours where all three forecasts and a reading from the designated station are present. FMI is the edited forecast and MET Norway is Locationforecast. Luoto can use both as inputs. Missing forecasts or readings are excluded for every system. A dash means no comparison is available.

**One episode cannot establish which service is usually better.** Lead times, weather and neighbouring stations are correlated. Some stations are several kilometres from the forecast point.

## Air temperature (°C)

| Station | Checked | Pending | No reading | No forecast | Luoto | FMI | MET Norway |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **All locations** | 8 / 184 | 176 | 0 | 0 | 0.418 | 0.671 | 0.650 |
| Helsinki Kaisaniemi | 1 / 23 | 22 | 0 | 0 | 0.266 | 0.390 | 0.400 |
| Turku Artukainen | 1 / 23 | 22 | 0 | 0 | 0.186 | 0.460 | 0.800 |
| Tampere Siilinkari | 1 / 23 | 22 | 0 | 0 | 0.136 | 0.090 | 0.200 |
| Oulu Kaukovainio | 1 / 23 | 22 | 0 | 0 | 0.328 | 0.120 | 0.600 |
| Kuopio Savilahti | 1 / 23 | 22 | 0 | 0 | 0.459 | 0.490 | 0.500 |
| Vaasa Klemettilä | 1 / 23 | 22 | 0 | 0 | 0.087 | 0.050 | 0.400 |
| Rovaniemi railway station | 1 / 23 | 22 | 0 | 0 | 0.363 | 0.590 | 0.100 |
| Enontekiö Kilpisjärvi | 1 / 23 | 22 | 0 | 0 | 1.517 | 3.180 | 2.200 |

## Wind speed (m/s)

| Station | Checked | Pending | No reading | No forecast | Luoto | FMI | MET Norway |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **All locations** | 6 / 184 | 176 | 2 | 0 | 1.036 | 1.000 | 1.433 |
| Helsinki Kaisaniemi | 1 / 23 | 22 | 0 | 0 | 1.491 | 1.900 | 3.100 |
| Turku Artukainen | 1 / 23 | 22 | 0 | 0 | 0.831 | 1.000 | 0.900 |
| Tampere Siilinkari | 1 / 23 | 22 | 0 | 0 | 0.195 | 0.300 | 0.100 |
| Oulu Kaukovainio | 0 / 23 | 22 | 1 | 0 | – | – | – |
| Kuopio Savilahti | 1 / 23 | 22 | 0 | 0 | 1.278 | 0.700 | 2.000 |
| Vaasa Klemettilä | 1 / 23 | 22 | 0 | 0 | 0.725 | 0.500 | 1.200 |
| Rovaniemi railway station | 0 / 23 | 22 | 1 | 0 | – | – | – |
| Enontekiö Kilpisjärvi | 1 / 23 | 22 | 0 | 0 | 1.694 | 1.600 | 1.300 |

## Precipitation (mm in the hour)

| Station | Checked | Pending | No reading | No forecast | Luoto | FMI | MET Norway |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **All locations** | 0 / 176 | 176 | 0 | 0 | – | – | – |
| Helsinki Kaisaniemi | 0 / 22 | 22 | 0 | 0 | – | – | – |
| Turku Artukainen | 0 / 22 | 22 | 0 | 0 | – | – | – |
| Tampere Siilinkari | 0 / 22 | 22 | 0 | 0 | – | – | – |
| Oulu Kaukovainio | 0 / 22 | 22 | 0 | 0 | – | – | – |
| Kuopio Savilahti | 0 / 22 | 22 | 0 | 0 | – | – | – |
| Vaasa Klemettilä | 0 / 22 | 22 | 0 | 0 | – | – | – |
| Rovaniemi railway station | 0 / 22 | 22 | 0 | 0 | – | – | – |
| Enontekiö Kilpisjärvi | 0 / 22 | 22 | 0 | 0 | – | – | – |

Recalculate with `npm run test:field`. See [methods and data sources](../../docs/verification.md#3-forecasts-saved-before-verification) for details.
