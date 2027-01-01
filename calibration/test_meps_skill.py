import unittest

import numpy as np
from meps_skill import supplemental


class CommonSamples(unittest.TestCase):
    def test_intersect_each_variable_and_preserve_missing_issues(self):
        matrix = np.zeros((266, 48))
        ours = {k: matrix.copy() for k in ("rain", "wind")}
        a = {
            k: matrix + 1
            for k in ("rain", "wind", "nearest_rain", "nearest_wind", "vector_wind")
        }
        b = {k: matrix + 2 for k in ours}
        # Different missing hours. None of the common comparisons should
        # borrow an hour from a day without a shared wind forecast.
        a["rain"][0, 0] = np.nan
        a["nearest_rain"][0, 1] = np.nan
        b["rain"][1, 1] = np.nan
        ours["rain"][1, 2] = np.nan
        a["wind"][:2, :] = np.nan
        a["vector_wind"][2, 0] = np.nan
        b["wind"][2:5, :] = np.nan
        readings = np.zeros((6481, 2))
        case = supplemental(ours, a, b, readings, 1)
        self.assertEqual(case["negative_increments"], 1)
        for label in ("nordic", "meps"):
            self.assertEqual(case["common"]["rain"][label]["n"], 266 * 48 - 3)
            self.assertEqual(case["common"]["wind"][label]["n"], 261 * 48)
            self.assertEqual(case["common"]["wind"][label]["dates"]["missing"], 5)
            self.assertEqual(case["common"]["wind"][label]["decision"], "lower_luoto")
        self.assertEqual(case["common"]["rain"]["meps"]["intervals"]["14"], [1, 1])
        self.assertEqual(case["common"]["wind"]["nordic"]["intervals"]["7"], [2, 2])
        self.assertEqual(case["sensitivity"]["nearest_rain"]["n"], 266 * 48 - 3)
        self.assertEqual(case["sensitivity"]["nearest_wind"]["n"], 264 * 48)
        self.assertEqual(case["sensitivity"]["vector_wind"]["n"], 264 * 48 - 1)


if __name__ == "__main__":
    unittest.main()
