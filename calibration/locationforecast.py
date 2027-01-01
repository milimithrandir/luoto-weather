"""Compare MET Norway point responses with the nominally corresponding grid.

No Luoto predictions or observations enter this check. Store original public
responses once. Future runs use the copies and check every reported value.
"""

import argparse
import csv
import gzip
import json
import re
from datetime import UTC, datetime, timedelta
from io import StringIO
from pathlib import Path

import numpy as np
from met_archive import BASE, FOLDER, QUERY, path
from nordic import CITY, array1, point_estimates

HERE = FOLDER / "point"
URL = "https://api.met.no/weatherapi/locationforecast/2.0/complete?lat=60.1699&lon=24.9384"
FORMAT = "%Y%m%dT%HZ"


def process(record):
    reply = json.loads(record["api"])
    assert record["url"] == URL
    assert reply["geometry"]["coordinates"] == [CITY[1], CITY[0], 40]
    data = reply["properties"]
    assert data["meta"]["units"]["air_temperature"] == "celsius"
    update = datetime.fromisoformat(data["meta"]["updated_at"])
    first = update.replace(minute=0, second=0, microsecond=0)
    tag = first.strftime(FORMAT)
    readings = {
        datetime.fromisoformat(hour["time"]): hour["data"]["instant"]["details"][
            "air_temperature"
        ]
        for hour in data["timeseries"]
    }
    assert len(readings) == len(data["timeseries"])
    output = []
    for mode, source in record["grids"].items():
        assert mode in ("recent", "archive")
        source_path = path(first.date()).replace("T00Z", f"T{first:%H}Z")
        if mode == "recent":
            source_path = "metpplatest/" + source_path.rsplit("/", 1)[-1]
        assert source["url"] == BASE + "dodsC/" + source_path
        assert source["query"] == QUERY
        text = source["subset"].replace("\r\n", "\n")
        header = source["metadata"]
        assert source_path in text and 'String source "meps"' in header
        assert re.search(r'air_temperature_2m\s*\{[^}]*units "K"', header)
        stamp = re.search(r'String history "Created ([0-9T:Z-]+)"', header)
        assert stamp and first <= datetime.fromisoformat(stamp[1]) < first + timedelta(
            hours=1
        )
        ref = re.search(r"^forecast_reference_time, (.+)$", text, re.MULTILINE)
        assert ref and float(ref[1]) == first.timestamp()
        times = first.timestamp() + np.arange(49) * 3600
        for axis in ["time", "air_temperature_2m.time"]:
            assert np.array_equal(array1(text, axis, 49), times)
        values, height = point_estimates(text)
        assert height == 27
        assert all(np.isfinite(arr).all() for arr in values.values())
        for i in range(48):
            time = first + timedelta(hours=i + 1)
            api = readings.get(time)
            raw = float(values["met"][i])
            output.append(
                {
                    "cycle": tag,
                    "stream": mode,
                    "created": stamp[1],
                    "updated": data["meta"]["updated_at"],
                    "valid": time.isoformat().replace("+00:00", "Z"),
                    "hour": i + 1,
                    "point_c": api,
                    "nearest_c": round(raw, 6),
                    "bilinear_c": round(values["bilinear"][i], 6),
                    "elevation_40m_c": round(values["height_40m"][i], 6),
                    "station_cell_c": round(values["station_cell"][i], 6),
                    "abs_gap_c": None if api is None else round(abs(raw - api), 6),
                    "agrees_at_one_decimal": None
                    if api is None
                    else int(round(raw, 1) == api),
                }
            )
    assert len(output) in (48, 96) and "recent" in record["grids"]
    return tag, output


def load_capture(folder, tag):
    """Prepare a new sample from unaltered API and THREDDS responses."""
    start = datetime.strptime(tag, FORMAT).replace(tzinfo=UTC)
    source_path = path(start.date()).replace("T00Z", f"T{start:%H}Z")
    record = {"url": URL, "api": (folder / f"{tag}-api.json").read_text(), "grids": {}}
    for mode in ("recent", "archive"):
        filename = folder / f"{tag}-{mode}.ascii"
        if mode == "archive" and not filename.exists():
            continue
        name = (
            source_path
            if mode == "archive"
            else "metpplatest/" + source_path.rsplit("/", 1)[-1]
        )
        record["grids"][mode] = {
            "url": BASE + "dodsC/" + name,
            "query": QUERY,
            "metadata": filename.with_suffix(".das").read_text(),
            "subset": filename.read_text(),
        }
    actual, _ = process(record)
    assert tag == actual
    return record


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--add", type=Path, help="Directory with original dated source files."
    )
    parser.add_argument("cycles", nargs="*")
    args = parser.parse_args()
    if args.add:
        assert args.cycles
        HERE.mkdir(exist_ok=True, parents=True)
        for tag in args.cycles:
            content = load_capture(args.add, tag)
            with (HERE / f"{tag}.json.gz").open("xb") as file:
                file.write(gzip.compress(json.dumps(content).encode(), mtime=0))
    else:
        assert not args.cycles
    rows = []
    for file in sorted(HERE.glob("*.json.gz")):
        tag, values = process(json.loads(gzip.decompress(file.read_bytes())))
        assert file.name == tag + ".json.gz"
        rows.extend(values)
    out = StringIO()
    writer = csv.DictWriter(out, fieldnames=rows[0].keys(), lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    target = HERE / "values.csv"
    if args.add:
        target.write_text(out.getvalue())
    else:
        assert target.read_text() == out.getvalue()
    for stream in ("recent", "archive"):
        subset = [r for r in rows if r["stream"] == stream]
        pairs = [r for r in subset if r["point_c"] is not None]
        if not pairs:
            continue
        print(
            stream,
            "paired",
            len(pairs),
            "/",
            len(subset),
            "equal at 0.1°C",
            sum(r["agrees_at_one_decimal"] for r in pairs),
            "max gap",
            max(r["abs_gap_c"] for r in pairs),
        )
        for field in ("nearest_c", "bilinear_c", "elevation_40m_c", "station_cell_c"):
            print(
                field,
                "mean absolute gap",
                round(float(np.mean([abs(r[field] - r["point_c"]) for r in pairs])), 6),
            )


if __name__ == "__main__":
    main()
