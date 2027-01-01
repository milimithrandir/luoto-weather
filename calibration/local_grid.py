"""Helsinki point extraction for the local reference and 38-week weather tests."""

import hashlib
import re
from datetime import UTC, date, datetime, timedelta

import numpy as np
from met_archive import DAYS, FOLDER, ROOT, path
from nordic import CITY, array1, project

OUT = FOLDER.parent / "local-baseline"
CACHE = ROOT / "calibration/cache/local-baseline"
FIT_FIRST = date(2024, 1, 1)
FIT_LAST = date(2026, 9, 23)
TRAIN = tuple(
    FIT_FIRST + timedelta(days=n) for n in range(-2, (FIT_LAST - FIT_FIRST).days + 1)
)
TIMES = 24 * ((FIT_LAST - FIT_FIRST).days + 1)
EVALUATE = tuple(DAYS)
assert TRAIN[-1] == FIT_LAST and len(TRAIN) == TIMES // 24 + 2
assert EVALUATE[0] - FIT_LAST == timedelta(days=8)
HOUR = timedelta(hours=1)
COORDS = ("latitude", "longitude", "altitude")
FIELDS = {
    "temp": ("air_temperature_2m", "K", -80, 55),
    "wind": ("wind_speed_10m", "m/s", 0, 90),
    "dir": ("wind_direction_10m", "degree", 0, 360),
    "rh": ("relative_humidity_2m", "1", 0, 100),
    "rain": ("precipitation_amount", "kg/m^2", 0, 1e10),
}
INDEX = (1446, 832)
FIXED = "20caccf5848e2d5832206ff3484ff1ae2ba8ec8c5257cb3b5b2df96bab42281a"


def guard():
    manifest = (OUT / "fixed.sha256").read_bytes()
    assert hashlib.sha256(manifest).hexdigest() == FIXED
    for line in manifest.decode().splitlines():
        sha, name = line.split("  ")
        assert hashlib.sha256((ROOT / name).read_bytes()).hexdigest() == sha, name


def utc(d):
    return datetime(d.year, d.month, d.day, tzinfo=UTC)


def sources(which):
    assert which in ("training", "test")
    return TRAIN if which == "training" else EVALUATE


def header_date(d, entry):
    if "catalog" in entry:
        assert path(d) not in entry["catalog"] and "met_forecast_" in entry["catalog"]
        return "missing_run", None
    header = entry["metadata"]
    assert 'String source "meps"' in header
    assert 'String grid_mapping_name "lambert_conformal_conic"' in header
    stamp = re.search(r'String history "Created ([0-9T:Z-]+)"', header)
    if not stamp:
        return "no_timestamp", None
    created = datetime.fromisoformat(stamp[1])
    if not utc(d) <= created <= utc(d) + timedelta(minutes=55):
        return "late_or_invalid", created
    return "eligible", created


def query(header, i=INDEX[0], j=INDEX[1]):
    assert i >= 0 and j >= 0
    cut = f"[{j}:1:{j}][{i}:1:{i}]"
    selections = ["forecast_reference_time", "time[0:1:49]"] + [
        var + cut for var in COORDS
    ]
    for k, (var, unit, _, _) in FIELDS.items():
        meta = re.search(r"^\s*" + var + r"\s*\{([^}]*)\}", header, re.MULTILINE)
        if not meta:
            assert k != "temp"
            continue
        assert f'String units "{unit}"' in meta[1], (k, meta[1])
        if k == "dir":
            assert 'standard_name "wind_from_direction"' in meta[1]
        selections.append(var + "[0:1:49]" + cut)
    return ",".join(selections)


def series(raw, key, when):
    var, _, minimum, maximum = FIELDS[key]
    assert np.array_equal(array1(raw, var + ".time", 50), when)
    tag = f"{var}.{var}[50][1][1]\n"
    rows = raw.split(tag, 1)[1].split("\n\n", 1)[0].splitlines()
    assert len(rows) == 50
    result = []
    for i, line in enumerate(rows):
        idx, value = line.split(", ")
        assert idx == f"[{i}][0]"
        v = float(value)
        if key == "temp":
            v -= 273.15
        elif key == "rh":
            v *= 100
        valid = np.isfinite(v) and minimum <= v <= maximum and v < 1e10
        result.append(v if valid else np.nan)
    # Wind at t, accumulation for the hour starting at t and ending at t+1.
    return result[2:50] if key == "rain" else result[1:49]


def grid(d, entry):
    raw = entry["subset"].replace("\r\n", "\n")
    header = entry["metadata"]
    i, j = entry["index"]
    assert entry["query"] == query(header, i, j)
    assert ("} " + path(d) + ";") in raw
    ref = re.search(r"^forecast_reference_time, (.+)$", raw, re.MULTILINE)
    assert ref and float(ref[1]) == utc(d).timestamp()
    when = array1(raw, "time", 50)
    assert np.array_equal(when, utc(d).timestamp() + np.arange(50) * 3600)
    x, y = array1(raw, "latitude.x", 1)[0], array1(raw, "latitude.y", 1)[0]

    def scalar(name):
        return float(raw.split(f"{name}.{name}[1][1]\n[0], ", 1)[1].splitlines()[0])

    lat, lon, z = map(scalar, COORDS)
    assert -50 <= z < 250
    for location, limit in ((CITY, 500), ((lat, lon), 2)):
        xp, yp = project(*location)
        assert abs(x - xp) <= limit and abs(y - yp) <= limit, (d, i, j, x, y, xp, yp)
    if d in EVALUATE:
        assert (i, j) == INDEX
        assert abs(x - 548557.8) < 0.2 and abs(y + 272322) < 0.2
    for name in (
        *COORDS,
        *[v[0] for v in FIELDS.values() if v[0] + "[" in entry["query"]],
    ):
        assert (
            array1(raw, name + ".x", 1)[0] == x and array1(raw, name + ".y", 1)[0] == y
        )
    fields = {}
    for k, (name, *_) in FIELDS.items():
        fields[k] = (
            series(raw, k, when) if name + "[" in entry["query"] else [np.nan] * 48
        )
    return np.column_stack(list(fields.values())), (i, j, lat, lon, z)


def decode(d, entry):
    state, created = header_date(d, entry)
    features = np.full((48, len(FIELDS)), np.nan)
    coordinates = (None,) * 5
    if state == "eligible":
        features, coordinates = grid(d, entry)
    else:
        assert "subset" not in entry
    return features, {
        "date": str(d),
        "status": state,
        "created": created.isoformat() if created else "",
        **dict(
            zip(
                ("x_index", "y_index", "latitude", "longitude", "height"),
                coordinates,
                strict=True,
            )
        ),
        "complete": int(np.isfinite(features[:, :4]).all(axis=1).sum()),
        "winds": int(np.isfinite(features[:, 1]).sum()),
        "amounts": int(np.isfinite(features[:, 4]).sum()),
    }
