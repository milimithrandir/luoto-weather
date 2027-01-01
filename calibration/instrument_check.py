"""Verify the public winter forecast comparison with Python's standard library.

Read the raw FMI XML and Norwegian point responses separately. The three
Luoto forecasts are fixed in the issued file and replayed from the original
app inputs by scripts/instruments.mjs.
"""

import csv
import gzip
import json
import math
import statistics
import xml.etree.ElementTree as ET
from datetime import UTC, datetime, timedelta
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parents[1] / "artifacts/evaluation"
FOLDER = ROOT / "instruments"
START = datetime(2027, 1, 1, 6, tzinfo=UTC)
SYSTEMS = ("station", "general", "luoto", "fmi", "met")


def read(file):
    return json.loads(file.read_bytes())


def iso(t):
    return t.strftime("%Y-%m-%dT%H:%M:%SZ")


def clean(v):
    try:
        value = float(v)
    except (TypeError, ValueError):
        return None
    return value if math.isfinite(value) and -80 <= value <= 55 else None


def fmi(item, where):
    url = urlparse(item["url"])
    assert url.netloc == "opendata.fmi.fi"
    args = parse_qs(url.query)
    assert "::edited::" in args["storedquery_id"][0]
    assert tuple(map(float, args["latlon"][0].split(","))) == where
    xml = ET.fromstring(item["body"])
    blocks = xml.findall(".//{*}MultiPointCoverage")
    assert len(blocks) == 1
    block = blocks[0]
    names = [f.attrib["name"] for f in block.findall(".//{*}DataRecord/{*}field")]
    column = names.index("Temperature")
    coords = block.findtext(".//{*}positions").split()
    data = block.findtext(".//{*}doubleOrNilReasonTupleList").split()
    assert len(coords) % 3 == 0 and len(coords) // 3 * len(names) == len(data)
    temperatures = {}
    for i in range(len(coords) // 3):
        lat, lon, stamp = coords[3 * i : 3 * i + 3]
        assert (float(lat), float(lon)) == where
        hour = iso(datetime.fromtimestamp(int(stamp), tz=UTC))
        assert hour not in temperatures
        temperatures[hour] = clean(data[i * len(names) + column])
    return temperatures


def norwegian(item, where):
    url = urlparse(item["url"])
    assert url.netloc == "api.met.no" and url.path.endswith(
        "/locationforecast/2.0/complete"
    )
    query = parse_qs(url.query)
    assert (float(query["lat"][0]), float(query["lon"][0])) == where
    response = json.loads(item["body"])
    assert tuple(reversed(response["geometry"]["coordinates"][:2])) == where
    out = {}
    for step in response["properties"]["timeseries"]:
        assert step["time"] not in out
        out[step["time"]] = clean(
            step["data"]["instant"]["details"].get("air_temperature")
        )
    return out


def verify_summary(sample, result):
    assert len(sample) == result["possible"]
    matched = [r for r, status, y in sample if status == "matched"]
    assert len(matched) == result["n"]
    assert sum(r["method"] == "general" for r in matched) == result["fallback"]
    for reason in ("missingForecast", "missingReading", "pending"):
        assert sum(status == reason for _, status, _ in sample) == result[reason]
    for k in SYSTEMS:
        errors = [float(r[k]) - y for r, status, y in sample if status == "matched"]
        for field, items in [("bias", errors), ("mae", list(map(abs, errors)))]:
            if items:
                assert abs(statistics.fmean(items) - result[field][k]) < 5.01e-9
            else:
                assert result[field][k] is None


def main():
    sites = read(ROOT / "stations/sample.json")["sites"]
    checks = read(FOLDER / "scores.json")
    observations = read(ROOT / "measurements.json")
    assert checks["retrieved"] == observations["retrieved"]
    as_of = datetime.fromisoformat(observations["retrieved"])
    ledger = list(csv.DictReader((FOLDER / "forecasts.csv").open()))
    truth = list(csv.DictReader((FOLDER / "pairs.csv").open()))
    assert len(ledger) == len(truth) == 840
    totals = {k: 0 for k in ("met", "fmi")}
    tables = {"fixed": {}, "full": {}}
    for i, (key, spot) in enumerate(sites.items()):
        for group in tables.values():
            group[key] = []
        data = json.loads(gzip.decompress((FOLDER / f"{key}.json.gz").read_bytes()))
        where = (spot["lat"], spot["lon"])
        feeds = {}
        for name, parser in [("met", norwegian), ("fmi", fmi)]:
            feeds[name] = {}
            if name in data["point"]:
                feeds[name] = parser(data["point"][name], where)
        for h in range(120):
            source = ledger[i * 120 + h]
            entry = truth[i * 120 + h]
            assert all(entry[k] == v for k, v in source.items())
            t = START + timedelta(hours=h)
            assert source["site"] == key and int(source["fmisid"]) == spot["id"]
            assert data["at"] <= data["finished"] < START.timestamp() * 1000
            assert (
                datetime.fromisoformat(source["started"]).timestamp()
                == data["at"] / 1000
            )
            assert (
                datetime.fromisoformat(source["finished"]).timestamp()
                == data["finished"] / 1000
            )
            assert source["valid"] == iso(t)
            for k, values in feeds.items():
                assert (float(source[k]) if source[k] else None) == values.get(
                    iso(t)
                ), (key, t, k)
                totals[k] += int(bool(source[k]))
            y = observations["readings"][source["fmisid"]].get(iso(t), {}).get("temp")
            if y is None or t > as_of or not -70 <= y <= 55:
                y = None
            if t > as_of:
                status = "pending"
            elif any(not source[k] for k in SYSTEMS):
                status = "missingForecast"
            elif y is None:
                status = "missingReading"
            else:
                status = "matched"
            assert status == entry["status"]
            assert (None if entry["observed"] == "" else float(entry["observed"])) == y
            for section in tables:
                if section == "full" or h < 21:
                    tables[section][key].append((source, status, y))
    for section, groups in tables.items():
        for key, rows in groups.items():
            verify_summary(rows, checks[section]["sites"][key])
        verify_summary(
            [r for group in groups.values() for r in group], checks[section]["pooled"]
        )
    print(
        "Independent winter check of all 840 station targets, raw point values",
        totals,
        "and both score windows passed.",
    )


if __name__ == "__main__":
    main()
