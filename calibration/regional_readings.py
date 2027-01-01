"""Fetch only the test readings, independently of training and prediction.

The published study archives include these readings. Use --download only
to obtain a fresh copy from FMI, whose subsequent corrections may differ.
An existing set of original responses is never overwritten.
"""

import argparse
from datetime import UTC, datetime, timedelta

from regional import (
    CACHE,
    DATES,
    END,
    HOUR,
    OUT,
    SITES,
    STATIONS,
    midnight,
    periods,
    saved,
    store,
)
from regional_inputs import Fetcher, records

SOURCE = OUT / "observations.json.gz"
FIRST = midnight(DATES[0]) + HOUR
LAST = midnight(DATES[-1]) + 120 * HOUR
assert FIRST > midnight(END) + timedelta(days=7)


def download():
    # Keep this action separate from archive acquisition and model fitting.
    if not (OUT / "forecasts.csv.gz").is_file():
        raise FileNotFoundError(
            "Publish the complete predictions before collecting test readings."
        )
    if SOURCE.exists():
        raise FileExistsError(SOURCE)
    s = Fetcher()
    all_sites = {site: [] for site in SITES}
    for lo, hi in periods(FIRST.date(), LAST.date()):
        for site in SITES:
            file = CACHE / "evaluation" / site / f"{lo:%Y-%m}.json.gz"
            if not file.exists():
                store(file, records(site, lo, hi, s))
            all_sites[site].append(saved(file))
        print(lo, "through", hi, "retrieved", len(SITES), "stations", flush=True)
    store(SOURCE, all_sites)


def observations():
    result = {}
    source = saved(SOURCE)
    assert list(source) == list(SITES)
    for site, months in source.items():
        seen = set()
        station = STATIONS[site]
        for (lo, hi), info in zip(
            periods(FIRST.date(), LAST.date()), months, strict=True
        ):
            params = info["params"]
            assert info["site"] == site and params["fmisid"] == station["id"]
            assert params["starttime"] == str(lo) + "T00:00:00Z"
            assert params["endtime"] == str(hi) + "T23:00:00Z"
            assert params["timestep"] == 60 and params["tz"] == "UTC"
            for row in info["rows"]:
                assert row["fmisid"] == station["id"]
                when = datetime.strptime(row["utctime"], "%Y%m%dT%H%M%S").replace(
                    tzinfo=UTC
                )
                assert lo <= when.date() <= hi and when.minute == when.second == 0
                assert when not in seen
                seen.add(when)
                if FIRST <= when <= LAST:
                    t = row.get("t2m")
                    result[(site, when)] = (
                        t if isinstance(t, (float, int)) and -70 <= t <= 55 else None
                    )
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--download", action="store_true")
    args = parser.parse_args()
    if args.download:
        download()
    readings = observations()
    print(
        len(readings),
        "observations, of which",
        sum(x is not None for x in readings.values()),
        "valid",
    )
