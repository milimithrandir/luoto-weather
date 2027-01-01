"""Give one Nordic grid cell earlier Helsinki station history.

No verification targets are used. The model file records both lead groups,
each training mask count and all supplementary probability fits.
"""

import argparse
from functools import lru_cache

import numpy as np
import pandas as pd
from fit import export_trees, regressor, solve
from local_training import (
    AXES,
    DATES,
    LIMITS,
    OUT,
    TARGETS,
    forecast,
    gaps,
    layout,
    readings,
    reasons,
    weather_matrix,
)
from threadpoolctl import threadpool_limits
from weather_stats import store
from window_model import (
    EVENTS,
    classify,
    feature_matrix,
    logistic,
    reduce_window,
    sliding,
)

COEFFICIENTS = OUT / "coefficients.json"
MINIMUM = 2000
METHODS = {"sliding": 1, "aligned": 3}


def summary(status):
    keys, counts = np.unique(status, return_counts=True)
    return {
        "possible": len(status),
        "used": int((status == "used").sum()),
        "counts": dict(zip(keys.tolist(), counts.tolist(), strict=True)),
    }


def point_fit(data, obs, key, group):
    cells, states = layout(data, group, key)
    times = TARGETS[: LIMITS[key]]
    actual = obs[key].to_numpy()[: len(times)]
    assert cells.shape == (len(actual), 5)
    status = reasons(states, np.isfinite(cells[:, :4]).all(axis=1), actual)
    valid = status == "used"
    model = {**summary(status), "median": None, "weights": None, "trees": None}
    if model["used"] >= MINIMUM:
        center, x = weather_matrix(cells[valid], times[valid], key)
        target = actual[valid] - center
        model["median"] = float(np.median(target))
        model["weights"] = solve(x, target, 300, 0.85).round(9).tolist()
        if key == "temp":
            model["trees"] = export_trees(regressor().fit(x, target))
    return model, gaps(key, group, times, status)


@lru_cache(maxsize=4)
def window_addresses(group, step):
    """Native lead 1–22 or 25–46. Both start and end inside training."""
    assert group in (0, 1) and step in METHODS.values()
    starts = np.arange(0, 22, step) + group * 24
    period = np.repeat(np.arange(len(DATES)), len(starts))
    slots = np.tile(starts, len(DATES))
    stamp = (period - 2) * 24 + slots + 1
    allowed = (stamp >= 0) & (stamp + 3 < LIMITS["wind"])
    d, i, t = (v[allowed] for v in (period, slots, stamp))
    assert np.all(np.diff(t) > 0)
    assert (i // 24 == group).all() and ((i + 2) // 24 == group).all()
    assert TARGETS[t].equals(
        pd.DatetimeIndex(DATES)[d] + pd.to_timedelta(i + 1, unit="h")
    )
    return d, i, t


def event_x(event, values, times):
    return feature_matrix(event, np.minimum(values, 30), classify(values, event), times)


def window_fit(data, obs, mode, event, group):
    key, _ = EVENTS[event]
    d, i, t = window_addresses(group, METHODS[mode])
    times = TARGETS[t]
    parts = data.grid[d[:, None], i[:, None] + np.arange(3)[None, :], AXES.index(key)]
    values = reduce_window(parts, key)
    truth = sliding(obs[key].to_numpy()[: LIMITS["wind"]], key)
    outcome = classify(truth[t], event)
    status = reasons(data.statuses[d], np.isfinite(values), outcome)
    valid = status == "used"
    x = event_x(event, values[valid], times[valid])
    labels = outcome[valid]
    model = {
        **summary(status),
        "events": int(labels.sum()),
        "weights": logistic(x, labels) if len(np.unique(labels)) == 2 else None,
    }
    return model, gaps(mode + "_" + event, group, times, status)


def fit(data, obs):
    assert obs.index.equals(TARGETS)
    assert np.isnan(obs[["wind", "rain"]].to_numpy()[LIMITS["wind"] :]).all()
    groups = {}
    summaries = []
    with threadpool_limits(limits=1):
        for key in LIMITS:
            groups[key] = []
            for group in (0, 1):
                model, by_month = point_fit(data, obs, key, group)
                summaries.append(by_month)
                groups[key].append(model)
        for mode in METHODS:
            groups[mode] = {}
            for event in EVENTS:
                groups[mode][event] = []
                for group in (0, 1):
                    model, by_month = window_fit(data, obs, mode, event, group)
                    summaries.append(by_month)
                    groups[mode][event].append(model)
    return groups, pd.concat(summaries, ignore_index=True)


def run(write):
    data = forecast()
    results, months = fit(data, readings())
    store(COEFFICIENTS, results, write)
    store(OUT / "training-counts.csv", months, write)
    for k in LIMITS:
        for i, v in enumerate(results[k], 1):
            print(k, i, v["possible"], v["counts"], "median adjustment", v["median"])
    for mode in METHODS:
        for event, rows in results[mode].items():
            print(mode, event, [(v["events"], v["used"], v["possible"]) for v in rows])


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--write", action="store_true")
    run(p.parse_args().write)
