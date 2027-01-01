"""Complete the 266 Helsinki Single Runs without replacing a prior forecast.

This program requests only the centre of Helsinki. The shared HTTP client
honours cost and retry headers. No test observations are read here.
"""

import argparse
import gzip
import json
import re
from datetime import UTC, date, datetime, timedelta
from hashlib import sha256
from pathlib import Path

from download import CACHE
from regional_inputs import ALIASES, CYCLES, PRODUCTS, Fetcher

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "artifacts/evaluation/rain-wind"
FIXED = "10d739ce00875bd4088b907a2fd8a47d43f520eb6ebdd3996a5acb76e188bc78"
DEST = CACHE / "rain-wind"
DAYS = tuple(date(2026, 4, 3) + timedelta(days=n) for n in range(266))
HOUR = timedelta(hours=1)
UNIT = {
    "temperature_2m": "°C",
    "wind_speed_10m": "m/s",
    "precipitation": "mm",
    "relative_humidity_2m": "%",
    "wind_direction_10m": "°",
}
ALL = ",".join(UNIT)
assert DAYS[-1] == date(2026, 12, 24)
assert len(PRODUCTS) == 15


def guard():
    manifest = (OUT / "fixed.sha256").read_bytes()
    assert sha256(manifest).hexdigest() == FIXED
    for line in manifest.decode().splitlines():
        key, file = line.split("  ")
        assert sha256((ROOT / file).read_bytes()).hexdigest() == key, file


def dump(path, obj):
    data = json.dumps(
        obj, ensure_ascii=False, allow_nan=False, separators=(",", ":")
    ).encode()
    if path.exists():
        assert gzip.decompress(path.read_bytes()) == data, path
    else:
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("xb") as f:
            f.write(gzip.compress(data, mtime=0))


def read(path):
    with gzip.open(path) as f:
        return json.load(f)


def midnight(day):
    return datetime(day.year, day.month, day.day, tzinfo=UTC)


def origin(day):
    return midnight(day) - 12 * HOUR


def previous(day):
    return day <= date(2026, 9, 19) or date(2026, 10, 1) <= day <= date(2026, 12, 23)


def inspect(body, keys, day, length, fields):
    assert body["utc_offset_seconds"] == 0
    assert abs(body["latitude"] - 60.1699) < 0.35
    assert abs(body["longitude"] - 24.9384) < 0.45
    expected = {"time": "unixtime"} | {
        f"{f}_{PRODUCTS[k]}": UNIT[f] for f in fields.split(",") for k in keys
    }
    h = body["hourly"]
    assert h["time"] == [int(origin(day).timestamp()) + i * 3600 for i in range(length)]
    assert set(body["hourly_units"]) == set(h) <= expected.keys()
    for col, values in h.items():
        unit = body["hourly_units"][col]
        # An absent AIGFS humidity series is tagged "undefined" by the API.
        assert len(values) == length
        assert unit == expected[col] or (
            unit == "undefined" and all(v is None for v in values)
        ), col
    assert len(keys) >= 6 and len(set(keys)) == len(keys)
    return sorted(expected.keys() - h.keys())


def prior(day):
    if not previous(day):
        return None
    b = read(CACHE / "cycles" / (str(origin(day).date()) + ".json.gz"))
    assert b["run"] == origin(day).strftime("%Y-%m-%dT%H:%M")
    assert b["fields"] == ALL
    inspect(b["body"], b["keys"], day, 133, ALL)
    return b


def params(day, keys):
    return {
        "latitude": "60.1699",
        "longitude": "24.9384",
        "timeformat": "unixtime",
        "wind_speed_unit": "ms",
        "forecast_hours": "134",
        "run": origin(day).strftime("%Y-%m-%dT%H:%M"),
        "hourly": "precipitation" if previous(day) else ALL,
        "models": ",".join(PRODUCTS[k] for k in keys),
    }


def identify(reason, keys):
    found = re.search(r"not available\. Model: ([a-z0-9_]+), run:", reason)
    if not found:
        raise ValueError(reason)
    name = found[1]
    matches = [k for k in keys if PRODUCTS[k] == name]
    if not matches:
        matches = [k for k in keys if name.startswith(ALIASES.get(k, ()))]
    if len(matches) != 1:
        raise ValueError(reason)
    return matches[0]


def fetch(client, day, keys):
    omissions = []
    remaining = list(keys)
    while len(remaining) >= 6:
        p = params(day, remaining)
        reply = client.request(CYCLES, p)
        body = reply.json()
        if reply.ok:
            absent = inspect(body, remaining, day, 134, p["hourly"])
            return {
                "params": p,
                "keys": remaining,
                "omissions": omissions,
                "absent": absent,
                "body": body,
            }
        reason = body["reason"]
        missing = identify(reason, remaining)
        omissions.append({"key": missing, "reason": reason})
        remaining.remove(missing)
    raise RuntimeError("Too few models " + str(day))


def audit(day, old, more):
    keys = list(old["keys"]) if old else list(PRODUCTS)
    if old:
        assert old["run"] == origin(day).strftime("%Y-%m-%dT%H:%M")
        assert old["fields"] == ALL
        inspect(old["body"], keys, day, 133, ALL)
    for problem in more["omissions"]:
        assert problem["key"] == identify(problem["reason"], keys)
        keys.remove(problem["key"])
    assert more["keys"] == keys and more["params"] == params(day, keys)
    h = more["body"]["hourly"]
    missing = inspect(more["body"], keys, day, 134, more["params"]["hourly"])
    assert missing == more["absent"]
    if not old:
        return {}
    # Do not silently overwrite an earlier value, even if the API changed.
    orig = old["body"]["hourly"]
    differences = {}
    for k in old["keys"]:
        col = "precipitation_" + PRODUCTS[k]
        a = orig.get(col, [None] * 133)
        b = h.get(col, [None] * 134)
        delta = [i for i in range(133) if a[i] != b[i]]
        if delta:
            differences[col] = delta
    return differences


def collect():
    client = Fetcher()
    records = []
    for day in DAYS:
        old = prior(day)
        path = DEST / (str(day) + ".json.gz")
        if not path.exists():
            piece = fetch(client, day, old["keys"] if old else PRODUCTS)
            dump(path, piece)
        more = read(path)
        differences = audit(day, old, more)
        records.append(
            {
                "day": str(day),
                "original": old,
                "additional": more,
                "differences": differences,
            }
        )
        print(
            day,
            len(more["keys"]),
            "requested,",
            len(differences),
            "changed columns,",
            round(client.cost, 1),
            "cost",
            flush=True,
        )
    dump(OUT / "cycles.json.gz", records)


def verify():
    series = read(OUT / "cycles.json.gz")
    n_changed, n_old, omitted = 0, 0, 0
    for day, rec in zip(DAYS, series, strict=True):
        assert str(day) == rec["day"] and bool(rec["original"]) == previous(day)
        n_old += int(previous(day))
        if previous(day) and (CACHE / "cycles").exists():
            assert prior(day) == rec["original"]
        delta = audit(day, rec["original"], rec["additional"])
        assert delta == rec["differences"]
        n_changed += sum(map(len, delta.values()))
        omitted += len(rec["additional"]["omissions"])
    assert n_old == 254
    print(
        len(series),
        "cycles,",
        n_old,
        "preserved,",
        n_changed,
        "disagreements, original takes precedence,",
        omitted,
        "reported omissions.",
    )


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--download", action="store_true")
    args = p.parse_args()
    guard()
    if args.download:
        collect()
    verify()
