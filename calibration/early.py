"""Freeze the hourly calibration before the daily-extremes development period.

The bridge takes only temperature and wind predictions from these parameters.
This is a research-only model. The packaged forecast uses the September fit.
"""

import json
import numpy as np
from threadpoolctl import threadpool_limits
from sklearn.linear_model import LogisticRegression
from archive import FAMILIES, NAMES, data_for, features, load, rain_features
from download import CACHE
from fit import CHOSEN, solve, regressor, export_trees

CUTOFF = np.datetime64("2026-03-26")


def train():
    data, obs = load()
    before = data.index.values < CUTOFF
    # Leave all subsequent labels and forecast rows out of this fit.
    history = data.loc[before]
    obj = dict(models=NAMES, families=FAMILIES, temp=[], wind=[], wet=[])
    for lead in range(1, 6):
        d = data_for(history, lead)
        for k in ("temp", "wind"):
            center, x, _ = features(d, history.index, k)
            y = obs[k][before] - center
            use = (
                np.isfinite(y)
                & np.isfinite(x).all(axis=1)
                & (np.isfinite(d[k]).sum(axis=1) >= 4)
            )
            option = CHOSEN[k][lead - 1]
            strength = (1200, 1.1) if option == "smooth" else (300, 0.85)
            coef = solve(x[use], y[use], *strength)
            trees = (
                export_trees(regressor().fit(x[use], y[use]))
                if option == "hybrid"
                else None
            )
            # The daily calibration never reads the uncertainty band.
            obj[k].append(
                dict(weights=coef.round(9).tolist(), cut=[], band=[0], trees=trees)
            )
        x = rain_features(d, history.index)
        rain = obs["rain"][before]
        valid = (
            np.isfinite(rain)
            & np.isfinite(x).all(axis=1)
            & (np.isfinite(d["rain"]).sum(axis=1) >= 4)
        )
        wet = (rain >= 0.1).astype(int)
        cls = LogisticRegression(alpha=4, max_iter=400, fit_intercept=False).fit(
            x[valid], wet[valid]
        )
        obj["wet"].append(cls.coef_[0].round(8).tolist())
        print(lead * 24, "h fit through", history.index[-1], flush=True)
    (CACHE / "early.json").write_text(json.dumps(obj, allow_nan=False) + "\n")


if __name__ == "__main__":
    with threadpool_limits(limits=1):
        train()
