"""Score all three Helsinki weather variables under one set of paired rules."""

import argparse
import gzip
import json

import numpy as np
import pandas as pd
from comparison import REPS, SEED, TARGETS, forecast_table, outcome
from met_archive import DAYS, FOLDER
from met_elements import OUT, historical
from nordic import read_nordic

FIELDS = ("temp", "wind", "rain")
Q = 0.05 / (2 * len(FIELDS))


def draws(width):
    assert width in (7, 14)
    n = len(DAYS) // width
    rng = np.random.Generator(np.random.PCG64(SEED))
    return rng.integers(0, n, (REPS, n))


def draw_bytes():
    return b"".join(draws(width).astype("uint8").tobytes() for width in (7, 14))


def decimal(x):
    return round(float(x), 8) if np.isfinite(x) else None


def limits(delta, indices, width):
    block = np.asarray(indices, dtype=int) // width
    take = draws(width)
    total = np.bincount(block, weights=delta, minlength=take.shape[1])
    size = np.bincount(block, minlength=take.shape[1])
    n = size[take].sum(axis=1)
    if not np.all(n > 0):
        return None
    samples = total[take].sum(axis=1) / n
    return [decimal(x) for x in np.quantile(samples, [Q, 1 - Q])]


def inputs():
    data = forecast_table()
    d = data.loc[data.hour <= 48].copy()
    met, _ = read_nordic()
    assert len(d) == len(met) == TARGETS == 4032
    table = d.merge(
        met, how="outer", on=["date", "valid", "hour"], validate="1:1", indicator=True
    )
    assert (table["_merge"] == "both").all()
    table["issue"] = pd.Index([str(day) for day in DAYS]).get_indexer(table.date)
    assert np.array_equal(table.issue, np.repeat(np.arange(len(DAYS)), 48))
    assert np.array_equal(table.hour, np.tile(np.arange(1, 49), len(DAYS)))
    readings = historical()
    for k in ("wind", "rain"):
        table["met_" + k] = [
            readings[r.date][k][r.hour - 1] if r.date in readings else np.nan
            for r in table.itertuples()
        ]
    table["met_temp"] = table.met
    return table


def aligned(table, k):
    d = table[
        ["date", "issue", "cutoff", "run", "created", "valid", "hour", "status"]
    ].copy()
    d["variable"] = k
    d["measured"] = d.valid + pd.Timedelta(hours=int(k == "rain"))
    d["observed"] = table[k]
    d["luoto"] = table["luoto_" + k]
    d["met"] = table["met_" + k]
    d["reason"] = d.status
    # Keep one explicit exclusion code per case in the same order as the
    # original temperature table. Missing station data never become dry hours.
    for source in ("observed", "luoto", "met"):
        bad = ~np.isfinite(d[source])
        if k != "temp":
            bad |= d[source] < 0
        d.loc[(d.reason == "eligible") & bad, "reason"] = "missing_" + source
    d["week"] = d.issue // 7 + 1
    d["gain"] = ((d.met - d.observed).abs() - (d.luoto - d.observed).abs()).where(
        d.reason == "eligible"
    )
    return d


def accuracy(e):
    return {
        "mae": decimal(np.mean(np.abs(e))),
        "bias": decimal(np.mean(e)),
        "rmse": decimal(np.sqrt(np.mean(e * e))),
    }


def events(y, expected, threshold):
    measured = y >= threshold
    predicted = expected >= threshold
    hit = int(np.sum(measured & predicted))
    miss = int(np.sum(measured & ~predicted))
    false = int(np.sum(~measured & predicted))
    correct = int(np.sum(~measured & ~predicted))
    assert hit + miss + false + correct == len(y)
    return {
        "hits": hit,
        "misses": miss,
        "false_alarms": false,
        "below": correct,
        "csi": decimal(hit / (hit + miss + false)) if hit + miss + false else None,
    }


def summary(d, k, formal=False):
    p = d.loc[d.reason == "eligible"]
    assert len(p) > 0
    y = p.observed.to_numpy()
    a = p.luoto.to_numpy()
    b = p.met.to_numpy()
    gain = np.abs(b - y) - np.abs(a - y)
    np.testing.assert_array_equal(gain, p.gain)
    report = {
        "possible": len(d),
        "n": len(p),
        "distinct_hours": p.valid.nunique(),
        "issues": p.issue.nunique(),
        "luoto": accuracy(a - y),
        "met": accuracy(b - y),
        "gain": decimal(gain.mean()),
        "closer": int(np.sum(gain > 0)),
        "farther": int(np.sum(gain < 0)),
        "ties": int(np.sum(gain == 0)),
    }
    if k == "rain":
        report["events"] = {
            str(c): {name: events(y, v, c) for name, v in [("luoto", a), ("met", b)]}
            for c in (0.1, 1.0)
        }
    if formal:
        report["ci7"] = limits(gain, p.issue, 7)
        report["ci14"] = limits(gain, p.issue, 14)
        report["decision"] = outcome(report)
        report["counts"] = {
            key: int(value)
            for key, value in d.reason.value_counts().sort_index().items()
        }
    return report


def evaluate(data):
    grouped = {k: aligned(data, k) for k in FIELDS}
    joint = np.logical_and.reduce(
        [(d.reason == "eligible").to_numpy() for d in grouped.values()]
    )
    rows = []
    results = {}
    for k, d in grouped.items():
        results[k] = {
            "all": summary(d, k, True),
            "first": summary(d.loc[d.hour <= 24], k),
            "second": summary(d.loc[d.hour > 24], k),
            "shared": summary(d.loc[joint], k),
        }
        for week, g in d.groupby("week", sort=True):
            r = summary(g, k)
            rows.append(
                {
                    "variable": k,
                    "week": week,
                    "start": min(g.date),
                    "end": max(g.date),
                    "n": r["n"],
                    "luoto": r["luoto"]["mae"],
                    "met": r["met"]["mae"],
                    "gain": r["gain"],
                }
            )
    return results, pd.concat(grouped.values(), ignore_index=True), pd.DataFrame(rows)


def save(file, content, write):
    path = OUT / file
    compressed = path.suffix == ".gz"
    if write:
        with path.open("xb") as f:
            f.write(gzip.compress(content, mtime=0) if compressed else content)
    else:
        raw = path.read_bytes()
        assert (gzip.decompress(raw) if compressed else raw) == content, path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    save("draws.bin.gz", draw_bytes(), False)
    results, rows, weeks = evaluate(inputs())
    assert len(rows) == 3 * TARGETS and len(weeks) == 36
    original = json.loads((FOLDER / "comparison.json").read_text())["primary"]
    temp = results["temp"]["all"]
    assert original["n"] == temp["n"] and abs(original["gain"] - temp["gain"]) < 1e-7
    for a, b in [("luoto", "luoto"), ("met", "reference")]:
        assert abs(original[b]["mae"] - temp[a]["mae"]) < 1e-7
    for name, frame in [("pairs.csv.gz", rows), ("weeks.csv", weeks)]:
        save(
            name,
            frame.to_csv(
                index=False, lineterminator="\n", date_format="%Y-%m-%dT%H:%M:%SZ"
            ).encode(),
            args.write,
        )
    save(
        "results.json",
        (json.dumps(results, indent=2, allow_nan=False) + "\n").encode(),
        args.write,
    )
    for k, v in results.items():
        p = v["all"]
        print(
            k,
            p["n"],
            p["luoto"]["mae"],
            p["met"]["mae"],
            p["gain"],
            p["ci7"],
            p["ci14"],
            p["decision"],
        )


if __name__ == "__main__":
    main()
