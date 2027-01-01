# Winter check of fresh Helsinki rain and wind forecasts

**One winter day cannot establish which product is generally better.** This check asks how the live app fares against the two public point forecasts when all three are refreshed together. Earlier weather up to 06:10 UTC on 1 January is known. The [first Jan 1 forecast](helsinki-scope.md) is already underway. Leave that test intact and never pool its errors or count repeated observations as fresh evidence.

Keep the live model at [900c75e](https://github.com/milimithrandir/luoto-weather/tree/900c75e/src/core) and use only 60.1699° N, 24.9384° E. Make one regular app retrieval at each of four scheduled times. Aim for 37 minutes past each hour. Allow 35–49 minutes inclusive for starting the request and require completion by :55, before the first target. Save the first resulting bundle and the issue timestamp, including any gaps and indicated cached inputs. If a scheduled retrieval fails, mark that issue missing. Never select a capture by the weather, forecast values, source issue times or subsequent observations.

| Date, UTC  | Retrieval hour | Wind verification times | Precipitation start times |
| ---------- | -------------: | ----------------------- | ------------------------- |
| 1 Jan 2027 |             06 | 07 to 12                | 07 to 12                  |
| 1 Jan 2027 |             12 | 13 to 18                | 13 to 18                  |
| 1 Jan 2027 |             18 | 19 to 00                | 19 to 00                  |
| 2 Jan 2027 |             00 | 01 to 02                | 01                        |

Times are hourly and inclusive. After 23 UTC the table rolls over to 2 January. For each of the **20 wind and 19 precipitation targets**, publish all three forecast values with full precision before the first target time of the issue. Run the normal app blend with its actual observations, radar nowcast if available, local fits and point feeds. Use the same bundle’s FMI edited forecast and MET Norway Locationforecast directly, with no interpolation. Luoto uses both as inputs. This tests the resulting operational estimates, not three independent models. Keep missing predictions visible.

Check sustained wind speed in m/s at the named hour against the 10-minute mean at FMI Helsinki Kaisaniemi (100971). Compare precipitation in mm during the hour starting at that time with the station’s preceding-hour gauge total one hour later. Use the [same observation file and screens](../scripts/kaisaniemi.mjs) as the original field study. Never replace a missing instrument, fill gaps or remove a bad forecast. Keep scores separate for speed and precipitation. For each quantity report the paired count out of the scheduled number, mean absolute error, signed bias, maximum absolute error, every matched reading, and gaps. Count hourly hits, misses and false alarms for ≥0.1 and ≥1.0 mm and ≥4 and ≥6 m/s. Do not rank services on this small sample.
