"""Reference extraction only. No observation or Luoto forecast is read here."""

import argparse
import re
import xml.etree.ElementTree as ET
from hashlib import sha256
from urllib.parse import quote

import numpy as np
import pandas as pd
from meps import (
    GRID,
    HOUR,
    X0,
    Y0,
    N,
    axis,
    matrix,
    metadata,
    offset,
    path,
    pixel,
    project,
    stamp,
)
from meps_points import FIRST, INPUTS, fmi
from met_archive import AGENT, BASE
from nordic import CITY
from weather_inputs import OUT as WX
from weather_inputs import ROOT, dump, read
from weather_stats import store

OUT = WX.parent / "meps-weather"
CACHE = ROOT / "calibration/cache/meps-weather"
POINT = OUT / "point.json.gz"
SEAL = "988c99775bc7234b44f92edfb85c1a813d4e19d779e1575f84de708fe33cb27a"
SCORING = "f75ab0280639f5293850ed3d298ef6027d45307c078452507d1ccb620a9f805e"
WIND = "wind_speed"
WATER = "precipitation_amount_acc"
U = "x_wind_10m"
V = "y_wind_10m"
FIELDS = (WIND, WATER, U, V)
FORMATS = {"wind": WIND, "rain": WATER}


def guard():
    for source, expected in [
        (OUT / "fixed.sha256", SEAL),
        (WX / "scoring.sha256", SCORING),
    ]:
        manifest = source.read_bytes()
        assert sha256(manifest).hexdigest() == expected
        for line in manifest.decode().splitlines():
            sha, name = line.split("  ")
            assert sha256((ROOT / name).read_bytes()).hexdigest() == sha, name


def url(run, first):
    i, j = pixel(CITY)
    assert (i, j) == (643, 410)
    lo = offset(run, first)
    assert lo + N <= 66
    box = f"[{j}:1:{j + 1}][{i}:1:{i + 1}]"
    times = f"[{lo}:1:{lo + N}]"
    query = ",".join(
        ["forecast_reference_time", "time" + times, "latitude" + box, "longitude" + box]
        + [name + times + "[0:1:0]" + box for name in FIELDS]
    )
    return BASE + "dodsC/" + path(run) + ".ascii?" + quote(query, safe=",:")


def check_header(header, run):
    created = metadata(header, run)
    for name in FIELDS:
        block = re.search(r"^\s*" + name + r"\s*\{([^}]*)\}", header, re.MULTILINE)
        assert block, name
        unit = "kg/m^2" if name == WATER else "m/s"
        assert 'String units "' + unit + '"' in block[1]
        standard = {
            WIND: "wind_speed",
            WATER: "precipitation_amount",
            U: "x_wind",
            V: "y_wind",
        }[name]
        assert f'String standard_name "{standard}"' in block[1]
        if name == WATER:
            assert 'long_name "Accumulated total precipitation"' in block[1]
    return created


def decode(raw, run, first):
    text = raw.replace("\r\n", "\n")
    assert "} " + path(run) + ";" in text
    ref = re.search(r"^forecast_reference_time, (.+)$", text, re.MULTILINE)
    assert ref and float(ref[1]) == run.timestamp()
    targets = [(first + i * HOUR).timestamp() for i in range(N + 1)]
    assert axis(text, "time", N + 1) == targets
    x, y = (axis(text, "latitude." + k, 2) for k in ("x", "y"))
    for name in ("longitude", *FIELDS):
        assert axis(text, name + ".x", 2) == x and axis(text, name + ".y", 2) == y
    i, j = pixel(CITY)
    for k in range(2):
        assert abs(X0 + (i + k) * GRID - x[k]) < 0.5
        assert abs(Y0 + (j + k) * GRID - y[k]) < 0.5
    lat, lon = matrix(text, "latitude"), matrix(text, "longitude")
    for row in range(2):
        for col in range(2):
            a, b = project(lat[row][col], lon[row][col])
            assert abs(a - x[col]) < 1.0 and abs(b - y[row]) < 1.0
    xp, yp = project(*CITY)
    fx, fy = (xp - x[0]) / (x[1] - x[0]), (yp - y[0]) / (y[1] - y[0])
    assert 0 <= fx <= 1 and 0 <= fy <= 1

    def series(name):
        assert axis(text, name + ".time", N + 1) == targets
        if name == WATER:
            assert axis(text, name + ".height0", 1) == [0]
        else:
            assert axis(text, name + ".height6", 1) == [10]
        return np.array(matrix(text, name, N + 1)).reshape(N + 1, 4)

    return interpolate({k: series(k) for k in FIELDS}, fx, fy)


def interpolate(fields, fx, fy):
    assert set(fields) == set(FIELDS)
    assert all(v.shape == (N + 1, 4) for v in fields.values())
    weights = np.array([(1 - fx) * (1 - fy), fx * (1 - fy), (1 - fx) * fy, fx * fy])
    assert abs(weights.sum() - 1) < 1e-10 and np.all(weights >= 0)
    closest = int(fx > 0.5) + 2 * int(fy > 0.5)

    def weighted(z):
        return np.sum(z * weights[None, :], axis=1)

    wind = fields[WIND][:-1].copy()
    wind[~((wind >= 0) & (wind <= 100))] = np.nan
    total = fields[WATER].copy()
    total[~((total >= 0) & (total < 1e10))] = np.nan
    increments = np.diff(total, axis=0)
    negatives = int((increments < 0).sum())
    increments[increments < 0] = np.nan
    u, v = fields[U][:-1].copy(), fields[V][:-1].copy()
    missing = ~(np.hypot(u, v) <= 100)
    u[missing] = np.nan
    v[missing] = np.nan
    return {
        "wind": weighted(wind),
        "rain": weighted(increments),
        "nearest_wind": wind[:, closest],
        "nearest_rain": increments[:, closest],
        "vector_wind": np.hypot(weighted(u), weighted(v)),
    }, negatives


def point_response():
    data = read(INPUTS)
    xml = data["places"]["helsinki"]["xml"]
    captured, issued, run, _ = fmi(xml, CITY)
    assert run + HOUR == FIRST
    header = data["metadata"][stamp(run)]
    assert check_header(header, run) <= issued <= captured
    doc = ET.fromstring(xml)
    coverage = doc.find(".//{*}MultiPointCoverage")
    keys = [x.attrib["name"] for x in coverage.findall(".//{*}DataRecord/{*}field")]
    assert len(set(keys)) == len(keys)
    times = coverage.findtext(".//{*}positions").split()
    values = coverage.findtext(".//{*}doubleOrNilReasonTupleList").split()
    assert len(values) == len(times) // 3 * len(keys)

    def column(name):
        return {
            int(t): float(values[i * len(keys) + keys.index(name)])
            for i, t in enumerate(times[2::3])
        }

    ws = column("WindSpeedMS")
    rain = column("Precipitation1h")
    rows = []
    for i in range(N):
        t = FIRST + i * HOUR
        rows.append(
            {
                "valid": stamp(t),
                "fmi_wind": ws[int(t.timestamp())],
                "fmi_rain": rain[int((t + HOUR).timestamp())],
            }
        )
    frame = pd.DataFrame(rows)
    assert frame["fmi_rain"].between(0, 300).all()
    assert frame["fmi_wind"].between(0, 100).all()
    return run, frame


def point(write):
    guard()
    run, frame = point_response()
    address = url(run, FIRST)
    if write and not POINT.exists():
        import requests

        r = requests.get(address, headers={"User-Agent": AGENT}, timeout=(15, 120))
        r.raise_for_status()
        decode(r.text, run, FIRST)
        dump(POINT, {"url": address, "grid": r.text})
    sample = read(POINT)
    assert sample["url"] == address
    values, negative = decode(sample["grid"], run, FIRST)
    print("Negative corner increments:", negative)
    for k, a in values.items():
        frame[k] = a
        other = frame["fmi_" + k.split("_")[-1]]
        miss = abs(a - other)
        print(
            k,
            "valid",
            miss.count(),
            "absolute difference",
            miss.mean(),
            "max",
            miss.max(),
            "earlier",
            abs(frame[k].shift(1) - other).mean(),
            "later",
            abs(frame[k].shift(-1) - other).mean(),
        )
    store(OUT / "point.csv", frame, write)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument(
        "--point",
        action="store_true",
        help="Save the single Helsinki forecast comparison.",
    )
    point(p.parse_args().point)
