"""Replay all 266 Helsinki gust forecasts without test observations."""

import argparse
import json

import numpy as np
import pandas as pd
from archive import LIVE, NAMES
from gust_fit import FILE, chance_inputs, mask, point_inputs, providers, usable
from gust_inputs import DAYS, GUST, OUT, WX, guard, read, verify_cycles
from scipy.special import expit
from threadpoolctl import threadpool_limits
from weather_stats import store

POINTS = ("model", "basic")
METHODS = ("model", "basic", "vote", "frequency")
VARIABLES = {
    "temp": ("temperature_2m", -80, 55),
    "rh": ("relative_humidity_2m", 0, 100),
    "dir": ("wind_direction_10m", 0, 360),
    "wind": ("wind_speed_10m", 0, 100),
}


def values(h, product, field, lo, hi, offset):
    series = h.get(field + "_" + product)
    if series is None:
        return np.full(120, np.nan)
    block = np.array(series[13 + offset : 133 + offset], dtype=float)
    assert len(block) == 120
    return np.where((block >= lo) & (block <= hi), block, np.nan)


def raw_grid():
    weather = read(WX / "cycles.json.gz")
    cycles = read(OUT / "cycles.json.gz")["cycles"]
    shape = (len(DAYS) * 120, len(NAMES))
    out = {k: np.full(shape, np.nan) for k in ["gust", *VARIABLES]}
    for i, (day, first, second) in enumerate(zip(DAYS, weather, cycles, strict=True)):
        assert first["day"] == second["day"] == str(day)
        base = first["original"] or first["additional"]
        h = base["body"]["hourly"]
        g = second["body"]["hourly"]
        assert h["time"] == g["time"][: len(h["time"])]
        for j, k in enumerate(NAMES):
            if k not in base["keys"]:
                continue
            product = LIVE[k]
            data = {
                var: values(h, product, *definition, 0)
                for var, definition in VARIABLES.items()
            }
            data["gust"] = values(g, product, GUST, 0, 120, 1)
            for key, series in data.items():
                out[key][i * 120 : (i + 1) * 120, j] = np.where(
                    np.isfinite(data["temp"]), series, np.nan
                )
    return out


def clock():
    frame = pd.read_csv(WX / "forecasts.csv.gz", float_precision="round_trip")
    slots = np.tile(np.arange(1, 121), len(DAYS))
    dates = pd.DatetimeIndex(DAYS).repeat(120)
    times = dates + pd.to_timedelta(slots, unit="h")
    assert np.array_equal(frame["day"], dates.strftime("%Y-%m-%d"))
    assert np.array_equal(frame["hour"], slots)
    assert np.array_equal(frame["valid"], times.strftime("%Y-%m-%dT%H:%M:%SZ"))
    return times, slots, frame["luoto_wind"].to_numpy(dtype=float)


def ids(times, slots):
    return {
        "date": (times - pd.to_timedelta(slots, unit="h")).strftime("%Y-%m-%d"),
        "hour": slots,
        "valid": times.strftime("%Y-%m-%dT%H:%M:%SZ"),
    }


def positioned(cube, hours, width):
    assert width in (1, 3) and cube.shape[:2] == (len(hours), 5)
    point = np.clip((hours + (30 * width - 55) / 60) / 24, 1, 5) - 1
    lo = np.floor(point).astype(int)
    hi = np.ceil(point).astype(int)
    i = np.arange(len(hours))
    left = cube[i, lo]
    return left + (point - lo)[:, None] * (cube[i, hi] - left)


def original(gust, speed, slots):
    # Reproduce weighted([[mid, weight]]) at full precision. Product
    # averages are computed within providers before taking the median.
    groups = providers(gust)
    raw = np.full(len(slots), np.nan)
    ok = np.isfinite(groups).any(axis=1)
    raw[ok] = np.nanmedian(groups[ok], axis=1)
    weight = np.where(slots <= 12, 0.3, np.where(slots <= 54, 0.39, 0.57))
    return np.maximum(raw * weight / weight, np.nan_to_num(speed, nan=0.0))


def points(model, data, times, slots, speed):
    gust = data["gust"]
    status = np.full(len(times), "adjusted", dtype="U16")
    base = original(gust, speed, slots)
    layers = []
    for lead, row in enumerate(model["anchors"], 1):
        fit = row["point"]
        block = np.full((len(times), len(POINTS)), np.nan)
        if fit["weights"] is not None:
            v = usable(gust, fit["names"])
            ok, center, x = point_inputs(v, mask(lead, data), times)
            block[ok, 0] = center + np.clip(x @ fit["weights"], -5, 5)
            block[ok, 1] = center + fit["constant"]
        layers.append(block)
    estimate = positioned(np.stack(layers, axis=1), slots, 1)
    estimate = np.maximum(estimate, np.nan_to_num(speed[:, None], nan=0.0))
    missing = ~np.isfinite(estimate).all(axis=1)
    status[missing] = "fallback"
    assert np.array_equal(missing, ~np.isfinite(estimate).any(axis=1))
    estimate[missing] = base[missing, None]
    status[~np.isfinite(base)] = "no_forecast"
    assert np.array_equal(np.isfinite(base), np.isfinite(estimate).all(axis=1))
    frame = pd.DataFrame(
        ids(times, slots)
        | {
            "status": status,
            "original": base,
            "model": estimate[:, 0],
            "basic": estimate[:, 1],
            "wind": speed,
            "mean": np.divide(
                np.nansum(gust, axis=1),
                np.isfinite(gust).sum(axis=1),
                where=np.isfinite(base),
                out=np.full(len(times), np.nan),
            ),
        }
        | {k: gust[:, j] for j, k in enumerate(NAMES)}
    )
    return frame


def windows(model, gust, times, slots):
    peaks = gust.reshape(-1, 3, len(NAMES)).max(axis=1)
    times = times[::3]
    slots = slots[::3]
    layers = []
    for row in model["anchors"]:
        fit = row["window"]
        block = np.full((len(times), len(METHODS)), np.nan)
        if fit["weights"] is not None:
            v = usable(peaks, fit["names"])
            ok, x = chance_inputs(v, times)
            block[ok, 0] = expit(x[ok] @ fit["weights"])
            block[ok, 1] = expit(x[ok, :2] @ fit["basic"])
            block[ok, 2] = x[ok, 2]
            block[ok, 3] = fit["frequency"]
        layers.append(block)
    forecasts = positioned(np.stack(layers, axis=1), slots, 3)
    assert np.all(np.isnan(forecasts) | ((forecasts >= 0) & (forecasts <= 1)))
    assert np.array_equal(
        np.isnan(forecasts).all(axis=1), np.isnan(forecasts).any(axis=1)
    )
    return pd.DataFrame(
        ids(times, slots) | {k: forecasts[:, j] for j, k in enumerate(METHODS)}
    )


def main(write=False):
    guard()
    verify_cycles()
    model = json.loads(FILE.read_bytes())
    assert model["last_end"] == "2026-03-25T23:00:00Z"
    assert model["products"] == NAMES
    data = raw_grid()
    ts, slots, speed = clock()
    direct = points(model, data, ts, slots, speed)
    probabilities = windows(model, data["gust"], ts, slots)
    store(OUT / "forecasts.csv.gz", direct, write)
    store(OUT / "probabilities.csv.gz", probabilities, write)
    print(len(direct), "hours", direct.status.value_counts().to_dict())
    print(len(probabilities), "periods", probabilities.model.count(), "estimated")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--write", action="store_true")
    with threadpool_limits(limits=1):
        main(p.parse_args().write)
