"""Helsinki local reference checks on the complete original pairs.

Keep every originally matched point forecast and report the change in
advantage after calibration. local_predict.py uses no test observations.
"""

import argparse
import gzip
import json

import numpy as np
import pandas as pd
from comparison import FOLDER, forecast_table, historical
from local_fit import COEFFICIENTS, METHODS
from local_grid import EVALUATE, OUT, guard
from local_predict import keys
from meps_score import DRAWFILE, draws, samples
from weather_inputs import DAYS
from weather_inputs import OUT as WX
from weather_stats import (
    LEVELS,
    dates,
    events,
    index_cases,
    intervals,
    n,
    num,
    paired,
    paired_loss,
    store,
    table,
    verdict,
)
from window_model import EVENTS, FAMILIES
from window_scores import inputs, metric

# The live general forecast first averages all products submitted by one
# provider. ECMWF and other centres each get only one vote in the median.
GROUPS = [list(row) for row in FAMILIES]
GROUPS[0] += ["ifsmean", "aifsmean"]
REFERENCES = ("raw", "constant", "local")


def read_table(path):
    return pd.read_csv(path, dtype=str)


def values(frame, column):
    return frame[column].astype(float).to_numpy()


def original_temperature():
    predictions = forecast_table()
    result, pairs, _, _ = historical(predictions)
    stored = json.loads((FOLDER / "comparison.json").read_bytes())
    for k in (
        "primary",
        "decision",
        "reasons",
        "hours_1_24",
        "hours_25_48",
        "sensitivity",
    ):
        assert stored[k] == result[k], k
    assert result["primary"]["n"] == 3884
    old = read_table(FOLDER / "met-pairs.csv.gz")
    assert len(old) == len(pairs) == 84 * 48
    for key in ("date", "reason", "status"):
        assert np.array_equal(old[key], pairs[key])
    assert np.array_equal(
        old["valid"], pairs["valid"].dt.strftime("%Y-%m-%dT%H:%M:%SZ")
    )
    center = predictions[predictions.hour <= 48]
    assert np.array_equal(center.valid, pairs.valid)
    groups = np.column_stack(
        [center[[m + "_temp" for m in ids]].mean(axis=1).to_numpy() for ids in GROUPS]
    )
    return {
        "luoto": values(pairs, "luoto_temp"),
        "observed": values(pairs, "temp"),
        "raw": values(pairs, "met"),
        "matched": pairs.reason.to_numpy() == "eligible",
        "general": np.nanmedian(groups, axis=1),
    }


def original_wind():
    frame = read_table(WX / "pairs.csv.gz")
    frame = frame[(frame.variable == "wind") & (frame.hours == "1")]
    clock = keys(DAYS)
    assert np.array_equal(clock.valid, frame.start_utc)
    assert np.array_equal(clock.date, frame.date)
    assert np.array_equal(clock.hour, frame.hour.astype(int))
    return {
        "luoto": values(frame, "luoto"),
        "observed": values(frame, "observed"),
        "raw": values(frame, "reference"),
        "matched": frame.status.to_numpy() == "matched",
    }


def align_point(frame, original, key):
    clock = keys(EVALUATE if key == "temp" else DAYS)
    assert np.array_equal(frame.hour.astype(int), clock.hour)
    assert np.array_equal(frame.date, clock.date)
    assert np.array_equal(frame.valid, clock.valid)
    raw = values(frame, "raw")
    # Both original sources are at full machine precision. Temperatures
    # are converted from K independently by the two archive readers.
    np.testing.assert_allclose(raw, original["raw"], rtol=0, atol=1e-10, equal_nan=True)
    mask = paired(original["luoto"], raw, original["observed"])
    assert np.array_equal(mask, original["matched"])
    assert np.array_equal(np.isfinite(raw), np.isfinite(values(frame, "local")))
    assert np.array_equal(np.isfinite(raw), np.isfinite(values(frame, "constant")))
    rows = frame.copy()
    for name, value in original.items():
        rows[name] = value.astype(int) if name == "matched" else value
    return rows


def uncertainty(delta, key):
    if key == "wind":
        return intervals(delta, 2)
    assert key == "temp" and delta.shape == (84, 48)
    assert gzip.decompress(DRAWFILE.read_bytes()) == samples("helsinki")
    result = {}
    for days in (7, 14):
        values = delta.reshape(84 // days, -1)
        idx = draws("helsinki", days)
        errors = np.nansum(values, axis=1)[idx].sum(axis=1)
        matched = np.isfinite(values).sum(axis=1)[idx].sum(axis=1)
        result[str(days)] = (
            list(map(num, np.quantile(errors / matched, [0.025, 0.975])))
            if (matched > 0).all()
            else None
        )
    return result


def point_scores(frame, key, model):
    shape = (84 if key == "temp" else 266, 48)

    def grid(k):
        return values(frame, k).reshape(shape)

    mask = grid("matched") == 1
    assert mask.sum() > 0
    adjusted = frame["status"].eq("adjusted").to_numpy().reshape(shape)
    truth = grid("observed")
    candidates = {"luoto": grid("luoto")}
    if key == "temp":
        candidates["general"] = grid("general")
    reported = {
        "n": n(mask),
        "possible": int(mask.size),
        "coverage": [],
        "comparisons": {},
    }
    ready = True
    for g, v in enumerate(model):
        part = mask[:, g * 24 : (g + 1) * 24]
        applied = n(part & adjusted[:, g * 24 : (g + 1) * 24])
        coverage = {
            "lead": g + 1,
            "matched": n(part),
            "adjusted": applied,
            "fallback": n(part) - applied,
            "trained": v["used"],
            "scheduled": v["possible"],
        }
        ready = (
            ready
            and v["used"] * 4 >= v["possible"] * 3
            and applied * 10 >= n(part) * 9
            and n(part) > 0
        )
        reported["coverage"].append(coverage)
    reported["fallbacks"] = {
        k: int(v)
        for k, v in frame.loc[mask.ravel() & ~adjusted.ravel(), "status"]
        .value_counts()
        .items()
    }
    assert sum(reported["fallbacks"].values()) == sum(
        x["fallback"] for x in reported["coverage"]
    )
    weekly = []
    for label, a in candidates.items():
        assert np.isfinite(a[mask]).all()
        for ref in REFERENCES:
            b = grid(ref)
            tag = label + "_vs_" + ref
            identifier = {"field": key, "forecast": label, "reference": ref}
            score = table(a, b, truth, mask)
            assert score["n"] == reported["n"]
            delta = np.where(mask, abs(b - truth) - abs(a - truth), np.nan)
            score["dates"] = dates(delta)
            score["intervals"] = uncertainty(delta, key)
            score["leads"] = [
                table(a[:, h], b[:, h], truth[:, h], mask[:, h])
                for h in (slice(24), slice(24, 48))
            ]
            if key == "wind":
                score["events"] = {
                    str(level): {
                        "luoto": events(a[mask] >= level, truth[mask] >= level),
                        "reference": events(b[mask] >= level, truth[mask] >= level),
                    }
                    for level in LEVELS["wind"]
                }
            for begin in range(0, len(mask), 7):
                block = slice(begin, begin + 7)
                group = table(a[block], b[block], truth[block], mask[block])
                weekly.append(
                    {
                        **identifier,
                        "week": begin // 7 + 1,
                        "first": frame.date.iloc[begin * 48],
                        "n": group["n"],
                        "forecast_mae": group["luoto"]["mae"],
                        "reference_mae": group["reference"]["mae"],
                        "gain": group["gain"],
                    }
                )
            reported["comparisons"][tag] = score
    primary = reported["comparisons"]["luoto_vs_local"]
    reported["decision"] = (
        verdict(n(mask), mask.size, primary["intervals"]) if ready else "insufficient"
    )
    return reported, weekly


def window_scores(frame, cases):
    clock = keys(DAYS).iloc[::3].reset_index(drop=True)
    for key in ("valid", "date"):
        assert np.array_equal(frame[key], clock[key])
    assert np.array_equal(frame.hour.astype(int), clock.hour)
    result = {}
    reports = []
    for mode in METHODS:
        result[mode] = {}
        for event in EVENTS:
            actual, predictions = cases[event]
            y = actual[:, :16]
            p = predictions["model"][:, :16]
            q = values(frame, mode + "_" + event).reshape(y.shape)
            ok = paired(p, q, y)
            outcome = paired_loss((q - y) ** 2 - (p - y) ** 2, 3)
            assert outcome["n"] == n(ok)
            outcome["luoto"] = metric(p[ok], y[ok])
            outcome["reference"] = metric(q[ok], y[ok])
            outcome["distinct_windows"] = int(
                np.unique(index_cases(48)[:, ::3][ok]).size
            )
            outcome["by_lead"] = []
            for g in range(2):
                block = slice(g * 8, g * 8 + 8)
                keep = ok[:, block]
                outcome["by_lead"].append(
                    {
                        "luoto": metric(p[:, block][keep], y[:, block][keep]),
                        "reference": metric(q[:, block][keep], y[:, block][keep]),
                    }
                )
            result[mode][event] = outcome
            rows = clock.copy()
            rows["fit"] = mode
            rows["event"] = event
            rows["luoto"] = p.ravel()
            rows["reference"] = q.ravel()
            rows["observed"] = y.ravel()
            rows["matched"] = ok.ravel().astype(int)
            reports.append(rows)
    return result, pd.concat(reports, ignore_index=True)


def run(write):
    guard()
    fits = json.loads(COEFFICIENTS.read_bytes())
    results = {}
    weeks = []
    for key, get in [("temp", original_temperature), ("wind", original_wind)]:
        rows = align_point(read_table(OUT / (key + "-predictions.csv.gz")), get(), key)
        scores, series = point_scores(rows, key, fits[key])
        store(OUT / (key + "-pairs.csv.gz"), rows, write)
        weeks.extend(series)
        results[key] = scores
        print(key, scores["n"], scores["decision"], scores["coverage"])
        for name, value in scores["comparisons"].items():
            print(
                name,
                value["luoto"]["mae"],
                value["reference"]["mae"],
                value["intervals"],
            )
    store(OUT / "weeks.csv", pd.DataFrame(weeks), write)
    _, cases = inputs()
    results["windows"], pairs = window_scores(
        read_table(OUT / "window-predictions.csv.gz"), cases
    )
    for mode, methods in results["windows"].items():
        for key, v in methods.items():
            print(
                mode,
                key,
                v["n"],
                v["luoto"]["brier"],
                v["reference"]["brier"],
                v["intervals"],
                v["decision"],
            )
    store(OUT / "window-pairs.csv.gz", pairs, write)
    store(OUT / "results.json", results, write)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--write", action="store_true")
    run(p.parse_args().write)
