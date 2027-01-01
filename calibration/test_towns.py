"""Synthetic temperature and offline data checks independent of test-town outcomes."""

import unittest

import numpy as np
import pandas as pd
from regional import DATES, STATIONS, saved
from regional_inputs import cycle
from regional_met import coordinates, read
from town_score import PRIMARY, analyze, decide, interval, schedule, scores
from towns import KEYS, PLACES, STATION_OUT


def data():
    sites = np.tile(np.repeat(KEYS, 120), 54)
    return pd.DataFrame(
        {
            "site": sites,
            "hour": np.tile(np.arange(1, 121), 7 * 54),
            "pooled": 1.0,
            "general": 2.0,
            "mean": 1.5,
            "met": 2.5,
            "ifs": 3.0,
            "observed": 0.0,
            "fitted": 1,
        }
    )


class Sources(unittest.TestCase):
    def test_same_requests(self):
        class Replay:
            def __init__(self, row):
                self.row = row

            def request(self, url, params):
                assert params == self.row["params"]
                return self

            ok = True

            def json(self):
                return self.row["body"]

        cycles = saved(STATION_OUT / "cycles.json.gz")
        for d in DATES:
            row = cycles[str(d)]
            self.assertEqual(row, cycle(d, Replay(row), STATIONS, row["omitted"]))

    def test_locations(self):
        self.assertEqual(7, len({coordinates(k, PLACES) for k in KEYS}))
        self.assertFalse(
            {coordinates(k, PLACES) for k in KEYS}.intersection(
                coordinates(k) for k in STATIONS
            )
        )
        # The earlier archive must pass the shared parser only at its original positions.
        self.assertEqual(len(read()[0]), 378)
        with self.assertRaises(AssertionError):
            read(STATION_OUT / "met.json.gz", PLACES)


class TestOutcomes(unittest.TestCase):
    def test_no_pair_substitution(self):
        missing = np.nan
        r = scores(
            np.array([1.0, 0.4, missing, 3, 7, -4]),
            np.array([2.0, -0.4, 0, missing, 4, 0]),
            np.array([0.0, 1e-15, 0, 0, missing, 0]),
        )
        self.assertEqual(
            [
                r[k]
                for k in (
                    "possible",
                    "n",
                    "missing_forecast",
                    "missing_ref",
                    "missing_reading",
                    "wins",
                    "losses",
                    "ties",
                )
            ],
            [6, 3, 1, 1, 1, 1, 1, 1],
        )
        self.assertEqual(r["mae"], 1.8)
        self.assertEqual(r["ref_mae"], 0.8)
        self.assertEqual(r["gain"], -1)
        self.assertEqual(r["worst"], 4)

    def test_decisions(self):
        sample = data()
        report, rows, issues = analyze(sample)
        self.assertTrue(report["offer"])
        self.assertEqual(report["failures"], [])
        self.assertEqual(len(rows), 328)
        self.assertEqual(len(issues), 54 * 7)
        self.assertEqual(len(PRIMARY), 5)
        for k, r in report["tests"].items():
            self.assertEqual(r["pooled"]["n"], r["hours"] * 378)
            if k.endswith("_ifs"):
                self.assertEqual(r["decision"], "descriptive")
            else:
                self.assertEqual(
                    r["decision"],
                    "lower_reference" if k == "general_mean" else "lower_forecast",
                )
                self.assertEqual(r["intervals"], [[r["pooled"]["gain"]] * 2] * 2)

        # A poor local result blocks release even with pooled improvement.
        sample.loc[sample.site == KEYS[0], "pooled"] = 2.2
        report, _, _ = analyze(sample)
        self.assertFalse(report["offer"])
        self.assertEqual(report["failures"], ["loss_" + KEYS[0]])
        # Small improvements can be well supported without reaching 2%.
        sample["pooled"] = 1.99
        sample["mean"] = 2
        self.assertEqual(analyze(sample)[0]["failures"], ["gain_mean", "gain_general"])

    def test_coverage(self):
        sample = data()
        sample.loc[(sample.site == KEYS[1]) & (sample.hour <= 13), "met"] = np.nan
        report, _, _ = analyze(sample)
        t = report["tests"]
        self.assertEqual(t["general_met"]["decision"], "insufficient_coverage")
        self.assertEqual(t["pooled_met"]["decision"], "insufficient_coverage")
        self.assertFalse(report["offer"])
        self.assertEqual(report["failures"], ["evidence_met"])
        self.assertEqual(t["pooled_general"]["pooled"]["n"], 45360)
        site = {"possible": 100, "n": 75}
        x = {"possible": 100, "n": 90}
        bands = [[0.1, 0.2], [0.2, 0.3]]
        self.assertEqual(
            decide(x, dict.fromkeys(KEYS[:5], site), bands), "insufficient_coverage"
        )
        self.assertEqual(
            decide(x, dict.fromkeys(KEYS[:6], site), bands), "lower_forecast"
        )
        self.assertEqual(
            decide(x, dict.fromkeys(KEYS[:6], site), [[0, 0.2], bands[1]]),
            "inconclusive",
        )
        sample["observed"] = np.nan
        no = analyze(sample)[0]
        self.assertFalse(no["offer"])
        self.assertTrue(all(t["pooled"]["n"] == 0 for t in no["tests"].values()))

    def test_matching_order(self):
        with self.assertRaises(AssertionError):
            analyze(data().iloc[::-1])

    def test_block_totals(self):
        n = np.arange(1, 55)
        delta = np.arange(54) - 30
        for draws in schedule():
            size = 54 // draws.shape[1]
            # Directly index the individual issues, avoiding the scorer's sums per block.
            idx = (draws[:, :, None].astype(int) * size + np.arange(size)).reshape(
                20000, 54
            )
            est = delta[idx].sum(axis=1) / n[idx].sum(axis=1)
            np.testing.assert_allclose(
                interval(delta, n, draws),
                np.quantile(est, [0.005, 0.995]),
                atol=5e-10,
                rtol=0,
            )


if __name__ == "__main__":
    unittest.main()
