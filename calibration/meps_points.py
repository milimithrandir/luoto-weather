"""Check the model grid against public FMI MEPS responses. No observations."""

import argparse
import csv
import xml.etree.ElementTree as ET
from datetime import UTC, datetime
from io import StringIO
from statistics import mean

from meps import CACHE, HOUR, OUT, N, metadata, parse, stamp, url
from regional import saved, store

INPUTS = OUT / "point.json.gz"
PAIRS = OUT / "point.csv"
POINTS = {
    "helsinki": (60.1699, 24.9384),
    "turku": (60.4518, 22.2666),
    "tampere": (61.4978, 23.7610),
    "kuopio": (62.8924, 27.6770),
    "vaasa": (63.0951, 21.6165),
    "oulu": (65.0121, 25.4651),
    "rovaniemi": (66.5039, 25.7294),
    "kilpisjarvi": (69.0493, 20.7903),
    "utsjoki": (69.9090, 27.0287),
}
FIRST = datetime(2027, 1, 1, 1, tzinfo=UTC)


def fmi(xml, point):
    doc = ET.fromstring(xml)
    assert "harmonie_scandinavia_surface" in xml
    assert doc.attrib["numberReturned"] == "1"
    received = datetime.fromisoformat(doc.attrib["timeStamp"])
    issued = datetime.fromisoformat(doc.findtext(".//{*}resultTime//{*}timePosition"))
    run = datetime.fromisoformat(doc.findtext(".//{*}NamedValue//{*}timePosition"))
    assert run < issued <= received
    coverage = doc.find(".//{*}MultiPointCoverage")
    keys = [v.attrib["name"] for v in coverage.findall(".//{*}DataRecord/{*}field")]
    which = keys.index("Temperature")
    times = coverage.findtext(".//{*}positions").split()
    values = coverage.findtext(".//{*}doubleOrNilReasonTupleList").split()
    assert len(times) % 3 == 0 and len(times) // 3 * len(keys) == len(values)
    temps = {}
    for i in range(len(times) // 3):
        lat, lon, sec = times[i * 3 : i * 3 + 3]
        assert (float(lat), float(lon)) == point
        when = datetime.fromtimestamp(int(sec), tz=UTC)
        assert when not in temps
        temps[when] = float(values[i * len(keys) + which])
    return received, issued, run, temps


def pack():
    folder = CACHE / "point"
    data = {"metadata": {}, "places": {}}
    for key, point in POINTS.items():
        name = f"{point[0]:.4f},{point[1]:.4f}-meps"
        xml = (folder / (name + ".xml")).read_bytes().decode()
        _, _, run, _ = fmi(xml, point)
        data["metadata"][stamp(run)] = (
            (folder / f"{run:%Y%m%dT%HZ}.das").read_bytes().decode()
        )
        data["places"][key] = {
            "xml": xml,
            "url": url(point, run, FIRST),
            "grid": (folder / (name + ".ascii")).read_bytes().decode(),
        }
    store(INPUTS, data)


def build(data):
    out = StringIO()
    table = csv.writer(out, lineterminator="\n")
    table.writerow(
        [
            "site",
            "lat",
            "lon",
            "run",
            "fmi_result",
            "fmi_served",
            "valid",
            "fmi",
            "bilinear",
            "nearest",
        ]
    )
    assert list(data["places"]) == list(POINTS)
    totals = [[], []]
    for key, point in POINTS.items():
        record = data["places"][key]
        received, issued, run, temps = fmi(record["xml"], point)
        assert run == FIRST - (1 if key == "helsinki" else 4) * HOUR
        assert record["url"] == url(point, run, FIRST)
        assert metadata(data["metadata"][stamp(run)], run) <= received
        rows = parse(record["grid"], point, run, FIRST)
        differences = [[], []]
        for i in range(N):
            t = FIRST + i * HOUR
            temp = temps[t]
            assert -80 <= temp <= 55
            for ix, v in enumerate(rows[i]):
                assert v is not None
                differences[ix].append(abs(v - temp))
            table.writerow(
                [
                    key,
                    *point,
                    stamp(run),
                    stamp(issued),
                    stamp(received),
                    stamp(t),
                    temp,
                    *rows[i],
                ]
            )
        for i in range(2):
            totals[i].extend(differences[i])
        print(key, "bilinear, nearest", *(round(mean(v), 5) for v in differences))
    for k, g in zip(["bilinear", "nearest"], totals, strict=True):
        print(
            k,
            sum(x <= 0.05 for x in g),
            "of",
            len(g),
            "within 0.05, mean absolute gap",
            mean(g),
            "maximum",
            max(g),
        )
    return out.getvalue()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pack", action="store_true")
    write = parser.parse_args().pack
    if write:
        pack()
    result = build(saved(INPUTS))
    if write:
        with PAIRS.open("x") as f:
            f.write(result)
    assert PAIRS.read_text() == result


if __name__ == "__main__":
    main()
