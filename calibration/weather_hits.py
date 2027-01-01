"""Helsinki event detection. Secondary pre-specified comparisons of two operational models.

Reuse the exact matched hourly amounts. In each resample sum hits and unions
across selected blocks *before* division. Correct rejections add no credit.
"""

import argparse
import json

import numpy as np
import pandas as pd
from weather_inputs import DAYS, OUT
from weather_stats import events, n, num, paired, samples, store, verdict

CASES = (("rain", 0.1), ("rain", 1), ("wind", 6))
REFERENCES = {
    "nordic": ("MET Nordic", OUT),
    "meps": ("HARMONIE MEPS", OUT.parent / "meps-weather"),
}
TAIL = 0.05 / (2 * len(CASES) * len(REFERENCES))


def difference(values):
    ours, all_ours, ref, all_ref = values.T
    if not ((all_ours > 0) & (all_ref > 0)).all():
        return None
    return ours / all_ours - ref / all_ref


def interval(daily, length, choices):
    blocks = daily.reshape(-1, length, 4).sum(axis=1)
    assert choices.shape[1] == len(blocks)
    delta = difference(blocks[choices].sum(axis=1))
    return (
        list(map(num, np.quantile(delta, [TAIL, 1 - TAIL])))
        if delta is not None
        else None
    )


def count_at(called, observed, valid):
    result = events(called[valid], observed[valid])
    hits = result["hits"]
    actual = hits + result["misses"]
    alarms = hits + result["false_alarms"]
    result["detected_fraction"] = num(hits / actual) if actual else None
    result["false_fraction"] = num(result["false_alarms"] / alarms) if alarms else None
    daily = np.column_stack(
        (
            (valid & called & observed).sum(axis=1),
            (valid & (called | observed)).sum(axis=1),
        )
    )
    assert np.array_equal(daily.sum(axis=0), [hits, actual + alarms - hits])
    return result, daily


def score(a, b, y, threshold):
    assert a.shape == b.shape == y.shape == (len(DAYS), 48)
    valid = paired(a, b, y)
    event = y >= threshold
    left, first = count_at(a >= threshold, event, valid)
    right, second = count_at(b >= threshold, event, valid)
    days = np.column_stack((first, second))
    ci = {
        str(k): interval(days, k, choices)
        for k, choices in zip((7, 14), samples(), strict=True)
    }
    gain = difference(days.sum(axis=0, keepdims=True))
    decision = verdict(n(valid), valid.size, ci).replace("lower_", "higher_")
    return {
        "n": n(valid),
        "possible": int(valid.size),
        "luoto": left,
        "reference": right,
        "gain": num(gain[0]) if gain is not None else None,
        "intervals": ci,
        "decision": decision,
    }


def run(folder, label, write):
    main = json.loads((folder / "comparison.json").read_bytes())
    assert (
        main["reference"] == label
        and main["station"] == 100971
        and main["issues"] == len(DAYS)
    )
    table = pd.read_csv(folder / "pairs.csv.gz", float_precision="round_trip")
    results = {
        "reference": label,
        "station": 100971,
        "cutoff_utc": "00:55",
        "comparisons": 6,
        "repeats": 20000,
        "cases": [],
    }
    for key, threshold in CASES:
        frame = table[(table["hours"] == 1) & (table["variable"] == key)]
        assert np.array_equal(frame["date"], np.repeat([str(d) for d in DAYS], 48))
        assert np.array_equal(frame["hour"], np.tile(np.arange(1, 49), len(DAYS)))
        a, b, y = [
            frame[k].to_numpy().reshape(len(DAYS), 48)
            for k in ("luoto", "reference", "observed")
        ]
        assert np.array_equal(frame["status"] == "matched", paired(a, b, y).ravel())
        result = score(a, b, y, threshold)
        check = main["tests"][key]["windows"]["1"]
        assert result["n"] == check["n"]
        for method in ("luoto", "reference"):
            for name, value in check["events"][str(threshold)][method].items():
                assert value == result[method][name]
        results["cases"].append({"field": key, "threshold": threshold, **result})
        print(
            label,
            key,
            threshold,
            result["n"],
            result["decision"],
            result["gain"],
            result["intervals"],
        )
    store(folder / "detections.json", results, write)
    return results


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("reference", choices=list(REFERENCES))
    p.add_argument("--write", action="store_true")
    args = p.parse_args()
    name, directory = REFERENCES[args.reference]
    run(directory, name, args.write)
