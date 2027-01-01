"""Synthetic tests of the rain-risk study, entirely independent of trial observations."""

import csv
import unittest
from io import StringIO

import numpy as np
from risk_score import (
    METHODS,
    SITES,
    TOTAL,
    analyze,
    classify,
    estimate,
    forecast_counts,
    interval,
    rule,
)


def simulated():
    readings = {s: (np.arange(TOTAL) % 8 == 0) * 1.0 for s in SITES}
    rows = []
    for i in range(54):
        for site in SITES:
            for h in range(120):
                y = readings[site][120 * i + h]
                if site == "helsinki":
                    y = 1 - y
                row = {
                    "issue": str(i),
                    "site": site,
                    "hour": str(h + 1),
                    "capped_full": 0,
                    "capped_simple": 0,
                }
                for level in ("01", "10"):
                    for k, v in zip(
                        METHODS, [y, 0.2 + 0.6 * y, 0.5, 0.75, 0.125], strict=True
                    ):
                        row[k + "_" + level] = str(v)
                rows.append(row)
    return rows, readings


class Rules(unittest.TestCase):
    def test_bins(self):
        p = np.array([0, 0.01, 0.05, 0.1, 0.2, 0.4, 0.6, 0.8, 1])
        y = np.array([False, False, True, True, True, False, True, False, True])
        bins, alarms = forecast_counts(p, y)
        self.assertEqual([x[2] for x in bins], [1, 1, 1, 1, 1, 1, 1, 2])
        self.assertEqual(alarms[0], [0.1, 4, 1, 2, 2])
        self.assertEqual(alarms[2], [0.5, 2, 3, 1, 3])

    def test_missing_and_dry(self):
        p = np.zeros((4, len(METHODS)))
        p[1, 2] = np.nan
        result, mask, _ = estimate(
            np.ones(4, dtype=bool), np.array([0.0, 1.0, np.nan, 0.1]), p, 0.1
        )
        self.assertEqual(mask.tolist(), [True, False, False, True])
        self.assertEqual(result["brier"]["family"], 0.5)
        self.assertEqual(result["missing_forecast"], 1)
        self.assertEqual(result["missing_reading"], 1)

    def test_timing_and_both_limits(self):
        for scale in [3, 6]:
            self.assertEqual(
                interval(np.arange(54), np.full(54, -0.3), scale), [-0.3, -0.3]
            )
            self.assertEqual(interval([0, 2], [0.1, 0.2], scale), [None, None])

    def test_direction_and_coverage(self):
        good = {"possible": 100, "n": 90}
        limit = {"possible": 100, "n": 75}
        sites = {"a": limit}
        self.assertEqual(
            classify(good, sites, [[0.1, 0.2], [0.0, 0.2]]), "inconclusive"
        )
        self.assertEqual(
            classify(good, sites, [[-0.2, -0.1], [-0.2, -0.1]]), "lower_family"
        )
        self.assertEqual(
            classify(good, sites, [[0.1, 0.2], [0.05, 0.2]]), "lower_fitted"
        )
        self.assertEqual(
            classify(limit, sites, [[0.1, 0.2], [0.1, 0.2]]), "insufficient_coverage"
        )
        sites["a"] = {"possible": 100, "n": 74}
        self.assertEqual(
            classify(good, sites, [[0.1, 0.2], [0.1, 0.2]]), "insufficient_coverage"
        )

    def test_simple_stronger_disqualifies(self):
        example = {
            "decision": "lower_fitted",
            "pooled": {
                "brier": {"family": 0.1, "full": 0.09, "base": 0.15, "simple": 0.08}
            },
            "sites": {"a": {"brier": {"full": 0.108, "family": 0.1}}},
        }
        self.assertEqual(rule(example), ["simpler", "site_a"])

    def test_exclude_helsinki_from_primary(self):
        rows, obs = simulated()
        result, tables = analyze(rows, obs)
        self.assertTrue(result["offer"])
        self.assertFalse(result["offer_helsinki"])
        full = result["formal"]["10"]
        self.assertEqual(full["pooled"]["n"], 32400)
        self.assertEqual(full["pooled"]["events"], 4050)
        self.assertEqual(full["pooled"]["brier"]["full"], 0.0)
        self.assertEqual(full["pooled"]["brier"]["family"], 0.25)
        self.assertEqual(full["helsinki"]["brier"]["full"], 1.0)
        self.assertEqual(full["interval30"], [0.25, 0.25])
        for file, n in [
            ("all-results.csv", 84),
            ("reliability.csv", 3360),
            ("detections.csv", 1260),
            ("pairs.csv.gz", 38880),
        ]:
            data = list(csv.reader(StringIO(tables[file].decode())))
            self.assertEqual(len(data) - 1, n)
            self.assertTrue(all(len(r) == len(data[0]) for r in data))
        self.assertEqual(data_value(tables, "brier_family"), "0.25")


def data_value(tables, name):
    return next(csv.DictReader(StringIO(tables["all-results.csv"].decode())))[name]


if __name__ == "__main__":
    unittest.main()
