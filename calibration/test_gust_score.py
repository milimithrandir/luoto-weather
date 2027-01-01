"""Synthetic tests of safety checks, duplicate horizons and incomplete hours."""

import unittest
from copy import deepcopy

import numpy as np
from gust_score import DIRECT, METHODS, all_scores, criteria, score_chance


class GustScore(unittest.TestCase):
    def test_recall_can_block_an_accuracy_gain(self):
        y = np.tile([7.0, 9.0, 10.0, 15.0], (266, 30))
        a = np.where(y == 15, 14.9, y)
        b = y + 1.5
        raw = dict(zip(DIRECT, (a, b, b), strict=True))
        before, weeks, _ = all_scores(y, raw, 1, np.ones_like(y, dtype=bool))
        self.assertEqual(len(weeks), 38)
        self.assertEqual(before["decision"], "lower_luoto")
        self.assertEqual(
            [k for k, v in before["checks"].items() if not v], ["recall15"]
        )
        self.assertFalse(before["offer"])
        raw["model"] = y
        after, _, _ = all_scores(y, raw, 1, np.ones_like(y, dtype=bool))
        self.assertTrue(after["offer"])
        self.assertEqual((after["n"], after["distinct"]), (31920, 6480))
        one = deepcopy(after)
        one["by_day"][1]["adjusted"] = 0
        self.assertFalse(criteria(one, 1)["adjusted"])

    def test_undefined_checks_fail_and_no_gaps_are_filled(self):
        y = np.full((266, 120), 6.0)
        y[:11, :] = np.nan
        a = np.full_like(y, 6.0)
        a[25:27] = np.nan
        data = {"model": a, "original": a + 2, "basic": a + 1}
        info, _, _ = all_scores(y, data, 1, np.ones_like(y, dtype=bool))
        self.assertEqual(info["missing_forecast"], 240)
        self.assertEqual(info["missing_reading"], 1320)
        self.assertFalse(info["checks"]["recall15"])
        self.assertFalse(info["checks"]["csi10"])
        self.assertFalse(info["offer"])
        self.assertEqual(info["n"], 253 * 120)

    def test_catch_counts_and_probability_table_are_distinct(self):
        y = np.array([0, 1, 1, 0, 1])
        v = np.array([0.1, 0.2, 0.3, 0.5, 1.0])
        score = score_chance(v, y)
        self.assertEqual(score["events"], 3)
        self.assertEqual(score["detections"]["25"]["misses"], 1)
        self.assertEqual(score["detections"]["25"]["false_alarms"], 1)
        self.assertEqual(score["detections"]["50"]["hits"], 1)

    def test_support_vs_vote_alone_does_not_qualify(self):
        y = np.tile([0.0, 1.0], (266, 20))
        model = y * 0.75 + 0.125
        predictions = dict(
            zip(METHODS, (model, y, y * 0.5 + 0.25, y * 0 + 0.5), strict=True)
        )
        result, weeks, bins = all_scores(y, predictions, 3)
        self.assertEqual((len(weeks), len(bins)), (38, 168))
        self.assertEqual(result["distinct"], 2160)
        self.assertEqual(result["decision"], "lower_luoto")
        self.assertFalse(result["checks"]["simple"])
        self.assertFalse(result["offer"])
        predictions["basic"] = model
        result, _, _ = all_scores(y, predictions, 3)
        self.assertTrue(result["offer"])


if __name__ == "__main__":
    unittest.main()
