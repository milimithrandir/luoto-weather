"""Score all gust forecasts. No retrieval or model fitting occurs here."""

import argparse
from itertools import pairwise

import numpy as np
import pandas as pd
from archive import NAMES
from gust_inputs import DAYS, HOUR, OUT, guard, midnight, observations, read
from gust_predict import METHODS
from weather_stats import (
    errors,
    events,
    index_cases,
    n,
    paired,
    paired_loss,
    store,
    table,
)
from window_scores import BINS, DECISIONS, metric

FIRST = midnight(DAYS[0]) + HOUR
STOP = midnight(DAYS[-1]) + 121 * HOUR
READINGS = OUT / "observations.json.gz"
LEVELS = (8, 10, 12, 15, 20)
DIRECT = ("model", "original", "basic")
assert int((STOP - FIRST) / HOUR) == 6480


def ledger(raw, station, width):
    assert width in (1, 3)
    expected_times = pd.DatetimeIndex(DAYS).repeat(120 // width)
    slots = np.tile(np.arange(1, 121, width), len(DAYS))
    times = expected_times + pd.to_timedelta(slots, unit="h")
    assert np.array_equal(expected_times.strftime("%Y-%m-%d"), raw["date"])
    assert np.array_equal(raw["hour"], slots)
    assert np.array_equal(times.strftime("%Y-%m-%dT%H:%M:%SZ"), raw["valid"])
    assert station.shape == (6480, 6)
    # Index zero is 01:10 through 02:00 UTC on 3 April. The ending
    # measurement at 01:00 is never used for the forecast starting then.
    peaks = station.max(axis=1)[index_cases(120)]
    y = peaks.reshape(len(DAYS), -1, width).max(axis=-1)
    result = raw.copy()
    result["peak"] = y.ravel()
    if width == 3:
        y = np.where(np.isfinite(y), (y >= 10).astype(float), np.nan)
        result["event"] = y.ravel()
    methods = (*DIRECT, "mean", *NAMES) if width == 1 else METHODS
    columns = {k: raw[k].to_numpy(dtype=float).reshape(y.shape) for k in methods}
    for key, v in columns.items():
        limit = 120 if width == 1 else 1
        assert np.all(np.isnan(v) | ((v >= 0) & (v <= limit))), key
        if key in (DIRECT if width == 1 else METHODS):
            assert np.array_equal(np.isnan(columns["model"]), np.isnan(v))
    result["pair"] = np.where(
        ~np.isfinite(columns["model"]),
        "missing_forecast",
        np.where(np.isfinite(y), "matched", "missing_reading"),
    ).ravel()
    return result, y, columns


def score_speed(values, truth):
    return errors(values, truth) | {
        "detections": {
            str(level): events(values >= level, truth >= level) for level in LEVELS
        }
    }


def score_chance(values, truth):
    return metric(values, truth) | {
        "detections": {
            str(int(100 * q)): events(values >= q, truth == 1) for q in DECISIONS
        }
    }


def all_scores(y, columns, width, adjusted=None):
    a = columns["model"]
    reference = columns["original" if width == 1 else "vote"]
    difference = (
        abs(reference - y) - abs(a - y)
        if width == 1
        else (reference - y) ** 2 - (a - y) ** 2
    )
    result = paired_loss(difference, 2)
    ids = index_cases(120)[:, ::width]
    valid = paired(a, reference, y)
    assert result["n"] == n(valid)
    result["distinct"] = len(np.unique(ids[valid]))
    result["missing_forecast"] = n(~np.isfinite(a))
    result["missing_reading"] = n(np.isfinite(a) & ~np.isfinite(y))
    weeks = []
    for begin in range(0, len(DAYS), 7):
        group = slice(begin, begin + 7)
        keep = valid[group]
        yy = y[group][keep]
        f = abs(a[group][keep] - yy) if width == 1 else (a[group][keep] - yy) ** 2
        g = (
            abs(reference[group][keep] - yy)
            if width == 1
            else (reference[group][keep] - yy) ** 2
        )
        weeks.append(
            {
                "hours": width,
                "first": str(DAYS[begin]),
                "n": len(yy),
                "model": float(f.mean()) if len(f) else None,
                "reference": float(g.mean()) if len(g) else None,
            }
        )
    splits = []
    reliability = []
    for day in range(6):
        part = valid.copy()
        if day:
            part[:, : (day - 1) * (24 // width)] = False
            part[:, day * (24 // width) :] = False
        target = y[part]
        scores = {"day": day, "n": n(part), "distinct": len(np.unique(ids[part]))}
        if width == 1:
            scores["adjusted"] = n(part & adjusted)
            for name in DIRECT:
                scores[name] = score_speed(columns[name][part], target)
        else:
            for name in METHODS:
                probabilities = columns[name][part]
                scores[name] = score_chance(probabilities, target)
                for lo, hi in pairwise(BINS):
                    selected = (probabilities >= lo) & (
                        (probabilities < hi) | (hi == 1)
                    )
                    reliability.append(
                        {"day": day, "method": name, "lo": lo, "hi": hi}
                        | metric(probabilities[selected], target[selected])
                    )
        splits.append(scores)
    result["by_day"] = splits
    result["checks"] = criteria(result, width)
    result["offer"] = all(result["checks"].values())
    return result, weeks, reliability


def criteria(result, width):
    first, *days = result["by_day"]
    key, base = ("mae", "original") if width == 1 else ("brier", "vote")
    value = first["model"][key]
    good = value is not None and first["n"] > 0
    daypairs = [(d["model"][key], d[base][key]) for d in days]
    scheduled = all(d["n"] > 0 for d in days) and len(days) == 5
    checks = {
        "coverage_and_intervals": result["decision"] == "lower_luoto",
        "two_percent": good and value <= 0.98 * first[base][key],
        "simple": good and value <= first["basic"][key],
        "no_big_loss": scheduled and all(x <= 1.05 * y for x, y in daypairs),
    }
    if width == 1:
        left = first["model"]["detections"]
        right = first[base]["detections"]
        csi = [side["10"]["csi"] for side in [left, right]]
        observed = left["15"]["hits"] + left["15"]["misses"]
        checks.update(
            four_days=scheduled and sum(x < y for x, y in daypairs) >= 4,
            rmse=good and first["model"]["rmse"] <= first[base]["rmse"],
            adjusted=scheduled and all(d["adjusted"] * 10 >= 9 * d["n"] for d in days),
            csi10=all(v is not None for v in csi) and csi[0] >= csi[1],
            recall15=observed > 0 and left["15"]["hits"] >= right["15"]["hits"],
        )
    else:
        checks["frequency"] = good and value < first["frequency"]["brier"]
    return checks


def products(truth, estimates):
    pair_rows = []
    common = []
    counts = []
    for day in range(6):
        part = slice((day - 1) * 24, day * 24) if day else slice(None)
        y = truth[:, part]
        a = estimates["model"][:, part]
        matches = paired(a, estimates["mean"][:, part], y)
        names = [*DIRECT, "mean"]
        for name in ("mean", *NAMES):
            b = estimates[name][:, part]
            score = table(a, b, y)
            ok = score["n"] * 10 >= 9 * y.size
            if ok and name != "mean":
                names.append(name)
                matches &= np.isfinite(b)
            pair_rows.append(
                {
                    "day": day,
                    "reference": name,
                    "eligible": int(ok),
                    "possible": int(y.size),
                    "n": score["n"],
                    "model_mae": score["luoto"]["mae"],
                    "reference_mae": score["reference"]["mae"],
                    "gain": score["gain"],
                    "wins": score["wins"],
                    "losses": score["losses"],
                    "ties": score["ties"],
                }
            )
        for name in names:
            predicted = estimates[name][:, part][matches]
            target = y[matches]
            assert np.isfinite(predicted).all()
            row = {"day": day, "forecast": name, "n": n(matches)}
            common.append(row | {"possible": int(y.size)} | errors(predicted, target))
            for threshold in LEVELS:
                counts.append(
                    row
                    | {"threshold": threshold}
                    | events(predicted >= threshold, target >= threshold)
                )
    return {"pairwise.csv": pair_rows, "common.csv": common, "detections.csv": counts}


def assess(directory, station, write=False):
    totals = {}
    weeks = []
    for width, label, source in [
        (1, "hourly", "forecasts"),
        (3, "windows", "probabilities"),
    ]:
        data = pd.read_csv(
            directory / (source + ".csv.gz"), float_precision="round_trip"
        )
        log, y, columns = ledger(data, station, width)
        adjusted = None
        if width == 1:
            adjusted = log.status.eq("adjusted").to_numpy().reshape(y.shape)
            for file, rows in products(y, columns).items():
                store(directory / file, pd.DataFrame(rows), write)
        result, records, reliability = all_scores(y, columns, width, adjusted)
        weeks.extend(records)
        if width == 3:
            store(directory / "reliability.csv", pd.DataFrame(reliability), write)
        totals[label] = result
        store(directory / (label + "-pairs.csv.gz"), log, write)
        overall = result["by_day"][0]
        print(
            label,
            result["decision"],
            result["n"],
            result["distinct"],
            result["intervals"],
            result["checks"],
        )
        for key in DIRECT if width == 1 else METHODS:
            v = overall[key]
            print(
                key,
                v["mae" if width == 1 else "brier"],
                v["detections"]["10" if width == 1 else "25"],
            )
            if width == 1:
                print("15 m/s", v["detections"]["15"])
    store(directory / "weeks.csv", pd.DataFrame(weeks), write)
    store(directory / "results.json", totals, write)
    return totals


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--write", action="store_true")
    args = p.parse_args()
    guard()
    assess(OUT, observations(read(READINGS), FIRST, STOP), args.write)
