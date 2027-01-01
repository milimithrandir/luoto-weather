"""Cross-language checks with fictitious observations and parameters."""

import json
import subprocess
from datetime import UTC, datetime

import numpy as np
from risk_fit import FAMILIES, LEVELS, NAMES, fit, predictors
from scipy.special import expit


def cross():
    rng = np.random.default_rng(9521)
    n = 320
    keys = ["one", "two", "three"]
    site = "two"
    # Hourly starts, including boundaries in the day and year and leap day.
    start = (
        int(datetime(2024, 1, 1, tzinfo=UTC).timestamp())
        + rng.integers(0, 365 * 3 * 24, n) * 3600
    )
    start[:4] = [
        int(datetime(2024, 2, 29, 23, tzinfo=UTC).timestamp()),
        int(datetime(2024, 12, 31, 23, tzinfo=UTC).timestamp()),
        start[2] // 86400 * 86400,
        start[3] // 86400 * 86400 + 3600,
    ]
    amounts = rng.choice(
        [np.nan, 0, 0.03, 0.1, 0.5, 1, 2.1, 3, 15, 32, 175, -1, 301], (n, 13)
    ).astype(float)
    amounts[::21, :10] = np.nan
    amounts[::25, :] = 0
    # Leads refer to accumulation ends. No target is current or in the past.
    hours = rng.choice(
        [1.25, 12, 24, 24.01, 30.5, 47.5, 48.0, 61.75, 72.0, 96.0, 112.0, 120.0, 120.1],
        n,
    )
    issued = np.rint(start + 3600 - 3600 * hours).astype(int)
    usable = amounts.copy()
    usable[(usable > 300) | (usable < 0)] = np.nan
    model = {
        "models": NAMES,
        "families": FAMILIES,
        "keys": keys,
        "sites": {site: {"base": [0.12, 0.025], "masks": []}},
        "leads": [],
    }
    predictions = []
    for day in range(1, 6):
        mask = rng.random(13) > 0.2
        model["sites"][site]["masks"].append(mask.tolist())
        a = usable.copy()
        a[:, ~mask] = np.nan
        ok, simple, full, shares, votes = predictors(a, start + 3600, 1, len(keys))
        spec = {"day": day, "full": [], "simple": []}
        out = {
            k: np.full((n, 2), np.nan)
            for k in ("full", "simple", "family", "all", "base")
        }
        for j, t in enumerate(LEVELS):
            for key, design in [("full", full), ("simple", simple[t])]:
                weights = rng.normal(size=design.shape[1])
                spec[key].append(weights.tolist())
                out[key][ok, j] = expit(design[ok] @ weights)
            out["family"][ok, j] = shares[t][ok]
            out["all"][ok, j] = votes[t][ok]
            out["base"][ok, j] = model["sites"][site]["base"][j]
        model["leads"].append(spec)
        predictions.append(out)
    cases = [
        {
            "site": site,
            "start": int(t) * 1000,
            "issued": int(at) * 1000,
            "values": [v if np.isfinite(v) else None for v in x],
        }
        for t, at, x in zip(start, issued, amounts, strict=True)
    ]
    source = """
      import {readFileSync} from 'node:fs'
      import {estimateRainRisk} from './src/core/stationRain.ts'
      const {model,cases}=JSON.parse(readFileSync(0,'utf8'))
      console.log(JSON.stringify(cases.map(s=>estimateRainRisk(model,s.site,s.values,s.start,s.issued))))
    """
    raw = subprocess.check_output(
        ["node", "--input-type=module", "-e", source],
        input=json.dumps({"model": model, "cases": cases}, allow_nan=False).encode(),
    )
    count = 0
    crossings = 0
    for i, live in enumerate(json.loads(raw)):
        h = np.clip(hours[i] / 24, 1, 5)
        l, u = int(np.floor(h)), int(np.ceil(h))
        before = predictions[l - 1]
        after = predictions[u - 1]
        if not (
            np.isfinite(before["full"][i]).all() and np.isfinite(after["full"][i]).all()
        ):
            assert live is None
            continue
        count += 1
        for key in before:
            v = before[key][i] + (h - l) * (after[key][i] - before[key][i])
            over = bool(v[1] > v[0])
            assert (key in live["capped"]) == over
            crossings += over
            v[1] = min(v[1], v[0])
            np.testing.assert_allclose(v, live["result"][key], atol=2e-13, rtol=0.0)
    assert n > count > n * 0.60 and crossings > 10
    labels = (rng.random(1000) < 0.1).astype(int)
    X = np.column_stack([np.ones(len(labels)), rng.normal(size=len(labels))])
    assert len(fit(X, labels)) == 2
    print(
        "Verified",
        n,
        "synthetic inputs with",
        count,
        "paired rows and",
        crossings,
        "threshold corrections.",
    )


if __name__ == "__main__":
    cross()
