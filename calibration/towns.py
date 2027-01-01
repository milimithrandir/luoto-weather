"""Location and cycle manifest for a temperature test at held-out towns."""

import argparse
import json

from regional import CACHE as STATION_CACHE
from regional import DATES, HOUR, STATIONS, midnight, saved, store
from regional import OUT as STATION_OUT
from regional_inputs import PRODUCTS, Fetcher, coordinate, cycle

OUT = STATION_OUT.parent / "towns"
CACHE = STATION_CACHE.parent / "towns"
SAMPLE = json.loads((OUT / "sample.json").read_text())
PLACES = {
    key: {**place, "id": place["station"]["id"]}
    for key, place in SAMPLE.items()
    if place["status"] == "included"
}
KEYS = tuple(PLACES)
IDS = {p["id"] for p in PLACES.values()}
assert len(SAMPLE) == 11 and len(IDS) == len(KEYS) == 7
assert not IDS.intersection({100971} | {s["id"] for s in STATIONS.values()})
assert all(p["station"]["km"] <= 10 for p in PLACES.values())
TOTAL = 120 * len(DATES)
FORECASTS = OUT / "cycles.json.gz"


def check(d, row, original):
    assert row["date"] == original["date"] == str(d)
    assert row["sites"] == list(KEYS)
    assert row["omitted"][: len(original["omitted"])] == original["omitted"]
    assert set(row["keys"]) <= set(original["keys"])
    assert sorted(row["keys"] + [v["key"] for v in row["omitted"]]) == sorted(PRODUCTS)
    run = midnight(d) - 12 * HOUR
    assert row["params"] == {
        **{
            var: ",".join(coordinate(k, PLACES)[var] for k in KEYS)
            for var in ("latitude", "longitude")
        },
        "run": run.strftime("%Y-%m-%dT%H:%M"),
        "forecast_hours": "133",
        "timeformat": "unixtime",
        "models": ",".join(PRODUCTS[k] for k in row["keys"]),
        "hourly": "temperature_2m",
    }
    for i, (k, v) in enumerate(zip(KEYS, row["body"], strict=True)):
        assert v.get("location_id", 0) == i
        assert abs(v["latitude"] - PLACES[k]["lat"]) < 0.35
        assert abs(v["longitude"] - PLACES[k]["lon"]) < 0.45
        assert v["hourly"]["time"] == [
            int(run.timestamp()) + 3600 * t for t in range(133)
        ]
        for model in row["keys"]:
            field = "temperature_2m_" + PRODUCTS[model]
            if model in row["absent"][k]:
                assert field not in v["hourly"]
            else:
                assert v["hourly_units"][field] == "°C"
                assert len(v["hourly"][field]) == 133


def download(original):
    assert not FORECASTS.exists()
    client = Fetcher()
    results = {}
    for d in DATES:
        prior = original[str(d)]
        dest = CACHE / "cycles" / f"{d}.json.gz"
        if not dest.is_file():
            record = cycle(d, client, PLACES, prior["omitted"])
            check(d, record, prior)
            store(dest, record)
        results[str(d)] = saved(dest)
        check(d, results[str(d)], prior)
        print(
            d,
            len(results[str(d)]["keys"]),
            "models,",
            round(client.cost, 3),
            "units",
            flush=True,
        )
    store(FORECASTS, results)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--download", action="store_true")
    original = saved(STATION_OUT / "cycles.json.gz")
    if parser.parse_args().download:
        download(original)
    rows = saved(FORECASTS)
    assert list(rows) == list(map(str, DATES))
    for d in DATES:
        check(d, rows[str(d)], original[str(d)])
    print(len(rows), "forecasts verified for", len(KEYS), "towns")


if __name__ == "__main__":
    main()
