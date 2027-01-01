"""Every product, all five lead days and the complete intersection in Helsinki."""

import argparse

import numpy as np
import pandas as pd
from weather_inputs import DAYS, OUT, PRODUCTS
from weather_readings import frozen, read_station
from weather_stats import (
    LEVELS,
    errors,
    events,
    n,
    num,
    observations,
    paired,
    store,
    table,
)

METHODS = ("luoto", "mean", *PRODUCTS)
FIELDS = ("wind", "rain")


def read_forecasts():
    frozen()
    frame = pd.read_csv(OUT / "forecasts.csv.gz")
    scheduled = pd.DatetimeIndex(np.repeat(pd.DatetimeIndex(DAYS), 120))
    hour = np.tile(np.arange(1, 121), len(DAYS))
    assert np.array_equal(frame["day"], scheduled.strftime("%Y-%m-%d"))
    assert np.array_equal(frame["hour"], hour)
    for k, target in (
        ("valid", scheduled + pd.to_timedelta(hour, unit="h")),
        ("run", scheduled - pd.Timedelta(hours=12)),
        ("cutoff", scheduled + pd.Timedelta(minutes=55)),
    ):
        assert np.array_equal(frame[k], target.strftime("%Y-%m-%dT%H:%M:%SZ"))
    forecasts = {}
    for field in FIELDS:
        values = {
            name: frame[name + "_" + field]
            .to_numpy(dtype=float)
            .reshape(len(DAYS), 120)
            for name in METHODS
        }
        grids = np.stack([values[k] for k in PRODUCTS])
        with np.errstate(divide="ignore", invalid="ignore"):
            avg = np.nansum(grids, axis=0) / np.isfinite(grids).sum(axis=0)
        np.testing.assert_allclose(avg, values["mean"], atol=1e-10, rtol=0)
        assert np.all(
            np.isnan(grids)
            | ((grids >= 0) & (grids <= (300 if field == "rain" else 100)))
        )
        forecasts[field] = values
    return forecasts


def row(summary):
    return {
        "possible": summary["possible"],
        "n": summary["n"],
        "luoto_mae": summary["luoto"]["mae"],
        "reference_mae": summary["reference"]["mae"],
        "gain": summary["gain"],
        "wins": summary["wins"],
        "ties": summary["ties"],
        "losses": summary["losses"],
    }


def compare(forecasts, station):
    pairs = []
    common = []
    diagnostics = []
    result = {}
    for field, values in forecasts.items():
        obs = observations(station, field)
        result[field] = {}
        for day in range(6):
            sub = slice((day - 1) * 24, day * 24) if day else slice(None)
            scope = str(day) if day else "all"
            tags = {"variable": field, "lead_day": scope}
            y = obs[:, sub]
            a = values["luoto"][:, sub]
            mean = values["mean"][:, sub]
            keep = paired(a, mean, y)
            names = ["luoto", "mean"]
            for name in METHODS[1:]:
                v = values[name][:, sub]
                outcome = table(a, v, y)
                eligible = outcome["n"] * 10 >= outcome["possible"] * 9
                pairs.append(
                    tags | {"reference": name, "eligible": int(eligible)} | row(outcome)
                )
                if eligible and name != "mean":
                    keep &= np.isfinite(v)
                    names.append(name)
            scores = {key: errors(values[key][:, sub][keep], y[keep]) for key in names}
            ranking = (
                sorted(names, key=lambda k: scores[k]["mae"]) if keep.any() else names
            )
            for key in names:
                e = scores[key]
                rank = (
                    1 + sum(e["mae"] > scores[k]["mae"] for k in names)
                    if keep.any()
                    else None
                )
                common.append(
                    tags
                    | {"name": key, "n": n(keep), "possible": keep.size, "rank": rank}
                    | e
                )
            # Additional descriptive check after seeing the aggregate errors.
            # Does just calling every hour dry or calm beat a useful forecast
            # on MAE? Keep the original ranking and decisions intact.
            for key in [*names, "zero"]:
                target = y[keep]
                prediction = (
                    values[key][:, sub][keep]
                    if key != "zero"
                    else np.zeros_like(target)
                )
                for threshold in LEVELS[field]:
                    event = events(prediction >= threshold, target >= threshold)
                    diagnostics.append(
                        tags
                        | {"name": key, "n": n(keep), "threshold": threshold}
                        | errors(prediction, target)
                        | event
                    )
            result[field][scope] = {
                "possible": keep.size,
                "n": n(keep),
                "ranked": ranking,
                "mae": {key: scores[key]["mae"] for key in names},
                "difference_to_mean": num(
                    scores["mean"]["mae"] - scores["luoto"]["mae"]
                )
                if keep.any()
                else None,
            }
    return result, pd.DataFrame(pairs), pd.DataFrame(common), pd.DataFrame(diagnostics)


def run(write):
    forecasts = read_forecasts()
    report, all_pairs, common, diagnostics = compare(forecasts, read_station())
    assert len(all_pairs) == 2 * 6 * 16
    for field in FIELDS:
        for period, v in report[field].items():
            print(
                field,
                period,
                v["n"],
                v["ranked"][0],
                {k: round(s, 5) for k, s in v["mae"].items()},
            )
    store(OUT / "five-days.json", report, write)
    store(OUT / "pairwise.csv", all_pairs, write)
    store(OUT / "common.csv", common, write)
    store(OUT / "diagnostics.csv", diagnostics, write)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--write", action="store_true")
    run(p.parse_args().write)
