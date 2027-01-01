"""Clock, full-window, dry baseline and split tests using artificial forecasts."""

import unittest

import numpy as np
from weather_score import DAYS, WIDTHS, evaluate, exceeds, groups, ledger, scores
from weather_stats import index_cases, paired


class Comparisons(unittest.TestCase):
    def test_exact_thresholds(self):
        for level in (0.1, 1):
            values = np.array([np.nextafter(level, 0), level, np.nan])
            np.testing.assert_equal(
                exceeds(values, level, "rain", 1), [False, True, False]
            )
        v = np.array([0.7 + 0.2 + 0.1, 0.99999, 0.1, np.nan])
        np.testing.assert_equal(exceeds(v, 1, "rain", 3), [True, False, False, False])
        w = np.array([np.nextafter(6, 0), 6, 7])
        np.testing.assert_equal(exceeds(w, 6, "wind", 6), [False, True, True])

    def test_timing(self):
        status = np.repeat("eligible", len(DAYS))
        for width in WIDTHS:
            a = np.ones((len(DAYS), 48 // width))
            y = a.copy()
            y[0, 0] = np.nan
            w, r = [ledger(k, width, a, a, y, status) for k in ("wind", "rain")]
            self.assertEqual(w.iloc[0].start_utc, "2026-04-03T01:00:00Z")
            self.assertEqual(w.iloc[-1].last_observation_utc, "2026-12-26T00:00:00Z")
            self.assertEqual(r.iloc[-1].last_observation_utc, "2026-12-26T01:00:00Z")
            self.assertEqual(r.iloc[0].status, "missing_reading")
            self.assertEqual(w.iloc[1].status, "matched")
            for split in ("week", "month", "lead", "sample"):
                indices = np.zeros_like(a)
                for k, _, d, h in groups(width):
                    if split == k:
                        indices[d, h] += 1
                np.testing.assert_equal(indices, 1)

    def test_events(self):
        a = np.array([[0.2, 0.1, 0, 0, np.nan, 1]])
        b = np.array([[0, 0, 1.1, 0, 1, 1]])
        y = np.array([[0.2, 0, 1, 0, 1, np.nan]])
        stamps = index_cases(48)[:1, :6]
        data = scores("rain", 1, a, b, y, stamps)
        self.assertEqual(data["n"], 4)
        self.assertEqual(data["luoto"]["mae"], 0.275)
        self.assertEqual(data["zero"]["mae"], 0.3)
        self.assertEqual(data["dates"]["losses"], 1)
        self.assertEqual(
            sum(
                data["events"]["0.1"]["luoto"][k]
                for k in ("hits", "misses", "false_alarms", "below")
            ),
            4,
        )
        self.assertEqual(data["events"]["0.1"]["zero"]["misses"], 2)
        self.assertEqual(data["events"]["1"]["reference"]["hits"], 1)
        self.assertEqual(data["events"]["1"]["luoto"]["misses"], 1)
        np.testing.assert_equal(paired(a, b, y), [[True] * 4 + [False] * 2])

    def test_present_and_missing(self):
        a = np.zeros((len(DAYS), 48))
        b = a + 1
        b[0, :] = np.nan
        b[1, 1] = np.nan
        status = np.array(["late_or_invalid"] + ["eligible"] * (len(DAYS) - 1))
        obs = np.zeros((6481, 2))
        info, frames = evaluate(
            {"rain": a, "wind": a}, {"rain": b, "wind": b}, obs, status, "synthetic"
        )
        rain = info["tests"]["rain"]
        self.assertEqual(rain["decision"], "lower_luoto")
        self.assertEqual(rain["n"], 265 * 48 - 1)
        self.assertEqual(rain["windows"]["3"]["n"], 265 * 16 - 1)
        self.assertEqual(rain["windows"]["6"]["status"]["late_or_invalid"], 8)
        self.assertEqual(rain["windows"]["1"]["distinct_windows"], 266 * 24 - 1)
        self.assertEqual(len(frames["periods.csv"]), 2 * 3 * (5 + 9 + 38))
        self.assertEqual(len(frames["events.csv"]), 5 * 3 * 3 * (5 + 9 + 38))
        self.assertEqual(
            info["tests"]["wind"]["windows"]["6"]["events"]["8"]["luoto"]["csi"], None
        )


if __name__ == "__main__":
    unittest.main()
