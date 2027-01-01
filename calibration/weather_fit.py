"""Train the five wind anchors without exposure to any later weather."""

import argparse
import gzip
import json

import numpy as np
import pandas as pd
from archive import FAMILIES, NAMES, data_for, features, load
from download import CACHE
from fit import CHOSEN, solve
from threadpoolctl import threadpool_limits
from weather_inputs import DAYS, OUT, guard

CUTOFF = np.datetime64("2026-03-26")
REPEATS = 20_000
SEED = 20270103


def training():
    h, truth = load()
    before = h.index.values < CUTOFF
    history = h.loc[before]
    assert history.index.equals(pd.date_range("2024-01-01", "2026-03-25T23", freq="h"))
    assert history.index[-1] + pd.Timedelta(days=8, hours=1) == pd.Timestamp(DAYS[0])
    return history, {field: value[before] for field, value in truth.items()}


def model():
    history, obs = training()
    assert CHOSEN["wind"] == ["balanced"] * 3 + ["smooth"] * 2
    assert len(history) == len(obs["wind"])
    fit = {"models": NAMES, "families": FAMILIES, "wind": []}
    counts = []
    for lead in range(1, 6):
        d = data_for(history, lead)
        center, x, _ = features(d, history.index, "wind")
        mask = (
            np.isfinite(center)
            & np.isfinite(x).all(axis=1)
            & np.isfinite(obs["wind"])
            & (np.isfinite(d["wind"]).sum(axis=1) >= 4)
        )
        penalty, scale = (300, 0.85) if lead <= 3 else (1200, 1.1)
        w = solve(x[mask], (obs["wind"] - center)[mask], penalty, scale).round(9)
        assert np.isfinite(w).all() and len(w) == len(NAMES) + 31
        fit["wind"].append(
            {"weights": w.tolist(), "cut": [], "band": [0], "trees": None}
        )
        counts.append(
            {
                "anchor": 24 * lead,
                "usable": int(mask.sum()),
                "penalty": penalty,
                "scale": scale,
            }
        )
    # Independently reproduce the earlier development fit, if present.
    if (CACHE / "early.json").exists():
        assert fit["wind"] == json.loads((CACHE / "early.json").read_text())["wind"]
        print("All 230 coefficients agree with the archived pre-April development fit.")
    return {
        "start": "2024-01-01T00:00:00Z",
        "end": "2026-03-25T23:00:00Z",
        "hours": len(history),
        "counts": counts,
        "fit": fit,
    }


def samples(length):
    n, remainder = divmod(len(DAYS), length)
    assert length in (7, 14) and not remainder
    # Draw using the default integer width. Compression to bytes is lossless.
    return (
        np.random.Generator(np.random.PCG64(SEED))
        .integers(n, size=(REPEATS, n))
        .astype(np.uint8)
    )


def draws(write=False):
    file = OUT / "draws.bin.gz"
    tables = [samples(length) for length in (7, 14)]
    raw = b"".join(arr.tobytes() for arr in tables)
    if write and not file.exists():
        with file.open("xb") as f:
            f.write(gzip.compress(raw, mtime=0))
    assert gzip.decompress(file.read_bytes()) == raw
    return tables


def run(write):
    guard()
    draws(write)
    fit = model()
    file = OUT / "frozen-wind.json"
    if write and not file.exists():
        file.write_text(json.dumps(fit, allow_nan=False, indent=2) + "\n")
    actual = json.loads(file.read_text())
    for i, element in enumerate(fit["fit"]["wind"]):
        np.testing.assert_allclose(
            element["weights"], actual["fit"]["wind"][i]["weights"], rtol=0, atol=2e-8
        )
        del element["weights"], actual["fit"]["wind"][i]["weights"]
    assert fit == actual
    print(fit["hours"], "training hours ending", fit["end"])
    print(
        [x["usable"] for x in fit["counts"]],
        "usable rows per anchor, 2 ×",
        REPEATS,
        "block samples.",
    )


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--write", action="store_true")
    with threadpool_limits(limits=1):
        run(p.parse_args().write)
