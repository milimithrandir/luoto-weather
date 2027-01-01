"""Scoring rules on invented series, including wins by the reference."""

import tempfile
import unittest
from pathlib import Path

import numpy as np
from local_predict import keys
from local_score import align_point, point_scores, window_scores
from weather_inputs import DAYS
from weather_stats import store
from window_model import EVENTS


def points():
    frame = keys(DAYS)
    frame["status"] = "adjusted"
    frame["raw"] = 5.0
    frame["constant"] = 5.5
    frame["local"] = 6.0
    n = len(frame)
    source = {
        "luoto": np.full(n, 5.9),
        "raw": np.full(n, 5.0),
        "observed": np.full(n, 6.0),
        "matched": np.ones(n, dtype=bool),
    }
    fit = [{"used": 3000, "possible": 4000} for _ in range(2)]
    return frame, source, fit


class Evaluation(unittest.TestCase):
    def test_exact_original_pairs(self):
        frame, source, _ = points()
        source["observed"][0] = np.nan
        with self.assertRaises(AssertionError):
            align_point(frame, source, "wind")
        source["matched"][0] = False
        rows = align_point(frame, source, "wind")
        self.assertEqual(rows.matched.sum(), 12767)
        shifted = frame.copy()
        shifted.loc[0, "valid"] = frame.valid.iloc[1]
        with self.assertRaises(AssertionError):
            align_point(shifted, source, "wind")
        frame.loc[1, "raw"] += 0.00001
        with self.assertRaises(AssertionError):
            align_point(frame, source, "wind")

    def test_result_reverses_after_adjustment(self):
        frame, source, fit = points()
        rows = align_point(frame, source, "wind")
        result, weeks = point_scores(rows, "wind", fit)
        self.assertEqual(result["decision"], "lower_reference")
        self.assertEqual(result["fallbacks"], {})
        self.assertEqual(len(weeks), 3 * 38)
        tests = result["comparisons"]
        self.assertEqual(tests["luoto_vs_raw"]["gain"], 0.9)
        corrected = tests["luoto_vs_local"]
        self.assertEqual(corrected["dates"]["losses"], 266)
        self.assertEqual(corrected["intervals"]["14"], [-0.1, -0.1])
        self.assertEqual(corrected["events"]["6"]["reference"]["hits"], len(rows))
        self.assertEqual(corrected["events"]["6"]["luoto"]["hits"], 0)
        fit[1]["used"] -= 1
        self.assertEqual(point_scores(rows, "wind", fit)[0]["decision"], "insufficient")

    def test_coverage_is_by_lead_and_keeps_fallbacks(self):
        frame, source, fit = points()
        rows = align_point(frame, source, "wind")
        rows["luoto"] = 8.0
        # The second day loses 639 of 6384 possible adjustments. Across the
        # whole table coverage still exceeds 94 percent.
        indices = rows.index[rows.hour.astype(int) > 24][:639]
        rows.loc[indices, "status"] = "missing_predictor"
        rows.loc[indices, ["constant", "local"]] = 5.0
        result, _ = point_scores(rows, "wind", fit)
        self.assertEqual(result["n"], 12768)
        self.assertEqual(result["coverage"][1]["fallback"], 639)
        self.assertEqual(result["fallbacks"], {"missing_predictor": 639})
        self.assertEqual(result["decision"], "insufficient")
        rows.loc[indices[-1], ["constant", "local", "status"]] = [5.5, 6.0, "adjusted"]
        self.assertEqual(
            point_scores(rows, "wind", fit)[0]["decision"], "lower_reference"
        )

    def test_windows_only_use_paired_times_and_two_days(self):
        frame = keys(DAYS).iloc[::3].reset_index(drop=True)
        cases = {}
        for event in EVENTS:
            actual = np.zeros((266, 40))
            actual[:, 16:] = 1.0
            actual[0, 3] = np.nan
            p = np.full_like(actual, 0.25)
            p[1, 0] = np.nan
            cases[event] = actual, {"model": p}
            frame["sliding_" + event] = 0.5
            frame["aligned_" + event] = 0.125
        frame.loc[1, "aligned_one"] = np.nan
        result, ledger = window_scores(frame, cases)
        self.assertEqual(len(ledger), 6 * 266 * 16)
        primary = result["sliding"]["one"]
        self.assertEqual(primary["n"], 4254)
        self.assertEqual(primary["distinct_windows"], 2135)
        self.assertEqual(primary["luoto"]["brier"], 0.0625)
        self.assertEqual(primary["decision"], "lower_luoto")
        check = result["aligned"]["one"]
        self.assertEqual(check["n"], 4253)
        self.assertEqual(check["decision"], "lower_reference")
        self.assertEqual(check["by_lead"][0]["luoto"]["n"], 2125)
        self.assertEqual(check["by_lead"][1]["luoto"]["n"], 2128)

    def test_evidence_is_never_replaced_on_rerun(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "results.json"
            with self.assertRaises(FileNotFoundError):
                store(path, {"a": 1}, False)
            store(path, {"a": 1}, True)
            store(path, {"a": 1}, False)
            for write in (False, True):
                with self.assertRaises(AssertionError):
                    store(path, {"a": 2}, write)
            store(path, {"a": 1}, False)


if __name__ == "__main__":
    unittest.main()
