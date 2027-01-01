"""Read the locked MET Norway temperature forecast subsets, without any truth data."""

import gzip
import json
import re
from datetime import UTC, datetime, timedelta
from math import cos, floor, pi, radians, sin, tan

import numpy as np
import pandas as pd
from met_archive import BASE, DAYS, QUERY, RAW, path

CITY = (60.1699, 24.9384)
KAISANIEMI = (60.17523, 24.94459)
NEAREST_HEIGHT = 40
HOURS = 48


def project(lat, lon):
    """Spherical Lambert conformal conic with one standard parallel at 63 N."""
    phi0 = radians(63.0)
    n = sin(phi0)
    r0 = 6371000 * cos(phi0) / n
    rho = r0 * (tan(pi / 4 + phi0 / 2) / tan(pi / 4 + radians(lat) / 2)) ** n
    theta = n * radians(lon - 15)
    return rho * sin(theta), r0 - rho * cos(theta)


def array1(raw, name, n):
    match = re.search(rf"^{re.escape(name)}\[{n}\]\n([^\n]+)", raw, re.MULTILINE)
    assert match, name
    nums = np.array([float(x) for x in match.group(1).split(",")])
    assert len(nums) == n
    return nums


def array2(raw, name, nt=None):
    """Explicit dimension and row checks. A missing row must not shift time."""
    key = f"{name}.{name}" + (f"[{nt}]" if nt else "") + "[3][2]\n"
    section = raw.split(key, 1)
    assert len(section) == 2, key
    lines = section[-1].split("\n\n", 1)[0].splitlines()
    assert len(lines) == 3 * (nt or 1)
    values = np.empty((nt or 1, 3, 2))
    for j, line in enumerate(lines):
        t, y = divmod(j, 3)
        idx, a, b = line.split(",")
        assert idx == (f"[{t}]" if nt else "") + f"[{y}]"
        values[t, y] = (float(a), float(b))
    return values if nt else values[0]


def grid(raw):
    x = array1(raw, "latitude.x", 2)
    y = array1(raw, "latitude.y", 3)
    for var in ["longitude", "altitude", "air_temperature_2m"]:
        assert np.array_equal(x, array1(raw, var + ".x", 2))
        assert np.array_equal(y, array1(raw, var + ".y", 3))
    assert np.allclose(np.diff(x), 1000) and np.allclose(np.diff(y), 1000)
    lat, lon = array2(raw, "latitude"), array2(raw, "longitude")
    for j in range(len(y)):
        for i in range(len(x)):
            xp, yp = project(lat[j, i], lon[j, i])
            assert abs(x[i] - xp) < 2 and abs(y[j] - yp) < 2
    return x, y, lat, lon


def index(x, y, location):
    px, py = project(*location)
    i, j = (px - x[0]) / 1000, (py - y[0]) / 1000
    assert 0 <= i <= 1 and 0 <= j <= 2
    return i, j


def point_estimates(raw):
    x, y, lat, lon = grid(raw)
    i, j = index(x, y, CITY)
    ci, cj = round(i), round(j)
    si, sj = map(round, index(x, y, KAISANIEMI))
    # Check the immutable region against the source coordinates too.
    assert (ci, cj) == (1, 1) and (si, sj) == (1, 2)
    assert (
        abs(lat[cj, ci] - 60.16982) < 0.0001 and abs(lon[cj, ci] - 24.945423) < 0.0001
    )
    alt = array2(raw, "altitude")[cj, ci]
    assert -50 <= alt < 250
    # Fill values are never observations, zeros or substitutes for a missing cell.
    celsius = array2(raw, "air_temperature_2m", 49)[1:] - 273.15
    celsius[~np.isfinite(celsius) | (celsius < -80) | (celsius > 55)] = np.nan
    center = celsius[:, cj, ci]
    a, b = floor(i), floor(j)
    interp = sum(
        celsius[:, v, u] * (1 - abs(u - i)) * (1 - abs(v - j))
        for u in (a, a + 1)
        for v in (b, b + 1)
    )
    return {
        "met": center,
        "bilinear": interp,
        "height_40m": center - 0.0065 * (NEAREST_HEIGHT - alt),
        "station_cell": celsius[:, sj, si],
    }, float(alt)


def decode(day, entry):
    start = datetime(day.year, day.month, day.day, tzinfo=UTC)
    cutoff = start + timedelta(minutes=55)
    source = path(day)
    frame = pd.DataFrame(
        {
            "date": str(day),
            "hour": np.arange(1, HOURS + 1),
            "valid": pd.date_range(start, periods=HOURS + 1, freq="h")[1:],
            "created": pd.NaT,
        }
    )
    meta = {"date": str(day), "cutoff": cutoff.isoformat(), "file": source}
    if "catalog" in entry:
        assert source not in entry["catalog"] and "met_forecast_" in entry["catalog"]
        frame["status"] = "missing_run"
        return frame, {**meta, "status": "missing_run"}
    raw = entry["subset"].replace("\r\n", "\n")
    header = entry["metadata"]
    assert source in raw and 'String source "meps"' in header
    assert 'String grid_mapping_name "lambert_conformal_conic"' in header
    assert re.search(r"air_temperature_2m\s*\{[^}]*units \"K\"", header)
    created = re.search(r'String history "Created ([0-9T:Z-]+)"', header)
    assert created
    produced = datetime.fromisoformat(created[1])
    assert produced >= start
    ref = re.search(r"^forecast_reference_time, (.+)$", raw, re.MULTILINE)
    assert ref and float(ref[1]) == start.timestamp()
    t = array1(raw, "time", 49)
    assert np.array_equal(t, start.timestamp() + 3600 * np.arange(49))
    assert np.array_equal(array1(raw, "air_temperature_2m.time", 49), t)
    values, alt = point_estimates(raw)
    frame["created"] = produced.isoformat()
    for key, v in values.items():
        frame[key] = v
    status = "late_run" if produced > cutoff else "eligible"
    frame["status"] = status
    return frame, {
        **meta,
        "created": produced.isoformat(),
        "height_m": alt,
        "status": status,
    }


def read_nordic():
    contents = json.loads(gzip.decompress(RAW.read_bytes()))
    assert contents["base"] == BASE and contents["query"] == QUERY
    entries = contents["forecasts"]
    assert list(entries) == [str(d) for d in DAYS]
    frames, metadata = zip(*(decode(day, entries[str(day)]) for day in DAYS))
    return pd.concat(frames, ignore_index=True), pd.DataFrame(metadata)
