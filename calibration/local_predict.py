"""Apply the stationary 1–24 h and 25–48 h Helsinki reference models.

This step needs neither verification readings nor the Luoto forecasts.
It neither trains nor selects models. The same issue is used for every
hour of an accumulation. Predictions and fallbacks are published separately.
"""

import argparse
import json

import numpy as np
import pandas as pd
from local_fit import COEFFICIENTS, METHODS, MINIMUM, event_x
from local_training import (
    AXES,
    DAYS,
    EVALUATE,
    OUT,
    calendar,
    evaluation_days,
    forecast,
    weather_matrix,
)
from scipy.special import expit
from weather_stats import store
from window_model import EVENTS, reduce_window


def tree_sum(model, x):
    # The live predictor uses Float32 inputs for tree comparisons.
    v = x.astype(np.float32).astype(float)
    values = np.full(len(x), model["init"], dtype=float)
    for tree in model["forest"]:
        here = np.zeros(len(x), dtype=int)
        for index, node in enumerate(tree):
            mask = here == index
            if node[0] == -1:
                values[mask] += node[1]
            else:
                col, cut, left, right = node
                assert index < left < len(tree) and index < right < len(tree)
                here[mask] = np.where(v[mask, col] <= cut, left, right)
    return values


def adjust(cells, times, key, model):
    assert cells.shape == (len(times), 5)
    raw = cells[:, AXES.index(key)].copy()
    shifted = raw.copy()
    local = raw.copy()
    available = np.isfinite(cells[:, :4]).all(axis=1)
    enough = model["used"] >= MINIMUM
    assert enough == (model["weights"] is not None)
    if enough and available.any():
        center, x = weather_matrix(cells[available], times[available], key)
        change = (x @ np.asarray(model["weights"])).clip(-5, 5)
        if key == "temp":
            tree = tree_sum(model["trees"], x).clip(-5, 5)
            change = (change + tree) * 0.5
        else:
            assert key == "wind" and model["trees"] is None
        local[available] = center + change
        shifted[available] = center + model["median"]
    if key == "wind":
        local = np.maximum(local, 0)
        shifted = np.maximum(shifted, 0)
    why = np.select(
        [~np.isfinite(raw), ~available, np.full(len(raw), not enough)],
        ["no_forecast", "missing_predictor", "few_training_pairs"],
        default="adjusted",
    )
    assert np.array_equal(np.isfinite(local), np.isfinite(raw))
    return raw, shifted, local, why


def keys(dates):
    leads = np.tile(np.arange(1, 49), len(dates))
    frame = pd.DataFrame(
        {
            "date": np.repeat([str(d) for d in dates], 48),
            "hour": leads,
            "valid": calendar(dates).strftime("%Y-%m-%dT%H:%M:%SZ"),
        }
    )
    return frame


def continuous(data, models, key):
    dates = EVALUATE if key == "temp" else DAYS
    cells = data.grid[evaluation_days(key)].reshape(-1, 5)
    frame = keys(dates)
    times = calendar(dates)
    parts = []
    for group, model in enumerate(models[key]):
        selection = frame["hour"].between(1 + 24 * group, 24 + 24 * group).to_numpy()
        raw, shifted, local, why = adjust(
            cells[selection], times[selection], key, model
        )
        subset = frame[selection].copy()
        subset["raw"] = raw
        subset["constant"] = shifted
        subset["local"] = local
        subset["status"] = why
        parts.append(subset)
    output = pd.concat(parts).sort_index()
    assert output.index.equals(frame.index)
    return output


def chances(data, models):
    grid = data.grid[evaluation_days("wind")].reshape(-1, 3, 5)
    frame = keys(DAYS).iloc[::3].reset_index(drop=True)
    times = calendar(DAYS)[::3]
    assert len(frame) == len(grid) == len(DAYS) * 16
    for event, (key, _) in EVENTS.items():
        values = reduce_window(grid[:, :, AXES.index(key)], key)
        frame[event + "_value"] = values
        for mode in METHODS:
            probability = np.full(len(values), np.nan)
            for group, model in enumerate(models[mode][event]):
                mask = frame["hour"].between(
                    1 + 24 * group, 22 + 24 * group
                ).to_numpy() & np.isfinite(values)
                if model["weights"] is not None:
                    x = event_x(event, values[mask], times[mask])
                    probability[mask] = expit(x @ np.asarray(model["weights"]))
            frame[mode + "_" + event] = probability
    for mode in METHODS:
        wet, one = (frame[mode + "_" + k].to_numpy() for k in ("wet", "one"))
        frame[mode + "_crossing"] = (one > wet).astype(int)
        frame[mode + "_one"] = np.minimum(wet, one)
    return frame


def main(write=False):
    data = forecast()
    fit = json.loads(COEFFICIENTS.read_bytes())
    for key in ("temp", "wind"):
        series = continuous(data, fit, key)
        print(key, series["status"].value_counts().to_dict())
        store(OUT / (key + "-predictions.csv.gz"), series, write)
    windows = chances(data, fit)
    store(OUT / "window-predictions.csv.gz", windows, write)
    for mode in METHODS:
        print(mode, "crossing adjustments", windows[mode + "_crossing"].sum())


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--write", action="store_true")
    main(p.parse_args().write)
