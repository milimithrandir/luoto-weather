"""Validate occurrence and amount calibration before looking at later months.

Hourly amount estimates are conditional means. We care about the sum over
a day as well as the per-hour squared error. The raw comparison is a family
average. All reference series use the same set of measured times.
"""

import numpy as np
from threadpoolctl import threadpool_limits
from sklearn.linear_model import LogisticRegression, PoissonRegressor
from archive import rain_features, family_values, load, data_for
from fit import FOLDS


def params(data, times):
    x = rain_features(data, times)
    family = family_values(data["rain"])
    valid = np.isfinite(family).sum(axis=1) >= 4
    central = np.full(len(times), np.nan)
    near = central.copy()
    raw_mean = central.copy()
    central[valid] = np.nanmean(family[valid], axis=1)
    near[valid] = np.nanmedian(family[valid], axis=1)
    raw_mean[valid] = np.nanmean(data["rain"][valid], axis=1)
    return x, central, near, raw_mean


def calibrated(x, y, train, check):
    w = (y[train] >= 0.1).astype(int)
    proba = {}
    for amount in [0.8, 4, 20]:
        cls = LogisticRegression(alpha=amount, max_iter=500, fit_intercept=False).fit(
            x[train], w
        )
        proba["logit" + str(amount)] = cls.predict_proba(x[check])[:, 1]
    result = {}
    for alpha in [0.002, 0.02, 0.1]:
        reg = PoissonRegressor(alpha=alpha, max_iter=500, tol=1e-8).fit(
            x[train, 1:], y[train]
        )
        result["glm" + str(alpha)] = reg.predict(x[check, 1:])
    for alpha in [0.02, 0.2]:
        reg = PoissonRegressor(alpha=alpha, max_iter=500, tol=1e-8).fit(
            x[train, 1:][w > 0], y[train][w > 0]
        )
        result["hurdle" + str(alpha)] = proba["logit4"] * reg.predict(x[check, 1:])
    return proba, result


def main():
    np.seterr(over="raise", invalid="raise")
    h, truth = load()
    y = truth["rain"]
    date = h.index.values
    for lead in range(1, 6):
        x, avg, mid, raw = params(data_for(h, lead), h.index)
        valid = np.isfinite(y) & np.isfinite(x).all(axis=1) & np.isfinite(avg)
        probs = {}
        amounts = {}
        for cutoff, start, end in FOLDS:
            train = valid & (date < np.datetime64(cutoff))
            test = valid & (date >= np.datetime64(start)) & (date < np.datetime64(end))
            p, a = calibrated(x, y, train, test)
            for k, v in p.items():
                probs.setdefault(k, np.full_like(y, np.nan))[test] = v
            for k, v in a.items():
                amounts.setdefault(k, np.full_like(y, np.nan))[test] = v
        selected = np.isfinite(probs["logit4"])
        obs = (y[selected] >= 0.1).astype(float)
        print(
            "Lead",
            lead,
            "Brier",
            {
                k: round(float(np.mean((v[selected] - obs) ** 2)), 6)
                for k, v in (probs | {"vote": x[:, 1]}).items()
            },
        )
        print("estimate      hours RMSE   MAE   bias   days RMSE    MAE    bias")
        for k, v in (
            {"original": 0.6 * avg + 0.4 * mid, "family": avg, "raw": raw} | amounts
        ).items():
            mask = selected & np.isfinite(v)
            err = np.where(mask, v - y, np.nan)
            hour = err[mask]
            day = np.sum(err.reshape(-1, 24), axis=1)
            day = day[np.isfinite(day)]
            stats = lambda e: (
                f"{np.sqrt(np.mean(e**2)):7.4f} {abs(e).mean():6.4f} {e.mean():7.4f}"
            )
            print(f"{k:<13} {stats(hour)}   {stats(day)}", flush=True)


if __name__ == "__main__":
    with threadpool_limits(limits=1):
        main()
