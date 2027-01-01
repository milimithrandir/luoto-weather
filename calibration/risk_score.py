"""Fixed tests on previously published predictions. No evaluation fitting."""

import argparse
import csv
import gzip
import json
from io import StringIO
from itertools import pairwise

import numpy as np
from regional import OUT as REGIONAL
from risk_inputs import OUT
from risk_readings import checksums, readings
from risk_replay import METHODS, SITES, TOTAL, predictions

LEVELS = {"01": 0.1, "10": 1.0}
EDGES = [0, 0.01, 0.05, 0.1, 0.2, 0.4, 0.6, 0.8, 1]
CUTOFFS = [0.1, 0.25, 0.5]
K = len(SITES)
PRIMARY = "regional"


def val(v):
    return round(float(v), 12) if np.isfinite(v) else None


def interval(issues, delta, size):
    source = gzip.decompress((REGIONAL / "draws.bin.gz").read_bytes())
    assert len(source) == 540_000 and size in (3, 6)
    count = 54 // size
    index = np.frombuffer(
        source[:360000] if size == 3 else source[360000:], dtype="u1"
    ).reshape(20000, count)
    b = np.asarray(issues, dtype=int) // size
    totals = np.bincount(b, weights=delta, minlength=count)
    counts = np.bincount(b, minlength=count)
    den = counts[index].sum(axis=1)
    if np.any(den == 0):
        return [None, None]
    differences = totals[index].sum(axis=1) / den
    return [val(x) for x in np.quantile(differences, [0.0125, 0.9875])]


def get_arrays(rows, observed):
    assert list(observed) == list(SITES) and len(rows) == K * TOTAL
    values = np.concatenate(
        [
            np.stack([observed[s][n : n + 120] for s in SITES])
            for n in range(0, TOTAL, 120)
        ]
    ).reshape(-1)
    assert len(values) == len(rows)
    arrays = np.array(
        [
            [
                [
                    float(r[k + "_" + level]) if r[k + "_" + level] else np.nan
                    for k in METHODS
                ]
                for r in rows
            ]
            for level in LEVELS
        ]
    )
    assert np.array_equal(
        np.isfinite(arrays).all(axis=(0, 2)), np.isfinite(arrays).any(axis=(0, 2))
    )
    assert not np.any((arrays < 0) | (arrays > 1))
    assert not np.any(arrays[0] < arrays[1])
    assert np.array_equal(
        np.array([r["site"] for r in rows]), np.tile(np.repeat(SITES, 120), 54)
    )
    return arrays, values


def estimate(mask, values, forecasts, threshold):
    have = np.isfinite(forecasts).all(axis=1)
    paired = mask & np.isfinite(values) & have
    n = int(paired.sum())
    observed = values[paired] >= threshold
    f = forecasts[paired]
    errors = (f - observed[:, None].astype(float)) ** 2
    delta = errors[:, 2] - errors[:, 0]
    info = {
        "possible": int(mask.sum()),
        "n": n,
        "events": int(observed.sum()),
        "missing_forecast": int((mask & ~have).sum()),
        "missing_reading": int((mask & have & ~np.isfinite(values)).sum()),
        "rate": val(observed.mean()) if n else None,
        "gain": val(delta.mean()) if n else None,
    }
    for key, source in (("brier", errors), ("mean", f)):
        info[key] = {
            k: val(source[:, i].mean()) if n else None for i, k in enumerate(METHODS)
        }
    return info, paired, delta


def classify(overall, sites, bands):
    if overall["n"] < 0.90 * overall["possible"] or any(
        p["n"] < 0.75 * p["possible"] for p in sites.values()
    ):
        return "insufficient_coverage"
    if all(b[0] is not None and b[0] > 0 for b in bands):
        return "lower_fitted"
    if all(b[1] is not None and b[1] < 0 for b in bands):
        return "lower_family"
    return "inconclusive"


def rule(summary):
    failures = []
    if summary["decision"] != "lower_fitted":
        failures.append("evidence")
    pooled = summary["pooled"]["brier"]
    if pooled["full"] is None:
        return failures + ["missing"]
    if pooled["family"] <= 0 or pooled["full"] > 0.98 * pooled["family"]:
        failures.append("gain")
    if pooled["full"] >= pooled["base"]:
        failures.append("frequency")
    if pooled["full"] > pooled["simple"]:
        failures.append("simpler")
    for s, record in summary["sites"].items():
        numbers = record["brier"]
        if numbers["full"] is None or numbers["full"] > 1.05 * numbers["family"]:
            failures.append("site_" + s)
    return failures


def forecast_counts(p, y):
    bins = []
    for lo, hi in pairwise(EDGES):
        use = (p >= lo) & ((p < hi) if hi < 1 else (p <= hi))
        bins.append(
            [
                lo,
                hi,
                int(use.sum()),
                int(y[use].sum()),
                val(p[use].mean()) if use.any() else None,
            ]
        )
    assert sum(v[2] for v in bins) == len(y)
    alarms = []
    for k in CUTOFFS:
        prediction = p >= k
        hits = int((prediction & y).sum())
        misses = int((~prediction & y).sum())
        alarms.append(
            [
                k,
                hits,
                misses,
                int((prediction & ~y).sum()),
                int((~prediction & ~y).sum()),
            ]
        )
    return bins, alarms


def text_table(lines):
    out = StringIO()
    csv.writer(out, lineterminator="\n").writerows(lines)
    return out.getvalue().encode()


def analyze(rows, observations):
    data, values = get_arrays(rows, observations)
    location = np.array([r["site"] for r in rows])
    issue = np.array([int(r["issue"]) for r in rows])
    dates = (np.array([int(r["hour"]) for r in rows]) - 1) // 24 + 1
    assert np.array_equal(issue, np.repeat(np.arange(54), 120 * K))
    assert np.array_equal(dates, np.tile(np.repeat(np.arange(1, 6), 24), 54 * K))
    groups = {PRIMARY: location != "helsinki", **{k: location == k for k in SITES}}
    bands = {
        "all": np.ones(len(rows), dtype=bool),
        **{str(k): dates == k for k in range(1, 6)},
    }
    formal = {}
    base = ["threshold_mm", "scope", "day"]
    calibrate = [[*base, "system", "lo", "hi", "n", "events", "mean_predicted"]]
    decisions = [
        [*base, "system", "cutoff", "hits", "misses", "false_alarms", "correct_below"]
    ]
    table = [
        [
            *base,
            "possible",
            "n",
            "missing_forecast",
            "missing_reading",
            "events",
            "rate",
            "gain",
            *["brier_" + v for v in METHODS],
            *["mean_" + v for v in METHODS],
        ]
    ]
    for forecasts, (level, threshold) in zip(data, LEVELS.items(), strict=True):
        total = {}
        for key, group in groups.items():
            total[key] = {}
            for day, period in bands.items():
                sample = group & period
                stat, mask, delta = estimate(sample, values, forecasts, threshold)
                total[key][day] = stat
                prefix = [threshold, key, day]
                table.append(
                    [
                        *prefix,
                        *[stat[col] for col in table[0][3:10]],
                        *stat["brier"].values(),
                        *stat["mean"].values(),
                    ]
                )
                for m, method in enumerate(METHODS):
                    bins, alarms = forecast_counts(
                        forecasts[mask, m], values[mask] >= threshold
                    )
                    for b in bins:
                        calibrate.append([*prefix, method, *b])
                    for r in alarms:
                        decisions.append([*prefix, method, *r])
                if key == PRIMARY and day == "all":
                    limits = [interval(issue[mask], delta, size) for size in (3, 6)]
        sites = {k: total[k]["all"] for k in SITES if k != "helsinki"}
        pooled = total[PRIMARY]["all"]
        report = {
            "threshold": threshold,
            "pooled": pooled,
            "sites": sites,
            "helsinki": total["helsinki"]["all"],
            "by_day": {k: v for k, v in total[PRIMARY].items() if k != "all"},
            "interval15": limits[0],
            "interval30": limits[1],
            "decision": classify(pooled, sites, limits),
        }
        report["failures"] = rule(report)
        formal[level] = report
    eligible = all(not v["failures"] for v in formal.values())
    helsinki = eligible and all(
        v["helsinki"]["gain"] is not None and v["helsinki"]["gain"] >= 0
        for v in formal.values()
    )
    crossed = {
        group: {
            k: sum(int(r["capped_" + k] or 0) for i, r in enumerate(rows) if mask[i])
            for k in ("full", "simple")
        }
        for group, mask in groups.items()
    }
    predictions_list = [[*rows[0].keys(), "observed", "status"]]
    for i, (r, y) in enumerate(zip(rows, values, strict=True)):
        status = (
            "missing_forecast"
            if np.isnan(data[0, i, 0])
            else "missing_reading"
            if np.isnan(y)
            else "matched"
        )
        predictions_list.append([*r.values(), val(y), status])
    result = {
        "primary_sites": list(SITES[:-1]),
        "offer": eligible,
        "offer_helsinki": helsinki,
        "formal": formal,
        "capped": crossed,
    }
    return result, {
        "all-results.csv": text_table(table),
        "reliability.csv": text_table(calibrate),
        "detections.csv": text_table(decisions),
        "pairs.csv.gz": text_table(predictions_list),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    write = parser.parse_args().write
    checksums()
    inputs = predictions()
    results, tables = analyze(inputs, readings())
    for name, raw in {
        **tables,
        "results.json": (
            json.dumps(results, indent=2, allow_nan=False) + "\n"
        ).encode(),
    }.items():
        path = OUT / name
        if write:
            with path.open("xb") as f:
                f.write(gzip.compress(raw, mtime=0) if name.endswith(".gz") else raw)
        else:
            source = path.read_bytes()
            assert raw == (
                gzip.decompress(source) if name.endswith(".gz") else source
            ), name
    for level, summary in results["formal"].items():
        print(
            level,
            summary["pooled"]["n"],
            summary["pooled"]["brier"],
            summary["decision"],
            summary["failures"],
        )
        print(summary["interval15"], summary["interval30"])
    print("Offer", results["offer"], "Helsinki", results["offer_helsinki"])


if __name__ == "__main__":
    main()
