"""Train, compare methods in forward validation, freeze, then test on later observations.

No forecast row with a station label from the holdout enters the solver.
For the research version, all archive timestamps are UTC. Each lead is fitted separately.
"""

import argparse
import json
from pathlib import Path

import numpy as np
from scipy.optimize import minimize
from sklearn.ensemble import GradientBoostingRegressor
from sklearn.linear_model import LogisticRegression
from threadpoolctl import threadpool_limits

from archive import (
    FAMILIES,
    NAMES,
    data_for,
    family_values,
    features,
    load,
    rain_features,
)

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "artifacts"
DAYS = 24
SEP = np.datetime64("2026-09-24")
TEST_DATE = np.datetime64("2026-10-01")
RAIN_CUT = SEP
RAIN_TEST = TEST_DATE
# A gap exceeding every evaluated lead keeps all fitting labels before the
# forecast origin, including at the train/validation boundaries.
FOLDS = [
    ("2025-12-25", "2026-01-01", "2026-05-01"),
    ("2026-04-24", "2026-05-01", "2026-09-24"),
]
MODELS = len(NAMES)


def number(v):
    return round(float(v), 5)


def scores(pred, actual):
    good = np.isfinite(pred) & np.isfinite(actual)
    err = pred[good] - actual[good]
    if not len(err):
        return None
    return dict(
        n=len(err),
        mae=number(abs(err).mean()),
        bias=number(err.mean()),
        rmse=number(np.sqrt((err**2).mean())),
        within1=number((abs(err) <= 1).mean() * 100),
    )


def paired(times, truth, pred, other):
    valid = np.isfinite(truth) & np.isfinite(pred) & np.isfinite(other)
    if not valid.any():
        return None
    x, y, a = pred[valid], other[valid], truth[valid]
    days = times[valid].to_numpy(dtype="datetime64[D]").astype(int)
    # Pair by valid hour, then resample whole 7-day blocks, not dependent hours.
    group = (days - days.min()) // 7
    n = np.bincount(group)
    diff = np.bincount(group, weights=np.abs(y - a) - np.abs(x - a))
    choice = np.random.default_rng(42).integers(len(n), size=(3000, len(n)))
    margins = diff[choice].sum(axis=1) / np.maximum(1, n[choice].sum(axis=1))
    return dict(
        model=scores(x, a),
        reference=scores(y, a),
        gain=number(diff.sum() / len(x)),
        gain95=list(map(number, np.quantile(margins, [0.025, 0.975]))),
    )


def solve(X, y, regularization=300, robust=0.8):
    # Model deviations use nonnegative, bounded weights, shrunk toward the family
    # median. Restrict their sum to a convex blend. The harmonic terms following
    # them describe bias, including systematic coastal and diurnal effects.
    penalty = np.full(X.shape[1], regularization, dtype=float)
    penalty[:MODELS] *= 0.55
    penalty[MODELS] = 10.0
    penalty[MODELS + 1 : MODELS + 5] *= 0.35
    w = np.ones(len(y))
    z = np.zeros(X.shape[1])
    for _ in range(7 if robust else 1):
        xt = X.T * w
        A = (xt @ X + np.diag(penalty)) / len(y)
        b = (xt @ y) / len(y)

        def value(u):
            return 0.5 * u @ (A @ u) - b @ u, A @ u - b

        result = minimize(
            value,
            z,
            method="SLSQP",
            jac=True,
            bounds=[(0, 0.66)] * MODELS + [(None, None)] * (X.shape[1] - MODELS),
            constraints=[
                dict(
                    type="ineq",
                    fun=lambda u: 1 - u[:MODELS].sum(),
                    jac=lambda u: np.r_[-np.ones(MODELS), np.zeros(len(u) - MODELS)],
                )
            ],
            options={"maxiter": 160, "ftol": 1e-10},
        )
        if not result.success:
            raise RuntimeError(result.message)
        z = result.x
        w = 1 / np.sqrt(1 + ((y - X @ z) / max(robust, 0.01)) ** 2)
    return z


def final_bounds(p, center, field):
    v = np.clip(p, center - 5, center + 5)
    return np.maximum(v, 0) if field == "wind" else v


def regressor():
    return GradientBoostingRegressor(
        n_estimators=60,
        learning_rate=0.06,
        max_depth=3,
        min_samples_leaf=85,
        loss="huber",
        random_state=8,
    )


def export_trees(model):
    # A branch is feature, split, left index, right index. A leaf has index -1
    # and its output already includes the learning rate.
    forest = []
    for tree in model.estimators_[:, 0]:
        nodes = tree.tree_
        forest.append(
            [
                [
                    int(nodes.feature[i]),
                    round(float(nodes.threshold[i]), 12),
                    int(nodes.children_left[i]),
                    int(nodes.children_right[i]),
                ]
                if nodes.children_left[i] != -1
                else [-1, round(float(nodes.value[i, 0, 0]) * model.learning_rate, 11)]
                for i in range(nodes.node_count)
            ]
        )
    return {"init": float(model.init_.constant_[0, 0]), "forest": forest}


def candidate_models(X, y, center, train, check, field, trees=False):
    candidates = {}
    for title, penalty, robust in [
        ("plain", 300, 0),
        ("balanced", 300, 0.85),
        ("smooth", 1200, 1.1),
        ("flex", 70, 0.65),
    ]:
        coef = solve(X[train], (y - center)[train], penalty, robust)
        pred = center[check] + X[check] @ coef
        candidates[title] = (final_bounds(pred, center[check], field), coef)
    if trees:
        model = regressor()
        model.fit(X[train], (y - center)[train])
        p = final_bounds(center[check] + model.predict(X[check]), center[check], field)
        candidates["trees"] = (p, model)
        candidates["hybrid"] = (0.5 * (p + candidates["balanced"][0]), model)
    return candidates


def assess(h, truth, lead, field, d, trees=False, final=False):
    y = truth[field]
    c, X, spread = features(d, h.index, field)
    date = h.index.values
    raw = d[field]
    names = {m: raw[:, i] for i, m in enumerate(NAMES)}
    avg = np.nanmean(raw, axis=1)
    valid = (
        np.isfinite(c)
        & np.isfinite(y)
        & np.isfinite(X).all(axis=1)
        & (np.isfinite(raw).sum(axis=1) >= 4)
    )
    cv = {}
    for cutoff, begin, end in FOLDS:
        train = valid & (date < np.datetime64(cutoff))
        check = valid & (date >= np.datetime64(begin)) & (date < np.datetime64(end))
        if not check.any() or not train.any():
            raise RuntimeError("Insufficient fitting history")
        results = candidate_models(
            X,
            y,
            c,
            train,
            check,
            field,
            trees=trees or (final and CHOSEN[field][lead - 1] == "hybrid"),
        )
        for k, (pred, _) in results.items():
            cv.setdefault(k, np.full_like(c, np.nan))[check] = pred
    valmask = np.isfinite(cv["balanced"])
    metrics = {
        k: scores(v[valmask], y[valmask])["mae"]
        for k, v in (cv | {"mean": avg, "median": c}).items()
    }
    print(f"{field} +{lead * 24}h", metrics, flush=True)
    if not final:
        return None
    # Preselected from the two forward validation folds, never the test scores.
    option = CHOSEN[field][lead - 1]
    strength = {
        "balanced": (300, 0.85),
        "plain": (300, 0),
        "smooth": (1200, 1.1),
        "flex": (70, 0.65),
    }
    train = valid & (date < SEP)
    test = valid & (date >= TEST_DATE)
    z = solve(
        X[train],
        (y - c)[train],
        *strength["balanced" if option == "hybrid" else option],
    )
    result = final_bounds(c + X @ z, c, field)
    forest = None
    if option == "hybrid":
        reg = regressor().fit(X[train], (y - c)[train])
        result = 0.5 * (result + final_bounds(c + reg.predict(X), c, field))
        forest = export_trees(reg)
    # Use CV residuals to estimate a central, spread-dependent error envelope.
    # Binning by disagreement and pooling with the overall quantile damp noise.
    err = np.abs(cv[option][valmask] - y[valmask])
    base = np.quantile(err, 0.8)
    # Round only the bin selector to a common precision before comparison.
    # Otherwise numpy and JS can put a tie on opposite sides of a boundary.
    bin_spread = np.round(spread, 7)
    s = bin_spread[valmask]
    cut = np.round(np.quantile(s, [0.2, 0.4, 0.6, 0.8]), 9)
    band = np.maximum.accumulate(
        [
            0.25 * base + 0.75 * np.quantile(err[np.digitize(s, cut) == i], 0.8)
            for i in range(5)
        ]
    )
    width = band[np.digitize(bin_spread[test], cut)]
    coverage = number(np.mean(np.abs(result[test] - y[test]) <= width))
    refs = {"mean": avg, "median": c} | names
    details = {
        k: paired(h.index[test], y[test], result[test], v[test])
        for k, v in refs.items()
    }
    row = dict(
        lead=lead * 24,
        field=field,
        option=option,
        fitN=int(train.sum()),
        cvN=int(valmask.sum()),
        validation=metrics,
        test=scores(result[test], y[test]),
        references=details,
        bandCoverage=coverage,
    )
    spec = dict(
        weights=z.round(9).tolist(),
        cut=cut.round(9).tolist(),
        band=band.round(6).tolist(),
        trees=forest,
    )
    good = np.where(test & np.isfinite(result))[0]
    examples = []
    for i in good[[0, len(good) // 3, len(good) // 2, -1]]:
        examples.append(
            dict(
                time=int(h.index[i].timestamp() * 1000),
                lead=lead,
                field=field,
                data={
                    k: [None if not np.isfinite(x) else float(x) for x in v[i]]
                    for k, v in d.items()
                },
                expected=number(result[i]),
                width=number(band[np.digitize(bin_spread[i], cut)]),
            )
        )
    return spec, row, examples


CHOSEN = {
    "temp": ["hybrid", "hybrid", "smooth", "balanced", "balanced"],
    "wind": ["balanced", "balanced", "balanced", "smooth", "smooth"],
}


def wet(h, truth, lead, d, final):
    if not final:
        return None
    p = truth["rain"]
    y = (p >= 0.1).astype(int)
    x = rain_features(d, h.index)
    valid = (
        np.isfinite(p)
        & np.isfinite(x).all(axis=1)
        & (np.isfinite(d["rain"]).sum(axis=1) >= 4)
    )
    train = valid & (h.index.values < RAIN_CUT)
    check = valid & (h.index.values >= RAIN_TEST)
    estimator = LogisticRegression(alpha=4, max_iter=400, fit_intercept=False).fit(
        x[train], y[train]
    )
    proba = estimator.predict_proba(x[check])[:, 1]
    obs = y[check]
    baseline = y[train].mean()
    consensus = x[check, 1]

    def brier(z):
        return number(np.mean((z - obs) ** 2))

    print(
        "Precipitation",
        lead,
        "Brier",
        brier(proba),
        "base",
        brier(baseline),
        "raw vote",
        brier(consensus),
    )
    return (
        estimator.coef_[0].round(8).tolist(),
        dict(
            lead=lead * 24,
            n=len(obs),
            trainN=int(train.sum()),
            wet=int(obs.sum()),
            brier=brier(proba),
            vote=brier(consensus),
            base=brier(baseline),
            observed=number(np.mean(obs)),
            forecast=number(np.mean(proba)),
        ),
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--trees",
        action="store_true",
        help="Include nonlinear challenger during validation",
    )
    parser.add_argument(
        "--freeze",
        action="store_true",
        help="Freeze the chosen methods and evaluate separately",
    )
    args = parser.parse_args()
    h, truth = load()
    print("Data", h.index[0], h.index[-1], len(h))
    if args.freeze:
        assert len(h) == 26208 and h.index[0].year == 2024 and h.index[0].month == 1
    fitted = {"models": NAMES, "families": FAMILIES, "temp": [], "wind": [], "wet": []}
    rows = {"temp": [], "wind": [], "wet": []}
    examples = []
    for lead in range(1, 6):
        d = data_for(h, lead)
        for field in ("temp", "wind"):
            out = assess(h, truth, lead, field, d, trees=args.trees, final=args.freeze)
            if args.freeze:
                spec, row, tests = out
                fitted[field].append(spec)
                rows[field].append(row)
                examples += tests
        rain = wet(h, truth, lead, d, args.freeze)
        if args.freeze:
            fitted["wet"].append(rain[0])
            rows["wet"].append(rain[1])
    if args.freeze:
        for obj, file in [
            (fitted, "src/data/fit.json"),
            (rows, "src/data/verification.json"),
            (examples, "test/cases.json"),
        ]:
            (ROOT / file).write_text(
                json.dumps(
                    obj,
                    allow_nan=False,
                    indent=2 if file.endswith("verification.json") else None,
                )
                + "\n"
            )
        for field in ["temp", "wind"]:
            for row in rows[field]:
                print(
                    field,
                    row["lead"],
                    row["test"]["n"],
                    row["test"]["mae"],
                    *(
                        row["references"][k]["reference"]["mae"]
                        for k in ["mean", "median", "ifs", "icon", "aifs", "ifsmean"]
                    ),
                    row["bandCoverage"],
                )


if __name__ == "__main__":
    with threadpool_limits(limits=1):
        main()
