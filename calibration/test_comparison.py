"""Small, offline failure cases for the locked comparison."""

from unittest import TestCase, main
from unittest.mock import patch

import numpy as np
import pandas as pd
from comparison import all_days, forecast_table, outcome, paired_errors, read
from met_archive import DAYS
from nordic import CITY, KAISANIEMI, decode, path, project


def examples():
    # Opposite outcomes in different weeks create strong serial dependence.
    d = np.arange(84).repeat(48)
    h = np.tile(np.arange(1, 49), 84)
    t = pd.DatetimeIndex([DAYS[i] for i in d], tz="UTC")
    return pd.DataFrame(
        {
            "date": t.strftime("%Y-%m-%d"),
            "hour": h,
            "valid": t + pd.to_timedelta(h, unit="h"),
            "temp": np.zeros(len(h)),
            "luoto_temp": np.ones(len(h)),
            "met": np.where(d // 7 % 2 == 0, 0.0, 2.0),
            "status": "eligible",
        }
    )


class ComparisonTests(TestCase):
    def test_entire_weeks_move_together(self):
        frame = examples()
        m = paired_errors(frame, "met")
        self.assertEqual(m["n"], 4032)
        self.assertEqual(m["gain"], 0)
        self.assertGreater(m["ci7"][1], 0.25)
        self.assertLess(m["ci7"][0], -0.25)
        self.assertEqual(m["ci14"], [0, 0])
        self.assertEqual(outcome(m), "unresolved")
        self.assertEqual(m["unique_valid_hours"], 85 * 24)

    def test_exclude_missing_or_late_data_from_both_sides(self):
        frame = examples()
        frame["met"] = 2.0
        frame.loc[0, "met"] = np.nan
        frame.loc[1, "luoto_temp"] = np.nan
        frame.loc[2, "temp"] = np.nan
        frame.loc[3, "status"] = "late_run"
        frame.loc[4, "status"] = "missing_run"
        out = paired_errors(frame, "met")
        self.assertEqual(out["n"], 4027)
        self.assertEqual(out["luoto"]["mae"], 1)
        self.assertEqual(out["reference"]["mae"], 2)
        self.assertEqual(outcome(out), "lower_luoto")
        frame["met"] = 0.5
        self.assertEqual(outcome(paired_errors(frame, "met")), "lower_met")
        frame.loc[:480, "status"] = "late_run"
        self.assertEqual(outcome(paired_errors(frame, "met")), "insufficient_coverage")

    def test_common_and_paired_are_distinct(self):
        frame = examples()
        for key in ("temp", "wind", "rain"):
            frame[key] = 0.0
            frame["luoto_" + key] = 1.0
            frame["mean_" + key] = 1.5
            frame["long_" + key] = 2.0
            frame["other_" + key] = 1.0
            frame["short_" + key] = np.nan
            frame.loc[0, "long_" + key] = np.nan
            frame.loc[:9, "short_" + key] = 0.75
        result, keep = all_days(frame)
        self.assertEqual(keep, ["long", "other"])
        first = result[(result.window == "full") & (result.variable == "temp")]
        values = {(r.match, r.reference): r.n for r in first.itertuples()}
        self.assertEqual(values["paired", "other"], 4032)
        self.assertEqual(values["common", "other"], 4031)
        self.assertEqual(values["paired", "short"], 10)

    def test_fmi_rain_is_hour_ending(self):
        forecasts = forecast_table()
        station = read("station").set_index("valid")
        for row in forecasts.iloc[::997].itertuples():
            key = (row.valid + pd.Timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
            self.assertTrue(
                np.isclose(row.rain, station.loc[key, "previous_rain"], equal_nan=True)
            )
        self.assertTrue(pd.isna(forecasts.iloc[-1].temp))
        self.assertTrue(pd.isna(forecasts.iloc[-1].rain))

    def test_geography_and_cycle(self):
        # Independent PROJ result in metres.
        self.assertTrue(
            np.allclose(project(*CITY), [548172.0881, -272372.7918], rtol=0, atol=0.02)
        )
        self.assertGreater(project(*KAISANIEMI)[1] - project(*CITY)[1], 500)
        day = DAYS[3]
        time = pd.Timestamp(day, tz="UTC")
        seconds = int(time.timestamp())
        seq = ", ".join(str(seconds + 3600 * i) for i in range(49))
        raw = f"{path(day)}\nforecast_reference_time, {seconds}\ntime[49]\n{seq}\nair_temperature_2m.time[49]\n{seq}\n"
        header = 'String source "meps"\nString grid_mapping_name "lambert_conformal_conic"\nair_temperature_2m { String units "K" }\n'
        with patch("nordic.point_estimates", return_value=({"met": np.zeros(48)}, 27)):
            for stamp, expected in [("00:55:00", "eligible"), ("00:55:01", "late_run")]:
                entry = {
                    "subset": raw,
                    "metadata": header + f'String history "Created {day}T{stamp}Z"',
                }
                frame, _ = decode(day, entry)
                self.assertTrue((frame.status == expected).all())
            with self.assertRaises(AssertionError):
                decode(
                    day,
                    {**entry, "subset": raw.replace(str(seconds), str(seconds + 1), 1)},
                )
            with self.assertRaises(AssertionError):
                decode(
                    day,
                    {**entry, "subset": raw.replace("met_forecast", "met_analysis")},
                )


if __name__ == "__main__":
    main()
