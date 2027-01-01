"""Small 2x2 surface subsets of the MEPS control member, never observation data.

Save both levels of the THREDDS catalogue, including the modification dates
for all 48 source files. A transport error should pause the download, never
count as an unavailable run. Reruns respect the local cache.
"""

import argparse
import csv
import hashlib
import time
import xml.etree.ElementTree as ET
from datetime import datetime, timedelta
from io import StringIO

import requests
from meps import CACHE, HOUR, OUT, N, metadata, parse, path, stamp, url
from met_archive import AGENT, BASE, DAYS, ROOT
from regional import DATES, SITES, STATIONS, midnight, saved, store

ISSUES = sorted(set(DAYS) | set(DATES))
POINTS = {
    "helsinki": (60.1699, 24.9384),
    **{s: (t["lat"], t["lon"]) for s, t in STATIONS.items()},
}
BUNDLE = OUT / "archive.json.gz"
MANIFEST = OUT / "manifest.csv"
PENDING = CACHE / "archive"


def guard():
    entries = (OUT / "fixed.sha256").read_text().splitlines()
    assert len(entries) == 12
    for line in entries:
        sha, name = line.split("  ")
        assert hashlib.sha256((ROOT / name).read_bytes()).hexdigest() == sha, name


def places(d):
    return (["helsinki"] if d in DAYS else []) + (list(SITES) if d in DATES else [])


def times(d):
    m = midnight(d)
    return m - 3 * HOUR, m + timedelta(minutes=55), m + HOUR


def file_prefix(run):
    return path(run).rsplit("/", 1)[0] + "/21/member_00/"


def catalogues(run):
    return {
        "catalog": BASE + "catalog/" + path(run).rsplit("/", 1)[0] + "/catalog.xml",
        "members": BASE + "catalog/" + file_prefix(run) + "catalog.xml",
        "header": BASE + "dodsC/" + path(run) + ".das",
    }


def modified(xml):
    result = {}
    if xml is not None:
        doc = ET.fromstring(xml)
        assert doc.tag.endswith("}catalog")
        for item in doc.findall(".//{*}dataset"):
            name = item.attrib.get("urlPath")
            value = item.findtext("{*}date[@type='modified']")
            if name and value:
                assert name not in result
                result[name] = datetime.fromisoformat(value)
    return result


def entries(run, src):
    base = file_prefix(run)
    return [
        src.get(f"{base}meps_sfc_{lead:02d}_{run:%Y%m%dT%HZ}.nc")
        for lead in range(4, 52)
    ]


def eligibility(d, record):
    run, cutoff, _first = times(d)
    assert record["run"] == stamp(run)
    assert record["urls"] == catalogues(run)
    day = modified(record["catalog"])
    aggregate = day.get(path(run))
    hours = entries(run, modified(record.get("members")))
    created = metadata(record["header"], run) if record.get("header") else None
    stamps = [aggregate, created, *hours]
    if aggregate is None:
        status = "missing_cycle"
    elif None in hours:
        status = "missing_step"
    elif created is None:
        status = "missing_header"
    elif min(stamps) < run:
        status = "before_run"
    elif max(stamps) > cutoff:
        status = "late"
    else:
        status = "eligible"
    valid = [t for t in hours if t]
    return status, aggregate, created, len(valid), max(valid, default=None)


class Client:
    def __init__(self):
        self.http = requests.Session()
        self.http.headers["User-Agent"] = AGENT

    def request(self, address, cache, grid=False):
        if not cache.is_file():
            for trial in range(4):
                time.sleep(4 if grid else 2)
                try:
                    reply = self.http.get(address, timeout=(15, 120))
                    if reply.status_code == 429:
                        time.sleep(
                            max(120, int(reply.headers.get("Retry-After", "120")))
                        )
                        continue
                    if reply.status_code != 404:
                        reply.raise_for_status()
                    payload = (
                        reply.content.decode() if reply.status_code == 200 else None
                    )
                    if payload is not None:
                        if grid:
                            assert (
                                "forecast_reference_time" in payload
                                and "air_temperature_2m." in payload
                            )
                        elif address.endswith(".xml"):
                            assert ET.fromstring(payload).tag.endswith("}catalog")
                        else:
                            assert "NC_GLOBAL" in payload
                    store(
                        cache,
                        {"url": address, "http": reply.status_code, "body": payload},
                    )
                    break
                except requests.RequestException:
                    if trial == 3:
                        raise
                    time.sleep(12 * 2**trial)
            else:
                raise RuntimeError("Too many retries")
        result = saved(cache)
        assert result["url"] == address and result["http"] in (200, 404)
        return result["body"]


def fetch(client, d):
    run, _cutoff, first = times(d)
    folder = PENDING / str(d)
    links = catalogues(run)
    record = {"run": stamp(run), "urls": links, "points": {}}

    def add(k):
        record[k] = client.request(links[k], folder / (k + ".json.gz"))

    add("catalog")
    if path(run) in modified(record["catalog"]):
        add("members")
        if None not in entries(run, modified(record["members"])):
            add("header")
    verdict = eligibility(d, record)
    if verdict[0] == "eligible":
        for key in places(d):
            target = url(POINTS[key], run, first)
            content = client.request(target, folder / (key + ".json.gz"), True)
            if content:
                parse(content, POINTS[key], run, first)
            record["points"][key] = {"url": target, "grid": content}
    print(
        d,
        verdict[0],
        verdict[3],
        "time steps",
        len(record["points"]),
        "locations",
        flush=True,
    )
    return record


def manifest(data):
    assert list(data) == [str(t) for t in ISSUES]
    fields = StringIO()
    table = csv.writer(fields, lineterminator="\n")
    table.writerow(
        [
            "date",
            "cutoff",
            "run",
            "catalog_time",
            "created",
            "files",
            "last_modified",
            "status",
            "points_expected",
            "points_present",
        ]
    )
    count = 0
    for d in ISSUES:
        record = data[str(d)]
        run, cutoff, first = times(d)
        status, updated, created, n, last = eligibility(d, record)
        assert list(record["points"]) == (places(d) if status == "eligible" else [])
        points = 0
        for key, source in record["points"].items():
            assert source["url"] == url(POINTS[key], run, first)
            if source["grid"] is not None:
                rows = parse(source["grid"], POINTS[key], run, first)
                assert len(rows) == N
                points += 1
        table.writerow(
            [
                d,
                stamp(cutoff),
                stamp(run),
                updated and stamp(updated),
                created and stamp(created),
                n,
                last and stamp(last),
                status,
                len(places(d)),
                points,
            ]
        )
        count += points
    print(
        len(ISSUES),
        "candidate MEPS issues,",
        count,
        "of",
        sum(len(places(d)) for d in ISSUES),
        "point subsets available",
    )
    return fields.getvalue()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--download", action="store_true")
    args = parser.parse_args()
    guard()
    if args.download:
        assert not BUNDLE.exists() and not MANIFEST.exists()
        client = Client()
        packed = {str(d): fetch(client, d) for d in ISSUES}
        text = manifest(packed)
        store(BUNDLE, packed)
        with MANIFEST.open("x") as f:
            f.write(text)
    assert manifest(saved(BUNDLE)) == MANIFEST.read_text()


if __name__ == "__main__":
    main()
