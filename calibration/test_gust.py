"""Clock, end-of-hour, grouping and missing data checks on invented gusts."""

import itertools
import unittest
from datetime import UTC, datetime
from unittest.mock import patch

import numpy as np
import pandas as pd
from archive import features
from gust_fit import (
    chance_inputs,
    mask,
    point_fit,
    point_inputs,
    providers,
    select,
    triples,
    usable,
    window_fit,
)
from gust_inputs import (
    END,
    FMI,
    HOUR,
    STA,
    START,
    TEN,
    TRAIN,
    fmi_params,
    observations,
    stamp,
    station_parts,
)
from gust_predict import original, points, positioned, values, windows


def readings(t):
    return {
        "utctime": stamp(t),
        "fmisid": STA,
        "stationlat": 60.17523,
        "stationlon": 24.94459,
        "wg_10min": t.minute / 10,
    }


def fake(n=120):
    clock = pd.date_range("2024-01-01T04", periods=n, freq="h")
    data = {
        k: np.full((n, 15), fill, float)
        for k, fill in (
            ("temp", 12),
            ("wind", 3.1),
            ("dir", 135),
            ("rh", 81),
            ("gust", np.nan),
        )
    }
    data["gust"][:, 2:5] = [8, 10, 12]
    return clock, data


def fixture():
    models = []
    for i in range(5):
        common = {"names": ["icon", "gfs", "ukmo"]}
        w = [0.0] * 47
        w[15] = i
        models.append(
            {
                "point": {**common, "weights": w, "constant": -0.1},
                "window": {
                    **common,
                    "weights": [0] * 7,
                    "basic": [0] * 2,
                    "frequency": 0.1,
                },
            }
        )
    return {"anchors": models}


class Gusts(unittest.TestCase):
    def test_calendar_and_gauge(self):
        periods = list(station_parts(START, END))
        self.assertEqual(len(periods), 27)
        self.assertEqual(periods[0][0], START + TEN)
        self.assertEqual(periods[-1][1], END)
        self.assertTrue(
            all(b + TEN == a for (_, b), (a, _) in itertools.pairwise(periods))
        )
        self.assertEqual(sum(int((b - a) / TEN) + 1 for a, b in periods), TRAIN * 6)
        start = datetime(2026, 1, 31, 23, tzinfo=UTC)
        end = start + 2 * HOUR
        parts = [
            {
                "url": FMI,
                "params": fmi_params(a, b),
                "rows": [readings(a + i * TEN) for i in range(6)],
            }
            for a, b in station_parts(start, end)
        ]
        parts[0]["rows"][-1]["wg_10min"] = 16.0
        # The midnight report is the last sample of the first hour.
        self.assertEqual(observations(parts, start, end).max(axis=1).tolist(), [16, 5])
        parts[1]["rows"].pop()
        self.assertTrue(np.isnan(observations(parts, start, end)[1].max()))
        parts[1]["rows"].append(readings(end + TEN))
        with self.assertRaises(AssertionError):
            observations(parts, start, end)

    def test_forecast_offset_and_complete_peak(self):
        h = {"g_test": list(range(134))}
        series = values(h, "test", "g", 0, 200, 1)
        self.assertEqual((series[0], series[-1]), (14, 133))
        series[1] = np.nan
        np.testing.assert_equal(triples(series)[:4], [np.nan, np.nan, 18, 19])
        x = np.array([3, 5, 121] + [6] * 131, dtype=float)
        x[14] = 121
        self.assertTrue(np.isnan(values({"g_test": x}, "test", "g", 0, 120, 1)[0]))

    def test_provider_medians_and_availability(self):
        y = np.full((10, 13), np.nan)
        y[:2, 2:7] = np.arange(5)
        y[1, 6] = np.nan
        y[:, 8] = 6.5
        a = select(1, y)
        self.assertEqual(a["names"], ["icon", "gfs", "ukmo", "gem", "nordic"])
        self.assertNotIn("nordic", select(2, y)["names"])
        z = usable(y, a["names"])
        z[:, 0:2] = [8, 14]
        z[:, 13:] = [2, 4]
        self.assertEqual(providers(z)[0, 0], 7)
        self.assertEqual(len(providers(z)[0]), 10)
        good, x = chance_inputs(z, pd.date_range("2024-01-01", periods=10, freq="h"))
        self.assertEqual(good.sum(), 2)
        self.assertAlmostEqual(x[0, 2], 0.25 / 6)
        self.assertTrue(np.isnan(mask(2, fake()[1])["wind"][:, 8:11]).all())

    def test_features_match_existing_solver_on_one_product_per_family(self):
        clock, d = fake()
        # The wind feature recipe is unchanged. Mask both extra ECMWF
        # systems here so only one product per provider contributes.
        for value in d.values():
            value[:, [1, 11, 12, 13, 14]] = np.nan
        baseline, inputs, _ = features(d, clock, "gust")
        ok, center, x = point_inputs(d["gust"], d, clock)
        self.assertTrue(ok.all())
        np.testing.assert_allclose(x[:, :46], inputs, atol=1e-14)
        np.testing.assert_allclose(x[:, 46], (baseline - 8) / 4)
        np.testing.assert_equal(center, baseline)

    def test_training_rules_and_missing_history(self):
        n = 2050
        clock, data = fake(n)
        gust = data["gust"][:, :13]
        obs = (np.arange(n) % 4) + 8.0
        obs[20:40] = np.nan
        with patch("gust_fit.solve", return_value=np.zeros(47)) as solver:
            model = point_fit(4, gust, obs, data, clock)
            self.assertEqual(model["n"], 2030)
            self.assertEqual(solver.call_args.args[2:], (1200, 1.1))
        with patch("gust_fit.logistic", return_value=[0] * 7):
            result = window_fit(1, gust, obs, clock)
        self.assertEqual(result["n"], n - 2 - 22)
        gust[:100, 2] = np.nan
        self.assertIsNone(point_fit(4, gust, obs, data, clock)["weights"])
        self.assertIsNone(window_fit(1, gust, obs, clock)["weights"])
        self.assertIsNone(
            window_fit(1, fake(n)[1]["gust"][:, :13], np.zeros(n), clock)["weights"]
        )

    def test_midpoints_fallbacks_and_speed_floor(self):
        clock, data = fake()
        slots = np.arange(1, 121)
        speed = np.full(120, 4.0)
        speed[1] = 14.0
        data["gust"][3, 2] = np.nan
        data["gust"][6] = np.nan
        layer = fixture()
        direct = points(layer, data, clock, slots, speed)
        self.assertEqual(
            direct["status"].value_counts().to_dict(),
            {"adjusted": 118, "fallback": 1, "no_forecast": 1},
        )
        self.assertEqual(direct["model"].iloc[1], 14.0)
        self.assertAlmostEqual(direct["model"].iloc[24], 10 + 35 / (60 * 24))
        self.assertEqual(direct["model"].iloc[3], direct["original"].iloc[3])
        odds = windows(layer, data["gust"], clock, slots)
        self.assertAlmostEqual(odds["vote"].iloc[0], 2 / 3)
        self.assertEqual(odds["model"].count(), 38)
        self.assertEqual(odds["model"].iloc[0], 0.5)
        layer["anchors"][1]["point"]["weights"] = None
        direct = points(layer, data, clock, slots, speed)
        self.assertEqual(direct["status"].iloc[24], "fallback")
        cube = np.broadcast_to(np.arange(5, dtype=float)[None, :, None], (120, 5, 1))
        self.assertAlmostEqual(positioned(cube, slots, 3)[23, 0], 35 / (60 * 24))
        self.assertTrue(np.isnan(original(data["gust"], speed, slots)[6]))


if __name__ == "__main__":
    unittest.main()
