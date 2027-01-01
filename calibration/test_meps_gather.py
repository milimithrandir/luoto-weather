"""Clock checks without network access or station outcomes."""

import unittest
import xml.etree.ElementTree as ET
from datetime import date

from meps_gather import BUNDLE, DAYS, assess, fetch, read, steps, times


class Catalogue(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.old = read(BUNDLE)
        cls.day = date(2026, 10, 2)
        cls.record = cls.old[str(cls.day)]

    def with_final_stamp(self, when):
        doc = ET.fromstring(self.record["members"])
        modified = []
        for item in doc.findall(".//{*}dataset"):
            if "/meps_sfc_52_" in item.attrib.get("urlPath", ""):
                modified.append(item.find("{*}date[@type='modified']"))
        self.assertEqual(len(modified), 1)
        modified[0].text = when
        return {**self.record, "members": ET.tostring(doc, encoding="unicode")}

    def test_exact_boundary_and_final_accumulation(self):
        run, _, _ = times(self.day)
        self.assertEqual(len(steps(run, self.record["members"])), 49)
        for t, status in [
            (None, "missing_step"),
            ("2026-10-01T20:59:59Z", "before_run"),
            ("2026-10-02T00:55:00Z", "eligible"),
            ("2026-10-02T00:55:00.001Z", "late"),
        ]:
            result = assess(self.day, self.with_final_stamp(t))
            self.assertEqual(result["status"], status)
            self.assertEqual(result["files"], 49 if t else 48)

    def test_reuse_all_overlap_and_only_fetch_weather_if_timely(self):
        class Offline:
            def __init__(self):
                self.links = []

            def request(self, address, cache, validate):
                self.links.append(address)
                assert cache.name == "fields.json.gz"
                assert all(
                    k in address
                    for k in ("4:1:52", "wind_speed", "precipitation_amount_acc")
                )
                assert "air_temperature_2m" not in address
                return "synthetic"

        reader = Offline()
        n = 0
        for day in DAYS:
            if str(day) not in self.old:
                continue
            n += 1
            prev = self.old[str(day)]
            data = fetch(day, reader, self.old)
            self.assertNotIn("points", data)
            for k in ["run", "urls", "header", "members", "catalog"]:
                self.assertEqual(data.get(k), prev.get(k))
            ok = assess(day, data)["status"] == "eligible"
            self.assertEqual(len(reader.links), int(ok))
            if ok:
                self.assertEqual(
                    data["point"], {"url": reader.links[0], "grid": "synthetic"}
                )
            reader.links.clear()
        self.assertEqual(n, 84)

    def test_wrong_units_cannot_pass(self):
        header = self.record["header"].replace('"kg/m^2"', '"mm/h"')
        with self.assertRaises(AssertionError):
            assess(self.day, {**self.record, "header": header})


if __name__ == "__main__":
    unittest.main()
