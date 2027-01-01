"""Assemble the fixed Helsinki gust inputs without requesting test gusts.

Offline unless --download is passed. All files are append-only and the shared
HTTP client respects rate and retry headers. Times in this module are UTC.
"""

import argparse
from datetime import UTC, datetime, timedelta
from hashlib import sha256

import numpy as np
from download import CACHE, MODELS, URL
from regional_inputs import CYCLES, FMI, PRODUCTS, Fetcher
from weather_inputs import (
    DAYS,
    HOUR,
    ROOT,
    dump,
    identify,
    midnight,
    origin,
    params,
    read,
)
from weather_inputs import OUT as WX
from weather_readings import STA, frozen, stamp, valid

OUT = WX.parent / "gusts"
DEST = CACHE / "gusts"
FIXED = "9abbfac714221de8475ceb3da3e1c1546209c5b49ffd7119de0ce694ebae831f"
GUST = "wind_gusts_10m"
START = datetime(2024, 1, 1, tzinfo=UTC)
END = datetime(2026, 3, 25, 23, tzinfo=UTC)
TRAIN = int((END - START) / HOUR)
TEN = timedelta(minutes=10)
SLOTS = 134
FIELDS = ("utctime", "fmisid", "stationlat", "stationlon", "wg_10min")
ANCHORS = list(range(1, 6))

assert TRAIN == 19559
assert END + timedelta(days=8, hours=1) == midnight(DAYS[0])


def lock(file, expected):
    sha = (OUT / file).read_bytes()
    assert sha256(sha).hexdigest() == expected
    for line in sha.decode().splitlines():
        key, f = line.split("  ")
        assert sha256((ROOT / f).read_bytes()).hexdigest() == key, f


def guard():
    frozen()
    lock("fixed.sha256", FIXED)


def ranges(start, stop):
    """Split an inclusive set of hours into calendar months."""
    while start <= stop:
        year, month = start.year, start.month
        first = datetime(year + month // 12, month % 12 + 1, 1, tzinfo=UTC)
        yield start, min(first - HOUR, stop)
        start = first


def coordinates():
    return {
        "latitude": "60.1699",
        "longitude": "24.9384",
        "timeformat": "unixtime",
        "wind_speed_unit": "ms",
    }


def meteo(a, b):
    return {
        **coordinates(),
        "start_date": a.date().isoformat(),
        "end_date": b.date().isoformat(),
        "models": ",".join(MODELS.values()),
        "hourly": ",".join(GUST + "_previous_day" + str(k) for k in ANCHORS),
    }


def weather(day, keys):
    return params(day, keys) | {"hourly": GUST}


def fmi_params(start, last):
    return {
        "producer": "opendata",
        "precision": "double",
        "tz": "UTC",
        "format": "json",
        "fmisid": STA,
        "timestep": 10,
        "starttime": start.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "endtime": last.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "param": ",".join(FIELDS),
    }


def inspect(body, keys, fields, start, n):
    assert body["utc_offset_seconds"] == 0
    assert abs(body["latitude"] - 60.1699) < 0.35
    assert abs(body["longitude"] - 24.9384) < 0.45
    expected = {f + "_" + PRODUCTS[k] for k in keys for f in fields} | {"time"}
    h = body["hourly"]
    assert set(h) == set(body["hourly_units"]) <= expected
    assert h["time"] == [int(start.timestamp()) + 3600 * i for i in range(n)]
    assert body["hourly_units"]["time"] == "unixtime"
    for name in set(h) - {"time"}:
        column = h[name]
        units = body["hourly_units"][name]
        assert len(column) == n
        assert units == "m/s" or (
            units == "undefined" and all(x is None for x in column)
        ), (name, units)
        assert all(type(v) in (float, int, type(None)) for v in column)
    return sorted(expected - set(h))


def station_parts(start, end):
    # Request every sample after start through end, once, on exact 10-min
    # boundaries. The hour ending at midnight belongs to the preceding period.
    for a, b in ranges(start, end - HOUR):
        yield a + TEN, b + HOUR


def observations(parts, start, end):
    assert end > start and (end - start) % HOUR == timedelta()
    n = int((end - start) / TEN)
    ids = {stamp(start + (i + 1) * TEN): i for i in range(n)}
    seen = set()
    readings = np.full(n, np.nan)
    for part, (a, b) in zip(parts, station_parts(start, end), strict=True):
        assert part["params"] == fmi_params(a, b)
        assert part["url"] == FMI
        for row in part["rows"]:
            t = row["utctime"]
            assert stamp(a) <= t <= stamp(b) and t in ids and t not in seen
            assert row["fmisid"] == STA and set(row) == set(FIELDS)
            assert abs(row["stationlat"] - 60.17523) < 0.00005
            assert abs(row["stationlon"] - 24.94459) < 0.00005
            readings[ids[t]] = valid(row["wg_10min"], 0, 120)
            seen.add(t)
    return readings.reshape(-1, 6)


def earlier(parts):
    hours = np.full((len(ANCHORS), TRAIN + 1, len(MODELS)), np.nan)
    for part, (a, b) in zip(parts, ranges(START, END), strict=True):
        assert part["url"] == URL and part["params"] == meteo(a, b)
        fields = part["params"]["hourly"].split(",")
        body = part["body"]
        n = int((b - a) / HOUR) + 1
        inspect(body, MODELS, fields, a, n)
        j = int((a - START) / HOUR)
        for k, field in enumerate(fields):
            for m, code in enumerate(MODELS.values()):
                column = field + "_" + code
                if column in body["hourly"]:
                    data = np.array(body["hourly"][column], dtype=float)
                    hours[k, j : j + n, m] = np.where(
                        (data >= 0) & (data <= 120), data, np.nan
                    )
    # Gusts stamped t + 1 h refer to the hour beginning at t.
    return hours[:, 1:, :]


def prior():
    series = read(WX / "cycles.json.gz")
    for day, piece in zip(DAYS, series, strict=True):
        assert piece["day"] == str(day)
        available = (piece["original"] or piece["additional"])["keys"]
        assert len(set(available)) == len(available) >= 6
        yield day, available


def get_cycle(client, day, keys):
    omitted = []
    remaining = list(keys)
    while len(remaining) >= 2:
        p = weather(day, remaining)
        resp = client.request(CYCLES, p)
        body = resp.json()
        if resp.ok:
            return {
                "day": str(day),
                "params": p,
                "keys": remaining,
                "omitted": omitted,
                "body": body,
            }
        reason = body["reason"]
        missing = identify(reason, remaining)
        omitted.append({"key": missing, "reason": reason})
        remaining.remove(missing)
    raise RuntimeError("Too few gust products " + str(day))


def check_cycle(piece, day, keys):
    assert piece["day"] == str(day)
    left = list(keys)
    for rec in piece["omitted"]:
        assert rec["key"] == identify(rec["reason"], left)
        left.remove(rec["key"])
    assert len(left) >= 2
    assert piece["keys"] == left and piece["params"] == weather(day, left)
    return inspect(piece["body"], left, [GUST], origin(day), SLOTS)


def station_download(http, start, end, folder):
    parts = []
    for a, b in station_parts(start, end):
        file = folder / (str(a.date()) + ".json.gz")
        if not file.exists():
            p = fmi_params(a, b)
            rows = http.request(FMI, p).json()
            assert isinstance(rows, list) and rows
            part = {"url": FMI, "params": p, "rows": rows}
            observations([part], a - TEN, b)
            dump(file, part)
        parts.append(read(file))
        print("FMI", a.date(), "to", b, len(parts[-1]["rows"]), flush=True)
    observations(parts, start, end)
    return parts


def gather_train(client):
    parts = []
    for a, b in ranges(START, END):
        file = DEST / "previous" / (str(a.date()) + ".json.gz")
        if not file.exists():
            p = meteo(a, b)
            body = client.request(URL, p).json()
            inspect(body, MODELS, p["hourly"].split(","), a, int((b - a) / HOUR) + 1)
            dump(file, {"url": URL, "params": p, "body": body})
        parts.append(read(file))
        print("training", a.date(), "units", round(client.cost, 2), flush=True)
    earlier(parts)
    dump(OUT / "previous.json.gz", parts)
    readings = station_download(client, START, END, DEST / "training")
    dump(OUT / "training.json.gz", readings)


def gather_cycles(client):
    parts = []
    for i, (day, keys) in enumerate(prior(), 1):
        file = DEST / "cycles" / (str(day) + ".json.gz")
        if not file.exists():
            part = get_cycle(client, day, keys)
            check_cycle(part, day, keys)
            dump(file, part)
        parts.append(read(file))
        check_cycle(parts[-1], day, keys)
        print("cycle", i, day, "units", round(client.cost, 2), flush=True)
    dump(OUT / "cycles.json.gz", {"url": CYCLES, "cycles": parts})


def verify_train():
    x = earlier(read(OUT / "previous.json.gz"))
    y = observations(read(OUT / "training.json.gz"), START, END)
    assert x.shape == (5, TRAIN, 13) and y.shape == (TRAIN, 6)
    print(
        TRAIN, "earlier starts and", np.isfinite(y.max(axis=1)).sum(), "complete hours"
    )
    return x, y


def verify_cycles():
    file = read(OUT / "cycles.json.gz")
    assert file["url"] == CYCLES
    total = 0
    missing = 0
    for row, (day, keys) in zip(file["cycles"], prior(), strict=True):
        missing += len(check_cycle(row, day, keys))
        total += len(row["omitted"])
    print(
        len(file["cycles"]),
        "runs,",
        total,
        "explicit omissions,",
        missing,
        "absent series",
    )


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--download", action="store_true")
    p.add_argument("--part", choices=["training", "cycles"])
    args = p.parse_args()
    guard()
    http = Fetcher() if args.download else None
    if args.part != "cycles":
        if http:
            gather_train(http)
        verify_train()
    if args.part != "training":
        if http:
            gather_cycles(http)
        verify_cycles()
