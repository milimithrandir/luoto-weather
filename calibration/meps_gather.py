"""Helsinki-only MEPS wind and precipitation, without observations.

The 49th accumulation is necessary even though the score has 48 rows.
Read old MET catalogues verbatim, but never mix in a temperature forecast
or revise cutoffs. The normal command is offline. --download caches HTTP
responses serially and stores the original sources before any scoring.
"""

import argparse
import time

import numpy as np
import pandas as pd
import requests
from meps import N, path, stamp
from meps_archive import BUNDLE, PENDING, catalogues, file_prefix, modified, times
from meps_weather import CACHE, OUT, check_header, decode, guard, point, url
from met_archive import AGENT, BASE
from weather_inputs import DAYS, dump, read
from weather_stats import store

DATA = OUT / "archive.json.gz"
KEYS = ("wind", "rain", "nearest_wind", "nearest_rain", "vector_wind")


def steps(run, xml):
    times_by_file = modified(xml)
    prefix = file_prefix(run)
    return [
        times_by_file.get(f"{prefix}meps_sfc_{lead:02d}_{run:%Y%m%dT%HZ}.nc")
        for lead in range(4, 4 + N + 1)
    ]


def assess(day, record):
    run, cutoff, _ = times(day)
    assert record["run"] == stamp(run)
    assert record["urls"] == catalogues(run)
    aggregate = modified(record["catalog"]).get(path(run))
    created = check_header(record["header"], run) if record.get("header") else None
    stamps = steps(run, record.get("members"))
    clocks = [aggregate, created, *stamps]
    if aggregate is None:
        status = "missing_cycle"
    elif None in stamps:
        status = "missing_step"
    elif created is None:
        status = "missing_header"
    elif min(clocks) < run:
        status = "before_run"
    elif max(clocks) > cutoff:
        status = "late"
    else:
        status = "eligible"
    valid = [t for t in stamps if t is not None]
    return {
        "date": str(day),
        "cutoff": stamp(cutoff),
        "run": stamp(run),
        "catalog_time": stamp(aggregate) if aggregate else "",
        "created": stamp(created) if created else "",
        "files": len(valid),
        "last_modified": stamp(max(valid)) if valid else "",
        "status": status,
    }


class Reader:
    def __init__(self):
        self.http = requests.Session()
        self.http.headers["User-Agent"] = AGENT
        self.retry_after = 0

    def request(self, address, cache, validate):
        assert address.startswith(
            (BASE + "dodsC/meps25epsarchive/", BASE + "catalog/meps25epsarchive/")
        )
        if cache.exists():
            reply = read(cache)
            assert reply["url"] == address and reply["http"] == 200
            validate(reply["body"])
            return reply["body"]
        for attempt in range(5):
            time.sleep(max(0, self.retry_after - time.monotonic()))
            try:
                response = self.http.get(
                    address, timeout=(15, 120), allow_redirects=False
                )
                self.retry_after = time.monotonic() + 6
                if response.status_code == 429:
                    delay = max(120, int(response.headers.get("Retry-After", "120")))
                    self.retry_after = time.monotonic() + delay
                    continue
                # A 404 for a catalogued grid needs investigation. A network
                # failure must never become an exclusion in the score.
                response.raise_for_status()
                assert response.status_code == 200
                value = response.content.decode("utf-8")
                validate(value)
                dump(
                    cache, {"url": address, "http": response.status_code, "body": value}
                )
                return value
            except requests.RequestException:
                if attempt == 4:
                    raise
                self.retry_after = time.monotonic() + 15 * 2**attempt
        raise RuntimeError("Too many retries")


def fetch(day, reader, old):
    assert day in DAYS
    run, _, first = times(day)
    links = catalogues(run)
    folder = CACHE / str(day)
    record = {"run": stamp(run), "urls": links}

    def add(key):
        validate = modified if key != "header" else lambda text: check_header(text, run)
        if str(day) in old and key in old[str(day)]:
            previous = old[str(day)]
            assert previous["run"] == stamp(run) and previous["urls"] == links
            record[key] = previous[key]
            return
        existing = PENDING / str(day) / (key + ".json.gz")
        file = existing if existing.exists() else folder / (key + ".json.gz")
        record[key] = reader.request(links[key], file, validate)

    add("catalog")
    if path(run) in modified(record["catalog"]):
        add("members")
        if None not in steps(run, record["members"]):
            add("header")
    verdict = assess(day, record)
    if verdict["status"] == "eligible":
        address = url(run, first)
        grid = reader.request(
            address, folder / "fields.json.gz", lambda body: decode(body, run, first)
        )
        record["point"] = {"url": address, "grid": grid}
    return record


def obtain():
    if DATA.exists():
        return
    old = read(BUNDLE)
    reader = Reader()
    data = {}
    for i, day in enumerate(DAYS, 1):
        record = fetch(day, reader, old)
        verdict = assess(day, record)
        data[str(day)] = record
        print(
            f"{i}/{len(DAYS)}",
            day,
            verdict["status"],
            verdict["files"],
            "source steps",
            flush=True,
        )
    dump(DATA, data)


def extract(write=False):
    guard()
    data = read(DATA)
    old = read(BUNDLE)
    assert list(data) == [str(d) for d in DAYS]
    arrays = {k: np.full((len(DAYS), N), np.nan) for k in KEYS}
    rows = []
    for i, d in enumerate(DAYS):
        record = data[str(d)]
        if str(d) in old:
            prev = old[str(d)]
            for key in ("run", "urls", "catalog", "members", "header"):
                assert record.get(key) == prev.get(key)
        run, _, first = times(d)
        row = assess(d, record)
        assert ("point" in record) == (row["status"] == "eligible")
        negative = 0
        if row["status"] == "eligible":
            here = record["point"]
            assert here["url"] == url(run, first)
            values, negative = decode(here["grid"], run, first)
            assert values.keys() == arrays.keys()
            for k, items in values.items():
                arrays[k][i] = items
        row.update(
            negative=negative,
            wind=int(np.isfinite(arrays["wind"][i]).sum()),
            rain=int(np.isfinite(arrays["rain"][i]).sum()),
        )
        rows.append(row)
    table = pd.DataFrame(rows)
    store(OUT / "manifest.csv", table, write)
    return arrays, table


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--download", action="store_true")
    args = p.parse_args()
    point(False)
    if args.download:
        obtain()
    _, frame = extract(args.download)
    print(frame["status"].value_counts())
    print(frame[["negative", "wind", "rain"]].sum())
