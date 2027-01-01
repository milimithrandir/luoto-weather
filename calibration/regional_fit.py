"""Train only on the earlier months in the seven-station plan.

Public fitting inputs are packaged before testing, separately from any test
observations. The program can rerun and verify an existing fit without writing.
"""

import argparse
import csv
import json
import warnings
from datetime import timedelta
from io import StringIO

import numpy as np
from archive import FAMILIES, NAMES
from download import MODELS
from fit import solve
from regional import (
    CACHE,
    END,
    OUT,
    SITES,
    START,
    STATIONS,
    midnight,
    periods,
    saved,
    store,
)
from threadpoolctl import threadpool_limits

FIT = OUT / "fit.json"
SUMMARY = OUT / "training.csv"
SOURCE = OUT / "training.json.gz"
SEASON = 24 * ((END - START).days + 1)
LEADS = (1, 2, 3, 4, 5)
assert SEASON == 10776


def pack():
    data = {}
    for site in SITES:
        contents = []
        for first, last in periods(START, END):
            suffix = f"{site}/{first:%Y-%m}.json.gz"
            forecast = saved(CACHE / "training" / suffix)
            observations = saved(CACHE / "stations" / suffix)
            assert forecast["site"] == observations["site"] == site
            assert forecast["params"]["start_date"] == str(first)
            assert forecast["params"]["end_date"] == str(last)
            assert observations["params"]["endtime"] == str(last) + "T23:00:00Z"
            contents.append({"forecast": forecast, "observations": observations})
        data[site] = contents
    store(SOURCE, data)


def vector(values):
    a = np.asarray(values, dtype=float)
    return np.where(np.isfinite(a) & (a >= -70) & (a <= 55), a, np.nan)


def fields(site, series):
    station = STATIONS[site]
    truth = np.full(SEASON, np.nan)
    matrix = np.full((5, SEASON, len(NAMES)), np.nan)
    hours = np.arange(SEASON) * 3600 + int(midnight(START).timestamp())
    idx = 0
    for (first, last), month in zip(periods(START, END), series, strict=True):
        forecast = month["forecast"]
        obs = month["observations"]
        assert forecast["site"] == obs["site"] == site
        assert obs["params"]["fmisid"] == station["id"]
        assert obs["params"]["tz"] == "UTC"
        assert obs["params"]["endtime"] == str(last) + "T23:00:00Z"
        p = forecast["params"]
        for field, coord in [("latitude", "lat"), ("longitude", "lon")]:
            assert float(p[field]) == station[coord]
        assert p["start_date"] == str(first) and p["end_date"] == str(last)
        assert p["models"].split(",") == list(MODELS.values())
        assert p["hourly"].split(",") == [
            f"temperature_2m_previous_day{n}" for n in LEADS
        ]
        n = 24 * ((last - first).days + 1)
        h = forecast["body"]["hourly"]
        assert np.array_equal(h["time"], hours[idx : idx + n])
        for lead in LEADS:
            for name, domain in MODELS.items():
                col = f"temperature_2m_previous_day{lead}_{domain}"
                if col in h:
                    assert len(h[col]) == n
                    matrix[lead - 1, idx : idx + n, NAMES.index(name)] = vector(h[col])
        # Include every hour in the index. Missing instruments or times are
        # deliberately not interpolated, and station relocations must be recorded.
        readings = {}
        for row in obs["rows"]:
            assert row["fmisid"] == station["id"]
            assert row["utctime"] not in readings
            readings[row["utctime"]] = row.get("t2m")
        stamps = [
            (midnight(first) + timedelta(hours=i)).strftime("%Y%m%dT%H%M%S")
            for i in range(n)
        ]
        assert set(readings) <= set(stamps)
        truth[idx : idx + n] = vector([readings.get(stamp) for stamp in stamps])
        idx += n
    assert idx == SEASON
    return matrix, truth, hours


def coverage(data, lead):
    allowed = np.isfinite(data).mean(axis=0) >= 0.20
    # Mirror the locked Helsinki lead limits. The two European ensemble
    # means are outside the thirteen-model training set.
    for i, name in enumerate(NAMES):
        if (
            name not in MODELS
            or (lead >= 2 and name in ("knmi", "dmi", "nordic"))
            or (lead >= 4 and name == "arpege")
        ):
            allowed[i] = False
    return allowed


def features(a, hours):
    groups = []
    for family in FAMILIES:
        entries = a[:, family]
        m = np.sum(np.isfinite(entries), axis=1)
        groups.append(
            np.where(m > 0, np.nansum(entries, axis=1) / np.maximum(1, m), np.nan)
        )
    grouped = np.column_stack(groups)
    ok = (np.sum(np.isfinite(a), axis=1) >= 4) & (
        np.sum(np.isfinite(grouped), axis=1) >= 3
    )
    with warnings.catch_warnings():
        warnings.filterwarnings("ignore", message="All-NaN slice encountered")
        centre = np.nanmedian(grouped, axis=1)
    deviations = np.nan_to_num(np.clip(a - centre[:, None], -7, 7), nan=0)
    dates = hours.astype("datetime64[s]")
    days = (
        dates.astype("datetime64[D]")
        - dates.astype("datetime64[Y]").astype("datetime64[D]")
    ).astype(int)
    day = (hours // 3600 % 24) * np.pi / 12
    year = days * 2 * np.pi / 365.25
    d1, d2, y1, y2 = np.sin(day), np.cos(day), np.sin(year), np.cos(year)
    x = np.column_stack(
        [
            deviations,
            np.ones(len(hours)),
            d1,
            d2,
            y1,
            y2,
            np.sin(2 * day),
            np.cos(2 * day),
            d1 * y1,
            d1 * y2,
            d2 * y1,
            d2 * y2,
            np.clip((centre - 5) / 10, -3, 3),
        ]
    )
    assert x.shape == (len(hours), len(NAMES) + 12)
    return centre, x, ok


def train(site, raw):
    data, truth, hours = fields(site, raw)
    fits = []
    stats = []
    for lead in LEADS:
        matrix = data[lead - 1]
        allowed = coverage(matrix, lead)
        centre, x, use = features(np.where(allowed, matrix, np.nan), hours)
        use &= np.isfinite(truth) & np.isfinite(x).all(axis=1)
        count = int(use.sum())
        if count >= 2000:
            with threadpool_limits(limits=1):
                coef = solve(x[use], truth[use] - centre[use], 300, 0.85)
            assert np.isfinite(coef).all()
            assert np.min(coef[: len(NAMES)]) >= -1e-10
            assert np.sum(coef[: len(NAMES)]) <= 1 + 1e-8
            coeff = np.round(coef, 10).tolist()
        else:
            coeff = None
        fits.append({"included": allowed.tolist(), "rows": count, "coef": coeff})
        stats.append(
            {
                "site": site,
                "station": STATIONS[site]["id"],
                "lead_hours": lead * 24,
                "hours": SEASON,
                "station_hours": int(np.isfinite(truth).sum()),
                "fit_hours": count,
                "fitted": int(coeff is not None),
                "included_models": " ".join(
                    k for i, k in enumerate(NAMES) if allowed[i]
                ),
                **{
                    name: int(np.isfinite(matrix[:, NAMES.index(name)]).sum())
                    for name in MODELS
                },
            }
        )
    return fits, stats


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pack", action="store_true")
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    if args.pack:
        pack()
    body = saved(SOURCE)
    assert list(body) == list(SITES)
    result = {
        "start": str(START),
        "end": str(END),
        "models": NAMES,
        "families": FAMILIES,
        "sites": {},
    }
    stats = []
    for site in SITES:
        fits, counts = train(site, body[site])
        result["sites"][site] = dict(**STATIONS[site], fits=fits)
        stats.extend(counts)
        print(site, [v["rows"] for v in fits], flush=True)
    file = StringIO()
    writer = csv.DictWriter(file, fieldnames=stats[0].keys(), lineterminator="\n")
    writer.writeheader()
    writer.writerows(stats)
    if args.write:
        with FIT.open("x") as f:
            json.dump(result, f, ensure_ascii=False, allow_nan=False, indent=2)
            f.write("\n")
        with SUMMARY.open("x") as f:
            f.write(file.getvalue())
    else:
        expected = json.loads(FIT.read_text())
        # BLAS/LAPACK and floating-point reduction order may affect the final
        # decimals. Forecast reproduction uses the published coefficients.
        for key in SITES:
            for a, b in zip(
                result["sites"][key]["fits"],
                expected["sites"][key]["fits"],
                strict=True,
            ):
                if a["coef"] is not None:
                    np.testing.assert_allclose(a["coef"], b["coef"], rtol=0, atol=2e-6)
                    a["coef"] = b["coef"]
        assert result == expected and file.getvalue() == SUMMARY.read_text()
    print("Verified", len(stats), "training windows through", END)


if __name__ == "__main__":
    main()
