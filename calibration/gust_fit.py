"""Fixed gust calibration. This module only consumes pre-cutoff gust labels."""

import argparse
import json

import numpy as np
from archive import NAMES, data_for
from fit import solve
from gust_inputs import ANCHORS, END, OUT, START, TRAIN, guard, verify_train
from threadpoolctl import threadpool_limits
from weather_fit import training
from window_model import FAMILIES, PRODUCTS, average, calendar, eligible, logistic

FILE = OUT / "coefficients.json"
MINIMUM = 2000
QUANTITY = ("temp", "wind", "dir", "rh")
# The app gives one vote to the entire provider. This groups both ECMWF
# systems and their means even if an extra product becomes available.
GROUPS = (FAMILIES[0] + ("ifsmean", "aifsmean"),) + FAMILIES[1:]
COLUMNS = [[NAMES.index(key) for key in group] for group in GROUPS]

assert list(PRODUCTS) == NAMES[:13]
assert sorted(k for group in GROUPS for k in group) == sorted(NAMES)


def providers(data):
    assert data.shape[1] == len(NAMES)
    return np.column_stack([average(data[:, cols]) for cols in COLUMNS])


def select(lead, gust):
    assert gust.shape[1] == len(PRODUCTS)
    counts = np.isfinite(gust).sum(axis=0)
    names = [
        k
        for k, count in zip(PRODUCTS, counts, strict=True)
        if eligible(lead, k) and count * 5 >= len(gust)
    ]
    return {"names": names, "counts": counts.tolist(), "scheduled": len(gust)}


def usable(gust, names):
    assert len(set(names)) == len(names)
    assert set(names) <= set(PRODUCTS)
    grid = np.full((len(gust), len(NAMES)), np.nan)
    for k in names:
        j = NAMES.index(k)
        grid[:, j] = gust[:, j]
    return grid


def mask(lead, data):
    return {
        k: np.where([eligible(lead, m) for m in NAMES], data[k], np.nan)
        for k in QUANTITY
    }


def point_inputs(gust, data, times):
    """The wind variables in archive.features, with a gust centre and spread."""
    assert gust.shape == (len(times), len(NAMES))
    values = providers(gust)
    good = np.isfinite(values).sum(axis=1) >= 3
    for field in QUANTITY:
        assert data[field].shape == gust.shape
        good &= np.isfinite(data[field]).any(axis=1)
    ids = np.flatnonzero(good)
    if not len(ids):
        return good, np.empty(0), np.empty((0, len(NAMES) + 32))
    w = values[ids]
    center = np.nanmedian(w, axis=1)
    low, high = np.nanquantile(w, [0.1, 0.9], axis=1)
    diff = np.nan_to_num(gust[ids] - center[:, None], nan=0.0)
    temp, wind, rh = [
        np.nanmedian(providers(data[k][ids]), axis=1) for k in ("temp", "wind", "rh")
    ]
    rad = np.deg2rad(data["dir"][ids])
    c, s = [np.nanmean(providers(fn(rad)), axis=1) for fn in (np.cos, np.sin)]
    a, b, u, v = calendar(times[ids]).T
    # calendar returns annual sin/cos then daily sin/cos.
    hour = times[ids].hour.to_numpy() * np.pi / 12
    year = (times[ids].day_of_year.to_numpy() - 1) * 2 * np.pi / 365.25
    f = (wind - 4) / 3
    g = (rh - 78) / 20
    h = (temp - 6 + 10 * b + 5 * a) / 8
    cols = [
        np.ones(len(center)),
        u,
        v,
        a,
        b,
        u * a,
        u * b,
        v * a,
        v * b,
        np.cos(2 * hour),
        np.sin(2 * year),
        c,
        s,
        c * a,
        c * b,
        s * a,
        s * b,
        c * f,
        s * f,
        c * c,
        c * s,
        f,
        g,
        h,
        f * v,
        g * v,
        f * h,
        c * h,
        g * b,
        g * a,
        (high - low) / 3,
        (center - 8) / 4,
    ]
    x = np.column_stack([np.clip(diff, -7, 7), np.clip(np.column_stack(cols), -3, 3)])
    assert x.shape == (len(ids), 47) and np.isfinite(x).all()
    return good, center, x


def triples(values):
    return np.lib.stride_tricks.sliding_window_view(values, 3, axis=0).max(axis=-1)


def chance_inputs(peaks, times):
    assert peaks.shape == (len(times), len(NAMES))
    flag = np.where(np.isfinite(peaks), (peaks >= 10).astype(float), np.nan)
    gust = providers(np.minimum(peaks, 30))
    vote = average(providers(flag))
    good = np.isfinite(gust).sum(axis=1) >= 3
    x = np.column_stack(
        [np.ones(len(times)), (average(gust) - 10) / 5, vote, calendar(times)]
    )
    assert np.isfinite(x[good]).all()
    return good, x


def point_fit(lead, gust, y, covariates, clock):
    model = select(lead, gust)
    slots = usable(gust, model["names"])
    screened = mask(lead, covariates)
    # List absent weather inputs so the offline check can distinguish them
    # from a missing gust channel or an incomplete observation hour.
    model["gaps"] = {
        k: np.flatnonzero(~np.isfinite(v).any(axis=1)).tolist()
        for k, v in screened.items()
    }
    ok, center, x = point_inputs(slots, screened, clock)
    paired = np.isfinite(y[ok])
    n = int(paired.sum())
    params = (300, 0.85) if lead <= 3 else (1200, 1.1)
    model.update(
        n=n,
        inputs=int(ok.sum()),
        penalty=params[0],
        scale=params[1],
        weights=None,
        constant=None,
    )
    if n >= MINIMUM:
        target = (y[ok] - center)[paired]
        w = solve(x[paired], target, *params)
        assert np.isfinite(w).all() and len(w) == 47
        model["weights"] = w.round(9).tolist()
        model["constant"] = float(np.median(target))
    return model


def window_fit(lead, gust, y, clock):
    peaks = triples(gust)
    truth = triples(y)
    model = select(lead, peaks)
    slots = usable(peaks, model["names"])
    ok, x = chance_inputs(slots, clock[:-2])
    paired = ok & np.isfinite(truth)
    labels = (truth[paired] >= 10).astype(float)
    n = len(labels)
    model.update(
        n=n,
        inputs=int(ok.sum()),
        events=int(labels.sum()),
        frequency=float(labels.mean()) if n else None,
        weights=None,
        basic=None,
    )
    if n >= MINIMUM and 0 < labels.sum() < n:
        model["weights"] = logistic(x[paired], labels)
        model["basic"] = logistic(x[paired, :2], labels)
    return model


def fit():
    weather, _ = training()
    gust, station = verify_train()
    clock = weather.index[:-1]
    assert len(clock) == TRAIN
    assert clock[0] == START.replace(tzinfo=None)
    assert weather.index[-1] == END.replace(tzinfo=None)
    y = station.max(axis=1)
    layers = []
    for i, lead in enumerate(ANCHORS):
        point = point_fit(lead, gust[i], y, data_for(weather.iloc[:-1], lead), clock)
        window = window_fit(lead, gust[i], y, clock)
        layers.append({"hours": lead * 24, "point": point, "window": window})
    return {
        "start": START.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "last_end": END.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "station": 100971,
        "products": NAMES,
        "groups": [list(group) for group in GROUPS],
        "anchors": layers,
    }


def check(model, write):
    if write and not FILE.exists():
        with FILE.open("x") as f:
            json.dump(model, f, allow_nan=False, indent=2)
            f.write("\n")
    actual = json.loads(FILE.read_bytes())
    for i, row in enumerate(model["anchors"]):
        for kind in ("point", "window"):
            one, other = row[kind], actual["anchors"][i][kind]
            print(row["hours"], kind, one["n"], one["names"], one.get("events", ""))
            for key in ("weights", "basic"):
                if one.get(key) is not None:
                    np.testing.assert_allclose(
                        one.pop(key), other.pop(key), rtol=0, atol=2e-8
                    )
    assert actual == model


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--write", action="store_true")
    args = p.parse_args()
    guard()
    with threadpool_limits(limits=1):
        check(fit(), args.write)
