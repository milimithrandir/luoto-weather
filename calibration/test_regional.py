"""Tests independent of any evaluation observations at the seven stations."""

import json
import subprocess
import unittest

import numpy as np
from archive import FAMILIES, NAMES
from regional import DATES, END, ROOT, SITES, START, midnight
from regional_fit import SEASON, coverage, features, vector
from regional_met import coordinates


class Sampling(unittest.TestCase):
    def test_fixed_sites_and_no_reuse(self):
        self.assertEqual(len(SITES), 7)
        self.assertEqual(len(DATES), 54)
        hours = {
            midnight(d).timestamp() + 3600 * i for d in DATES for i in range(1, 121)
        }
        self.assertEqual(len(hours), 6480)
        self.assertEqual(len(hours) * len(SITES), 45360)
        self.assertEqual(len({coordinates(s) for s in SITES}), 7)
        self.assertGreater((DATES[0] - END).days, 7)
        self.assertEqual(24 * ((END - START).days + 1), SEASON)

    def test_coverage_thresholds_and_no_late_regional_models(self):
        full = np.ones((100, len(NAMES)))
        full[:80, 0] = np.nan
        full[:81, 1] = np.nan
        self.assertTrue(coverage(full, 1)[0])
        self.assertFalse(coverage(full, 1)[1])
        for k in ("knmi", "dmi", "nordic"):
            self.assertTrue(coverage(full, 1)[NAMES.index(k)])
            self.assertFalse(coverage(full, 2)[NAMES.index(k)])
        self.assertTrue(coverage(full, 3)[NAMES.index("arpege")])
        self.assertFalse(coverage(full, 4)[NAMES.index("arpege")])
        self.assertFalse(coverage(full, 1)[NAMES.index("ifsmean")])
        self.assertFalse(coverage(full, 1)[NAMES.index("aifsmean")])
        np.testing.assert_equal(
            vector([0, None, 100, -77, 4.2, -70, 55]),
            [0, np.nan, np.nan, np.nan, 4.2, -70, 55],
        )

    def test_application_matches_fitting_design(self):
        # Independent implementation across a leap year, edge hours, missing
        # products, multiple valid leads and both families with multiple products.
        rng = np.random.default_rng(312)
        n = 200
        t = np.arange(n) * 71 * 3600 + 1704067200
        values = rng.standard_normal((n, len(NAMES))) * 5 - 4
        values[rng.random(values.shape) < 0.16] = np.nan
        values[:3, :] = np.nan
        sample = {"models": NAMES, "families": FAMILIES, "sites": {"s": {"fits": []}}}
        options = []
        for lead in range(1, 6):
            included = coverage(np.ones_like(values), lead)
            centre, x, ok = features(np.where(included, values, np.nan), t)
            coef = rng.normal(size=x.shape[1]) * 0.15
            coef[: len(NAMES)] = rng.dirichlet(np.ones(len(NAMES))) * 0.8
            sample["sites"]["s"]["fits"].append(
                {"included": included.tolist(), "rows": 8000, "coef": coef.tolist()}
            )
            options.append(np.where(ok, centre + np.clip(x @ coef, -4, 4), np.nan))
        rows = []
        expected = []
        for i in range(n):
            earlier = (i % 120 + 1) * 3600 - 3300
            d = np.clip(earlier / 86400, 1, 5)
            a, b = int(np.floor(d)), int(np.ceil(d))
            result = options[a - 1][i] + (options[b - 1][i] - options[a - 1][i]) * (
                d - a
            )
            expected.append(result)
            rows.append(
                [
                    int(t[i]) * 1000,
                    earlier * 1000,
                    {
                        k: float(v)
                        for k, v in zip(NAMES, values[i], strict=True)
                        if np.isfinite(v)
                    },
                ]
            )
        code = """
        import {readFileSync} from 'node:fs'
        import {stationTemperature} from './src/core/stationTemperature.ts'
        const [model,rows]=JSON.parse(readFileSync(0,'utf8'))
        console.log(JSON.stringify(rows.map(([t,h,values])=>{
          const members=Object.fromEntries(Object.entries(values).map(([k,temp])=>[k,{[t]:{temp}}]))
          return stationTemperature(model,'s',members,t,t-h)
        })))
        """
        got = subprocess.run(
            ["node", "--input-type=module", "-e", code],
            cwd=ROOT,
            input=json.dumps([sample, rows], allow_nan=False),
            text=True,
            capture_output=True,
            check=True,
        )
        predictions = np.array(json.loads(got.stdout), dtype=float)
        self.assertGreater(np.isfinite(predictions).sum(), 180)
        np.testing.assert_allclose(
            predictions, np.array(expected), atol=1e-10, rtol=0, equal_nan=True
        )


if __name__ == "__main__":
    unittest.main()
