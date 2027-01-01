"""Check the scoring and adoption rules before opening the verification data."""

import unittest

import numpy as np
import pandas as pd
from regional import SITES
from regional_score import FORMAL, N, authorize, classify, formal, interval, resamples


def sample():
    return pd.DataFrame(
        {
            "issue": np.repeat(np.arange(54), 7 * 120),
            "site": np.tile(np.repeat(SITES, 120), 54),
            "hour": np.tile(np.arange(1, 121), 7 * 54),
            "observed": np.zeros(N),
            "general": np.full(N, 2.0),
            "candidate": np.full(N, -1.0),
            "fitted": np.ones(N, dtype=int),
            "met": np.full(N, -3.0),
            "ifs": np.full(N, 0.5),
        }
    )


class StationScores(unittest.TestCase):
    def test_frozen_draws(self):
        import gzip

        from regional import OUT

        raw = resamples()
        self.assertEqual(len(raw), 540000)
        self.assertEqual(max(raw[:360000]), 17)
        self.assertEqual(max(raw[360000:]), 8)
        self.assertEqual(raw, gzip.decompress((OUT / "draws.bin.gz").read_bytes()))

    def test_symmetric_evidence(self):
        data = sample()
        expected = {
            "met": (18144, 2, "lower_candidate"),
            "ifs": (45360, -0.5, "lower_reference"),
            "general": (45360, 1, "lower_candidate"),
        }
        for key in FORMAL:
            result = formal(data, key)
            n, gain, status = expected[key]
            self.assertEqual(result["pooled"]["n"], n)
            self.assertEqual(result["pooled"]["gain"], gain)
            self.assertEqual(result["decision"], status)
            self.assertEqual(result["interval15"], [gain, gain])
            self.assertEqual(result["interval30"], [gain, gain])
        self.assertTrue(authorize(formal(data, "general")))

    def test_joint_resampling(self):
        data = sample()
        # A change in one weather system affects whole blocks of all stations.
        deltas = np.where(data.issue < 27, 1.0, -1.0)
        for k in (3, 6):
            a, b = interval(data.issue, deltas, k)
            self.assertLess(a, -0.2)
            self.assertGreater(b, 0.2)
        data["general"] = np.where(data.issue < 27, 0.4, 1.9)
        result = formal(data, "general")
        self.assertEqual(result["decision"], "inconclusive")
        self.assertFalse(authorize(result))

    def test_coverage_in_each_place(self):
        data = sample()
        data.loc[(data.site == "vaasa") & (data.hour <= 36), "observed"] = np.nan
        result = formal(data, "general")
        self.assertGreater(result["pooled"]["n"], 0.9 * N)
        self.assertEqual(result["decision"], "insufficient_coverage")
        self.assertFalse(authorize(result))
        self.assertEqual(result["reasons"]["missing_observation"], 36 * 54)
        data = sample()
        data.loc[data.hour <= 14, "ifs"] = np.nan
        result = formal(data, "ifs")
        self.assertEqual(result["reasons"]["missing_reference"], 14 * 54 * 7)
        self.assertEqual(result["decision"], "insufficient_coverage")

    def test_one_adverse_location_stops_deployment(self):
        data = sample()
        data.loc[data.site == "oulu", "candidate"] = -2.11
        result = formal(data, "general")
        self.assertEqual(result["decision"], "lower_candidate")
        self.assertFalse(authorize(result))
        data["candidate"] = -1.98
        result = formal(data, "general")
        self.assertEqual(result["decision"], "lower_candidate")
        self.assertFalse(authorize(result))

    def test_zero_and_missing_values(self):
        data = sample()
        data.loc[data.hour == 5, "observed"] = np.nan
        data.loc[data.hour == 6, "candidate"] = np.nan
        data.loc[data.hour == 7, "met"] = np.nan
        data.loc[data.hour == 8, "candidate"] = data.loc[data.hour == 8, "general"]
        data.loc[data.hour == 8, "fitted"] = 0
        data.loc[data.hour == 9, "met"] = 1.0
        data.loc[data.hour == 10, "met"] = 0.0
        result = formal(data, "met")
        self.assertEqual(
            result["reasons"],
            {
                "included": 45 * 7 * 54,
                "missing_candidate": 7 * 54,
                "missing_reference": 7 * 54,
                "missing_observation": 7 * 54,
            },
        )
        self.assertEqual(result["pooled"]["ties"], 7 * 54)
        self.assertEqual(result["pooled"]["fallback"], 7 * 54)
        self.assertEqual(result["pooled"]["farther"], 7 * 54)
        self.assertEqual(
            classify(result["pooled"], result["sites"], [[0.02, 0.1], [0.0, 0.04]]),
            "inconclusive",
        )


if __name__ == "__main__":
    unittest.main()
