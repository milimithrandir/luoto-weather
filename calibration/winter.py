"""Check the transfer of April–September corrections to a darker season.

The archive lacks exact multi-model initialisations before April 2026.
Compare maxima/minima across hourly estimates of the same nominal lead
within each Finnish day. This is a seasonal diagnostic, not issued data.
"""

import json
from pathlib import Path
import numpy as np
import pandas as pd
from threadpoolctl import threadpool_limits

from archive import data_for, features, load
from extremes import evaluate, FIELDS
from fit import candidate_models, CHOSEN

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "artifacts/evaluation"


def historical_days():
    h, evidence = load()
    local = h.index.tz_localize("UTC").tz_convert("Europe/Helsinki")
    dates = local.strftime("%Y-%m-%d")
    history = h.index < "2025-09-24"
    test = (dates >= "2025-10-01") & (dates <= "2026-03-25")
    assert h.index[test].min() - h.index[history].max() > pd.Timedelta(hours=120)
    days = []
    for lead in range(1, 6):
        result = pd.DataFrame(index=h.index[test])
        d = data_for(h, lead)
        for k in ("temp", "wind"):
            center, x, _ = features(d, h.index, k)
            actual = evidence[k]
            valid = (
                np.isfinite(x).all(axis=1)
                & np.isfinite(center)
                & (np.isfinite(d[k]).sum(axis=1) >= 4)
            )
            opt = CHOSEN[k][lead - 1]
            train = valid & history & np.isfinite(actual)
            estimate = candidate_models(
                x, actual, center, train, valid & test, k, trees=opt == "hybrid"
            )[opt][0]
            result["actual_" + k] = actual[test]
            result["luoto_" + k] = np.nan
            result.loc[valid[test], "luoto_" + k] = estimate
        for date, daily in result.groupby(dates[test]):
            assert len(daily) == (25 if date == "2025-10-26" else 24)
            row = dict(date=date, day_number=lead)
            for name, field in FIELDS.items():
                col = "wind" if name == "wind" else "temp"
                for system in ("actual", "luoto"):
                    series = daily[system + "_" + col]
                    fn = series.min if name == "low" else series.max
                    row[f"{system}_{field}"] = fn(skipna=False)
            days.append(row)
    return pd.DataFrame(days)


def main():
    summer = json.loads((ROOT / "src/data/extremes.json").read_text())
    autumn = pd.read_csv(OUT / "daily.csv")
    winter = historical_days()
    winter.to_csv(OUT / "winter.csv", index=False, float_format="%.5f")
    output = {}
    for name in FIELDS:
        delta = summer[name]["adjustment"]
        season = evaluate(winter, name, delta)
        later = evaluate(autumn, name, delta)
        # Day numbers are treated as separate lead groups. Do not select
        # individual months, leads or offset sizes on the later diagnosis.
        include = (
            summer[name]["validation"]["passed"]
            and season["passed"]
            and later["after"] <= later["before"]
        )
        output[name] = dict(winter=season, autumn=later, include=bool(include))
        print(
            name,
            "earlier",
            season["before"],
            "->",
            season["after"],
            "wins",
            season["wins"],
            "apply",
            include,
        )
    (ROOT / "src/data/winter.json").write_text(
        json.dumps(output, indent=2, allow_nan=False) + "\n"
    )


if __name__ == "__main__":
    with threadpool_limits(limits=1):
        main()
