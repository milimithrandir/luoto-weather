"""Falsification checks for clock, grid and interval errors in the new archive."""

import copy
import unittest

import numpy as np
from local_archive import DATES, EARLIER, EVALUATE
from local_grid import COORDS, FIELDS, INDEX, decode, guard, path, query, utc
from weather_inputs import DAYS, previous
from weather_inputs import guard as weather_guard

D = EVALUATE[1]
HEADER = """
    String source "meps";
    String grid_mapping_name "lambert_conformal_conic";
    String history "Created 2026-10-02T00:55:00Z";
"""
for name, unit, *_ in FIELDS.values():
    HEADER += f'{name} {{ String units "{unit}"; String standard_name "wind_from_direction"; }}\n'


def sample():
    start = int(utc(D).timestamp())
    hours = ",".join(str(start + i * 3600) for i in range(50))
    rows = [
        "} " + path(D) + ";",
        f"forecast_reference_time, {start}",
        f"time[50]\n{hours}",
    ]

    def add_xy(k):
        rows.extend([f"{k}.x[1]\n548557.8", f"{k}.y[1]\n-272322.0"])

    for k, v in zip(COORDS, [60.16982, 24.945423, 27], strict=True):
        rows.append(f"{k}.{k}[1][1]\n[0], {v}")
        add_xy(k)
    for field, (k, *_) in FIELDS.items():
        values = [
            i if field not in ("temp", "rh") else 273.15 if field == "temp" else 0.756
            for i in range(50)
        ]
        lines = [f"[{i}][0], {v}" for i, v in enumerate(values)]
        rows.append(f"{k}.{k}[50][1][1]\n" + "\n".join(lines))
        rows.append(f"{k}.time[50]\n{hours}")
        add_xy(k)
    return {
        "metadata": HEADER,
        "index": INDEX,
        "query": query(HEADER),
        "subset": "\n\n".join(rows) + "\n\n",
    }


class Schedule(unittest.TestCase):
    def test_calendar(self):
        guard()
        weather_guard()
        self.assertEqual(len(DATES), 1091)
        self.assertEqual(len(EARLIER), 825)
        self.assertEqual(len(DAYS), 266)
        self.assertEqual(sum(map(previous, DAYS)), 254)
        self.assertEqual(set(EVALUATE) & set(DAYS), set(EVALUATE))

    def test_invalid_times(self):
        for stamp, status in [("00:55:01Z", "late_or_invalid"), ("", "no_timestamp")]:
            header = (
                HEADER.replace("00:55:00Z", stamp)
                if stamp
                else HEADER.replace("Created ", "")
            )
            a, info = decode(D, {"metadata": header})
            self.assertTrue(np.isnan(a).all())
            self.assertEqual(info["status"], status)
        with self.assertRaises(AssertionError):
            decode(D, {"catalog": path(D)})

    def test_one_hour_offset(self):
        a, b = decode(D, sample())
        self.assertEqual(b["complete"], 48)
        self.assertEqual(b["status"], "eligible")
        np.testing.assert_array_equal(a[:, 1], np.arange(1, 49))
        np.testing.assert_array_equal(a[:, 4], np.arange(2, 50))
        np.testing.assert_allclose(a[:, 0], 0, atol=1e-8)
        np.testing.assert_allclose(a[:, 3], 75.6)

    def test_screen_values(self):
        item = sample()
        item["subset"] = (
            item["subset"]
            .replace("[4][0], 4\n", "[4][0], -0.001\n")
            .replace("[5][0], 5\n", "[5][0], 9.96921E36\n")
        )
        a, b = decode(D, item)
        self.assertEqual(b["amounts"], 46)
        self.assertTrue(np.isnan(a[2:4, 4]).all())
        self.assertTrue(np.isnan(a[3:5, 1]).all())
        self.assertEqual(a[1, 4], 3)
        self.assertEqual(a[4, 4], 6)

    def test_no_shift_or_substitution(self):
        item = sample()
        for key, before, after in [
            ("metadata", "kg/m^2", "mm/3h"),
            ("subset", "548557.8", "547557.8"),
            ("subset", "[2][0], ", "[3][0], "),
            ("query", "0:1:49", "1:1:50"),
            ("subset", "60.16982", "60.2055"),
            (
                "subset",
                str(int(utc(D).timestamp())),
                str(int(utc(D).timestamp()) + 3600),
            ),
        ]:
            disturbed = copy.deepcopy(item)
            disturbed[key] = disturbed[key].replace(before, after, 1)
            with self.assertRaises(AssertionError):
                decode(D, disturbed)


if __name__ == "__main__":
    unittest.main()
