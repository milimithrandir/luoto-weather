"""Compute the published historical comparisons from frozen files.

Run with --write once. The default checks all outputs offline. All resampling
is on entire, consecutive groups of forecast dates, never individual hours.
"""

import argparse
import gzip
import json
from hashlib import sha256

import numpy as np
import pandas as pd
from met_archive import DAYS, FOLDER
from nordic import HOURS, read_nordic

SEED = 20270101
REPS = 10000
INPUTS = {
    "predictions": "083671a2f908ecc275b5a06ea6d65e3b409fd942520d6656686cbd09aa9ae2a7",
    "station": "7bf462cc06983b6c4fa7eeb68216fc255c77f0b65ed8b97e8fddca614c822ae5",
}
TARGETS = HOURS * len(DAYS)


def read(name):
    file = FOLDER / (name + ".csv.gz")
    assert sha256(gzip.decompress(file.read_bytes())).hexdigest() == INPUTS[name]
    # Parse numeric strings directly to preserve the original doubles.
    frame = pd.read_csv(file, dtype=str)
    for col in frame:
        if col not in ("run", "cutoff", "valid"):
            frame[col] = frame[col].astype(int if col in ("hour", "station") else float)
    return frame


def forecast_table():
    predictions = read("predictions")
    assert (
        len(predictions) == 84 * 120
        and not predictions.duplicated(["cutoff", "valid"]).any()
    )
    for col in ("run", "cutoff", "valid"):
        predictions[col] = pd.to_datetime(predictions[col], utc=True)
    date = predictions.cutoff.dt.normalize()
    assert (predictions["run"] == date - pd.Timedelta(hours=12)).all()
    assert (predictions.cutoff == date + pd.Timedelta(minutes=55)).all()
    assert (
        predictions.valid == date + pd.to_timedelta(predictions.hour, unit="h")
    ).all()
    assert (predictions.valid > predictions.cutoff).all()
    predictions["date"] = date.dt.strftime("%Y-%m-%d")
    assert list(predictions.date.unique()) == [str(d) for d in DAYS]
    assert np.array_equal(predictions.hour, np.tile(np.arange(1, 121), len(DAYS)))
    station = read("station")
    assert (station.station == 100971).all()
    station.index = pd.to_datetime(station.valid, utc=True)
    assert station.index.is_unique and (station.index.minute == 0).all()
    for field in ("temp", "wind"):
        predictions[field] = predictions.valid.map(station[field])
    predictions["rain"] = (predictions.valid + pd.Timedelta(hours=1)).map(
        station.previous_rain
    )
    return predictions


def rounded(n):
    return round(float(n), 7) if np.isfinite(n) else None


def errors(e):
    if not len(e):
        return None
    absolute = np.abs(e)
    return {
        "mae": rounded(absolute.mean()),
        "bias": rounded(e.mean()),
        "rmse": rounded(np.sqrt(np.mean(e**2))),
        "within_one": rounded((absolute <= 1).mean()),
        "median": rounded(np.median(absolute)),
        "p90": rounded(np.quantile(absolute, 0.9)),
        "worst": rounded(absolute.max()),
    }


def interval(delta, day_indexes, blockdays):
    assert len(DAYS) % blockdays == 0
    count = len(DAYS) // blockdays
    idx = day_indexes // blockdays
    totals = np.bincount(idx, weights=delta, minlength=count)
    sizes = np.bincount(idx, minlength=count)
    rng = np.random.Generator(np.random.PCG64(SEED))
    take = rng.integers(0, count, (REPS, count))
    denom = sizes[take].sum(axis=1)
    if not np.all(denom > 0):
        return None
    value = totals[take].sum(axis=1) / denom
    return [rounded(x) for x in np.quantile(value, [0.025, 0.975])]


def paired_errors(df, reference):
    candidate = df.luoto_temp.to_numpy() - df.temp.to_numpy()
    external = df[reference].to_numpy() - df.temp.to_numpy()
    keep = (
        (df.status == "eligible").to_numpy()
        & np.isfinite(candidate)
        & np.isfinite(external)
    )
    left, right = candidate[keep], external[keep]
    gain = np.abs(right) - np.abs(left)
    assert len(left)
    days = pd.Index([str(day) for day in DAYS]).get_indexer(df.date.to_numpy()[keep])
    assert np.all(days >= 0)
    return {
        "possible": len(df),
        "n": len(left),
        "dates": len(np.unique(days)),
        "unique_valid_hours": df.valid[keep].nunique(),
        "luoto": errors(left),
        "reference": errors(right),
        "gain": rounded(gain.mean()),
        "ci7": interval(gain, days, 7),
        "ci14": interval(gain, days, 14),
        "luoto_closer": int((gain > 0).sum()),
        "reference_closer": int((gain < 0).sum()),
        "tied": int((gain == 0).sum()),
    }


def outcome(primary):
    if primary["n"] < 0.90 * primary["possible"]:
        return "insufficient_coverage"
    bounds = (primary["ci7"], primary["ci14"])
    if all(b and b[0] > 0 for b in bounds):
        return "lower_luoto"
    if all(b and b[1] < 0 for b in bounds):
        return "lower_met"
    return "unresolved"


def historical(predictions):
    met, manifest = read_nordic()
    candidate = predictions.loc[
        predictions.hour <= 48,
        ["date", "cutoff", "run", "valid", "hour", "luoto_temp", "temp"],
    ]
    df = candidate.merge(
        met, how="outer", on=["date", "valid", "hour"], validate="1:1", indicator=True
    )
    assert len(df) == TARGETS and (df["_merge"] == "both").all()
    df = df.drop(columns="_merge")
    df["reason"] = df.status.copy()
    for key in ["temp", "luoto_temp", "met"]:
        missing = ~np.isfinite(df[key].to_numpy())
        df.loc[(df.reason == "eligible") & missing, "reason"] = "missing_" + key
    valid = df.reason == "eligible"
    for label, col in [("luoto", "luoto_temp"), ("met", "met")]:
        df[label + "_ae"] = (df[col] - df["temp"]).abs().where(valid)
    df["paired_gain"] = df.met_ae - df.luoto_ae
    df["week"] = (pd.to_datetime(df.date) - pd.Timestamp(DAYS[0])).dt.days // 7 + 1
    main = paired_errors(df, "met")
    assert main["n"] == int(valid.sum())
    weekly = (
        df.groupby("week", sort=True)
        .agg(
            first=("date", "min"),
            last=("date", "max"),
            n=("paired_gain", "count"),
            luoto=("luoto_ae", "mean"),
            met=("met_ae", "mean"),
            gain=("paired_gain", "mean"),
        )
        .reset_index()
    )
    result = {
        "start": str(DAYS[0]),
        "end": str(DAYS[-1]),
        "primary": main,
        "decision": outcome(main),
        "reasons": {k: int(v) for k, v in df.reason.value_counts().items()},
        "hours_1_24": paired_errors(df[df.hour <= 24], "met"),
        "hours_25_48": paired_errors(df[df.hour > 24], "met"),
        "sensitivity": {
            ref: paired_errors(df, ref)
            for ref in ["bilinear", "height_40m", "station_cell"]
        },
    }
    # Keep every requested row, including late forecasts and station gaps.
    return result, df, weekly, manifest


def controls(df):
    return [
        k[: -len("_temp")]
        for k in df.columns
        if k.endswith("_temp") and k not in ("luoto_temp", "mean_temp")
    ]


def all_days(predictions):
    """Report all controls and all windows, including short and absent products."""
    names = controls(predictions)
    keep = [k for k in names if predictions[k + "_temp"].notna().mean() >= 0.9]
    assert len(keep) > 0
    selected = []
    windows = (
        [("full", 1, 120)]
        + [(f"day_{d}", (d - 1) * 24 + 1, d * 24) for d in range(1, 6)]
        + [("hour_120", 120, 120)]
    )
    for variable in ("temp", "wind", "rain"):
        obs = predictions[variable].to_numpy()
        left = predictions["luoto_" + variable].to_numpy()
        base = np.isfinite(obs) & np.isfinite(left)
        common = base.copy()
        for model in keep:
            common &= np.isfinite(predictions[model + "_" + variable].to_numpy())
        for label, lo, hi in windows:
            times = predictions.hour.between(lo, hi).to_numpy()
            for match, mask, products in [
                ("paired", base, names),
                ("common", common, keep),
            ]:
                for ref in ["mean"] + products:
                    raw = predictions[ref + "_" + variable].to_numpy()
                    valid = mask & times & np.isfinite(raw)
                    a = (left - obs)[valid]
                    b = (raw - obs)[valid]
                    n = len(a)
                    selected.append(
                        {
                            "variable": variable,
                            "window": label,
                            "match": match,
                            "reference": ref,
                            "possible": int(times.sum()),
                            "n": n,
                            "valid_hours": int(predictions.valid[valid].nunique()),
                            "luoto_mae": rounded(np.mean(abs(a))) if n else None,
                            "reference_mae": rounded(np.mean(abs(b))) if n else None,
                            "gain": rounded((abs(b) - abs(a)).mean()) if n else None,
                            "luoto_bias": rounded(a.mean()) if n else None,
                            "reference_bias": rounded(b.mean()) if n else None,
                            "luoto_rmse": rounded(np.sqrt(np.mean(a * a)))
                            if n
                            else None,
                            "reference_rmse": rounded(np.sqrt(np.mean(b * b)))
                            if n
                            else None,
                        }
                    )
    return pd.DataFrame(selected), keep


def render_table(frame):
    return frame.to_csv(
        index=False, float_format="%.10g", date_format="%Y-%m-%dT%H:%M:%SZ"
    ).encode()


def save(file, content, write):
    path = FOLDER / file
    compressed = file.endswith(".gz")
    if write:
        with path.open("xb") as dst:
            dst.write(gzip.compress(content, mtime=0) if compressed else content)
    else:
        source = path.read_bytes()
        assert (gzip.decompress(source) if compressed else source) == content, file


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--write", action="store_true", help="Save the original comparison once."
    )
    args = parser.parse_args()
    predictions = forecast_table()
    result, pairs, weeks, manifest = historical(predictions)
    tables, controls = all_days(predictions)
    result["common_controls"] = controls
    for name, table in [
        ("met-pairs.csv.gz", pairs),
        ("met-weeks.csv", weeks),
        ("met-manifest.csv", manifest),
        ("five-days.csv", tables),
    ]:
        save(name, render_table(table), args.write)
    save(
        "comparison.json",
        (json.dumps(result, indent=2, allow_nan=False) + "\n").encode(),
        args.write,
    )
    print(
        "Saved" if args.write else "Reproduced",
        len(pairs),
        "requested pairs and",
        len(tables),
        "five-day comparisons",
    )
    for label in ["primary", "hours_1_24", "hours_25_48"]:
        r = result[label]
        print(
            label,
            r["n"],
            "Luoto",
            r["luoto"]["mae"],
            "MET",
            r["reference"]["mae"],
            "gain",
            r["gain"],
            r["ci7"],
            r["ci14"],
        )
    print(result["decision"], result["reasons"])


if __name__ == "__main__":
    main()
