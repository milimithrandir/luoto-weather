"""Synthetic tests for the Helsinki follow-up. No archived outcomes."""

import unittest

import numpy as np
import pandas as pd
from met_archive import DAYS
from other_elements import FIELDS, TARGETS, aligned, evaluate, events


def artificial():
    t0 = pd.Series(
        pd.date_range("2026-10-01", periods=len(DAYS), tz="UTC").repeat(48)
    ).reset_index(drop=True)
    hours = np.tile(np.arange(1, 49), len(DAYS))
    data = pd.DataFrame(
        {
            "date": t0.dt.strftime("%Y-%m-%d"),
            "issue": np.repeat(np.arange(len(DAYS)), 48),
            "cutoff": t0 + pd.Timedelta(minutes=55),
            "run": t0 - pd.Timedelta(hours=12),
            "created": t0 + pd.Timedelta(minutes=30),
            "valid": t0 + pd.to_timedelta(hours, unit="h"),
            "hour": hours,
            "status": "eligible",
        }
    )
    for k in FIELDS:
        data[k] = 0.0
        data["luoto_" + k] = 1.0 if k != "wind" else 3.0
        data["met_" + k] = 2.0 if k != "rain" else 1.0
    return data


class Matched(unittest.TestCase):
    def test_intervals(self):
        results, rows, weeks = evaluate(artificial())
        self.assertEqual(len(rows), 3 * TARGETS)
        self.assertEqual(len(weeks), 36)
        for k, decision, delta in [
            ("temp", "lower_luoto", 1.0),
            ("wind", "lower_met", -1.0),
            ("rain", "unresolved", 0.0),
        ]:
            data = results[k]["all"]
            self.assertEqual(data["decision"], decision)
            for key in ["ci7", "ci14"]:
                self.assertEqual(data[key], [delta, delta])
            self.assertEqual(data["ties"], TARGETS if delta == 0 else 0)

    def test_times_and_exclusions(self):
        d = artificial()
        d.loc[d.hour <= 5, "luoto_wind"] = np.nan
        d.loc[d.hour == 6, "rain"] = -1
        d.loc[d.hour == 7, "status"] = "late_run"
        d.loc[d.hour == 8, "temp"] = -5
        d.loc[d.hour == 9, "met_rain"] = np.nan
        results, _, _ = evaluate(d)
        self.assertEqual(results["wind"]["all"]["decision"], "insufficient_coverage")
        self.assertEqual(results["temp"]["all"]["n"], 84 * 47)
        self.assertEqual(results["rain"]["all"]["n"], 84 * 45)
        for k in FIELDS:
            pair = aligned(d, k)
            self.assertTrue(
                (
                    (pair.measured - pair.valid) == pd.Timedelta(hours=int(k == "rain"))
                ).all()
            )
            self.assertEqual(results[k]["shared"]["n"], 84 * 40)

    def test_events(self):
        r = events(np.array([0, 0.1, 0.1, 0]), np.array([0.1, 0.1, 0, 0]), 0.1)
        self.assertEqual(
            r,
            {"hits": 1, "misses": 1, "false_alarms": 1, "below": 1, "csi": 0.33333333},
        )
        self.assertIsNone(events(np.zeros(3), np.zeros(3), 0.1)["csi"])


if __name__ == "__main__":
    unittest.main()
