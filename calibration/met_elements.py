"""Wind and precipitation from the very same MET forecast files as temperature.

Download only when explicitly requested, one spatial point per issue.
Grid precipitation is for the preceding hour. Locationforecast gives the
following hour, so a forecast made for t reads amount(t + one hour).
"""

import argparse
import csv
import gzip
import io
import json
import re
import time
from datetime import UTC, datetime, timedelta
from urllib.parse import quote

import numpy as np
import requests
from locationforecast import FORMAT, HERE, process
from met_archive import AGENT, BASE, CACHE, DAYS, FOLDER, RAW, path
from nordic import CITY, array1, project

OUT = FOLDER / "elements"
WATER = "precipitation_amount"
SPEED = "wind_speed_10m"
SLICE = "[832:1:832][1446:1:1446]"
QUERY = "forecast_reference_time,time[0:1:49]," + ",".join(
    [f"{v}{SLICE}" for v in ("latitude", "longitude", "altitude")]
    + [f"{v}[0:1:49]{SLICE}" for v in (SPEED, WATER)]
)
HOUR = timedelta(hours=1)
HISTORY = OUT / "met-elements.json.gz"


def save(file, content):
    file.parent.mkdir(parents=True, exist_ok=True)
    with file.open("xb") as f:
        f.write(
            gzip.compress(
                json.dumps(
                    content, ensure_ascii=False, separators=(",", ":"), allow_nan=False
                ).encode(),
                mtime=0,
            )
        )


def read(file):
    return json.loads(gzip.decompress(file.read_bytes()))


def grid(raw, header, filename, stamp):
    src = raw.replace("\r\n", "\n")
    assert filename in src and 'String source "meps"' in header
    assert 'String grid_mapping_name "lambert_conformal_conic"' in header
    assert re.search(r'wind_speed_10m\s*\{[^}]*units "m/s"', header)
    assert re.search(r'precipitation_amount\s*\{[^}]*units "kg/m\^2"', header)
    ref = re.search(r"^forecast_reference_time, (.+)$", src, re.MULTILINE)
    assert ref and float(ref[1]) == stamp.timestamp()
    t = array1(src, "time", 50)
    assert np.array_equal(t, stamp.timestamp() + 3600 * np.arange(50))
    x, y = project(*CITY)
    for var in [SPEED, WATER, "latitude", "longitude", "altitude"]:
        px = array1(src, var + ".x", 1)[0]
        py = array1(src, var + ".y", 1)[0]
        assert abs(px - 548557.8) < 0.2 and abs(py + 272322) < 0.2
        assert abs(px - x) < 500 and abs(py - y) < 500

    def cell(name):
        return float(src.split(f"{name}.{name}[1][1]\n[0], ")[1].splitlines()[0])

    assert abs(cell("latitude") - 60.16982) < 0.00001
    assert abs(cell("longitude") - 24.945423) < 0.00001
    assert cell("altitude") == 27

    def series(name):
        assert np.array_equal(array1(src, name + ".time", 50), t)
        lines = src.split(f"{name}.{name}[50][1][1]\n")[1].split("\n\n")[0].splitlines()
        assert len(lines) == 50
        out = []
        for i, line in enumerate(lines):
            key, raw_value = line.split(", ")
            assert key == f"[{i}][0]"
            v = float(raw_value)
            # Negative values and NetCDF fill sentinels must not count as zero.
            out.append(v if 0 <= v < 1e10 else np.nan)
        return np.asarray(out)

    return {"wind": series(SPEED)[1:49], "rain": series(WATER)[2:50]}


def request(url):
    assert url.startswith(BASE + "dodsC/metpp")
    for attempt in range(5):
        time.sleep(5)
        try:
            r = requests.get(
                url + ".ascii?" + quote(QUERY, safe=",:"),
                headers={"User-Agent": AGENT},
                timeout=(12, 120),
            )
            if r.status_code == 429:
                time.sleep(max(120, int(r.headers.get("Retry-After", "120"))))
                continue
            r.raise_for_status()
            return r.content.decode()
        except requests.RequestException:
            if attempt == 4:
                raise
            time.sleep(10 * 2**attempt)
    raise RuntimeError("No valid response")


def live_points(add):
    rows = []
    for f in sorted(HERE.glob("*.json.gz")):
        cap = read(f)
        tag, _ = process(cap)
        begin = datetime.strptime(tag, FORMAT).replace(tzinfo=UTC)
        obj = json.loads(cap["api"])["properties"]
        assert (
            obj["meta"]["units"][WATER] == "mm"
            and obj["meta"]["units"]["wind_speed"] == "m/s"
        )
        data = {datetime.fromisoformat(x["time"]): x["data"] for x in obj["timeseries"]}
        source = OUT / "point" / f.name
        if add and not source.exists():
            raw = {mode: request(d["url"]) for mode, d in cap["grids"].items()}
            save(source, {"query": QUERY, "values": raw})
        stored = read(source)
        assert (
            stored["query"] == QUERY and stored["values"].keys() == cap["grids"].keys()
        )
        for mode, rec in cap["grids"].items():
            values = grid(
                stored["values"][mode],
                rec["metadata"],
                rec["url"].removeprefix(BASE + "dodsC/"),
                begin,
            )
            for i in range(48):
                valid = begin + (i + 1) * HOUR
                v = data[valid]
                row = {
                    "cycle": tag,
                    "source": mode,
                    "hour": i + 1,
                    "valid": valid.isoformat(),
                }
                for k, api in [
                    ("wind", v["instant"]["details"]["wind_speed"]),
                    ("rain", v["next_1_hours"]["details"][WATER]),
                ]:
                    g = values[k][i]
                    assert np.isfinite(g) and np.isfinite(api)
                    row[k + "_grid"] = float(g)
                    row[k + "_api"] = api
                    row[k + "_agrees"] = int(abs(api - g) <= 0.050001)
                rows.append(row)
            print(
                tag,
                mode,
                "within 0.05 of API",
                *(
                    f"{k} {sum(v[k + '_agrees'] for v in rows[-48:])}/48"
                    for k in ("wind", "rain")
                ),
                flush=True,
            )
    table = io.StringIO()
    w = csv.DictWriter(table, fieldnames=rows[0].keys(), lineterminator="\n")
    w.writeheader()
    w.writerows(rows)
    file = OUT / "point-values.csv"
    if add:
        file.write_text(table.getvalue())
    else:
        assert file.read_text() == table.getvalue()
    return rows


def collect():
    original = read(RAW)["forecasts"]
    work = CACHE / "elements"
    work.mkdir(parents=True, exist_ok=True)
    records = {}
    for day in DAYS:
        name = path(day)
        entry = original[str(day)]
        if "catalog" in entry:
            assert name not in entry["catalog"]
            records[str(day)] = None
            continue
        file = work / f"{day}.ascii"
        fresh = not file.exists()
        raw = request(BASE + "dodsC/" + name) if fresh else file.read_text()
        start = datetime(day.year, day.month, day.day, tzinfo=UTC)
        grid(raw, entry["metadata"], name, start)
        if fresh:
            file.write_text(raw)
        records[str(day)] = raw
        print(day, "two variables at index (1446, 832)", flush=True)
    save(
        HISTORY,
        {
            "provider": "MET Norway",
            "licence": "CC BY 4.0",
            "query": QUERY,
            "base": BASE,
            "cycles": records,
        },
    )


def historical():
    rows = read(HISTORY)
    assert rows["base"] == BASE and rows["query"] == QUERY
    assert list(rows["cycles"]) == [str(day) for day in DAYS]
    original = read(RAW)["forecasts"]
    values = {}
    for day in DAYS:
        key = str(day)
        src = original[key]
        raw = rows["cycles"][key]
        if "catalog" in src:
            assert raw is None and path(day) not in src["catalog"]
            continue
        base = datetime(day.year, day.month, day.day, tzinfo=UTC)
        values[key] = grid(raw, src["metadata"], path(day), base)
    return values


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--add-points", action="store_true")
    parser.add_argument("--download", action="store_true")
    args = parser.parse_args()
    live_points(args.add_points)
    if args.download:
        collect()
    if args.download or (not args.add_points and HISTORY.exists()):
        print("Verified", len(historical()), "grid subsets")
