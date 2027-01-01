"""One fixed forecast per lead. No target-place histories enter these fits."""

import argparse
import csv
import json
from hashlib import sha256
from io import StringIO

import numpy as np
from archive import FAMILIES, NAMES
from fit import solve
from regional import END, ROOT, SITES, START, STATIONS, saved
from regional_fit import LEADS, SEASON, SOURCE, coverage, features, fields
from threadpoolctl import threadpool_limits
from towns import IDS, OUT, STATION_OUT

FIT = OUT / "fit.json"
COVERAGE = OUT / "training.csv"


def original():
    # The original inputs were independently sealed before that evaluation.
    seal = (STATION_OUT / "inputs.sha256").read_bytes()
    assert (
        sha256(seal).hexdigest()
        == "a5f6e1706d4dedf00ba1d4654ef0048c765a19f8006b9a28d134f5c00376da1d"
    )
    hashes = dict(line.split("  ")[::-1] for line in seal.decode().splitlines())
    assert (
        hashes[str(SOURCE.relative_to(ROOT))] == sha256(SOURCE.read_bytes()).hexdigest()
    )
    data = saved(SOURCE)
    assert list(data) == list(SITES)
    assert not IDS.intersection(s["id"] for s in STATIONS.values())
    sites = [fields(k, data[k]) for k in SITES]
    for _, _, hours in sites:
        np.testing.assert_array_equal(hours, sites[0][2])
    matrix = np.concatenate([d[0] for d in sites], axis=1)
    truth = np.concatenate([d[1] for d in sites])
    valid = np.concatenate([d[2] for d in sites])
    assert matrix.shape == (5, len(SITES) * SEASON, len(NAMES))
    return matrix, truth, valid


def fit_lead(lead, matrix, truth, valid):
    allowed = coverage(matrix, lead)
    centre, x, use = features(np.where(allowed, matrix, np.nan), valid)
    use &= np.isfinite(truth) & np.isfinite(x).all(axis=1)
    count = int(use.sum())
    params = None
    if count >= 2000:
        with threadpool_limits(limits=1):
            coef = solve(x[use], truth[use] - centre[use], 300, 0.85)
        assert np.isfinite(coef).all()
        assert np.min(coef[: len(NAMES)]) >= -1e-10
        assert np.sum(coef[: len(NAMES)]) <= 1 + 1e-8
        params = np.round(coef, 10).tolist()
    summary = {
        "lead": 24 * lead,
        "possible": len(truth),
        "measurements": int(np.isfinite(truth).sum()),
        "fit_hours": count,
        **{
            k: int(v)
            for k, v in zip(
                SITES, use.reshape(len(SITES), SEASON).sum(axis=1), strict=True
            )
        },
        "included_models": " ".join(k for i, k in enumerate(NAMES) if allowed[i]),
    }
    return {"included": allowed.tolist(), "rows": count, "coef": params}, summary


def train():
    data, truth, valid = original()
    stats = []
    fits = []
    for lead in LEADS:
        item, summary = fit_lead(lead, data[lead - 1], truth, valid)
        fits.append(item)
        stats.append(summary)
    buf = StringIO()
    table = csv.DictWriter(buf, fieldnames=stats[0].keys(), lineterminator="\n")
    table.writeheader()
    table.writerows(stats)
    return {
        "start": str(START),
        "end": str(END),
        "training_ids": [s["id"] for s in STATIONS.values()],
        "models": NAMES,
        "families": FAMILIES,
        "fits": fits,
    }, buf.getvalue()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true")
    write = parser.parse_args().write
    result, stats = train()
    if write:
        with FIT.open("x") as f:
            json.dump(result, f, indent=2, allow_nan=False)
            f.write("\n")
        with COVERAGE.open("x") as f:
            f.write(stats)
    original_fit = json.loads(FIT.read_text())
    for a, b in zip(result["fits"], original_fit["fits"], strict=True):
        if a["coef"] is not None:
            np.testing.assert_allclose(a["coef"], b["coef"], rtol=0, atol=2e-6)
            a["coef"] = b["coef"]
    assert original_fit == result and COVERAGE.read_text() == stats
    print("Verified five pooled fits, common to every new town through", END)
    print(stats)


if __name__ == "__main__":
    main()
