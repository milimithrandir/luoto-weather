"""Independent reconstruction of every archived probability before verification."""

import csv
import gzip
from datetime import timedelta

import numpy as np
from regional import DATES
from risk_fit import FAMILIES, LEVELS, NAMES, predictors
from risk_forecasts import MODELS, check_cycle
from risk_inputs import END, OUT, PLACES, START, midnight, saved
from scipy.special import expit

METHODS = ("full", "simple", "family", "all", "base")
SITES = ("turku", "oulu", "kuopio", "vaasa", "kilpisjarvi", "helsinki")
HOUR = timedelta(hours=1)
ZERO = midnight(DATES[0])
TIMES = np.arange(len(DATES) * 120).reshape(len(DATES), 120)
TOTAL = TIMES.size
assert TOTAL == 6480


def forecast_inputs(data, site):
    table = np.full((TOTAL, len(NAMES)), np.nan)
    for i, day in enumerate(DATES):
        entry = data[str(day)]
        fields = entry["body"][entry["sites"].index(site)]["hourly"]
        times = np.asarray(fields["time"])
        end = int(midnight(day).timestamp()) + 3600 * np.arange(2, 122)
        ix = np.searchsorted(times, end)
        np.testing.assert_array_equal(times[ix], end)
        for j, k in enumerate(NAMES):
            source = fields.get("precipitation_" + MODELS[k])
            if source is not None:
                table[TIMES[i], j] = np.array(source, dtype=float)[ix]
    table[(table < 0) | (table > 300)] = np.nan
    return table


def reconstruct(model, site, data):
    site_model = model["sites"][site]
    j = model["keys"].index(site)
    for k in ("lat", "lon", "id"):
        assert PLACES[site][k] == site_model[k]
    seconds = int(ZERO.timestamp()) + 3600 * np.arange(2, TOTAL + 2)
    values = forecast_inputs(data, site)
    count = np.isfinite(values).sum(axis=1)
    scores = np.full((5, TOTAL, len(METHODS), 2), np.nan)
    for anchor, lead in enumerate(model["leads"]):
        assert lead["day"] == anchor + 1
        table = values.copy()
        table[:, ~np.array(site_model["masks"][anchor], dtype=bool)] = np.nan
        ok, control, full, vote, all_vote = predictors(table, seconds, j, len(SITES))
        for index, k in enumerate(LEVELS):
            scores[anchor, ok, 0, index] = expit(full[ok] @ lead["full"][index])
            scores[anchor, ok, 1, index] = expit(control[k][ok] @ lead["simple"][index])
            scores[anchor, ok, 2, index] = vote[k][ok]
            scores[anchor, ok, 3, index] = all_vote[k][ok]
            scores[anchor, ok, 4, index] = site_model["base"][index]
    days = np.tile((np.arange(2, 122) * 60 - 55) / (24 * 60), len(DATES)).clip(1, 5) - 1
    time = np.arange(TOTAL)
    lower = days.astype(int)
    a = scores[lower, time]
    b = scores[np.ceil(days).astype(int), time]
    out = a + (b - a) * (days - lower)[:, None, None]
    capped = out[:, :, 1] > out[:, :, 0]
    assert not capped[:, 2:].any()
    out[:, :, 1] = np.minimum(out[:, :, 0], out[:, :, 1])
    return count, capped, out


def iso(t):
    return t.strftime("%Y-%m-%dT%H:%M:%SZ")


def predictions():
    import json

    fit = json.loads((OUT / "fit.json").read_text())
    assert (
        fit["keys"] == list(SITES)
        and fit["models"] == NAMES
        and fit["families"] == FAMILIES
    )
    assert fit["start"] == str(START) and fit["end"] == str(END)
    data = saved(OUT / "cycles.json.gz")
    assert list(data) == [str(t) for t in DATES]
    for day in DATES:
        check_cycle(data[str(day)], day, list(SITES))
    with gzip.open(OUT / "forecasts.csv.gz", "rt") as f:
        rows = list(csv.DictReader(f))
    assert len(rows) == len(SITES) * TOTAL
    for j, key in enumerate(SITES):
        count, capped, out = reconstruct(fit, key, data)
        actual = np.full(out.shape, np.nan)
        for i in range(TOTAL):
            block, hour = divmod(i, 120)
            row = rows[(block * len(SITES) + j) * 120 + hour]
            start = midnight(DATES[block]) + (hour + 1) * HOUR
            assert row["site"] == key and int(row["id"]) == PLACES[key]["id"]
            assert int(row["issue"]) == block and int(row["hour"]) == hour + 1
            assert row["cutoff"] == iso(midnight(DATES[block]) + timedelta(minutes=55))
            assert row["start"] == iso(start) and row["end"] == iso(start + HOUR)
            assert int(row["products"]) == count[i]
            valid = np.isfinite(out[i, 0, 0])
            for m, name in enumerate(METHODS):
                for p, level in enumerate(("01", "10")):
                    cell = row[name + "_" + level]
                    assert (cell != "") == valid
                    actual[i, m, p] = float(cell) if valid else np.nan
                if m < 2:
                    flag = row["capped_" + name]
                    assert flag == (str(int(capped[i, m])) if valid else "")
        np.testing.assert_allclose(actual, out, atol=2e-12, rtol=0.0, equal_nan=True)
        print(
            key,
            np.isfinite(actual[:, 0, 0]).sum(),
            "available, largest absolute probability difference",
            float(np.nanmax(np.abs(actual - out))),
            flush=True,
        )
    return rows


if __name__ == "__main__":
    predictions()
