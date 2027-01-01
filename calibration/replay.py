"""Send all held-out data rows to Node. Keep time and missing data explicit."""

import json
import pathlib
import subprocess
import sys
import numpy as np
from archive import load, data_for

ROOT = pathlib.Path(__file__).resolve().parents[1]


def main():
    h, evidence = load()
    with subprocess.Popen(
        ["node", "scripts/replay.mjs"], stdin=subprocess.PIPE, text=True, cwd=ROOT
    ) as check:
        for lead in range(1, 6):
            predictors = data_for(h, lead)
            stamp = h.index.values
            check_temp = stamp >= np.datetime64("2026-10-01")
            check_rain = (stamp >= np.datetime64("2026-10-01")) & np.isfinite(
                evidence["rain"]
            )
            # Fixed-format vector of valid time, lead, observations, then each model field.
            rows = np.column_stack(
                [
                    h.index.to_numpy(dtype="datetime64[ms]").astype(np.int64),
                    np.full(len(h), lead),
                    np.where(check_temp, evidence["temp"], np.nan),
                    np.where(check_temp, evidence["wind"], np.nan),
                    np.where(check_rain, evidence["rain"], np.nan),
                    *(predictors[k] for k in ("temp", "wind", "dir", "rh", "rain")),
                ]
            )
            rows = rows[check_temp | check_rain]
            obj = rows.astype(object)
            obj[~np.isfinite(rows)] = None
            for line in obj:
                check.stdin.write(
                    json.dumps(line.tolist(), separators=(",", ":"), allow_nan=False)
                    + "\n"
                )
        check.stdin.close()
        if check.wait() != 0:
            sys.exit(1)


if __name__ == "__main__":
    main()
