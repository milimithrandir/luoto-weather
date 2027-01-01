"""Fixed additional HARMONIE MEPS comparison. No fitting or network use."""

import argparse
import csv
import gzip
import json
from decimal import ROUND_HALF_UP, Decimal
from io import StringIO
from statistics import fmean

import numpy as np
from meps import HOUR, OUT, N, parse, stamp
from meps_archive import (
    BUNDLE,
    DATES,
    DAYS,
    MANIFEST,
    POINTS,
    eligibility,
    guard,
    manifest,
    places,
    times,
)
from regional import OUT as STATION
from regional import SITES, STATIONS, saved

CITY = OUT.parent / "archives"
SETS = {"helsinki": DAYS, "regional": DATES}
SCALES = {"helsinki": (7, 14), "regional": (3, 6)}
DRAWFILE = OUT / "draws.bin.gz"


def table(folder, name):
    with gzip.open(folder / (name + ".csv.gz"), "rt") as file:
        return list(csv.DictReader(file))


def value(x):
    return float(x) if x else None


def extract(src, site, d):
    status = eligibility(d, src)[0]
    run, _, first = times(d)
    if status != "eligible":
        return status, [(None, None)] * N
    section = src["points"][site]
    if section["grid"] is None:
        return "missing_grid", [(None, None)] * N
    return status, parse(section["grid"], POINTS[site], run, first)


def sources(group):
    if group == "helsinki":
        temps = table(CITY, "station")
        truth = {r["valid"]: r["temp"] for r in temps}
        assert len(truth) == len(temps) and {r["station"] for r in temps} == {"100971"}
        a = [r for r in table(CITY, "predictions") if int(r["hour"]) <= N]
        b = table(CITY, "met-pairs")
        for r, q in zip(a, b, strict=True):
            for k in ("valid", "hour", "cutoff", "run"):
                assert r[k] == q[k]
            reading = truth.get(r["valid"], "")
            assert value(reading) == value(q["temp"])
            yield (
                r,
                100971,
                r["luoto_temp"],
                "",
                reading,
                q["met"] if q["status"] == "eligible" else "",
            )
    else:
        a = table(STATION, "forecasts")
        b = table(STATION, "pairs")
        for r, q in zip(a, b, strict=True):
            if int(r["hour"]) > N:
                continue
            for k in ("valid", "hour", "cutoff", "site", "station"):
                assert r[k] == q[k]
            assert int(r["station"]) == STATIONS[r["site"]]["id"]
            yield (
                r,
                int(r["station"]),
                r["candidate"],
                r["general"],
                q["observed"],
                q["met"] if q["met_status"] == "eligible" else "",
            )


def aligned(group, data):
    feed = sources(group)
    rows = []
    for i, d in enumerate(SETS[group]):
        run, cutoff, first = times(d)
        for k in ["helsinki"] if group == "helsinki" else SITES:
            assert k in places(d)
            reason, surface = extract(data[str(d)], k, d)
            for h, (bilinear, nearest) in enumerate(surface):
                r, station, luoto, general, reading, met = next(feed)
                assert r.get("site", "helsinki") == k and int(r["hour"]) == h + 1
                assert r["valid"] == stamp(first + h * HOUR) and r["cutoff"] == stamp(
                    cutoff
                )
                if group == "helsinki":
                    assert r["run"] == stamp(run - 9 * HOUR)
                status = reason
                if status == "eligible":
                    status = (
                        "missing_corner"
                        if bilinear is None
                        else "missing_luoto"
                        if not luoto
                        else "missing_observation"
                        if not reading
                        else "matched"
                    )
                rows.append(
                    {
                        "group": group,
                        "issue": i,
                        "site": k,
                        "station": station,
                        "cutoff": r["cutoff"],
                        "meps_run": stamp(run),
                        "hour": h + 1,
                        "valid": r["valid"],
                        "luoto": value(luoto),
                        "general": value(general),
                        "bilinear": bilinear,
                        "nearest": nearest,
                        "met_nordic": value(met),
                        "observed": value(reading),
                        "status": status,
                    }
                )
    assert next(feed, None) is None
    assert len(rows) == (4032 if group == "helsinki" else 18144)
    return rows


def draws(group, scale):
    assert scale in SCALES[group]
    count = len(SETS[group]) // scale
    rng = np.random.Generator(
        np.random.PCG64(20270101 if group == "helsinki" else 20270102)
    )
    return rng.integers(0, count, (10000 if group == "helsinki" else 20000, count))


def samples(group):
    return b"".join(draws(group, k).astype("u1").tobytes() for k in SCALES[group])


def decimal(x):
    return round(float(x), 9) if x is not None else None


def quantized(x):
    return float(Decimal(str(x)).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP))


def eligible(rows, variant="bilinear"):
    return [
        r
        for r in rows
        if r["status"] == "matched"
        and (variant != "shared" or r["met_nordic"] is not None)
    ]


def interval(group, scale, matches):
    n = len(SETS[group]) // scale
    err = np.zeros(n)
    count = np.zeros(n)
    for r in matches:
        i = r["issue"] // scale
        err[i] += abs(r["bilinear"] - r["observed"]) - abs(r["luoto"] - r["observed"])
        count[i] += 1
    selected = draws(group, scale)
    total = count[selected].sum(axis=1)
    if (total == 0).any():
        return [None, None]
    return [
        decimal(x)
        for x in np.quantile(err[selected].sum(axis=1) / total, [0.0125, 0.9875])
    ]


def stats(rows, variant="bilinear"):
    assert variant in ("bilinear", "nearest", "tenth", "shared")
    matched = eligible(rows, variant)
    score = {"possible": len(rows), "n": len(matched)}
    absolute = {}
    for system in ("luoto", "meps", "general", "nordic"):
        field = {
            "meps": "nearest" if variant == "nearest" else "bilinear",
            "nordic": "met_nordic",
        }.get(system, system)
        use = not (
            system == "nordic"
            and variant != "shared"
            or system == "general"
            and (not matched or matched[0]["group"] == "helsinki")
        )
        e = []
        if use:
            for r in matched:
                num = r[field]
                assert num is not None
                if variant == "tenth":
                    num = quantized(num)
                e.append(num - r["observed"])
        abs_err = list(map(abs, e))
        absolute[system] = abs_err
        for label, metric in (
            ("mae", fmean(abs_err) if e else None),
            ("bias", fmean(e) if e else None),
            ("worst", max(abs_err, default=None)),
        ):
            score[system + "_" + label] = decimal(metric)
    diff = [y - x for x, y in zip(absolute["luoto"], absolute["meps"], strict=True)]
    score["gain"] = decimal(fmean(diff)) if diff else None
    score["closer"] = sum(x > 1e-10 for x in diff)
    score["farther"] = sum(x < -1e-10 for x in diff)
    score["ties"] = len(diff) - score["closer"] - score["farther"]
    return score


def classify(overall, sites, bands):
    if overall["n"] < 0.90 * overall["possible"] or any(
        s["n"] < 0.75 * s["possible"] for s in sites
    ):
        return "insufficient_coverage"
    if all(b[0] is not None and b[0] > 0 for b in bands):
        return "lower_luoto"
    if all(b[1] is not None and b[1] < 0 for b in bands):
        return "lower_meps"
    return "inconclusive"


def study(group, rows):
    matched = eligible(rows)
    scores = []
    outcomes = []
    sites = ["helsinki"] if group == "helsinki" else list(SITES)
    for key in ["all", *sites]:
        items = rows if key == "all" else [r for r in rows if r["site"] == key]
        for lo, hi in [(1, 48), (1, 24), (25, 48)]:
            selected = [r for r in items if lo <= r["hour"] <= hi]
            for variant in ["bilinear", "nearest", "tenth", "shared"]:
                scores.append(
                    dict(
                        group=group,
                        site=key,
                        first=lo,
                        last=hi,
                        variant=variant,
                        **stats(selected, variant),
                    )
                )
    for i, d in enumerate(SETS[group]):
        result = stats([r for r in rows if r["issue"] == i])
        outcomes.append(dict(group=group, issue=i, date=str(d), **result))
    covered = [r for r in outcomes if r["n"]]
    better = sum(r["gain"] > 0 for r in covered)
    worse = sum(r["gain"] < 0 for r in covered)
    by_site = [
        s
        for s in scores
        if s["site"] != "all"
        and s["first"] == 1
        and s["last"] == 48
        and s["variant"] == "bilinear"
    ]
    bands = [interval(group, k, matched) for k in SCALES[group]]
    primary = stats(rows)
    clean = classify(primary, by_site, bands)
    report = {
        "decision": clean,
        "primary": primary,
        "intervals": bands,
        "dates": {
            "possible": len(outcomes),
            "matched": len(covered),
            "lower_luoto": better,
            "lower_meps": worse,
            "ties": len(covered) - better - worse,
        },
        "statuses": {
            k: sum(r["status"] == k for r in rows)
            for k in sorted({r["status"] for r in rows})
        },
    }
    return report, scores, outcomes


def export(rows):
    out = StringIO()
    writer = csv.DictWriter(out, fieldnames=rows[0].keys(), lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    return out.getvalue().encode()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    write = parser.parse_args().write
    guard()
    assert gzip.decompress((STATION / "draws.bin.gz").read_bytes()) == samples(
        "regional"
    )
    assert gzip.decompress(DRAWFILE.read_bytes()) == samples("helsinki")
    data = saved(BUNDLE)
    assert manifest(data) == MANIFEST.read_text()
    results = {}
    ledger = []
    scores = []
    dates = []
    for group in SETS:
        rows = aligned(group, data)
        report, summary, series = study(group, rows)
        scores.extend(summary)
        dates.extend(series)
        results[group] = report
        ledger.extend(rows)
        print(
            group,
            report["decision"],
            report["primary"],
            report["intervals"],
            report["dates"],
        )
    for filename, contents in {
        "pairs.csv.gz": export(ledger),
        "scores.csv": export(scores),
        "by-date.csv": export(dates),
        "results.json": (
            json.dumps(results, indent=2, allow_nan=False) + "\n"
        ).encode(),
    }.items():
        path = OUT / filename
        compressed = filename.endswith(".gz")
        if write:
            with path.open("xb") as file:
                file.write(gzip.compress(contents, mtime=0) if compressed else contents)
        source = path.read_bytes()
        assert (gzip.decompress(source) if compressed else source) == contents, filename


if __name__ == "__main__":
    main()
