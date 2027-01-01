"""Paired-only errors and chronological uncertainty for the Helsinki replays."""

import gzip
import json
from functools import lru_cache

import numpy as np
from weather_fit import draws
from weather_inputs import DAYS

LEVELS = {"wind": (4, 6, 8), "rain": (0.1, 1)}


def store(path, value, write):
    if isinstance(value, dict):
        body = (
            json.dumps(value, ensure_ascii=False, allow_nan=False, indent=2) + "\n"
        ).encode()
    else:
        body = value.to_csv(index=False, lineterminator="\n").encode()
    if write and not path.exists():
        with path.open("xb") as f:
            f.write(gzip.compress(body, mtime=0) if path.suffix == ".gz" else body)
    raw = path.read_bytes()
    if path.suffix == ".gz":
        raw = gzip.decompress(raw)
    assert raw == body, "Different values in " + str(path)


def index_cases(width):
    # Hour one of the next issue is 24 slots later. For precipitation the
    # actual observation is one reading later than the wind target.
    assert width in (48, 120)
    return 24 * np.arange(len(DAYS))[:, None] + np.arange(width)[None, :]


def observations(station, field, width=120):
    offset = int(field == "rain")
    assert station.shape == (6481, 2)
    return station[index_cases(width) + offset, offset]


def n(x):
    return int(np.count_nonzero(x))


def num(value):
    return round(float(value), 10) if np.isfinite(value) else None


def errors(values, truth):
    if len(truth) == 0:
        return dict.fromkeys(("mae", "bias", "rmse", "median", "worst"))
    e = values - truth
    a = np.abs(e)
    return {
        "mae": num(a.mean()),
        "bias": num(e.mean()),
        "rmse": num(np.sqrt(np.mean(e**2))),
        "median": num(np.median(a)),
        "worst": num(a.max()),
    }


def paired(estimate, reference, obs, filing=None):
    assert estimate.shape == reference.shape == obs.shape
    valid = np.isfinite(estimate) & np.isfinite(reference) & np.isfinite(obs)
    if filing is not None:
        assert filing.shape == valid.shape
        valid &= filing
    return valid


def table(estimate, reference, obs, mask=None):
    valid = paired(estimate, reference, obs, mask)
    a = estimate[valid]
    b = reference[valid]
    y = obs[valid]
    diff = abs(b - y) - abs(a - y)
    return {
        "possible": int(valid.size),
        "n": n(valid),
        "luoto": errors(a, y),
        "reference": errors(b, y),
        "gain": num(diff.mean()) if len(diff) else None,
        "wins": n(diff > 0),
        "ties": n(diff == 0),
        "losses": n(diff < 0),
    }


def events(called, happened):
    assert called.dtype == happened.dtype == np.dtype(bool)
    assert called.shape == happened.shape
    union = n(called | happened)
    hits = n(called & happened)
    return {
        "hits": hits,
        "misses": n(~called & happened),
        "false_alarms": n(called & ~happened),
        "below": n(~called & ~happened),
        "csi": num(hits / union) if union else None,
    }


@lru_cache(maxsize=1)
def samples():
    return draws()


def intervals(delta, tests):
    """Delta contains reference loss less candidate loss, or NaN for no pair."""
    assert delta.ndim == 2 and len(delta) == len(DAYS) and tests > 0
    alpha = 0.05 / (2 * tests)
    out = {}
    for length, choices in zip((7, 14), samples(), strict=True):
        groups = delta.reshape(len(DAYS) // length, -1)
        totals = np.nansum(groups, axis=1)[choices].sum(axis=1)
        count = np.isfinite(groups).sum(axis=1)[choices].sum(axis=1)
        # A draw with zero support makes the interval unavailable.
        out[str(length)] = (
            list(map(num, np.quantile(totals / count, [alpha, 1 - alpha])))
            if (count > 0).all()
            else None
        )
    return out


def verdict(n, possible, ci):
    if n * 10 < 9 * possible:
        return "insufficient"
    if all(ci.get(k) and ci[k][0] > 0 for k in ("7", "14")):
        return "lower_luoto"
    if all(ci.get(k) and ci[k][1] < 0 for k in ("7", "14")):
        return "lower_reference"
    return "inconclusive"


def paired_loss(delta, tests):
    ci = intervals(delta, tests)
    matched = n(np.isfinite(delta))
    return {
        "n": matched,
        "possible": int(delta.size),
        "gain": num(np.nanmean(delta)) if matched else None,
        "intervals": ci,
        "decision": verdict(matched, delta.size, ci),
    }


def grouped(values, field, width):
    assert values.ndim == 2 and values.shape[1] % width == 0 and field in LEVELS
    blocks = values.reshape(values.shape[0], -1, width)
    # NaN propagates to the whole window, including a missing calm/dry hour.
    return blocks.max(axis=2) if field == "wind" else blocks.sum(axis=2)


def dates(delta):
    # Sum in lead order on all platforms. Counting daily wins via a
    # pairwise reduction can flip the sign of a floating-point tie.
    per_day = np.nancumsum(delta, axis=1)[:, -1]
    per_day[np.abs(per_day) < 1e-12] = 0
    usable = np.isfinite(delta).any(axis=1)
    return {
        "wins": n(per_day > 0),
        "ties": n((per_day == 0) & usable),
        "losses": n(per_day < 0),
        "missing": n(~usable),
    }
