"""The fixed hourly precipitation model and the simpler calibrated control.
Read only material from 1 January 2025 through 25 March 2026.
"""

import argparse
import csv
import json
import warnings
from io import StringIO

import numpy as np
from risk_forecasts import MODELS, train_check
from risk_inputs import (
    END,
    HELSINKI,
    OUT,
    PLACES,
    SCHEDULE,
    START,
    TRAIN_HOURS,
    gauge_data,
    midnight,
    saved,
)
from sklearn.exceptions import ConvergenceWarning
from sklearn.linear_model import LogisticRegression
from threadpoolctl import threadpool_limits

NAMES = list(MODELS)
FAMILIES = [[0, 1], [2, 12], [3, 11], *[[i] for i in range(4, 11)]]
assert sorted(i for family in FAMILIES for i in family) == list(range(13))
LEVELS = (0.1, 1.0)
VOTES = (0.1, 0.5, 1.0, 2.0)
HOURS = np.arange(TRAIN_HOURS) * 3600 + int(midnight(START).timestamp())


def screen(a, day):
    complete = np.isfinite(a).sum(axis=0)
    allowed = complete >= len(a) * 0.2
    for i, k in enumerate(NAMES):
        if (day >= 2 and k in ("nordic", "knmi", "dmi")) or (
            day >= 4 and k == "arpege"
        ):
            allowed[i] = False
    return complete, allowed


def phases(seconds):
    stamps = seconds.astype("datetime64[s]")
    days = stamps.astype("datetime64[D]") - stamps.astype("datetime64[Y]").astype(
        "datetime64[D]"
    )
    return days.astype(int) * (2 * np.pi / 365.25), (seconds % 86400) // 3600 * (
        2 * np.pi / 24
    )


def predictors(data, seconds, site_index, count):
    """Missing products never vote. All readers use the end of each accumulation."""
    present = np.isfinite(data)
    valid = present.sum(axis=1) >= 4
    year, day = phases(seconds)

    def grouped(a):
        return np.column_stack(
            [np.nanmean(a[:, family], axis=1) for family in FAMILIES]
        )

    def transform(a):
        return np.log1p(5 * np.minimum(15, a))

    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)
        family = grouped(data)
        valid &= np.isfinite(family).sum(axis=1) >= 3
        votes = {
            k: np.nanmean(grouped(np.where(present, (data >= k) * 1.0, np.nan)), axis=1)
            for k in VOTES
        }
        vote = {
            k: np.nanmean(np.where(present, (data >= k) * 1.0, np.nan), axis=1)
            for k in LEVELS
        }
        average = transform(np.nanmean(family, axis=1))
        median = transform(np.nanmedian(family, axis=1))
        maximum = transform(np.nanmax(family, axis=1))
    flags = np.zeros((len(data), count))
    flags[:, site_index] = 1
    control = np.column_stack(
        [np.ones(len(data)), flags, np.sin(year), np.cos(year), average]
    )
    simple = {k: np.column_stack([control, votes[k]]) for k in LEVELS}
    full = np.column_stack(
        [
            control,
            median,
            maximum,
            *votes.values(),
            np.sin(day),
            np.cos(day),
            present.astype(float),
            transform(np.where(present, data, 0.0)),
        ]
    )
    assert np.isfinite(full[valid]).all()
    return valid, simple, full, votes, vote


def fit(x, y):
    with warnings.catch_warnings(), threadpool_limits(limits=1):
        warnings.simplefilter("error", ConvergenceWarning)
        result = LogisticRegression(alpha=4, fit_intercept=False, max_iter=500).fit(
            x, y
        )
    assert np.array_equal(result.classes_, [0, 1]) and result.n_iter_[0] < 500
    return result.coef_[0].tolist()


def matrices(site, archive):
    blocks = []
    for lo, hi in SCHEDULE:
        item = archive[f"{site}/{lo:%Y-%m}"]
        h = train_check(item, site, lo, hi)
        n = len(h["time"])
        block = np.full((n, 5, len(NAMES)), np.nan)
        for day in range(1, 6):
            for i, k in enumerate(NAMES):
                v = h.get(f"precipitation_previous_day{day}_" + MODELS[k])
                if v is not None:
                    block[:, day - 1, i] = np.asarray(v, dtype=float)
        blocks.append(block)
    result = np.concatenate(blocks)
    result[(result < 0) | (result > 300)] = np.nan
    assert result.shape == (TRAIN_HOURS, 5, 13)
    return result


def calculate():
    raw = gauge_data()
    n = {site: sum(v is not None for v in rows) for site, rows in raw.items()}
    keys = [key for key, v in n.items() if v >= 0.75 * TRAIN_HOURS]
    assert HELSINKI in keys and len(keys) > 1
    archive = saved(OUT / "training.json.gz")
    assert set(archive) == {f"{k}/{lo:%Y-%m}" for k in keys for lo, _ in SCHEDULE}
    estimates = {k: matrices(k, archive) for k in keys}
    truth = {k: np.array(raw[k], dtype=float) for k in keys}
    log = StringIO()
    table = csv.writer(log, lineterminator="\n")
    table.writerow(
        ["site", "id", "possible", "measured", "eligible", "day", "paired", *NAMES]
    )
    result = {
        "start": str(START),
        "end": str(END),
        "models": NAMES,
        "families": FAMILIES,
        "keys": keys,
        "sites": {},
        "leads": [],
    }
    for key in raw:
        if key not in keys:
            table.writerow(
                [key, PLACES[key]["id"], TRAIN_HOURS, n[key], 0, "", "", *[""] * 13]
            )
            continue
        observed = truth[key][np.isfinite(truth[key])]
        result["sites"][key] = {
            **PLACES[key],
            "measured": len(observed),
            "base": [float(np.mean(observed >= threshold)) for threshold in LEVELS],
            "masks": [],
        }
    for lead in range(1, 6):
        x = []
        simple = {k: [] for k in LEVELS}
        y = []
        for j, key in enumerate(keys):
            a = estimates[key][:, lead - 1, :].copy()
            counts, allowed = screen(a, lead)
            result["sites"][key]["masks"].append(allowed.tolist())
            a[:, ~allowed] = np.nan
            ok, reference, inputs, *_ = predictors(a, HOURS, j, len(keys))
            ok &= np.isfinite(truth[key])
            x.append(inputs[ok])
            y.append(truth[key][ok])
            for k in LEVELS:
                simple[k].append(reference[k][ok])
            table.writerow(
                [
                    key,
                    PLACES[key]["id"],
                    TRAIN_HOURS,
                    n[key],
                    1,
                    lead,
                    int(ok.sum()),
                    *[
                        str(c) if active else "excluded " + str(c)
                        for c, active in zip(counts, allowed, strict=True)
                    ],
                ]
            )
        pooled = np.concatenate(y)
        spec = {
            "day": lead,
            "rows": len(pooled),
            "events": [],
            "simple": [],
            "full": [],
        }
        for threshold in LEVELS:
            labels = (pooled >= threshold).astype(int)
            assert labels.sum() > 0 and labels.sum() < len(labels)
            spec["events"].append(int(labels.sum()))
            spec["simple"].append(fit(np.concatenate(simple[threshold]), labels))
            spec["full"].append(fit(np.concatenate(x), labels))
        print(lead, len(pooled), spec["events"], flush=True)
        result["leads"].append(spec)
    return result, log.getvalue()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    spec, coverage = calculate()
    fit_file = OUT / "fit.json"
    table_file = OUT / "coverage.csv"
    if parser.parse_args().write:
        with fit_file.open("x") as out:
            json.dump(spec, out, indent=2, allow_nan=False)
            out.write("\n")
        with table_file.open("x") as out:
            out.write(coverage)
    assert coverage == table_file.read_text()
    actual = json.loads(fit_file.read_text())
    for a, b in zip(actual["leads"], spec["leads"], strict=True):
        for key in ["simple", "full"]:
            np.testing.assert_allclose(a.pop(key), b.pop(key), rtol=1e-8, atol=1e-8)
    assert actual == spec
    print(
        "Reproduced both regressions at five leads and two thresholds, using only training data."
    )


if __name__ == "__main__":
    main()
