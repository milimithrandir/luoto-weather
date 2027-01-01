"""Helsinki-only operational MET Nordic data for two fixed experiments.

Default is offline. The optional download makes one small point request
at a time, skips cached metadata and never imputes a failed transfer.
"""

import argparse
import csv
import gzip
import io
import time
from datetime import timedelta
from itertools import pairwise
from urllib.parse import quote

import numpy as np
import requests
from local_grid import (
    CACHE,
    EVALUATE,
    INDEX,
    OUT,
    TRAIN,
    decode,
    guard,
    header_date,
    query,
)
from met_archive import AGENT, BASE, FOLDER, RAW, path
from weather_inputs import DAYS, dump, read
from weather_inputs import guard as weather_guard

# Include both the 48 h temperature fit and the full 266-day study.
EARLIER = tuple(day for day in TRAIN if day < DAYS[0])
DATES = EARLIER + DAYS
assert len(set(DATES)) == len(DATES) == 1091
assert set(EVALUATE) <= set(DAYS)
assert all(d + timedelta(days=1) == e for d, e in pairwise(DATES))
CATEGORIES = {"weather": DAYS, "history": EARLIER}


class Archive:
    def __init__(self):
        self.session = requests.Session()
        self.session.headers.update({"User-Agent": AGENT})
        self.next = 0
        self.existing = read(RAW)["forecasts"]

    def get(self, url):
        assert url.startswith(
            (BASE + "dodsC/metpparchive/", BASE + "catalog/metpparchive/")
        )
        for attempt in range(5):
            time.sleep(max(0, self.next - time.monotonic()))
            try:
                reply = self.session.get(url, timeout=(15, 120))
                self.next = time.monotonic() + 6
                if reply.status_code == 429:
                    delay = max(120, int(reply.headers.get("Retry-After", "120")))
                    self.next = time.monotonic() + delay
                    continue
                if reply.status_code == 404:
                    return None
                reply.raise_for_status()
                return reply.content.decode("utf-8")
            except requests.RequestException:
                if attempt == 4:
                    raise
                self.next = time.monotonic() + 15 * 2**attempt
        raise RuntimeError("Too many retries")

    def header(self, day):
        if str(day) in self.existing:
            return {k: v for k, v in self.existing[str(day)].items() if k != "subset"}
        file = CACHE / (str(day) + ".das")
        missing = file.with_suffix(".missing")
        if missing.exists():
            return {"catalog": missing.read_text()}
        if not file.exists():
            data = self.get(BASE + "dodsC/" + path(day) + ".das")
            if data is None:
                xml = self.get(
                    BASE + f"catalog/metpparchive/{day:%Y/%m/%d}/catalog.xml"
                )
                if not xml or path(day) in xml or "met_forecast_" not in xml:
                    raise ValueError(f"Unconfirmed missing run on {day}")
                missing.write_text(xml)
                return {"catalog": xml}
            assert "air_temperature_2m" in data and "forecast_reference_time" in data
            file.write_text(data)
        return {"metadata": file.read_text()}

    def point(self, day):
        item = self.header(day)
        status, _ = header_date(day, item)
        if status != "eligible":
            return item
        subset = query(item["metadata"])
        item.update({"query": subset, "index": list(INDEX)})
        file = CACHE / (str(day) + ".ascii")
        if not file.exists():
            body = self.get(
                BASE + "dodsC/" + path(day) + ".ascii?" + quote(subset, safe=",:")
            )
            if (
                not body
                or path(day) not in body
                or "air_temperature_2m.air_temperature_2m" not in body
            ):
                raise ValueError(f"Invalid MET response on {day}")
            item["subset"] = body.replace("\r\n", "\n")
            decode(day, item)
            file.write_text(item["subset"])
        else:
            item["subset"] = file.read_text()
        return item


def collect(category, client, limit=None):
    series = {}
    failed = []
    dates = CATEGORIES[category]
    CACHE.mkdir(parents=True, exist_ok=True)
    for i, d in enumerate(dates[:limit]):
        try:
            item = client.point(d)
            _, row = decode(d, item)
            series[str(d)] = item
            print(
                f"{category} {i + 1}/{len(dates)} {d} {row['status']} {row['complete']} joint, {row['winds']} speed, {row['amounts']} precipitation",
                flush=True,
            )
        except (ValueError, AssertionError, IndexError, KeyError) as err:
            print("RETRY", d, repr(err)[:180], flush=True)
            failed.append(d)
            if len(failed) >= 3 and not series:
                raise
    if failed:
        raise ValueError(f"Check these dates and retry: {failed}")
    if len(series) == len(dates):
        dump(
            OUT / (category + ".json.gz"),
            {
                "provider": "MET Norway",
                "licence": "CC BY 4.0",
                "base": BASE,
                "forecasts": series,
            },
        )


def validate_old(data):
    with gzip.open(FOLDER / "elements/pairs.csv.gz", "rt") as f:
        rows = list(csv.DictReader(f))
    assert len(rows) == len(EVALUATE) * 48 * 3
    for row in rows:
        day = row["date"]
        field = {"temp": 0, "wind": 1, "rain": 4}[row["variable"]]
        values, entry = data[day]
        assert row["status"] == entry["status"]
        value = values[int(row["hour"]) - 1, field]
        if row["met"]:
            assert abs(float(row["met"]) - value) < 1e-8, (
                day,
                row["hour"],
                field,
                value,
                row["met"],
            )
        else:
            assert np.isnan(value)
    print(
        "Rechecked",
        len(rows),
        "earlier temperature, wind and rain cells, including gaps.",
    )


def extract(category):
    raw = read(OUT / (category + ".json.gz"))
    assert raw["base"] == BASE and raw["provider"] == "MET Norway"
    series = raw["forecasts"]
    assert list(series) == list(map(str, CATEGORIES[category]))
    data = {str(day): decode(day, series[str(day)]) for day in CATEGORIES[category]}
    if category == "weather":
        validate_old(data)
    return data


def verify(category, write):
    data = extract(category)
    rows = [r for _, r in data.values()]
    table = io.StringIO()
    writer = csv.DictWriter(table, fieldnames=rows[0].keys(), lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    file = OUT / (category + ".csv")
    if write and not file.exists():
        file.write_text(table.getvalue())
    assert file.read_text() == table.getvalue()
    print(
        category,
        len(data),
        "scheduled,",
        sum(r["status"] == "eligible" for r in rows),
        "eligible,",
        sum(r["complete"] for r in rows),
        "complete feature rows.",
        flush=True,
    )


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--download", action="store_true")
    p.add_argument("--limit", type=int)
    p.add_argument("--part", choices=list(CATEGORIES))
    args = p.parse_args()
    guard()
    weather_guard()
    client = Archive() if args.download else None
    for part in [args.part] if args.part else CATEGORIES:
        if client:
            collect(part, client, args.limit)
            if args.limit:
                continue
        verify(part, args.download)
