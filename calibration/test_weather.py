"""Synthetic tests for the Helsinki validation rules. No archive requests."""

import unittest

import numpy as np
from weather_readings import valid
from weather_stats import dates, events, grouped, observations, paired_loss, verdict
from window_forecasts import blend
from window_model import classify, sliding
from window_scores import assess, requirements


class Study(unittest.TestCase):
    def test_alignment(self):
        station = np.repeat(np.arange(6481, dtype=float)[:, None], 2, axis=1)
        wind, rain = (observations(station, field) for field in ("wind", "rain"))
        self.assertEqual(wind.shape, (266, 120))
        self.assertEqual(wind[0, 0], 0)
        self.assertEqual(rain[0, 0], 1)
        self.assertEqual(wind[1, 0], 24)
        self.assertEqual(rain[-1, -1], 6480)
        self.assertEqual(wind[-1, -1], 6479)
        self.assertEqual(grouped(wind, "wind", 3)[0, 0], 2)
        self.assertEqual(grouped(rain, "rain", 3)[0, 0], 6)
        rain[0, 1] = np.nan
        self.assertTrue(np.isnan(grouped(rain, "rain", 3)[0, 0]))
        self.assertTrue(np.isfinite(grouped(rain, "rain", 3)[0, 1]))

    def test_dry(self):
        self.assertEqual(valid(-1, -1, 300), 0)
        self.assertEqual(valid(0, -1, 300), 0)
        self.assertTrue(np.isnan(valid(None, -1, 300)))
        self.assertTrue(np.isnan(valid(-2, -1, 300)))
        self.assertTrue(np.isnan(valid(False, -1, 300)))
        self.assertTrue(np.isnan(valid(-1, 0, 100)))

    def test_thresholds(self):
        np.testing.assert_equal(sliding(np.arange(6), "rain"), [6, 9, 12])
        np.testing.assert_equal(sliding(np.arange(6), "wind"), [2, 3, 4])
        np.testing.assert_equal(
            classify(np.array([1.0, 0.999, 0, np.nan]), "one"), [1, 0, 0, np.nan]
        )
        counts = events(
            np.array([True, False, True, False]), np.array([False, True, True, False])
        )
        self.assertEqual(
            [counts[k] for k in ("hits", "misses", "false_alarms", "below")], [1] * 4
        )
        self.assertAlmostEqual(counts["csi"], 1 / 3)

    def test_interpolation(self):
        x = np.tile(np.arange(5, dtype=float), (5, 1))
        x[3, 1] = np.nan
        out = blend(x, np.array([1, 25, 118, 25, 100]))
        np.testing.assert_allclose(
            out,
            [
                0,
                (25 + 35 / 60) / 24 - 1,
                (118 + 35 / 60) / 24 - 1,
                np.nan,
                (100 + 35 / 60) / 24 - 1,
            ],
        )

    def test_both_directions(self):
        diff = np.ones((266, 48)) * 0.4
        for sign, result in [(1, "lower_luoto"), (-1, "lower_reference")]:
            score = paired_loss(sign * diff, 2)
            self.assertEqual(score["decision"], result)
            self.assertEqual(
                score["intervals"], {k: [sign * 0.4] * 2 for k in ("7", "14")}
            )
        self.assertEqual(
            verdict(90, 100, {"7": [0.05, 1], "14": [0, 1]}), "inconclusive"
        )
        self.assertEqual(
            verdict(89, 100, {"7": [0.05, 1], "14": [0.1, 1]}), "insufficient"
        )
        diff[0] = np.nan
        self.assertEqual(dates(diff)["missing"], 1)
        self.assertEqual(dates(diff)["wins"], 265)

    def test_no_downgrading_reference(self):
        sample = {
            k: {"brier": v}
            for k, v in {
                "model": 0.09,
                "vote": 0.10,
                "basic": 0.08,
                "frequency": 0.14,
            }.items()
        }
        outcomes = requirements({"decision": "lower_luoto"}, sample, [sample] * 5)
        self.assertEqual(
            [k for k, v in outcomes.items() if not v], ["matches_or_beats_basic"]
        )

    def test_perfect_and_bad_estimates(self):
        y = (np.arange(266 * 40).reshape(266, 40) % 2).astype(float)
        inputs = {}
        for name in ("wet", "one", "breeze"):
            inputs[name] = (
                y,
                {
                    "model": y if name != "one" else 1 - y,
                    "vote": y * 0.5,
                    "basic": y * 0.95,
                    "frequency": np.full_like(y, 0.5),
                    "products": y * 0.4,
                },
            )
        result, sheets = assess(inputs)
        self.assertEqual(result["offer"], {"rain": False, "wind": True})
        self.assertEqual(len(sheets["reliability"]), 3 * 6 * 5 * 7)
        self.assertEqual(len(sheets["detection"]), 3 * 6 * 5 * 3)
        self.assertEqual(
            sum(r["n"] for r in sheets["reliability"]), 3 * 2 * 5 * 266 * 40
        )


if __name__ == "__main__":
    unittest.main()
