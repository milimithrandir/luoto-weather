"""Helsinki-only wind and precipitation, same hours and same station on both sides.

The frozen plan fixes two tests at hourly resolution. Summed amounts,
sampled peaks and splits below are descriptive, including negative results.
"""

import argparse

import numpy as np
import pandas as pd
from local_archive import extract
from local_grid import EVALUATE, guard
from weather_inputs import DAYS, OUT
from weather_readings import frozen, read_station
from weather_stats import (
    LEVELS,
    dates,
    errors,
    events,
    grouped,
    index_cases,
    n,
    observations,
    paired,
    paired_loss,
    store,
    table,
)

WIDTHS = (1, 3, 6)
PERIOD = pd.DatetimeIndex(DAYS)
OLD = PERIOD.isin(pd.DatetimeIndex(EVALUATE))
assert n(OLD) == 84 and n(~OLD) == 182


def luoto():
    frozen()
    # Read the published numbers at their full precision, including values
    # very close to a threshold. Do not feed display rounding into the test.
    frame = pd.read_csv(OUT / "forecasts.csv.gz", float_precision="round_trip")
    hour = np.tile(np.arange(1, 121), len(DAYS))
    day = PERIOD.repeat(120)
    assert np.array_equal(frame["day"], day.strftime("%Y-%m-%d"))
    assert np.array_equal(frame["hour"], hour)
    assert np.array_equal(
        frame["valid"],
        (day + pd.to_timedelta(hour, unit="h")).strftime("%Y-%m-%dT%H:%M:%SZ"),
    )
    return {
        f: frame["luoto_" + f].to_numpy(dtype=float).reshape(len(DAYS), 120)[:, :48]
        for f in LEVELS
    }


def nordic():
    guard()
    archive = extract("weather")
    matrix = np.stack([archive[str(day)][0] for day in DAYS])
    status = np.array([archive[str(day)][1]["status"] for day in DAYS])
    assert matrix.shape == (len(DAYS), 48, 5)
    assert np.isnan(matrix[status != "eligible"]).all()
    return {"wind": matrix[:, :, 1], "rain": matrix[:, :, 4]}, status


def exceeds(values, threshold, field, width):
    # A sum such as 0.7 + 0.2 + 0.1 can land one binary step under
    # the threshold. Only summed rain needs the arithmetic guard.
    tolerance = 1e-12 if field == "rain" and width > 1 else 0
    return values >= threshold - tolerance


def groups(width):
    yield "all", "both", slice(None), slice(None)
    last = 24 // width
    for i in range(2):
        yield "lead", str(i + 1), slice(None), slice(last * i, last * (i + 1))
    yield "sample", "earlier", OLD, slice(None)
    yield "sample", "outside", ~OLD, slice(None)
    for month in sorted(set(PERIOD.strftime("%Y-%m"))):
        yield "month", month, PERIOD.strftime("%Y-%m") == month, slice(None)
    for j in range(0, len(DAYS), 7):
        yield "week", str(DAYS[j]), slice(j, j + 7), slice(None)


def exclusions(ours, other, obs, status):
    states = np.broadcast_to(status[:, None], ours.shape)
    return np.select(
        [
            states != "eligible",
            ~np.isfinite(other),
            ~np.isfinite(ours),
            ~np.isfinite(obs),
        ],
        [states, "missing_reference", "missing_luoto", "missing_reading"],
        default="matched",
    )


def ledger(field, width, ours, other, obs, status):
    reason = exclusions(ours, other, obs, status)
    assert np.array_equal(reason == "matched", paired(ours, other, obs))
    leads = np.tile(np.arange(1, 49, width), len(DAYS))
    issued = PERIOD.repeat(48 // width)
    starts = issued + pd.to_timedelta(leads, unit="h")
    # Last value used. For each wind window sample the speed at the start
    # of each hour. For precipitation sum the gauge amounts at the ends.
    end = starts + pd.Timedelta(hours=width - int(field == "wind"))
    return pd.DataFrame(
        {
            "variable": field,
            "hours": width,
            "date": issued.strftime("%Y-%m-%d"),
            "hour": leads,
            "start_utc": starts.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "last_observation_utc": end.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "status": reason.ravel(),
            "luoto": ours.ravel(),
            "reference": other.ravel(),
            "observed": obs.ravel(),
        }
    )


def scores(field, width, a, b, y, stamps):
    valid = paired(a, b, y)
    delta = abs(b - y) - abs(a - y)
    summary = table(a, b, y)
    assert n(np.isfinite(delta)) == summary["n"]
    daily = dates(delta)
    target = y[valid]
    diagnostics = {}
    methods = {"luoto": a[valid], "reference": b[valid], "zero": np.zeros_like(target)}
    for threshold in LEVELS[field]:
        actual = exceeds(target, threshold, field, width)
        diagnostics[str(threshold)] = {
            k: events(exceeds(v, threshold, field, width), actual)
            for k, v in methods.items()
        }
    return {
        **summary,
        "distinct_windows": int(np.unique(stamps[valid]).size),
        "dates": daily,
        "zero": errors(methods["zero"], target),
        "events": diagnostics,
    }


def flat(tag, score):
    row = tag | {
        k: score[k]
        for k in ("possible", "n", "distinct_windows", "wins", "ties", "losses", "gain")
    }
    for name in ("dates", "luoto", "reference", "zero"):
        row.update({name + "_" + k: v for k, v in score[name].items()})
    return row


def evaluate(ours, references, station, status, label):
    assert set(ours) == set(references) == set(LEVELS)
    assert status.shape == (len(DAYS),)
    summary = {
        "reference": label,
        "station": 100971,
        "cutoff_utc": "00:55",
        "issues": len(DAYS),
        "tests": {},
    }
    sheets = []
    comparisons = []
    detection = []
    for field in LEVELS:
        ref = references[field]
        assert ref.shape == ours[field].shape == (len(DAYS), 48)
        assert np.isnan(ref[status != "eligible"]).all()
        observed = observations(station, field, 48)
        delta = abs(ref - observed) - abs(ours[field] - observed)
        result = paired_loss(delta, 2)
        result["windows"] = {}
        for width in WIDTHS:
            a, b, y = [grouped(x, field, width) for x in (ours[field], ref, observed)]
            frame = ledger(field, width, a, b, y, status)
            sheets.append(frame)
            stamps = index_cases(48)[:, ::width]
            for split, group, d, h in groups(width):
                stats = scores(field, width, a[d, h], b[d, h], y[d, h], stamps[d, h])
                tag = {
                    "variable": field,
                    "hours": width,
                    "split": split,
                    "group": group,
                }
                comparisons.append(flat(tag, stats))
                for cutoff, counts in stats["events"].items():
                    for name, v in counts.items():
                        detection.append(
                            tag | {"threshold": cutoff, "forecast": name} | v
                        )
                if split == "all":
                    stats["status"] = {
                        str(k): int(v)
                        for k, v in frame["status"].value_counts().sort_index().items()
                    }
                    result["windows"][str(width)] = stats
        for key in ("n", "possible", "gain"):
            assert result["windows"]["1"][key] == result[key]
        summary["tests"][field] = result
    pairs = pd.concat(sheets, ignore_index=True)
    assert len(pairs) == 2 * len(DAYS) * (48 + 16 + 8)
    return summary, {
        "pairs.csv.gz": pairs,
        "periods.csv": pd.DataFrame(comparisons),
        "events.csv": pd.DataFrame(detection),
    }


def publish(folder, summary, frames, write):
    for k, data in frames.items():
        store(folder / k, data, write)
    store(folder / "comparison.json", summary, write)
    for field, info in summary["tests"].items():
        print(field, info["n"], info["decision"], info["intervals"])
        for width, r in info["windows"].items():
            print(
                width,
                "hours",
                r["n"],
                "matched,",
                r["distinct_windows"],
                "distinct,",
                r["luoto"]["mae"],
                "vs",
                r["reference"]["mae"],
                "zero",
                r["zero"]["mae"],
                r["status"],
            )


def run(write):
    ref, status = nordic()
    summary, frames = evaluate(luoto(), ref, read_station(), status, "MET Nordic")
    publish(OUT, summary, frames, write)


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--write", action="store_true")
    run(p.parse_args().write)
