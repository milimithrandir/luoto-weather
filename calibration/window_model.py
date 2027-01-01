"""Fixed three-hour probabilities, using only pre-April fitting targets."""

import argparse
import json
from hashlib import sha256

import numpy as np
from archive import NAMES, data_for
from download import MODELS
from sklearn.linear_model import LogisticRegression
from threadpoolctl import threadpool_limits
from weather_fit import training
from weather_inputs import OUT as INPUT
from weather_inputs import ROOT, guard

OUT = INPUT.parent / "windows"
FIXED = "757dbde83a56fe8a39c5f3aa65fe555d227b9e362e142efc78884b2d69ac2d3f"
PRODUCTS = tuple(MODELS)
FAMILIES = (
    ("ifs", "aifs"),
    ("icon", "aicon"),
    ("gfs", "aigfs"),
    ("ukmo",),
    ("gem",),
    ("jma",),
    ("arpege",),
    ("nordic",),
    ("dmi",),
    ("knmi",),
)
EVENTS = {"wet": ("rain", 0.1), "one": ("rain", 1.0), "breeze": ("wind", 6.0)}
METHODS = ("model", "vote", "basic", "frequency", "products")
assert sorted(x for family in FAMILIES for x in family) == sorted(PRODUCTS)
assert NAMES[:13] == list(PRODUCTS)


def check():
    guard()
    manifest = (OUT / "fixed.sha256").read_bytes()
    assert sha256(manifest).hexdigest() == FIXED
    for line in manifest.decode().splitlines():
        key, file = line.split("  ")
        assert sha256((ROOT / file).read_bytes()).hexdigest() == key, file


def eligible(lead, k):
    return not (
        (lead >= 2 and k in ("knmi", "dmi", "nordic")) or (lead >= 4 and k == "arpege")
    )


def reduce_window(values, field):
    assert field in ("rain", "wind") and values.shape[-1] == 3
    # Ordinary sum and max intentionally propagate a missing hour.
    return values.sum(axis=-1) if field == "rain" else values.max(axis=-1)


def sliding(values, field):
    # Previous Runs and the gauge supply ending totals. The wind samples
    # start one hour earlier. A complete window ends by the training cutoff.
    i = int(field == "rain")
    windows = np.lib.stride_tricks.sliding_window_view(values[i:], 3, axis=0)
    return reduce_window(windows[: len(values) - 3], field)


def classify(values, event):
    field, threshold = EVENTS[event]
    hits = values >= threshold - (1e-8 if field == "rain" else 0)
    return np.where(np.isfinite(values), hits.astype(float), np.nan)


def average(values):
    count = np.isfinite(values).sum(axis=1)
    return np.where(count > 0, np.nansum(values, axis=1) / np.maximum(1, count), np.nan)


def calendar(times):
    cycle = 2 * np.pi * (times.day_of_year.to_numpy() - 1) / 365.25
    clock = 2 * np.pi * times.hour.to_numpy() / 24
    return np.column_stack([np.sin(cycle), np.cos(cycle), np.sin(clock), np.cos(clock)])


def feature_matrix(event, means, vote, times):
    field, _ = EVENTS[event]
    amount = np.log1p(5 * means) if field == "rain" else (means - 5) / 3
    return np.column_stack([np.ones(len(times)), amount, vote, calendar(times)])


def features(event, data, names, times):
    assert data.shape == (len(times), len(names))
    assert len(set(names)) == len(names) and set(names) <= set(PRODUCTS)
    votes = classify(data, event)
    amounts, shares = [], []
    for family in FAMILIES:
        columns = [names.index(k) for k in family if k in names]
        if columns:
            shares.append(average(votes[:, columns]))
            amounts.append(average(np.minimum(data[:, columns], 30)))
    parts = np.column_stack(shares)
    vote = average(parts)
    center = average(np.column_stack(amounts))
    x = feature_matrix(event, center, vote, times)
    valid = (np.isfinite(data).sum(axis=1) >= 4) & (np.isfinite(parts).sum(axis=1) >= 3)
    assert np.isfinite(x[valid]).all()
    return x, valid, average(votes)


def logistic(x, labels):
    assert len(x) == len(labels) and set(labels) == {0.0, 1.0}
    learner = LogisticRegression(alpha=4, fit_intercept=False, max_iter=500).fit(
        x, labels
    )
    assert learner.n_iter_.max() < 500
    return learner.coef_[0].round(9).tolist()


def fit():
    weather, truth = training()
    starts = weather.index[:-3]
    assert len(starts) == 19557
    details = []
    for lead in range(1, 6):
        d = data_for(weather, lead)
        models = {}
        for event, (field, _) in EVENTS.items():
            samples = sliding(d[field][:, :13], field)
            counts = np.isfinite(samples).sum(axis=0)
            columns = [
                j
                for j, k in enumerate(PRODUCTS)
                if eligible(lead, k) and counts[j] >= 0.2 * len(starts)
            ]
            names = [PRODUCTS[j] for j in columns]
            x, ok, _ = features(event, samples[:, columns], names, starts)
            actual = classify(sliding(truth[field], field), event)
            valid = ok & np.isfinite(actual)
            labels = actual[valid]
            models[event] = {
                "names": names,
                "available": counts.tolist(),
                "n": len(labels),
                "cases": int(labels.sum()),
                "frequency": float(labels.mean()),
                "model": logistic(x[valid], labels),
                "basic": logistic(x[valid, :2], labels),
            }
        assert models["wet"]["names"] == models["one"]["names"]
        details.append(models)
    return {
        "start": "2024-01-01T00:00:00Z",
        "end": "2026-03-25T23:00:00Z",
        "starts": len(starts),
        "products": list(PRODUCTS),
        "families": list(map(list, FAMILIES)),
        "anchors": details,
    }


def train(write):
    check()
    result = fit()
    file = OUT / "coefficients.json"
    if write and not file.exists():
        with file.open("x") as f:
            json.dump(result, f, indent=2, allow_nan=False)
            f.write("\n")
    expected = json.loads(file.read_text())
    for i, models in enumerate(result["anchors"]):
        print(
            i + 1,
            [
                (event, v["n"], v["cases"], len(v["names"]))
                for event, v in models.items()
            ],
        )
        for name, value in models.items():
            for kind in ("model", "basic"):
                old = expected["anchors"][i][name].pop(kind)
                np.testing.assert_allclose(value.pop(kind), old, rtol=0, atol=2e-8)
    assert result == expected


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--write", action="store_true")
    with threadpool_limits(limits=1):
        train(p.parse_args().write)
