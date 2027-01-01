"""Operational MET Nordic temperature cells, with no station observations.

Use separate point projections to keep the provider data volume low. Reuse
the earlier Helsinki headers when a date overlaps. Retrieve cells serially.
"""

import argparse
import re
import time
from datetime import datetime, timedelta
from urllib.parse import quote

import numpy as np
import requests
from met_archive import BASE, path
from nordic import array1, project
from regional import AGENT, CACHE, DATES, OUT, SITES, STATIONS, midnight, saved, store

WORK = CACHE / "met"
ARCHIVE = OUT / "met.json.gz"
CENTRE = (548557.8, -272322.0)
CENTRE_INDEX = (1446, 832)


def coordinates(k, points=STATIONS):
    station = points[k]
    x, y = project(station["lat"], station["lon"])
    return tuple(
        index + round((v - org) / 1000)
        for index, v, org in zip(CENTRE_INDEX, (x, y), CENTRE, strict=True)
    )


def select(k, points=STATIONS):
    i, j = coordinates(k, points)
    suffix = f"[{j}:1:{j}][{i}:1:{i}]"
    return (
        "forecast_reference_time,time[0:1:48],"
        f"latitude{suffix},longitude{suffix},altitude{suffix},air_temperature_2m[0:1:48]{suffix}"
    )


def parse_cell(raw, d, k, points=STATIONS):
    src = raw.replace("\r\n", "\n")
    assert path(d) in src
    ref = re.search(r"^forecast_reference_time, (.+)$", src, re.MULTILINE)
    ms = midnight(d).timestamp()
    assert ref and float(ref[1]) == ms
    for name in ["time", "air_temperature_2m.time"]:
        assert np.array_equal(array1(src, name, 49), ms + 3600 * np.arange(49))
    x, y = array1(src, "latitude.x", 1)[0], array1(src, "latitude.y", 1)[0]
    for name in ["longitude", "altitude", "air_temperature_2m"]:
        assert (
            array1(src, name + ".x", 1)[0] == x and array1(src, name + ".y", 1)[0] == y
        )

    def scalar(name):
        line = f"{name}.{name}[1][1]\n[0], "
        return float(src.split(line, 1)[1].splitlines()[0])

    lat, lon, alt = map(scalar, ["latitude", "longitude", "altitude"])
    xp, yp = project(lat, lon)
    assert abs(xp - x) < 2 and abs(yp - y) < 2
    xp, yp = project(points[k]["lat"], points[k]["lon"])
    assert abs(x - xp) <= 500 and abs(y - yp) <= 500
    assert -50 <= alt <= 1700
    data = (
        src.split("air_temperature_2m.air_temperature_2m[49][1][1]\n")[1]
        .split("\n\n")[0]
        .splitlines()
    )
    assert len(data) == 49
    v = []
    for i, line in enumerate(data):
        prefix, value = line.split(",")
        assert prefix == f"[{i}][0]"
        c = float(value) - 273.15
        v.append(c if np.isfinite(c) and -80 <= c <= 55 else None)
    return {"lat": lat, "lon": lon, "height": alt}, v[1:]


def history(d, header):
    assert 'String source "meps"' in header
    assert 'String grid_mapping_name "lambert_conformal_conic"' in header
    assert re.search(r'air_temperature_2m\s*\{[^}]*units "K"', header)
    stamp = re.search(r'String history "Created ([0-9T:Z-]+)"', header)
    assert stamp
    created = datetime.fromisoformat(stamp[1])
    assert created >= midnight(d)
    return created, created <= midnight(d) + timedelta(minutes=55)


def retrieve():
    s = requests.Session()
    s.headers["User-Agent"] = AGENT
    WORK.mkdir(exist_ok=True, parents=True)

    def get(url):
        for attempt in range(5):
            time.sleep(1.7)
            try:
                resp = s.get(url, timeout=(15, 95))
                if resp.status_code == 404:
                    return None
                if resp.status_code == 429:
                    time.sleep(max(90, int(resp.headers.get("Retry-After", "90"))))
                    continue
                resp.raise_for_status()
                return resp.content.decode("utf8")
            except requests.RequestException:
                if attempt == 4:
                    raise
                time.sleep(10 * 2**attempt)
        raise RuntimeError("Too many retries")

    for d in DATES:
        base = BASE + "dodsC/" + path(d)
        header = WORK / f"{d}.das"
        missing = WORK / f"{d}.missing"
        prior = CACHE.parent / "metpp" / header.name
        if not header.exists() and not missing.exists():
            text = prior.read_text() if prior.exists() else get(base + ".das")
            if text is None:
                catalog = get(BASE + f"catalog/metpparchive/{d:%Y/%m/%d}/catalog.xml")
                assert catalog and "met_forecast_" in catalog and path(d) not in catalog
                missing.write_text(catalog)
            else:
                history(d, text)
                header.write_text(text)
        if missing.exists():
            print(d, "missing in archive", flush=True)
            continue
        history(d, header.read_text())
        for key in SITES:
            dest = WORK / f"{d}-{key}.ascii"
            if not dest.exists():
                raw = get(base + ".ascii?" + quote(select(key), safe=",:"))
                assert raw, (d, key)
                parse_cell(raw, d, key)
                dest.write_text(raw)
            else:
                parse_cell(dest.read_text(), d, key)
        print(d, "verified", len(SITES), "cells and time axes", flush=True)


def package():
    entries = {}
    for d in DATES:
        missing = WORK / f"{d}.missing"
        if missing.exists():
            record = {"catalog": missing.read_text()}
        else:
            record = {
                "metadata": (WORK / f"{d}.das").read_text(),
                "grids": {k: (WORK / f"{d}-{k}.ascii").read_text() for k in SITES},
            }
        entries[str(d)] = record
    store(
        ARCHIVE,
        {
            "provider": "MET Norway",
            "licence": "CC BY 4.0",
            "base": BASE,
            "queries": {k: select(k) for k in SITES},
            "cycles": entries,
        },
    )


def read(archive=ARCHIVE, points=STATIONS):
    data = saved(archive)
    assert data["base"] == BASE and data["queries"] == {
        k: select(k, points) for k in points
    }
    assert list(data["cycles"]) == list(map(str, DATES))
    values = {}
    manifest = []
    for day in DATES:
        rec = data["cycles"][str(day)]
        created = None
        entries = {}
        if "catalog" in rec:
            assert path(day) not in rec["catalog"] and "met_forecast_" in rec["catalog"]
            status = "missing"
        else:
            created, eligible = history(day, rec["metadata"])
            status = "eligible" if eligible else "late"
            assert list(rec["grids"]) == list(points)
            for key, raw in rec["grids"].items():
                entries[key], v = parse_cell(raw, day, key, points)
                if eligible:
                    values[(day, key)] = v
        for key in points:
            meta = entries.get(key, {})
            i, j = coordinates(key, points)
            manifest.append(
                {
                    "date": str(day),
                    "site": key,
                    "status": status,
                    "created": created.isoformat() if created else "",
                    "source": path(day),
                    "i": i,
                    "j": j,
                    **{k: meta.get(k) for k in ("lat", "lon", "height")},
                }
            )
    return values, manifest


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--download", action="store_true")
    parser.add_argument("--pack", action="store_true")
    args = parser.parse_args()
    if args.download:
        retrieve()
    if args.pack:
        package()
    if args.pack or not args.download:
        verified, sources = read()
        print(len(sources), "requested cells,", len(verified), "eligible")
