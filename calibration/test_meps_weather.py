"""Synthetic checks of the control archive. Do not fetch a real forecast."""

import unittest
from datetime import timedelta

import numpy as np
from meps_points import FIRST
from meps_weather import FIELDS, WATER, WIND, N, U, V, guard, interpolate, url


def sample():
    return {
        WIND: np.tile([1.0, 2.0, 3.0, 4.0], (N + 1, 1)),
        WATER: np.arange(N + 1)[:, None] * np.ones((1, 4)),
        U: np.tile([-1.0, 1.0, -1.0, 1.0], (N + 1, 1)),
        V: np.zeros((N + 1, 4)),
    }


class Selection(unittest.TestCase):
    def test_sealed_files(self):
        guard()
        address = url(FIRST - timedelta(hours=4), FIRST)
        self.assertIn("meps_det_sfc_20261231T21Z.ncml", address)
        self.assertEqual(address.count("4:1:52"), 5)
        for key in FIELDS:
            self.assertIn(key, address)
        self.assertEqual(address.count("410:1:411"), 6)
        self.assertEqual(address.count("643:1:644"), 6)

    def test_native_scalar_and_vector_sensitivity_stay_distinct(self):
        a, b = interpolate(sample(), 0.5, 0.5)
        self.assertEqual(b, 0)
        np.testing.assert_equal(a["wind"], 2.5)
        np.testing.assert_equal(a["vector_wind"], 0)
        np.testing.assert_equal(a["rain"], 1)
        a, _ = interpolate(sample(), 0.75, 0.1)
        np.testing.assert_allclose(a["wind"], 1.95)
        np.testing.assert_equal(a["nearest_wind"], 2)

    def test_missing_corner_not_a_calm_or_dry_observation(self):
        f = sample()
        f[WIND][0, 0] = 9.96921e36
        f[WATER][2, 2] = np.nan
        f[V][3, 0] = -200
        a, _ = interpolate(f, 0.9, 0.9)
        self.assertTrue(np.isnan(a["wind"][0]))
        self.assertEqual(a["nearest_wind"][0], 4)
        self.assertEqual(a["rain"][0], 1)
        self.assertTrue(np.isnan(a["rain"][1:3]).all())
        self.assertTrue(np.isnan(a["vector_wind"][3]))
        self.assertTrue(np.isfinite(a["wind"][3]))

    def test_water_at_plus_one_hour_and_unphysical_increment(self):
        f = sample()
        f[WATER][-1, :] += 3
        f[WATER][10, 0] = 8.99999
        a, count = interpolate(f, 0.25, 0.25)
        self.assertEqual(count, 1)
        self.assertEqual(a["rain"][-1], 4)
        self.assertTrue(np.isnan(a["rain"][9]))
        self.assertTrue(np.isnan(a["nearest_rain"][9]))
        self.assertEqual(np.isfinite(a["rain"]).sum(), N - 1)


if __name__ == "__main__":
    unittest.main()
