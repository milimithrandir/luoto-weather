"""Invented storms and gaps exercise the full Helsinki radar ledger."""

import unittest
from datetime import timedelta

import numpy as np
import pandas as pd
from radar_skill import (
    HOUR,
    TARGETS,
    assess,
    combine,
    gauge,
    samples,
    stamp,
    uncertainty,
    verdict,
)


def fake():
    slot = np.arange(len(TARGETS))
    y = np.where(slot % 5 == 1, 2.0, 0.0)

    def clock(minutes):
        return [
            (t + timedelta(minutes=minutes)).strftime("%Y-%m-%dT%H:%M:%SZ")
            for t in TARGETS
        ]

    frame = pd.DataFrame(
        {
            "start": clock(0),
            "cutoff": clock(-5),
            "end": clock(60),
            "status": "tracked",
            "age": 10,
            "date": [str(t.date()) for t in TARGETS],
            "motion": y.copy(),
            "persistence": np.roll(y, 1),
        }
    )
    use = np.arange(98 * 4, len(y), 4)
    other = pd.DataFrame(
        {
            "start_utc": frame.start.iloc[use].to_numpy(),
            "last_observation_utc": frame.end.iloc[use].to_numpy(),
            "observed": y[use],
            "luoto": y[use] / 2,
            "reference": y[use] + 0.1,
        }
    )
    return frame, y, other


class Annual(unittest.TestCase):
    def test_gauge_ending_clock(self):
        def row(index, value):
            return {
                "utctime": stamp(TARGETS[index] + HOUR),
                "fmisid": 100971,
                "stationlat": 60.17523,
                "stationlon": 24.94459,
                "r_1h": value,
            }

        inputs = [row(i, v) for i, v in enumerate([-1, 0, 1.2, None, 301])]
        np.testing.assert_equal(gauge(inputs)[:6], [0, 0, 1.2, np.nan, np.nan, np.nan])
        with self.assertRaises(AssertionError):
            gauge(inputs + inputs[:1])
        inputs[0]["utctime"] = stamp(TARGETS[0])
        with self.assertRaises(AssertionError):
            gauge(inputs)

    def test_annual_and_common_sample(self):
        frame, y, other = fake()
        report, splits, log = assess(frame, y, other)
        self.assertEqual(len(log), 1456)
        self.assertEqual(report["annual"]["n"], 1456)
        self.assertEqual(report["annual"]["forecasts"]["motion"]["mae"], 0)
        self.assertEqual(report["common"]["n"], 266)
        self.assertEqual(log.common.sum(), 266)
        self.assertEqual(splits["01 UTC"]["n"], 364)
        self.assertEqual(len(splits), 19)
        self.assertTrue(report["offer"])
        other["reference"] = np.nan
        report, _, _ = assess(frame, y, other)
        self.assertFalse(report["offer"])
        self.assertFalse(report["gates"]["csi_existing"])

    def test_each_gate_and_unresolved_motion(self):
        frame, y, other = fake()
        frame.loc[0, "status"] = "unresolved"
        frame.loc[0, "motion"] = 0.3
        with self.assertRaises(AssertionError):
            combine(frame, y, other)
        frame.loc[0, "motion"] = frame.loc[0, "persistence"]
        frame.loc[392, ["status", "age", "motion", "persistence"]] = [
            "no_pair",
            np.nan,
            np.nan,
            np.nan,
        ]
        frame.loc[393, ["status", "motion", "persistence"]] = [
            "incomplete",
            np.nan,
            np.nan,
        ]
        y[2] = np.nan
        result, details, _ = assess(frame, y, other)
        self.assertEqual(result["pairs"]["missing_reading"], 1)
        self.assertEqual(result["annual"]["n"], 1453)
        self.assertEqual(result["common"]["n"], 265)
        self.assertEqual(details["unresolved"]["n"], 1)
        other.loc[2, "observed"] += 0.1
        with self.assertRaises(AssertionError):
            combine(frame, y, other)

    def test_no_events_and_loss(self):
        zero = np.zeros(1456)
        dry = uncertainty(zero, zero, zero)
        self.assertEqual(dry["csi"]["decision"], "inconclusive")
        self.assertIsNone(dry["csi"]["intervals"]["14"])
        loss = uncertainty(zero, zero + 1, zero + 1)
        self.assertTrue(all(v["decision"] == "persistence" for v in loss.values()))
        self.assertEqual(verdict(0.899, loss["mae"]["intervals"]), "insufficient")
        self.assertEqual(samples(7).shape, (20000, 52))
        self.assertEqual(samples(14).shape, (20000, 26))


if __name__ == "__main__":
    unittest.main()
