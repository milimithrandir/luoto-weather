"""Produce all three-hour estimates without opening any verifying readings."""

import argparse
import gzip
import json

import numpy as np
import pandas as pd
from scipy.special import expit
from weather_inputs import DAYS
from window_model import (
    EVENTS,
    INPUT,
    METHODS,
    OUT,
    PRODUCTS,
    check,
    features,
    reduce_window,
)


def grid():
    issues = np.repeat(pd.DatetimeIndex(DAYS), 40)
    dates = pd.DatetimeIndex(issues)
    slots = np.tile(np.arange(1, 121, 3), len(DAYS))
    return dates, slots, dates + pd.to_timedelta(slots, unit="h")


def aggregate_inputs(path):
    frame = pd.read_csv(path)
    assert len(frame) == len(DAYS) * 120
    days, _, times = grid()
    stamps = pd.to_datetime(frame["valid"], utc=True).dt.tz_localize(None)
    assert np.array_equal(
        stamps.values.reshape(-1, 3),
        times.values[:, None] + np.arange(3)[None, :] * np.timedelta64(1, "h"),
    )
    assert np.array_equal(
        frame["hour"].to_numpy(), np.tile(np.arange(1, 121), len(DAYS))
    )
    assert np.array_equal(
        frame["day"].to_numpy(), np.repeat(days.strftime("%Y-%m-%d"), 3)
    )
    assert np.array_equal(
        pd.to_datetime(frame["cutoff"], utc=True).dt.tz_localize(None).values,
        np.repeat(days.values + np.timedelta64(55, "m"), 3),
    )
    assert np.array_equal(
        pd.to_datetime(frame["run"], utc=True).dt.tz_localize(None).values,
        np.repeat(days.values - np.timedelta64(12, "h"), 3),
    )
    data = {}
    for field in ("rain", "wind"):
        raw = frame[[k + "_" + field for k in PRODUCTS]].to_numpy(dtype=float)
        assert np.all(
            np.isnan(raw) | ((raw >= 0) & (raw <= (300 if field == "rain" else 100)))
        )
        # This ledger has already shifted the hourly accumulation to its start.
        data[field] = reduce_window(
            raw.reshape(-1, 3, len(PRODUCTS)).transpose(0, 2, 1), field
        )
    return data


def blend(probs, slots):
    # Centre of window is +90 min. Issue time is 00:55, not midnight.
    x = np.clip((slots + (90 - 55) / 60) / 24, 1, 5) - 1
    lo = np.floor(x).astype(int)
    hi = np.ceil(x).astype(int)
    s = np.arange(len(lo))
    a = probs[s, lo]
    return a + (x - lo) * (probs[s, hi] - a)


def predict(model, data):
    days, slots, times = grid()
    assert model["end"] == "2026-03-25T23:00:00Z"
    assert model["products"] == list(PRODUCTS) and len(model["anchors"]) == 5
    output = {}
    for event, (field, _) in EVENTS.items():
        anchors = []
        for layer in model["anchors"]:
            params = layer[event]
            names = params["names"]
            values = data[field][:, [PRODUCTS.index(k) for k in names]]
            x, ok, plain = features(event, values, names, times)
            forecasts = np.column_stack(
                [
                    expit(x @ params["model"]),
                    x[:, 2],
                    expit(x[:, :2] @ params["basic"]),
                    np.full(len(times), params["frequency"]),
                    plain,
                ]
            )
            forecasts[~ok] = np.nan
            anchors.append(forecasts)
        cube = np.stack(anchors, axis=1)
        for k, name in enumerate(METHODS):
            output[event + "_" + name] = blend(cube[:, :, k], slots)

    # Count and fix crossings for both logistic forecasts and check raw votes.
    changes = {}
    for name in METHODS:
        wet, one = output["wet_" + name], output["one_" + name]
        assert np.array_equal(np.isnan(wet), np.isnan(one))
        cross = one > wet
        changes[name] = int(cross.sum())
        assert not cross.any() or name in ("model", "basic")
        one[cross] = wet[cross]
    for event in EVENTS:
        base = output[event + "_model"]
        for name in METHODS:
            v = output[event + "_" + name]
            assert np.all(np.isnan(v) | ((v >= 0) & (v <= 1)))
            assert np.array_equal(np.isnan(base), np.isnan(v))
    result = pd.DataFrame(
        {
            "date": days.strftime("%Y-%m-%d"),
            "hour": slots,
            "valid": times.strftime("%Y-%m-%dT%H:%M:%SZ"),
            **output,
        }
    )
    return result, changes


def run(write):
    check()
    data = aggregate_inputs(INPUT / "forecasts.csv.gz")
    model = json.loads((OUT / "coefficients.json").read_text())
    result, changes = predict(model, data)
    forecast = OUT / "probabilities.csv.gz"
    text = result.to_csv(index=False, lineterminator="\n").encode()
    log = OUT / "crossings.json"
    if write:
        if not forecast.exists():
            with forecast.open("xb") as f:
                f.write(gzip.compress(text, mtime=0))
        if not log.exists():
            log.write_text(json.dumps(changes, indent=2) + "\n")
    recorded = pd.read_csv(forecast)
    pd.testing.assert_frame_equal(
        result, recorded, check_exact=False, atol=2e-14, rtol=0
    )
    assert changes == json.loads(log.read_text())
    print(
        len(result),
        "windows, counts:",
        {event: int(result[event + "_model"].count()) for event in EVENTS},
    )
    print("Crossings by method", changes)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    run(parser.parse_args().write)
