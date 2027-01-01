"""Synthetic scoring checks and an offline dry run while the model archive is empty."""

import unittest
from unittest.mock import patch

from meps_score import (
    SCALES,
    SETS,
    aligned,
    classify,
    interval,
    quantized,
    stats,
    study,
)


def case(lead=0, a=1, b=1.5, flag="matched", nordic=1.3):
    return {
        "group": "regional",
        "issue": lead,
        "observed": 0,
        "luoto": a,
        "general": 3,
        "bilinear": b,
        "nearest": b + 0.1,
        "met_nordic": nordic,
        "status": flag,
    }


class Scoring(unittest.TestCase):
    def test_tenth_rounds_fairly(self):
        for x, y in [(1.05, 1.1), (1.149, 1.1), (-1.05, -1.1), (-0.05, -0.1)]:
            self.assertEqual(quantized(x), y)
        r = stats([case(a=-0.55, b=0.55)], "tenth")
        self.assertEqual(r["luoto_mae"], 0.6)
        self.assertEqual(r["meps_mae"], 0.6)
        self.assertEqual(r["ties"], 1)

    def test_no_losses_discarded(self):
        rows = [
            case(a=-2, b=-1),
            case(a=0, b=2, nordic=None),
            case(flag="late"),
            case(flag="missing_observation"),
        ]
        s = stats(rows)
        self.assertEqual(s["n"], 2)
        self.assertEqual(s["closer"], 1)
        self.assertEqual(s["farther"], 1)
        self.assertEqual(s["luoto_bias"], -1)
        self.assertEqual(s["gain"], 0.5)
        self.assertEqual(stats(rows, "nearest")["n"], 2)
        self.assertEqual(stats(rows, "shared")["n"], 1)
        self.assertEqual(stats(rows, "shared")["gain"], -1)
        self.assertEqual(stats(rows, "shared")["nordic_mae"], 1.3)

    def test_resampling(self):
        for group, dates in SETS.items():
            for scale in SCALES[group]:
                constant = [case(lead=i) for i in range(len(dates))]
                self.assertEqual(interval(group, scale, constant), [0.5, 0.5])
                self.assertEqual(interval(group, scale, constant[:1]), [None, None])

    def test_limits(self):
        eligible = {"possible": 100, "n": 90}
        one = {"possible": 100, "n": 75}
        self.assertEqual(classify(eligible, [one], [[1, 2], [0, 2]]), "inconclusive")
        self.assertEqual(classify(eligible, [one], [[1, 2], [0.1, 2]]), "lower_luoto")
        self.assertEqual(
            classify(eligible, [one], [[-1, -0.5], [-2, -1]]), "lower_meps"
        )
        self.assertEqual(
            classify(eligible, [{"possible": 100, "n": 74}], [[1, 2], [1, 2]]),
            "insufficient_coverage",
        )

    def test_all_dates_retained_without_meps(self):
        with patch(
            "meps_score.extract", return_value=("missing_cycle", [(None, None)] * 48)
        ):
            for group, issues in SETS.items():
                rows = aligned(group, {str(d): None for d in issues})
                result, scores, dates = study(group, rows)
                self.assertEqual(result["decision"], "insufficient_coverage")
                self.assertEqual(result["dates"]["matched"], 0)
                self.assertEqual(result["primary"]["n"], 0)
                self.assertEqual(
                    result["primary"]["possible"],
                    4032 if group == "helsinki" else 18144,
                )
                self.assertEqual(len(dates), len(issues))
                self.assertEqual(len(scores), 24 if group == "helsinki" else 96)


if __name__ == "__main__":
    unittest.main()
