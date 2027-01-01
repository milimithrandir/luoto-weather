"""Reproduce the registered station tests, retaining every requested target."""

import argparse
import gzip
import json
from datetime import timedelta

import numpy as np
import pandas as pd
from regional import DATES, OUT, SITES, STATIONS, midnight
from regional_inputs import PRODUCTS
from regional_met import read
from regional_readings import observations

FORMAL = {"met": 48, "ifs": 120, "general": 120}
STUDIES = ("met", "general", "mean", *PRODUCTS)
REPEATS = 20_000
SEED = 20270102
ALPHA = 0.05 / len(FORMAL)
N = len(DATES) * len(SITES) * 120


def predictions(out=OUT, points=STATIONS):
    sites = tuple(points)
    data = pd.read_csv(
        out / "forecasts.csv.gz", dtype={"date": str}, float_precision="round_trip"
    )
    assert len(data) == N == 45360
    assert set(data.columns) == {
        "date",
        "site",
        "station",
        "cutoff",
        "valid",
        "hour",
        "fitted",
        "candidate",
        "general",
        "mean",
        *PRODUCTS,
    }
    data["valid"] = pd.to_datetime(data.valid, utc=True)
    data["cutoff"] = pd.to_datetime(data.cutoff, utc=True)
    assert not data.duplicated(["site", "valid"]).any()
    assert data.fitted.isin([0, 1]).all()
    assert (data.valid > data.cutoff).all()
    assert data.loc[data.fitted == 1, "candidate"].notna().all()
    mask = data.fitted == 0
    np.testing.assert_allclose(
        data.loc[mask, "candidate"],
        data.loc[mask, "general"],
        equal_nan=True,
        atol=0,
        rtol=0,
    )
    np.testing.assert_allclose(
        data[list(PRODUCTS)].mean(axis=1),
        data["mean"],
        atol=1e-10,
        rtol=0,
        equal_nan=True,
    )
    data["issue"] = np.repeat(np.arange(len(DATES)), len(sites) * 120)
    assert np.array_equal(
        data.hour, np.tile(np.arange(1, 121), len(sites) * len(DATES))
    )
    assert np.array_equal(data.site, np.tile(np.repeat(sites, 120), len(DATES)))
    for i, day in enumerate(DATES):
        subset = data.loc[data.issue == i]
        assert (subset.date == str(day)).all()
        begin = midnight(day)
        assert (subset.cutoff == begin + timedelta(minutes=55)).all()
        assert (subset.valid == begin + pd.to_timedelta(subset.hour, unit="h")).all()
    for site, s in points.items():
        assert (data.loc[data.site == site, "station"] == s["id"]).all()
    return data


def join():
    df = predictions()
    controls, manifest = read()
    truth = observations()
    cell_status = {(d["date"], d["site"]): d["status"] for d in manifest}
    df["observed"] = [
        truth.get((r.site, r.valid.to_pydatetime())) for r in df.itertuples()
    ]
    df["met"] = [
        controls[(DATES[r.issue], r.site)][r.hour - 1]
        if r.hour <= 48 and (DATES[r.issue], r.site) in controls
        else None
        for r in df.itertuples()
    ]
    df["met_status"] = [
        "beyond_48" if r.hour > 48 else cell_status[(r.date, r.site)]
        for r in df.itertuples()
    ]
    assert df.loc[df.met_status != "eligible", "met"].isna().all()
    return df, pd.DataFrame(manifest)


def decimal(v):
    return round(float(v), 8) if np.isfinite(v) else None


def draws(size):
    assert len(DATES) % size == 0
    n = len(DATES) // size
    rng = np.random.Generator(np.random.PCG64(SEED))
    return rng.integers(0, n, size=(REPEATS, n))


def resamples():
    # Keep one byte per zero-based chronological block. The independent JS
    # audit uses these same indices, without depending on NumPy's PRNG.
    return b"".join(draws(s).astype("uint8").tobytes() for s in (3, 6))


def interval(issues, delta, size):
    sample = draws(size)
    n = sample.shape[1]
    index = np.asarray(issues, dtype=int) // size
    totals = np.bincount(index, weights=np.asarray(delta), minlength=n)
    counts = np.bincount(index, minlength=n)
    den = counts[sample].sum(axis=1)
    if np.any(den == 0):
        return [None, None]
    ratios = totals[sample].sum(axis=1) / den
    return [decimal(x) for x in np.quantile(ratios, [ALPHA / 2, 1 - ALPHA / 2])]


def paired(d, ref):
    good = d.candidate.notna() & d[ref].notna() & d.observed.notna()
    return d.loc[good]


def scores(d, ref):
    p = paired(d, ref)
    a = p.candidate.to_numpy() - p.observed.to_numpy()
    b = p[ref].to_numpy() - p.observed.to_numpy()
    base = p.general.to_numpy() - p.observed.to_numpy()
    x, y = np.abs(a), np.abs(b)

    # Include the general and the station estimate on the exact same rows.
    # Do not silently drop a missing general forecast from a descriptive score.
    def avg(v):
        return decimal(np.mean(v)) if len(v) else None

    return {
        "possible": len(d),
        "n": len(p),
        "fallback": int((p.fitted == 0).sum()),
        "candidate_mae": avg(x),
        "reference_mae": avg(y),
        "general_mae": avg(np.abs(base)),
        "gain": avg(y - x),
        "candidate_bias": avg(a),
        "reference_bias": avg(b),
        "candidate_rmse": decimal(np.sqrt(np.mean(a * a))) if len(a) else None,
        "reference_rmse": decimal(np.sqrt(np.mean(b * b))) if len(b) else None,
        "candidate_worst": decimal(np.max(x)) if len(a) else None,
        "reference_worst": decimal(np.max(y)) if len(b) else None,
        "closer": int((x < y).sum()),
        "farther": int((x > y).sum()),
        "ties": int((x == y).sum()),
    }


def classify(counts, sites, bands):
    if counts["n"] < 0.90 * counts["possible"] or any(
        v["n"] < 0.75 * v["possible"] for v in sites.values()
    ):
        return "insufficient_coverage"
    if all(v[0] is not None and v[0] > 0 for v in bands):
        return "lower_candidate"
    if all(v[1] is not None and v[1] < 0 for v in bands):
        return "lower_reference"
    return "inconclusive"


def authorize(general):
    if general["decision"] != "lower_candidate":
        return False
    s = general["pooled"]
    return bool(
        s["reference_mae"] > 0
        and s["candidate_mae"] <= 0.98 * s["reference_mae"]
        and all(
            x["reference_mae"] is not None
            and x["candidate_mae"] is not None
            and x["candidate_mae"] <= 1.05 * x["reference_mae"]
            for x in general["sites"].values()
        )
    )


def formal(d, ref):
    horizon = FORMAL[ref]
    scope = d.loc[d.hour <= horizon]
    p = paired(scope, ref)
    x = np.abs(p.candidate - p.observed)
    y = np.abs(p[ref] - p.observed)
    counts = scores(scope, ref)
    sites = {k: scores(scope.loc[scope.site == k], ref) for k in SITES}
    assert counts["possible"] == len(DATES) * len(SITES) * horizon
    assert sum(v["n"] for v in sites.values()) == counts["n"]
    bands = [interval(p.issue, y - x, block) for block in (3, 6)]
    exclusion = np.select(
        [scope.candidate.isna(), scope[ref].isna(), scope.observed.isna()],
        ["missing_candidate", "missing_reference", "missing_observation"],
        default="included",
    )
    col = pd.Series(exclusion).value_counts()
    assert int(col.get("included", 0)) == counts["n"]
    return {
        "hours": horizon,
        "pooled": counts,
        "sites": sites,
        "reasons": {
            k: int(col.get(k, 0))
            for k in [
                "included",
                "missing_candidate",
                "missing_reference",
                "missing_observation",
            ]
        },
        "interval15": bands[0],
        "interval30": bands[1],
        "decision": classify(counts, sites, bands),
    }


def describe(d):
    result = []
    for ref in STUDIES:
        last = 48 if ref == "met" else 120
        times = [
            ("all", 1, last),
            *[(f"day_{i + 1}", 24 * i + 1, 24 * (i + 1)) for i in range(last // 24)],
            ("last_hour", last, last),
        ]
        for label, lo, hi in times:
            sample = d.loc[d.hour.between(lo, hi)]
            for site in ["all", *SITES]:
                group = sample if site == "all" else sample.loc[sample.site == site]
                result.append(
                    {
                        "reference": ref,
                        "window": label,
                        "first": lo,
                        "last": hi,
                        "site": site,
                        **scores(group, ref),
                    }
                )
    return pd.DataFrame(result)


def csv(data):
    return data.to_csv(
        index=False,
        float_format="%.12g",
        date_format="%Y-%m-%dT%H:%M:%SZ",
        lineterminator="\n",
    ).encode()


def save(file, content, write):
    path = OUT / file
    if write:
        with path.open("xb") as f:
            f.write(
                gzip.compress(content, mtime=0) if file.endswith(".gz") else content
            )
    else:
        raw = path.read_bytes()
        assert (gzip.decompress(raw) if file.endswith(".gz") else raw) == content, file


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    assert gzip.decompress((OUT / "draws.bin.gz").read_bytes()) == resamples()
    df, manifest = join()
    info = {ref: formal(df, ref) for ref in FORMAL}
    report = {
        "issues": len(DATES),
        "sites": len(SITES),
        "possible": len(df),
        "level": 1 - ALPHA,
        "resamples": REPEATS,
        "formal": info,
        "adopt_station_estimates": authorize(info["general"]),
    }
    table = describe(df)
    for k, data in [
        (
            "results.json",
            (json.dumps(report, indent=2, allow_nan=False) + "\n").encode(),
        ),
        ("pairs.csv.gz", csv(df)),
        ("all-references.csv", csv(table)),
        ("met-manifest.csv", csv(manifest)),
    ]:
        save(k, data, args.write)
    print("Verified", len(df), "station hours,", len(table), "summaries")
    for k, v in info.items():
        p = v["pooled"]
        print(
            k,
            p["n"],
            p["candidate_mae"],
            p["reference_mae"],
            p["gain"],
            v["interval15"],
            v["interval30"],
            v["decision"],
        )
    print("Offer station estimates:", report["adopt_station_estimates"])


if __name__ == "__main__":
    main()
