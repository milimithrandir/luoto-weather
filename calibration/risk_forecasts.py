"""Download precipitation fields only. This file never requests verification readings."""

import argparse
import re

from download import MODELS, URL
from regional import DATES
from regional_inputs import ALIASES, CYCLES, Fetcher
from risk_inputs import (
    BASE,
    CACHE,
    END,
    HELSINKI,
    HOUR,
    OUT,
    PLACES,
    SCHEDULE,
    START,
    eligible,
    midnight,
    saved,
    store,
)


def coordinate(site):
    return {
        "latitude": f"{PLACES[site]['lat']:.4f}",
        "longitude": f"{PLACES[site]['lon']:.4f}",
    }


def train_params(site, lo, hi):
    assert START <= lo <= hi <= END
    return {
        **coordinate(site),
        "start_date": str(lo),
        "end_date": str(hi),
        "models": ",".join(MODELS.values()),
        "timeformat": "unixtime",
        "hourly": ",".join(f"precipitation_previous_day{n}" for n in range(1, 6)),
    }


def check_location(site, body):
    assert abs(body["latitude"] - PLACES[site]["lat"]) < 0.35
    assert abs(body["longitude"] - PLACES[site]["lon"]) < 0.45
    assert body["utc_offset_seconds"] == 0


def check_fields(body, expected, times):
    fields = body["hourly"]
    names = set(fields) - {"time"}
    assert fields["time"] == times and names <= expected and len(names) >= 4
    for name in names:
        assert len(fields[name]) == len(times)
        assert body["hourly_units"][name] == "mm"
    return fields


def train_check(item, site, lo, hi):
    assert item["site"] == site and item["params"] == train_params(site, lo, hi)
    body = item["body"]
    check_location(site, body)
    start = int(midnight(lo).timestamp())
    count = ((hi - lo).days + 1) * 24
    names = {
        "precipitation_previous_day" + str(n) + "_" + model
        for n in range(1, 6)
        for model in MODELS.values()
    }
    fields = check_fields(body, names, [start + 3600 * i for i in range(count)])
    assert len(fields) >= 5 * 4 + 1
    return fields


def trained(site, lo, hi, client):
    params = train_params(site, lo, hi)
    if site == HELSINKI:
        # Keep exactly the precipitation fields and training hours in the
        # original Helsinki responses, without ever loading a test gauge.
        orig = saved(BASE / f"{lo:%Y-%m}.json.gz")
        body = {k: orig[k] for k in ("latitude", "longitude", "utc_offset_seconds")}
        count = 24 * ((hi - lo).days + 1)
        fields = {
            "precipitation_previous_day" + str(n) + "_" + model
            for n in range(1, 6)
            for model in MODELS.values()
        } | {"time"}
        body["hourly"] = {
            k: v[:count] for k, v in orig["hourly"].items() if k in fields
        }
        body["hourly_units"] = {
            k: v for k, v in orig["hourly_units"].items() if k in fields
        }
    else:
        body = client.request(URL, params).json()
    item = {"site": site, "params": params, "body": body}
    if site == HELSINKI:
        item["source"] = (
            "Subset of the earlier archived Helsinki Previous Runs response"
        )
    train_check(item, site, lo, hi)
    return item


def cycle_params(day, sites, keys):
    run = midnight(day) - 12 * HOUR
    return {
        name: ",".join(coordinate(s)[name] for s in sites)
        for name in ("latitude", "longitude")
    } | {
        "run": run.strftime("%Y-%m-%dT%H:%M"),
        "forecast_hours": "134",
        "timeformat": "unixtime",
        "models": ",".join(MODELS[k] for k in keys),
        "hourly": "precipitation",
    }


def check_cycle(item, day, sites):
    assert item["date"] == str(day) and item["sites"] == sites
    keys = item["keys"]
    assert item["params"] == cycle_params(day, sites, keys)
    assert sorted([*keys, *[v["key"] for v in item["omitted"]]]) == sorted(MODELS)
    assert all("not available" in k["reason"] for k in item["omitted"])
    start = int((midnight(day) - 12 * HOUR).timestamp())
    times = [start + i * 3600 for i in range(134)]
    for i, (site, body) in enumerate(zip(sites, item["body"], strict=True)):
        check_location(site, body)
        assert body.get("location_id", 0) == i
        fields = {f"precipitation_{MODELS[k]}" for k in keys}
        check_fields(body, fields, times)


def cycle(day, sites, client):
    keys = list(MODELS)
    omitted = []
    while keys:
        params = cycle_params(day, sites, keys)
        response = client.request(CYCLES, params)
        body = response.json()
        if response.ok:
            item = {
                "date": str(day),
                "sites": sites,
                "keys": keys,
                "omitted": omitted,
                "params": params,
                "body": body,
            }
            check_cycle(item, day, sites)
            return item
        reason = body.get("reason", "")
        match = re.search(r"not available\. Model: ([a-z0-9_]+), run:", reason)
        if not match:
            raise ValueError(reason)
        name = match[1]
        missing = [k for k in keys if MODELS[k] == name]
        if not missing:
            missing = [k for k in keys if name.startswith(ALIASES.get(k, ()))]
        if len(missing) != 1:
            raise ValueError(reason)
        removed = missing[0]
        omitted.append({"key": removed, "reason": reason})
        keys.remove(removed)
    raise RuntimeError(f"No input available for {day}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", choices=["training", "cycles"])
    parser.add_argument("--limit", type=int)
    args = parser.parse_args()
    client = Fetcher()
    sites = eligible()
    if args.source == "training":
        work = [
            (f"{s}/{a:%Y-%m}", trained, (s, a, b)) for a, b in SCHEDULE for s in sites
        ]
    else:
        work = [(str(day), cycle, (day, sites)) for day in DATES]
    written = 0
    data = {}
    for name, method, params in work:
        path = CACHE / args.source / f"{name}.json.gz"
        if not path.exists():
            if args.limit and written >= args.limit:
                return
            store(path, method(*params, client))
            written += 1
            print(name, round(client.cost, 3), "request units so far", flush=True)
        data[name] = saved(path)
    out = OUT / (args.source + ".json.gz")
    if not out.is_file():
        store(out, data)
    assert data == saved(out)
    print(len(work), "forecast records checked,", written, "new")


if __name__ == "__main__":
    main()
