"""FMI 100971 only. Reuse earlier measurements and request the last 26 hours."""

import argparse
import csv
import gzip
from datetime import datetime
from hashlib import sha256

import numpy as np
from download import CACHE
from regional_inputs import FMI, Fetcher
from weather_inputs import DAYS, HOUR, OUT, ROOT, dump, guard, midnight, read

START = midnight(DAYS[0]) + HOUR
STOP = midnight(DAYS[-1]) + 121 * HOUR
BREAK = datetime.fromisoformat("2026-12-28T00:00:00Z")
TIMES = tuple(START + n * HOUR for n in range(int((STOP - START) / HOUR) + 1))
STA = 100971
COLUMNS = (
    "utctime",
    "fmisid",
    "stationname",
    "stationlat",
    "stationlon",
    "ws_10min",
    "r_1h",
)
FILE = OUT / "observations.json.gz"
SEAL = "ff2cdc2429392434dcf6d48c49447919db1c1e62925815973d583e125c3bd749"
assert STOP == datetime.fromisoformat("2026-12-29T01:00:00Z")
assert len(TIMES) == 6481


def frozen():
    guard()
    manifest = (OUT / "predictions.sha256").read_bytes()
    assert sha256(manifest).hexdigest() == SEAL
    for line in manifest.decode().splitlines():
        key, file = line.split("  ")
        assert sha256((ROOT / file).read_bytes()).hexdigest() == key, file


def tail():
    return {
        "producer": "opendata",
        "precision": "double",
        "tz": "UTC",
        "format": "json",
        "fmisid": STA,
        "timestep": 60,
        "starttime": BREAK.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "endtime": STOP.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "param": ",".join(COLUMNS),
    }


def stamp(t):
    return t.strftime("%Y%m%dT%H%M%S")


def earlier():
    source = read(CACHE / "kaisaniemi-2026.json.gz")
    return [
        {k: r[k] for k in COLUMNS}
        for r in source
        if stamp(START) <= r["utctime"] < stamp(BREAK)
    ]


def pull():
    assert not FILE.exists()
    extra = Fetcher().request(FMI, tail()).json()
    assert extra and isinstance(extra, list)
    data = {"source": FMI, "first": earlier(), "params": tail(), "extra": extra}
    parse(data)
    dump(FILE, data)


def valid(value, low, high):
    if type(value) not in (int, float) or not low <= value <= high:
        return np.nan
    return float(max(0, value))


def parse(data):
    assert data["source"] == FMI and data["params"] == tail()
    all_times = {stamp(t): i for i, t in enumerate(TIMES)}
    seen = set()
    obs = np.full((len(TIMES), 2), np.nan)
    for group in ("first", "extra"):
        for r in data[group]:
            key = r["utctime"]
            assert key not in seen and key in all_times
            assert (key < stamp(BREAK)) == (group == "first")
            assert r["fmisid"] == STA and set(r) == set(COLUMNS)
            assert (
                abs(r["stationlat"] - 60.17523) < 0.00005
                and abs(r["stationlon"] - 24.94459) < 0.00005
            )
            obs[all_times[key], :] = [
                valid(r["ws_10min"], 0, 100),
                valid(r["r_1h"], -1, 300),
            ]
            seen.add(key)
    return obs


def read_station():
    data = read(FILE)
    if (CACHE / "kaisaniemi-2026.json.gz").is_file():
        assert data["first"] == earlier()
    return parse(data)


def verify():
    values = read_station()
    by_id = {stamp(t): i for i, t in enumerate(TIMES)}
    old = read(OUT.parent / "rain-risk/observations.json.gz")["helsinki"]
    mm = [
        (r["utctime"], valid(r["r_1h"], -1, 300))
        for month in old
        for r in month["rows"]
        if r["utctime"] in by_id
    ]
    old_rain = np.full(len(values), np.nan)
    for key, v in mm:
        old_rain[by_id[key]] = v
    # The earlier rain study covers the full window from 02 UTC, no wind.
    np.testing.assert_equal(old_rain[1:], values[1:, 1])
    with gzip.open(OUT.parent / "archives/station.csv.gz", "rt") as f:
        rows = list(csv.DictReader(f))
    count = 0
    for r in rows:
        key = stamp(datetime.fromisoformat(r["valid"]))
        if key in by_id:
            assert r["station"] == str(STA)
            np.testing.assert_equal(
                values[by_id[key]],
                np.asarray(
                    [float(r[k]) if r[k] else np.nan for k in ("wind", "previous_rain")]
                ),
            )
            count += 1
    assert count == 2112
    print(
        len(values),
        "scheduled timestamps,",
        np.isfinite(values[:-1, 0]).sum(),
        "valid wind observations,",
        np.isfinite(values[1:, 1]).sum(),
        "valid precipitation totals.",
    )
    print(
        "Matched the earlier 6480 gauge slots and 2112 autumn wind and precipitation slots, including gaps."
    )


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--download", action="store_true")
    args = p.parse_args()
    frozen()
    if args.download:
        pull()
    verify()
