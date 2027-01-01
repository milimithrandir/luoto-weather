# New town locations

The [test design](https://github.com/milimithrandir/luoto-weather/blob/d01c64b/docs/towns-plan.md) and [station selection code](https://github.com/milimithrandir/luoto-weather/blob/d01c64b/scripts/town-selection.mjs) were published before the station lookup. The built-in coordinates and selected instruments are in [sample.json](sample.json). [stations.json.gz](stations.json.gz) contains all eleven FMI responses, restricted to 04:30–05:00 UTC on 1 January 2027, after the last historical target. The test period could not influence station selection through that file.

| Place | Nearest available thermometer | FMI ID | Distance (km) | Decision |
| --- | --- | ---: | ---: | --- |
| Espoo | Espoo Tapiola | 874863 | 7.89 | Include |
| Vantaa | Helsinki-Vantaa airport | 100968 | 5.37 | Include |
| Lahti | Lahti Sopenkorpi | 104796 | 2.40 | Include |
| Jyväskylä | Jyväskylä airport | 137208 | 16.96 | Too far |
| Joensuu | Joensuu Linnunlahti | 101632 | 1.87 | Include |
| Lappeenranta | Lappeenranta airport | 101237 | 3.80 | Include |
| Porvoo | Porvoo Harabacka | 101028 | 3.19 | Include |
| Mariehamn | Mariehamn West Harbour | 151029 | 0.73 | Include |
| Inari | Inari Kaamanen | 102047 | 27.78 | Too far |
| Utsjoki | Utsjoki Kevo Kevojärvi | 126737 | 16.91 | Too far |
| Levi | Kittilä airport | 101986 | 12.94 | Too far |

The 10 km limit leaves seven towns. The selection skews south. The maximum possible sample is 45,360 town-hours in five days of lead time and 18,144 in the first two days. The readings are proxies for conditions in each town. Even a small offset can matter near the sea.

Reproduce the selection from the repository root with `node scripts/town-stations.mjs`. The 54 historical forecast runs reuse the original seven-station protocol, dates and provider error messages for previously unavailable products. Only locations change. The new requests appear in [the separate reader](../../../calibration/towns.py).

[FMI open data](https://en.ilmatieteenlaitos.fi/open-data) and model providers via [Open-Meteo](https://open-meteo.com/en/docs/single-runs-api) · [Credits and terms](../../../DATA.md).
