"""Independent clock, coordinate and rejection examples using January forecasts only."""

import unittest
from datetime import UTC, date, datetime, timedelta

from meps import HOUR, metadata, parse, path, pixel, stamp
from meps_archive import (
    ISSUES,
    catalogues,
    eligibility,
    file_prefix,
    guard,
    places,
    times,
)
from meps_points import FIRST, INPUTS, POINTS, fmi
from regional import saved

DAY = date(2027, 1, 1)
RUN, CUTOFF, _ = times(DAY)
SOURCE = saved(INPUTS)
HEADER = SOURCE["metadata"][stamp(RUN)]


def xml(values):
    return (
        '<catalog xmlns="http://www.unidata.ucar.edu/namespaces/thredds/InvCatalog/v1.0">'
        + "".join(
            f'<dataset urlPath="{k}"><date type="modified">{stamp(v)}</date></dataset>'
            for k, v in values.items()
        )
        + "</catalog>"
    )


def sample():
    return {
        "run": stamp(RUN),
        "urls": catalogues(RUN),
        "catalog": xml({path(RUN): CUTOFF}),
        "members": xml(
            {
                file_prefix(RUN) + f"meps_sfc_{lead:02d}_20261231T21Z.nc": RUN
                + 2 * HOUR
                for lead in range(4, 52)
            }
        ),
        "header": HEADER,
    }


class Screen(unittest.TestCase):
    def test_timing(self):
        guard()
        self.assertEqual(RUN, datetime(2026, 12, 31, 21, tzinfo=UTC))
        self.assertEqual(CUTOFF, datetime(2027, 1, 1, 0, 55, tzinfo=UTC))
        self.assertEqual(len(ISSUES), 122)
        self.assertEqual(sum(len(places(v)) for v in ISSUES), 462)
        self.assertEqual(sum("helsinki" in places(v) for v in ISSUES), 84)
        self.assertEqual(sum("oulu" in places(v) for v in ISSUES), 54)

    def test_one_missing_step_invalidates_the_cycle(self):
        x = sample()
        self.assertEqual(eligibility(DAY, x)[0], "eligible")
        x["members"] = x["members"].replace("sfc_51_", "sfc_52_")
        self.assertEqual(eligibility(DAY, x)[0], "missing_step")
        self.assertEqual(eligibility(DAY, x)[3], 47)
        x["catalog"] = None
        self.assertEqual(eligibility(DAY, x)[0], "missing_cycle")

    def test_one_late_or_premature_stamp_is_not_eligible(self):
        for when, reason in [
            (CUTOFF + timedelta(seconds=1), "late"),
            (RUN - timedelta(seconds=1), "before_run"),
        ]:
            x = sample()
            x["members"] = x["members"].replace(stamp(RUN + 2 * HOUR), stamp(when), 1)
            self.assertEqual(eligibility(DAY, x)[0], reason)
        x = sample()
        x["header"] = None
        self.assertEqual(eligibility(DAY, x)[0], "missing_header")

    def test_units_member_and_location(self):
        self.assertLess(metadata(HEADER, RUN), CUTOFF)
        for a, b in [
            ('ensemble_member "00"', 'ensemble_member "01"'),
            ('units "K"', 'units "degC"'),
            ("6371000.0", "6371200.0"),
        ]:
            with self.assertRaises(AssertionError):
                metadata(HEADER.replace(a, b), RUN)
        self.assertEqual(pixel(POINTS["helsinki"]), (643, 410))
        self.assertEqual(pixel(POINTS["oulu"]), (619, 625))
        point = SOURCE["places"]["oulu"]
        with self.assertRaises(AssertionError):
            fmi(point["xml"], POINTS["helsinki"])
        with self.assertRaises(AssertionError):
            parse(point["grid"], POINTS["helsinki"], RUN, FIRST)
        with self.assertRaises(AssertionError):
            parse(point["grid"], POINTS["oulu"], RUN, FIRST + HOUR)

    def test_preserve_missing_corner(self):
        point = SOURCE["places"]["turku"]["grid"].replace("\r\n", "\n")
        prefix, values = point.split(
            "air_temperature_2m.air_temperature_2m[48][1][2][2]\n"
        )
        lines = values.splitlines()
        for i in [0, 1]:
            lines[i] = f"[0][0][{i}], 9.96921E36, 9.96921E36"
        changed = (
            prefix
            + "air_temperature_2m.air_temperature_2m[48][1][2][2]\n"
            + "\n".join(lines)
            + "\n"
        )
        rows = parse(changed, POINTS["turku"], RUN, FIRST)
        self.assertEqual(rows[0], (None, None))
        self.assertEqual(rows[1:], parse(point, POINTS["turku"], RUN, FIRST)[1:])


if __name__ == "__main__":
    unittest.main()
