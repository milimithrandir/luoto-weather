"""Checks for pooled detection ratios, paired masks and coverage."""

import unittest

import numpy as np
from weather_hits import TAIL, interval, score


class Detection(unittest.TestCase):
    def setUp(self):
        self.x = np.zeros((266, 48))
        self.wet = self.x.copy()
        self.wet[:, 2] = 0.1

    def test_denominators(self):
        # No all-clear credit and no rounding at the threshold.
        almost = np.nextafter(self.wet, 0)
        almost[:, 1] = 0.1
        data = score(self.wet, almost, self.wet, 0.1)
        self.assertEqual(
            data["reference"],
            {
                "hits": 0,
                "misses": 266,
                "false_alarms": 266,
                "below": 46 * 266,
                "csi": 0,
                "detected_fraction": 0,
                "false_fraction": 1,
            },
        )
        self.assertEqual(data["gain"], 1)
        self.assertEqual(data["intervals"], {"7": [1, 1], "14": [1, 1]})
        self.assertEqual(data["decision"], "higher_luoto")
        self.assertEqual(
            score(almost, self.wet, self.wet, 0.1)["decision"], "higher_reference"
        )

    def test_missing(self):
        self.wet[20:50, 2] = np.nan
        data = score(self.x, self.wet, self.wet, 0.1)
        self.assertEqual(data["n"], 266 * 48 - 30)
        self.assertEqual(data["luoto"]["misses"], 236)
        self.assertIsNone(data["luoto"]["false_fraction"])
        self.x[:27] = np.nan
        self.assertEqual(
            score(self.x, self.wet, self.wet, 0.1)["decision"], "insufficient"
        )

    def test_no_events(self):
        data = score(self.x, self.x, self.x, 0.1)
        self.assertIsNone(data["gain"])
        self.assertIsNone(data["luoto"]["csi"])
        self.assertIsNone(data["luoto"]["detected_fraction"])
        self.assertEqual(data["intervals"], {"7": None, "14": None})
        self.assertEqual(data["decision"], "inconclusive")
        # A nonzero observed point estimate alone is insufficient if
        # any resample has a zero denominator.
        self.x[0, 0] = 0.1
        rare = score(self.x, self.x, self.x, 0.1)
        self.assertEqual(rare["gain"], 0)
        self.assertEqual(rare["intervals"], {"7": None, "14": None})

    def test_weighted_pool(self):
        self.assertEqual(TAIL, 0.05 / 12)
        days = np.array([[1, 1, 1, 8], [1, 19, 1, 2]])
        ci = interval(days, 1, np.array([[0, 1], [1, 0]]))
        self.assertEqual(ci, [-0.1, -0.1])


if __name__ == "__main__":
    unittest.main()
