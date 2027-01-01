"""Paired temperature results for all preselected towns and all five decisions."""

import argparse
import csv
import gzip
import json
from io import StringIO

import numpy as np
from regional import DATES
from regional_met import read
from regional_readings import observations
from regional_score import predictions, resamples
from town_sources import FMI, MET, positions, sealed
from towns import KEYS, OUT, PLACES, STATION_OUT

PRIMARY = (
    ("general", "met", 48),
    ("general", "mean", 120),
    ("pooled", "met", 48),
    ("pooled", "mean", 120),
    ("pooled", "general", 120),
)
EXTRA = (("general", "ifs", 120), ("pooled", "ifs", 120))
TESTS = PRIMARY + EXTRA
ISSUES = len(DATES)


def inputs():
    sealed()
    df = predictions(OUT, PLACES).rename(columns={"candidate": "pooled"})
    forecasts, manifest = read(MET, PLACES)
    obs = observations(PLACES, FMI)
    df["observed"] = [
        obs.get((r.site, r.valid.to_pydatetime())) for r in df.itertuples()
    ]
    df["met"] = [
        forecasts[DATES[r.issue], r.site][r.hour - 1]
        if r.hour <= 48 and (DATES[r.issue], r.site) in forecasts
        else None
        for r in df.itertuples()
    ]
    df["cutoff"] = df.cutoff.dt.strftime("%Y-%m-%dT%H:%M:%SZ")
    df["valid"] = df.valid.dt.strftime("%Y-%m-%dT%H:%M:%SZ")
    # Keep the original decimal representations in forecasts.csv.gz.
    columns = [
        "date",
        "site",
        "station",
        "cutoff",
        "valid",
        "hour",
        "fitted",
        "pooled",
        "general",
        "mean",
        "ifs",
        "met",
        "observed",
    ]
    return df[columns], manifest


def schedule():
    raw = gzip.decompress((STATION_OUT / "draws.bin.gz").read_bytes())
    assert raw == resamples()
    draws = np.frombuffer(raw, dtype=np.uint8)
    assert len(draws) == 20_000 * 27
    return (draws[:360_000].reshape(20_000, 18), draws[360_000:].reshape(20_000, 9))


def number(v):
    return round(float(v), 10) if np.isfinite(v) else None


def interval(total, counts, indices):
    n = indices.shape[1]
    assert len(counts) == len(total) == ISSUES and n in (9, 18)
    group = total.reshape(n, -1).sum(axis=1)
    sizes = counts.reshape(n, -1).sum(axis=1)
    den = sizes[indices].sum(axis=1)
    if np.any(den == 0):
        return [None, None]
    diff = group[indices].sum(axis=1) / den
    return [number(x) for x in np.quantile(diff, [0.005, 0.995], method="linear")]


def scores(f, r, y):
    # Missing reasons are mutually exclusive, in this order.
    missing_forecast = ~np.isfinite(f)
    missing_ref = ~missing_forecast & ~np.isfinite(r)
    missing_reading = np.isfinite(f) & np.isfinite(r) & ~np.isfinite(y)
    ok = ~(missing_forecast | missing_ref | missing_reading)
    n = int(ok.sum())
    a = f[ok] - y[ok]
    b = r[ok] - y[ok]
    x = np.abs(a)
    z = np.abs(b)
    delta = z - x
    return {
        "possible": len(f),
        "n": n,
        "missing_forecast": int(missing_forecast.sum()),
        "missing_ref": int(missing_ref.sum()),
        "missing_reading": int(missing_reading.sum()),
        "mae": number(x.mean()) if n else None,
        "ref_mae": number(z.mean()) if n else None,
        "gain": number(delta.mean()) if n else None,
        "bias": number(a.mean()) if n else None,
        "ref_bias": number(b.mean()) if n else None,
        "worst": number(x.max()) if n else None,
        "ref_worst": number(z.max()) if n else None,
        "wins": int((delta > 1e-10).sum()),
        "losses": int((delta < -1e-10).sum()),
        "ties": int((np.abs(delta) <= 1e-10).sum()),
    }


def coverage(pooled, sites):
    def covered(x, fraction):
        return x["possible"] > 0 and x["n"] >= fraction * x["possible"]

    return (
        len(sites) >= 6
        and covered(pooled, 0.9)
        and all(covered(s, 0.75) for s in sites.values())
    )


def decide(pooled, sites, bands):
    if not coverage(pooled, sites):
        return "insufficient_coverage"
    if all(lo is not None and lo > 0 for lo, _ in bands):
        return "lower_forecast"
    if all(hi is not None and hi < 0 for _, hi in bands):
        return "lower_reference"
    return "inconclusive"


def failures(primary):
    problems = []
    for ref in ("met", "mean", "general"):
        t = primary["pooled_" + ref]
        if t["decision"] != "lower_forecast":
            problems.append("evidence_" + ref)
        p = t["pooled"]
        if ref != "met" and (
            not p["ref_mae"] or p["mae"] is None or p["mae"] > 0.98 * p["ref_mae"]
        ):
            problems.append("gain_" + ref)
        if ref == "general":
            for k, s in t["sites"].items():
                if (
                    s["mae"] is None
                    or s["ref_mae"] is None
                    or s["mae"] > 1.05 * s["ref_mae"]
                ):
                    problems.append("loss_" + k)
    return problems


def analyze(df):
    draws = schedule()
    results = {}
    rows = []
    issues = []
    hour = df.hour.to_numpy()
    site = df.site.to_numpy()
    idx = np.repeat(np.arange(ISSUES), 120 * len(KEYS))
    assert len(df) == len(idx)
    assert np.array_equal(site, np.tile(np.repeat(KEYS, 120), ISSUES))
    assert np.array_equal(hour, np.tile(np.arange(1, 121), ISSUES * len(KEYS)))
    y = df.observed.to_numpy(dtype=float)
    for name, ref, limit in TESTS:
        f = df[name].to_numpy(dtype=float)
        r = df[ref].to_numpy(dtype=float)
        key = f"{name}_{ref}"
        full = hour <= limit
        matched = full & np.isfinite(f) & np.isfinite(r) & np.isfinite(y)
        delta = np.abs(r[matched] - y[matched]) - np.abs(f[matched] - y[matched])
        sums = np.bincount(idx[matched], weights=delta, minlength=ISSUES)
        counts = np.bincount(idx[matched], minlength=ISSUES)
        for i, d in enumerate(DATES):
            target = full & (idx == i)
            issues.append(
                {"test": key, "date": str(d), **scores(f[target], r[target], y[target])}
            )
        windows = [("full", full)] + [
            (str(d), full & (hour > (d - 1) * 24) & (hour <= 24 * d))
            for d in range(1, limit // 24 + 1)
        ]
        if limit == 120:
            windows.append(("first48", hour <= 48))
        matrix = {}
        for window, select in windows:
            matrix[window] = {}
            for location in ("all", *KEYS):
                use = select if location == "all" else select & (site == location)
                perf = scores(f[use], r[use], y[use])
                matrix[window][location] = perf
                rows.append(
                    {
                        "test": key,
                        "forecast": name,
                        "reference": ref,
                        "window": window,
                        "site": location,
                        **perf,
                    }
                )
        p = matrix["full"]["all"]
        sites = {k: matrix["full"][k] for k in KEYS}
        assert p["n"] == int(counts.sum()) and p["n"] == sum(
            s["n"] for s in sites.values()
        )
        formal = (name, ref, limit) in PRIMARY
        bands = [interval(sums, counts, b) for b in draws] if formal else []
        results[key] = {
            "forecast": name,
            "reference": ref,
            "hours": limit,
            "primary": formal,
            "pooled": p,
            "sites": sites,
            "intervals": bands,
            "decision": decide(p, sites, bands) if formal else "descriptive",
        }
    problems = failures(results)
    fallbacks = int((df.fitted == 0).sum())
    return (
        {
            "tests": results,
            "offer": not problems,
            "failures": problems,
            "fallbacks": fallbacks,
        },
        rows,
        issues,
    )


def dump(rows):
    out = StringIO()
    w = csv.DictWriter(out, fieldnames=rows[0].keys(), lineterminator="\n")
    w.writeheader()
    w.writerows(rows)
    return out.getvalue()


def save(file, content, write):
    path = OUT / file
    raw = content.encode()
    if write:
        with path.open("xb") as f:
            f.write(gzip.compress(raw, mtime=0) if file.endswith(".gz") else raw)
    actual = path.read_bytes()
    assert (gzip.decompress(actual) if file.endswith(".gz") else actual) == raw, file


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    write = parser.parse_args().write
    df, manifest = inputs()
    report, results, issues = analyze(df)
    report["positions"] = positions()
    save("pairs.csv.gz", df.to_csv(index=False, lineterminator="\n"), write)
    save("cells.csv", dump(manifest), write)
    save("results.json", json.dumps(report, indent=2, allow_nan=False) + "\n", write)
    save("scores.csv", dump(results), write)
    save("by-date.csv", dump(issues), write)
    for key, v in report["tests"].items():
        p = v["pooled"]
        print(key, p["n"], p["mae"], p["ref_mae"], v["intervals"], v["decision"])
    print(
        "Offer", report["offer"], report["failures"], "fallbacks", report["fallbacks"]
    )


if __name__ == "__main__":
    main()
