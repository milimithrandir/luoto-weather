"""Synthetic-only tests of exact leads, exclusions and held-back station data."""

import unittest
from unittest.mock import patch

import numpy as np
import pandas as pd
from local_fit import point_fit, window_addresses, window_fit
from local_predict import adjust, chances, continuous, tree_sum
from local_training import (
    DATES,
    LIMITS,
    TARGETS,
    Archive,
    addresses,
    calendar,
    evaluation_days,
    layout,
    readings,
    weather_matrix,
)


def fake():
    n = len(DATES)
    times = np.arange(n * 48).reshape(n, 48)
    grid = np.broadcast_to([8.0, 3.0, 210.0, 83.0, 0.1], (n, 48, 5)).copy()
    grid[:, :, 0] = times % 10
    grid[:, :, 1] = times % 12
    return Archive(grid, np.repeat("eligible", n))


def targets():
    t = np.arange(len(TARGETS))
    obs = pd.DataFrame(
        {"temp": 3.0, "wind": t % 11, "rain": (t % 7 == 0) * 1.1}, index=TARGETS
    )
    obs.loc[TARGETS[LIMITS["wind"]] :, ["rain", "wind"]] = np.nan
    return obs


def linear(intercept=2):
    weights = np.zeros(46)
    weights[15] = intercept
    return {"used": 3000, "median": -1, "weights": weights.tolist(), "trees": None}


class History(unittest.TestCase):
    def test_calendar(self):
        for k, size in (("wind", 19560), ("temp", 23928)):
            for group in (0, 1):
                day, slot = addresses(k, group)
                self.assertEqual(len(day), size)
                self.assertEqual(
                    DATES[day[0]].isoformat(), ["2023-12-31", "2023-12-30"][group]
                )
                self.assertEqual(slot[0] + 1, 24 * (group + 1))
                self.assertEqual(slot[1] + 1, 1 + 24 * group)
                self.assertEqual(slot[-1] + 1, 23 + 24 * group)
        self.assertEqual(TARGETS[LIMITS["wind"] - 1], pd.Timestamp("2026-03-25T23"))
        self.assertEqual(TARGETS[-1], pd.Timestamp("2026-09-23T23"))

    def test_station_ends_and_separate_test_period(self):
        data = readings()
        self.assertEqual(len(data), 23928)
        self.assertEqual(data.iloc[19560:][["wind", "rain"]].count().sum(), 0)
        self.assertEqual(data["temp"].count(), 23926)
        for k in ("wind", "temp"):
            start = calendar(DATES[evaluation_days(k)])[0]
            self.assertGreater(start - TARGETS[LIMITS[k] - 1], pd.Timedelta(days=6))

    def test_hours_and_reasons(self):
        data = fake()
        data.grid[1, 23, 2] = np.nan
        obs = targets()
        obs.iloc[1, 1] = np.nan
        with patch("local_fit.solve", return_value=np.zeros(46)) as solver:
            model, history = point_fit(data, obs, "wind", 0)
        x, y, reg, scale = solver.call_args.args
        self.assertEqual((reg, scale), (300, 0.85))
        self.assertEqual(len(x), 19558)
        self.assertEqual(len(y), 19558)
        self.assertEqual(
            model["counts"],
            {"used": 19558, "missing_reading": 1, "missing_predictor": 1},
        )
        self.assertEqual(history.n.sum(), 19560)
        cells, _ = layout(data, 1, "temp")
        valid = np.isfinite(cells[:, :4]).all(axis=1)
        _, z = weather_matrix(cells[valid], TARGETS[valid], "temp")
        self.assertFalse(z[:, :15].any())
        self.assertFalse(z[:, -1].any())

    def test_fallbacks_and_speed_limit(self):
        cells = np.tile([0.0, 2.0, 45.0, 89.0, 0.0], (4, 1))
        cells[1, 3] = np.nan
        cells[2, 1] = np.nan
        model = linear(-20)
        _, med, corr, status = adjust(cells, TARGETS[:4], "wind", model)
        np.testing.assert_equal(corr, [0.0, 2.0, np.nan, 0.0])
        np.testing.assert_equal(med, [1.0, 2.0, np.nan, 1.0])
        self.assertEqual(
            status.tolist(),
            ["adjusted", "missing_predictor", "no_forecast", "adjusted"],
        )
        _, _, corr, why = adjust(
            cells, TARGETS[:4], "wind", {"used": 1999, "weights": None}
        )
        np.testing.assert_equal(corr, cells[:, 1])
        self.assertEqual(why[0], "few_training_pairs")
        frame = continuous(fake(), {"wind": [linear(1), linear(3)]}, "wind")
        self.assertEqual(len(frame), 12768)
        np.testing.assert_equal(
            (frame.local - frame.raw).to_numpy(),
            np.tile(np.repeat([1.0, 3.0], 24), 266),
        )

    def test_float32_and_individual_bounds(self):
        tree = {"init": 0.0, "forest": [[[0, 1, 1, 2], [-1, -1.0], [-1, 3.0]]]}
        np.testing.assert_equal(
            tree_sum(tree, np.array([[1.000000001], [1.00002]])), [-1.0, 3.0]
        )
        cells = np.tile([7.0, 3.0, 25.0, 92.0, 0.0], (2, 1))
        model = linear(20)
        model["trees"] = tree
        _, _, v, _ = adjust(cells, TARGETS[:2], "temp", model)
        np.testing.assert_equal(v, [9.0, 9.0])

    def test_distinct_early_window_ends(self):
        for group in (0, 1):
            for step, n in ((1, 17928), (3, 6519)):
                d, i, t = window_addresses(group, step)
                self.assertEqual(len(t), n)
                self.assertEqual(len(np.unique(t)), n)
                self.assertTrue(((i + 2) // 24 == group).all())
                self.assertLess(t[-1] + 3, LIMITS["wind"])
                self.assertEqual(d[0], 2 - group)
        data = fake()
        obs = targets()
        obs.loc[:, "rain"] = 0.0
        obs.iloc[1, 2] = 3.0
        obs.iloc[4, 2] = 1.0
        obs.iloc[LIMITS["wind"], 2] = 1.0
        with patch("local_fit.logistic", return_value=[0] * 7):
            model, _ = window_fit(data, obs, "aligned", "one", 0)
            self.assertEqual(model["events"], 1)
            data.grid[2, 1, 4] = np.nan
            model, _ = window_fit(data, obs, "aligned", "one", 0)
            self.assertEqual(model["events"], 0)
            self.assertEqual(model["used"], 6518)

    def test_forecast_clipping_has_no_fill(self):
        models = {
            k: {
                event: [{"weights": [z] + [0] * 6}] * 2
                for event, z in (("wet", 0.0), ("one", 2.0), ("breeze", 1.0))
            }
            for k in ("aligned", "sliding")
        }
        data = fake()
        data.grid[evaluation_days("wind").start, 0, 4] = np.nan
        frame = chances(data, models)
        self.assertEqual(len(frame), 4256)
        self.assertEqual(frame["aligned_crossing"].sum(), 4255)
        self.assertEqual(frame.loc[1, "sliding_one"], 0.5)
        self.assertTrue(np.isnan(frame.loc[0, "sliding_wet"]))
        self.assertTrue(np.isfinite(frame.loc[0, "sliding_breeze"]))


if __name__ == "__main__":
    unittest.main()
