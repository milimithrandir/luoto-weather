"""Town outcome sources. Publish the entire prediction file before using --download."""

import argparse
from hashlib import sha256

from met_archive import BASE
from nordic_points import NordicSource
from regional import DATES, ROOT, saved, store
from regional_met import history, read, select
from regional_readings import FIRST, LAST, download, observations
from towns import CACHE, KEYS, OUT, PLACES, STATION_OUT

MET = OUT / "met.json.gz"
FMI = OUT / "observations.json.gz"


def sealed():
    # The digest of this manifest is also pinned by the independent JS replay.
    for name in ("frozen", "inputs"):
        file = OUT / f"{name}.sha256"
        checksums = {}
        for line in file.read_text().splitlines():
            h, filename = line.split("  ")
            assert filename not in checksums
            assert sha256((ROOT / filename).read_bytes()).hexdigest() == h, filename
            checksums[filename] = h
        assert checksums
    for target in (
        "forecasts.csv.gz",
        "coverage.csv",
        "cycles.json.gz",
        "fit.json",
        "frozen.sha256",
    ):
        assert str((OUT / target).relative_to(ROOT)) in checksums


def nordic():
    # These are the same dates as the seven-instrument study. Reuse its
    # already public cycle metadata, never its seven forecast points.
    assert not MET.exists()
    earlier = saved(STATION_OUT / "met.json.gz")
    client = NordicSource(CACHE / "met")
    cycles = {}
    for d in DATES:
        h = earlier["cycles"][str(d)]["metadata"]
        _, timely = history(d, h)
        assert timely
        grids = {k: client.cell(d, k, PLACES) for k in KEYS}
        cycles[str(d)] = {"metadata": h, "grids": grids}
        print(d, len(grids), "original forecasts checked", flush=True)
    store(
        MET,
        {
            "provider": "MET Norway",
            "licence": "CC BY 4.0",
            "base": BASE,
            "queries": {k: select(k, PLACES) for k in KEYS},
            "cycles": cycles,
        },
    )


def positions():
    # Count the actual measurement positions as well as the selection
    # coordinates to make any relocation or rounding visible.
    result = {}
    first = FIRST.strftime("%Y%m%dT%H%M%S")
    last = LAST.strftime("%Y%m%dT%H%M%S")
    for k, months in saved(FMI).items():
        by_location = {}
        for month in months:
            for r in month["rows"]:
                if not first <= r["utctime"] <= last:
                    continue
                loc = (r.get("stationlat"), r.get("stationlon"))
                if loc not in by_location:
                    by_location[loc] = {
                        "from": r["utctime"],
                        "to": r["utctime"],
                        "n": 0,
                    }
                entry = by_location[loc]
                entry["n"] += 1
                entry["from"] = min(entry["from"], r["utctime"])
                entry["to"] = max(entry["to"], r["utctime"])
        result[k] = [
            {"lat": lat, "lon": lon, **v} for (lat, lon), v in by_location.items()
        ]
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--download", choices=("met", "fmi"))
    args = parser.parse_args()
    sealed()
    if args.download == "met":
        nordic()
    if args.download == "fmi":
        download(PLACES, FMI, CACHE)
    if args.download != "fmi":
        values, manifest = read(MET, PLACES)
        print(len(values), "eligible cells of", len(manifest))
    if args.download != "met":
        truth = observations(PLACES, FMI)
        print(
            len(truth), "readings,", sum(t is not None for t in truth.values()), "valid"
        )
        for key, pos in positions().items():
            print(key, pos)


if __name__ == "__main__":
    main()
