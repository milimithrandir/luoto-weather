"""Score all prepublished probabilities on the same station windows."""

import argparse
from itertools import pairwise

import numpy as np
import pandas as pd
from weather_readings import frozen, read_station
from weather_stats import events, grouped, n, num, observations, paired_loss, store
from window_forecasts import grid
from window_model import EVENTS, METHODS, OUT, classify

BINS = (0, 0.05, 0.1, 0.2, 0.4, 0.6, 0.8, 1)
DECISIONS = (0.1, 0.25, 0.5)


def inputs():
    frozen()
    station = read_station()
    frame = pd.read_csv(OUT / "probabilities.csv.gz")
    dates, slots, times = grid()
    assert np.array_equal(frame["hour"], slots)
    assert np.array_equal(frame["date"], dates.strftime("%Y-%m-%d"))
    assert np.array_equal(frame["valid"], times.strftime("%Y-%m-%dT%H:%M:%SZ"))
    cases = {}
    for event, (field, _) in EVENTS.items():
        obs = grouped(observations(station, field), field, 3)
        labels = classify(obs, event)
        predictions = {
            name: frame[event + "_" + name].to_numpy(dtype=float).reshape(obs.shape)
            for name in METHODS
        }
        valid = np.isfinite(predictions["model"])
        for name, value in predictions.items():
            assert np.array_equal(np.isfinite(value), valid), name
            assert np.all((value[valid] >= 0) & (value[valid] <= 1))
        cases[event] = (labels, predictions)
        frame[event + "_status"] = np.where(
            ~valid,
            "missing_forecast",
            np.where(np.isnan(labels), "missing_reading", "matched"),
        ).ravel()
        frame[event + "_observed"] = obs.ravel()
        frame[event + "_event"] = labels.ravel()
    return frame, cases


def brier(p, y):
    if not len(y):
        return None
    return num(np.mean((p - y) ** 2))


def metric(p, y):
    return {
        "n": len(p),
        "probability": num(p.mean()) if len(p) else None,
        "events": n(y == 1),
        "rate": num(y.mean()) if len(y) else None,
        "brier": brier(p, y),
    }


def requirements(result, overall, per_day):
    value = overall["model"]["brier"]
    ok = value is not None
    supported = result["decision"] == "lower_luoto"
    gain2 = ok and value <= 0.98 * overall["vote"]["brier"]
    frequency = ok and value < overall["frequency"]["brier"]
    simple = ok and value <= overall["basic"]["brier"]
    no_big_loss = all(
        day["model"]["brier"] is not None
        and day["model"]["brier"] <= 1.05 * day["vote"]["brier"]
        for day in per_day
    )
    return {
        "coverage_intervals": supported,
        "two_percent": gain2,
        "beats_frequency": frequency,
        "matches_or_beats_basic": simple,
        "no_day_over_five_percent_worse": no_big_loss,
    }


def release(questions):
    return {
        "rain": questions["wet"]["pass"] and questions["one"]["pass"],
        "wind": questions["breeze"]["pass"],
    }


def assess(data):
    comparisons = []
    reliability = []
    contingency = []
    questions = {}
    for event, (obs, columns) in data.items():
        vote = columns["vote"]
        valid = np.isfinite(obs) & np.isfinite(vote)
        result = paired_loss((vote - obs) ** 2 - (columns["model"] - obs) ** 2, 3)
        result.update(
            {
                "missing_forecast": n(~np.isfinite(vote)),
                "missing_reading": n(~np.isfinite(obs) & np.isfinite(vote)),
            }
        )
        per_group = []
        for day in range(6):
            use = valid.copy()
            if day:
                use[:, : (day - 1) * 8] = False
                use[:, day * 8 :] = False
            target = obs[use]
            group = {}
            for name, est in columns.items():
                values = est[use]
                assert np.isfinite(values).all()
                descriptor = {"event": event, "day": day or "all", "method": name}
                scores = metric(values, target)
                comparisons.append(descriptor | scores)
                group[name] = scores
                for threshold in DECISIONS:
                    contingency.append(
                        descriptor
                        | {"cutoff": threshold}
                        | events(values >= threshold, target == 1)
                    )
                bins = np.digitize(values, BINS[1:-1], right=False)
                for i, (l, r) in enumerate(pairwise(BINS)):
                    mask = bins == i
                    reliability.append(
                        descriptor
                        | {"from": l, "to": r}
                        | metric(values[mask], target[mask])
                    )
            per_group.append(group)
        overall = per_group[0]
        rules = requirements(result, overall, per_group[1:])
        result.update(
            {"scores": overall, "requirements": rules, "pass": all(rules.values())}
        )
        questions[event] = result
    decision = release(questions)
    return {"tests": questions, "offer": decision}, {
        "scores": comparisons,
        "reliability": reliability,
        "detection": contingency,
    }


def run(write):
    frame, data = inputs()
    result, tables = assess(data)
    for k, v in result["tests"].items():
        print(k, v["n"], "matched,", v["decision"], v["intervals"], flush=True)
        print({m: s["brier"] for m, s in v["scores"].items()})
        print(
            "Failed conditions:",
            [rule for rule, value in v["requirements"].items() if not value],
        )
    print("Release:", result["offer"])
    store(OUT / "results.json", result, write)
    store(OUT / "pairs.csv.gz", frame, write)
    for name, rows in tables.items():
        store(OUT / (name + ".csv"), pd.DataFrame(rows), write)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--write", action="store_true")
    run(p.parse_args().write)
