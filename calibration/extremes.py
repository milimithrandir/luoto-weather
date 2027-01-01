"""Estimate daily extrema with a correction learned only from earlier cycles.

Use a chronological development / validation split. Do not select or refit
on the October–December diagnostic period. A pass requires at least a 2%
pooled MAE gain and improvement at three or more of the five day numbers.
"""

from pathlib import Path
import numpy as np
import pandas as pd
import json

root = Path(__file__).resolve().parents[1]
FIELDS = {"high": "high_C", "low": "low_C", "wind": "wind_m_s"}
DAYS = np.arange(1, 6)


def correction(data, name):
    sign = -1 if name == "low" else 1
    field = FIELDS[name]
    delta = data["actual_" + field] - data["luoto_" + field]
    # Shrink one fifth toward the common correction to reduce sampling noise.
    common = delta.median()
    offsets = []
    for day in DAYS:
        direct = delta.loc[data.day_number == day].dropna()
        if len(direct) < 30:
            raise ValueError("Too few matching days")
        value = 0.8 * direct.median() + 0.2 * common
        offsets.append(float(sign) * max(0.0, sign * value))
    return np.round(offsets, 5).tolist()


def evaluate(data, name, values):
    field = FIELDS[name]
    error = (data["luoto_" + field] - data["actual_" + field]).dropna()
    day = data.loc[error.index, "day_number"]
    adjusted = error + day.map({i + 1: v for i, v in enumerate(values)})
    win_by_day = adjusted.abs().groupby(day).mean() < error.abs().groupby(day).mean()
    gain = 1 - adjusted.abs().mean() / error.abs().mean()
    return dict(
        n=len(error),
        before=round(error.abs().mean(), 5),
        after=round(adjusted.abs().mean(), 5),
        gain=round(gain, 5),
        wins=int(win_by_day.sum()),
        passed=bool(gain >= 0.02 and win_by_day.sum() >= 3),
    )


def main():
    frame = pd.read_csv(root / "calibration/cache/development.csv")
    assert len(frame) == 850 and frame.cycle_utc.nunique() == 170
    assert frame.valid_date_in_Finland.max() <= "2026-09-23"
    train = frame[frame.cycle_utc < "2026-06-24"]
    test = frame[frame.cycle_utc >= "2026-07-01"]
    assert train.valid_date_in_Finland.max() < "2026-06-29"
    assert test.valid_date_in_Finland.min() >= "2026-07-02"
    result = {}
    for name in FIELDS:
        first = correction(train, name)
        scores = evaluate(test, name, first)
        print(name, first, scores)
        result[name] = dict(
            initial=first,
            validation=scores,
            adjustment=correction(frame, name) if scores["passed"] else [0] * 5,
        )
    (root / "src/data/extremes.json").write_text(
        json.dumps(result, allow_nan=False, indent=2) + "\n"
    )


if __name__ == "__main__":
    main()
