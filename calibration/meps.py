"""Read the control-member temperatures from MET Norway's operational MEPS archive.

No weather observations are read here. Both the nearest cell and a fixed
bilinear interpolation in native metres are retained. The MEPS grid
uses a different projection from the postprocessed MET Nordic forecast.
"""

import re
from datetime import datetime, timedelta
from math import cos, floor, isfinite, pi, radians, sin, tan
from urllib.parse import quote

from met_archive import BASE, ROOT

OUT = ROOT / "artifacts/evaluation/meps"
CACHE = ROOT / "calibration/cache/meps"
HOUR = timedelta(hours=1)
N = 48
GRID = 2500
RADIUS = 6371000
MODEL = "air_temperature_2m"
ARCHIVE = "meps25epsarchive"
X0 = -1060084.06
Y0 = -1332517.9


def stamp(dt):
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def path(run):
    return f"{ARCHIVE}/{run:%Y/%m/%d}/meps_det_sfc_{run:%Y%m%dT%HZ}.ncml"


def project(lat, lon):
    phi = radians(lat)
    ref = radians(63.3)
    n = sin(ref)
    initial = RADIUS * cos(ref) / n
    rho = initial * (tan(pi / 4 + ref / 2) / tan(pi / 4 + phi / 2)) ** n
    theta = n * radians(lon - 15)
    return rho * sin(theta), initial - rho * cos(theta)


def pixel(point):
    x, y = project(*point)
    return floor((x - X0) / GRID), floor((y - Y0) / GRID)


def offset(run, first):
    first_step = (first - run).total_seconds() / 3600
    assert first_step.is_integer() and 1 <= first_step <= 67 - N
    return int(first_step)


def query(point, run, first):
    i, j = pixel(point)
    t = offset(run, first)
    assert 0 <= i < 948 and 0 <= j < 1068
    cell = f"[{j}:1:{j + 1}][{i}:1:{i + 1}]"
    part = f"[{t}:1:{t + N - 1}]"
    return f"forecast_reference_time,time{part},latitude{cell},longitude{cell},{MODEL}{part}[0:1:0]{cell}"


def url(point, run, first):
    return (
        BASE
        + "dodsC/"
        + path(run)
        + ".ascii?"
        + quote(query(point, run, first), safe=",:")
    )


def metadata(das, run):
    for text in (
        'String ensemble_member "00"',
        'String processing_level "Operational"',
        'String grid_mapping_name "lambert_conformal_conic"',
        "Float64 standard_parallel 63.3, 63.3;",
        "Float64 longitude_of_central_meridian 15.0;",
        "Float64 latitude_of_projection_origin 63.3;",
        "Float64 earth_radius 6371000.0;",
        'String units "seconds since 1970-01-01 00:00:00 +00:00"',
        'String time_coverage_start "' + stamp(run) + '"',
    ):
        assert text in das, text
    assert re.search(r'air_temperature_2m\s*\{[^}]*units "K"', das)
    match = re.search(r'String date_created "([0-9T:Z-]+)"', das)
    assert match
    created = datetime.fromisoformat(match[1])
    assert created >= run
    return created


def axis(text, name, n):
    match = re.search(rf"^{re.escape(name)}\[{n}\]\n([^\n]+)", text, re.MULTILINE)
    assert match, name
    vals = [float(x) for x in match[1].split(",")]
    assert len(vals) == n and all(map(isfinite, vals))
    return vals


def matrix(text, name, steps=None):
    key = f"{name}.{name}" + (f"[{steps}][1]" if steps else "") + "[2][2]\n"
    section = text.split(key)
    assert len(section) == 2
    lines = section[1].split("\n\n", 1)[0].splitlines()
    assert len(lines) == 2 * (steps or 1)
    output = []
    for i, line in enumerate(lines):
        prefix, x0, x1 = line.split(",")
        t, j = divmod(i, 2)
        assert prefix == (f"[{t}][0]" if steps else "") + f"[{j}]"
        output.append([float(x0), float(x1)])
    return output


def parse(payload, point, run, first):
    text = payload.replace("\r\n", "\n")
    assert path(run) + ";" in text
    ref = re.search(r"^forecast_reference_time, (.+)$", text, re.MULTILINE)
    assert ref and float(ref[1]) == run.timestamp()
    assert axis(text, MODEL + ".height1", 1) == [2]
    targets = [(first + i * HOUR).timestamp() for i in range(N)]
    for name in ("time", MODEL + ".time"):
        assert axis(text, name, N) == targets
    x, y = (axis(text, "latitude." + k, 2) for k in ("x", "y"))
    for name in ("longitude", MODEL):
        assert axis(text, name + ".x", 2) == x and axis(text, name + ".y", 2) == y
    i, j = pixel(point)
    assert abs(X0 + i * GRID - x[0]) < 0.5 and abs(Y0 + j * GRID - y[0]) < 0.5
    assert abs(x[1] - x[0] - GRID) < 0.2 and abs(y[1] - y[0] - GRID) < 0.2
    lat, lon = matrix(text, "latitude"), matrix(text, "longitude")
    for a in range(2):
        for b in range(2):
            u, v = project(lat[a][b], lon[a][b])
            assert abs(u - x[b]) < 1.0 and abs(v - y[a]) < 1.0
    xp, yp = project(*point)
    fx, fy = (xp - x[0]) / (x[1] - x[0]), (yp - y[0]) / (y[1] - y[0])
    assert 0 <= fx <= 1 and 0 <= fy <= 1
    data = matrix(text, MODEL, N)
    result = []
    for t in range(N):
        a, b = data[2 * t : 2 * t + 2]

        def temperature(kelvin):
            c = kelvin - 273.15
            return c if isfinite(c) and -80 <= c <= 55 else None

        nearest = temperature((a, b)[round(fy)][round(fx)])
        linear = None
        if all(temperature(v) is not None for v in a + b):
            low = a[0] * (1 - fx) + a[1] * fx
            high = b[0] * (1 - fx) + b[1] * fx
            linear = temperature(low * (1 - fy) + high * fy)
        result.append((linear, nearest))
    return result
