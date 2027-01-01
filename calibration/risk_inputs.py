"""Training gauges and actual model forecasts for docs/rain-risk-plan.md.
The test-period gauges are collected by a separate program after sealing.
"""

import argparse
import math
from datetime import UTC, datetime

from regional import (
    END,
    HOUR,
    ROOT,
    SITES,
    START,
    STATIONS,
    midnight,
    periods,
    saved,
    store,
)
from regional_inputs import FMI, Fetcher

OUT = ROOT / "artifacts/evaluation/rain-risk"
BASE = ROOT / "calibration/cache"
CACHE = BASE / "rain-risk"
HELSINKI = "helsinki"
PLACES = {
    **STATIONS,
    HELSINKI: {
        "id": 100971,
        "name": "Helsinki Kaisaniemi",
        "lat": 60.1699,
        "lon": 24.9384,
    },
}
SCHEDULE = list(periods(START, END))
TRAIN_HOURS = 24 * ((END - START).days + 1)
assert len(SCHEDULE) == 15 and TRAIN_HOURS == 10776


def gauge(value):
    if (
        type(value) not in (int, float)
        or not math.isfinite(value)
        or value < -1
        or value > 300
    ):
        return None
    return max(0, value)


def query(site, lo, hi):
    return {
        "producer": "opendata",
        "precision": "double",
        "tz": "UTC",
        "format": "json",
        "fmisid": PLACES[site]["id"],
        "timestep": 60,
        "starttime": str(lo) + "T00:00:00Z",
        "endtime": str(hi) + "T23:00:00Z",
        "param": "utctime,fmisid,stationlat,stationlon,r_1h",
    }


def check(site, lo, hi, entry):
    assert entry["params"] == query(site, lo, hi) and entry["site"] == site
    seen = {}
    for row in entry["rows"]:
        assert row["fmisid"] == PLACES[site]["id"]
        t = datetime.strptime(row["utctime"], "%Y%m%dT%H%M%S").replace(tzinfo=UTC)
        assert lo <= t.date() <= hi and t.minute == t.second == 0
        assert t not in seen
        seen[t] = gauge(row.get("r_1h"))
    return seen


def collect_gauge(site, lo, hi, client):
    params = query(site, lo, hi)
    rows = client.request(FMI, params).json()
    assert isinstance(rows, list)
    entry = {"site": site, "params": params, "rows": rows}
    check(site, lo, hi, entry)
    return entry


def train_gauges():
    client = Fetcher()
    for lo, hi in SCHEDULE:
        for site in SITES:
            dest = CACHE / "stations" / site / f"{lo:%Y-%m}.json.gz"
            if not dest.exists():
                store(dest, collect_gauge(site, lo, hi, client))
        print("Training through", hi, "only", flush=True)
    pack = {}
    for site in PLACES:
        months = []
        for lo, hi in SCHEDULE:
            if site == HELSINKI:
                # Earlier public measurements of the default site's thermometer
                # and gauge. Restrict to training dates and gauge fields only.
                existing = saved(BASE / f"kaisaniemi-{lo.year}.json.gz")
                rows = [
                    {
                        k: v.get(k)
                        for k in (
                            "utctime",
                            "fmisid",
                            "stationlat",
                            "stationlon",
                            "r_1h",
                        )
                    }
                    for v in existing
                    if lo.strftime("%Y%m%d")
                    <= v["utctime"][:8]
                    <= hi.strftime("%Y%m%d")
                ]
                entry = {
                    "site": HELSINKI,
                    "params": query(site, lo, hi),
                    "rows": rows,
                    "source": "Kaisaniemi extract",
                }
            else:
                entry = saved(CACHE / "stations" / site / f"{lo:%Y-%m}.json.gz")
            check(site, lo, hi, entry)
            months.append(entry)
        pack[site] = months
    store(OUT / "training-gauges.json.gz", pack)


def gauge_data():
    pack = saved(OUT / "training-gauges.json.gz")
    assert list(pack) == list(PLACES)
    readings = {}
    for site, months in pack.items():
        by_time = {}
        for (lo, hi), month in zip(SCHEDULE, months, strict=True):
            by_time.update(check(site, lo, hi, month))
        readings[site] = [
            by_time.get(midnight(START) + i * HOUR) for i in range(TRAIN_HOURS)
        ]
    return readings


def coverage():
    return {
        site: sum(v is not None for v in rows) for site, rows in gauge_data().items()
    }


def eligible():
    result = [site for site, n in coverage().items() if n >= 0.75 * TRAIN_HOURS]
    assert HELSINKI in result and len(result) >= 2
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", choices=["stations", "coverage"])
    args = parser.parse_args()
    if args.source == "stations":
        assert not (OUT / "training-gauges.json.gz").exists()
        train_gauges()
    for key, n in coverage().items():
        print(
            key,
            n,
            TRAIN_HOURS,
            round(100 * n / TRAIN_HOURS, 3),
            n >= 0.75 * TRAIN_HOURS,
        )


if __name__ == "__main__":
    main()
