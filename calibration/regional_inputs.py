"""Training inputs and historical forecasts, without any evaluation-period readings.

Fetch immutable monthly records one at a time. The seven-station temperature
study uses no private API keys or bulk station archives. Commands are explicit
so prediction publishing can precede collection of test observations.
"""

import argparse
import re
import time

import requests
from download import MODELS, URL
from europe import EU
from regional import (
    AGENT,
    CACHE,
    DATES,
    END,
    HOUR,
    SITES,
    START,
    STATIONS,
    midnight,
    periods,
    store,
)

FMI = "https://opendata.fmi.fi/timeseries"
CYCLES = "https://single-runs-api.open-meteo.com/v1/forecast"
PRODUCTS = MODELS | EU
ALIASES = {
    "ifs": ("ecmwf_ifs",),
    "icon": ("dwd_icon_",),
    "gfs": ("ncep_gfs",),
    "ukmo": ("ukmo_global_",),
    "gem": ("cmc_gem_",),
    "jma": ("jma_",),
    "arpege": ("meteofrance_",),
    "nordic": ("metno_nordic",),
    "knmi": ("knmi_harmonie",),
    "dmi": ("dmi_harmonie",),
}


class Fetcher:
    def __init__(self):
        self.session = requests.Session()
        self.session.headers["User-Agent"] = AGENT
        self.cost = 0
        self.ready = 0

    def request(self, url, params):
        for attempt in range(5):
            time.sleep(max(0, self.ready - time.monotonic()))
            try:
                reply = self.session.get(url, params=params, timeout=(15, 100))
                cost = (
                    0
                    if url == FMI
                    else float(reply.headers.get("X-RateLimit-Cost", "15"))
                )
                self.cost += cost
                # Allow far less than the published hourly and per-minute limits.
                # Explicitly named missing products may need a smaller request.
                self.ready = time.monotonic() + max(1.0, 1.35 * cost)
                if reply.status_code == 429:
                    self.ready = max(
                        self.ready,
                        time.monotonic()
                        + max(80, int(reply.headers.get("Retry-After", "80"))),
                    )
                    print("Provider requested a pause", flush=True)
                    continue
                if reply.status_code == 400 and url == CYCLES:
                    return reply
                if reply.status_code not in (502, 503, 504, 500):
                    if not reply.ok:
                        print(reply.text[:220], flush=True)
                    reply.raise_for_status()
                    return reply
            except (requests.Timeout, requests.ConnectionError):
                if attempt == 4:
                    raise
            self.ready = max(self.ready, time.monotonic() + 8 * 2**attempt)
        raise RuntimeError("Could not retrieve a complete response from " + url)


def coordinate(site, points=STATIONS):
    s = points[site]
    return {
        "latitude": f"{s['lat']:.4f}",
        "longitude": f"{s['lon']:.4f}",
        "timeformat": "unixtime",
    }


def records(site, start, last, fetch, points=STATIONS):
    params = {
        "producer": "opendata",
        "precision": "double",
        "tz": "UTC",
        "format": "json",
        "fmisid": points[site]["id"],
        "timestep": 60,
        "starttime": midnight(start).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "endtime": (midnight(last) + 23 * HOUR).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "param": "utctime,fmisid,stationlat,stationlon,t2m",
    }
    rows = fetch.request(FMI, params).json()
    assert isinstance(rows, list) and all(v["fmisid"] == params["fmisid"] for v in rows)
    # Blank or wholly absent readings remain missing. Reject duplicate hours,
    # non-hourly times or a result falling outside the intended observation set.
    permitted = {
        (midnight(start) + i * HOUR).strftime("%Y%m%dT%H%M%S")
        for i in range(24 * ((last - start).days + 1))
    }
    times = [x["utctime"] for x in rows]
    assert set(times) <= permitted and len(times) == len(set(times))
    return {"site": site, "params": params, "rows": rows}


def training(site, first, last, fetch):
    assert START <= first <= last <= END
    params = {
        **coordinate(site),
        "start_date": str(first),
        "end_date": str(last),
        "models": ",".join(MODELS.values()),
        "hourly": ",".join(f"temperature_2m_previous_day{n}" for n in range(1, 6)),
    }
    body = fetch.request(URL, params).json()
    times = body["hourly"]["time"]
    hourly = 24 * ((last - first).days + 1)
    assert times == list(
        range(
            int(midnight(first).timestamp()),
            int(midnight(last).timestamp()) + 86400,
            3600,
        )
    )
    assert all(len(col) == hourly for col in body["hourly"].values())
    expected = {
        "temperature_2m_previous_day" + str(n) + "_" + domain
        for n in range(1, 6)
        for domain in MODELS.values()
    }
    present = set(body["hourly"]) - {"time"}
    assert present <= expected and len(present) >= 4 * 5
    if missing := sorted(expected - present):
        print(site, first, "no model field", ",".join(missing), flush=True)
    assert abs(body["latitude"] - STATIONS[site]["lat"]) < 0.35
    assert abs(body["longitude"] - STATIONS[site]["lon"]) < 0.45
    return {"site": site, "params": params, "body": body}


def cycle(day, fetch, points=STATIONS, known_unavailable=()):
    run = midnight(day) - 12 * HOUR
    sites = list(points)
    omit = list(known_unavailable)
    excluded = {item["key"] for item in omit}
    assert excluded <= PRODUCTS.keys()
    assert all(
        "not available" in item["reason"]
        and run.strftime("%Y-%m-%dT%H:%MZ") in item["reason"]
        for item in omit
    )
    keys = [k for k in PRODUCTS if k not in excluded]
    while keys:
        params = {
            "latitude": ",".join(coordinate(s, points)["latitude"] for s in sites),
            "longitude": ",".join(coordinate(s, points)["longitude"] for s in sites),
            "run": run.strftime("%Y-%m-%dT%H:%M"),
            "forecast_hours": "133",
            "timeformat": "unixtime",
            "models": ",".join(PRODUCTS[k] for k in keys),
            "hourly": "temperature_2m",
        }
        reply = fetch.request(CYCLES, params)
        body = reply.json()
        if reply.ok:
            assert isinstance(body, list) and len(body) == len(sites)
            expected = [int(run.timestamp()) + 3600 * i for i in range(133)]
            missing_fields = {}
            for i, (site, entry) in enumerate(zip(sites, body, strict=True)):
                # Multi-location responses omit the first location id.
                assert entry.get("location_id", 0) == i
                assert abs(entry["latitude"] - points[site]["lat"]) < 0.35
                assert abs(entry["longitude"] - points[site]["lon"]) < 0.45
                assert entry["hourly"]["time"] == expected
                assert all(len(v) == 133 for v in entry["hourly"].values())
                fields = {"temperature_2m_" + PRODUCTS[k]: k for k in keys}
                present = set(entry["hourly"]) - {"time"}
                assert present <= fields.keys(), present - fields.keys()
                assert len(present) >= 4
                missing_fields[site] = [
                    key for col, key in fields.items() if col not in present
                ]
            return {
                "date": str(day),
                "sites": sites,
                "keys": keys,
                "omitted": omit,
                "absent": missing_fields,
                "params": params,
                "body": body,
            }
        reason = body.get("reason", "")
        match = re.search(r"not available\. Model: ([a-z0-9_]+), run:", reason)
        if not match:
            raise ValueError(reason)
        name = match[1]
        missing = [k for k in keys if PRODUCTS[k] == name]
        if not missing:
            missing = [k for k in keys if name.startswith(ALIASES.get(k, ()))]
        if len(missing) != 1:
            raise ValueError(f"Unrecognised missing product {name}")
        removed = missing[0]
        print(run.date(), removed, "reported unavailable", flush=True)
        omit.append({"key": removed, "reason": reason})
        keys.remove(removed)
    raise RuntimeError("No products present for " + str(day))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", choices=["training", "stations", "cycles"])
    parser.add_argument("--limit", type=int)
    args = parser.parse_args()
    client = Fetcher()
    written = 0
    if args.source == "cycles":
        work = [(str(day), cycle, (day,)) for day in DATES]
    else:
        fn = training if args.source == "training" else records
        work = [
            (f"{site}/{first:%Y-%m}", fn, (site, first, last))
            for first, last in periods(START, END)
            for site in SITES
        ]
    for name, method, params in work:
        path = CACHE / args.source / (name + ".json.gz")
        if path.exists():
            continue
        value = method(*params, client)
        store(path, value)
        written += 1
        print(
            args.source,
            name,
            path.stat().st_size,
            "bytes, units",
            round(client.cost, 2),
            "omitted",
            ",".join(v["key"] for v in value.get("omitted", [])),
            flush=True,
        )
        if args.limit and written >= args.limit:
            break
    print(len(work), "scheduled files,", written, "new", flush=True)


if __name__ == "__main__":
    main()
