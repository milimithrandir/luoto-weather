"""Separate acquisition of the evaluation-period gauge readings.
Run --download only after publishing the unmodified probability ledger.
"""

import argparse
import hashlib
from datetime import timedelta

import numpy as np
from regional import DATES, midnight, periods, saved, store
from regional_inputs import Fetcher
from risk_inputs import CACHE, OUT, check, collect_gauge
from risk_replay import SITES, TOTAL

FIRST = midnight(DATES[0]) + timedelta(hours=2)
LAST = midnight(DATES[-1]) + timedelta(hours=121)
assert LAST - FIRST == timedelta(hours=TOTAL - 1)
MONTHS = list(periods(FIRST.date(), LAST.date()))
SOURCE = OUT / "observations.json.gz"


def checksums():
    for line in (OUT / "inputs.sha256").read_text().splitlines():
        sha, name = line.split("  ")
        assert hashlib.sha256((OUT / name).read_bytes()).hexdigest() == sha, name


def download():
    checksums()
    assert not SOURCE.exists()
    assert (OUT / "forecasts.csv.gz").is_file()
    client = Fetcher()
    data = {s: [] for s in SITES}
    for lo, hi in MONTHS:
        for site in SITES:
            dest = CACHE / "observations" / site / f"{lo:%Y-%m}.json.gz"
            if not dest.is_file():
                store(dest, collect_gauge(site, lo, hi, client))
            entry = saved(dest)
            check(site, lo, hi, entry)
            data[site].append(entry)
        print(lo, "through", hi, flush=True)
    store(SOURCE, data)


def readings():
    data = saved(SOURCE)
    assert list(data) == list(SITES)
    records = {}
    for site, months in data.items():
        by_time = {}
        for (lo, hi), item in zip(MONTHS, months, strict=True):
            for t, reading in check(site, lo, hi, item).items():
                assert t not in by_time
                if FIRST <= t <= LAST:
                    by_time[t] = reading
        records[site] = np.array(
            [by_time.get(FIRST + timedelta(hours=i)) for i in range(TOTAL)], dtype=float
        )
    return records


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--download", action="store_true")
    if parser.parse_args().download:
        download()
    for site, values in readings().items():
        print(site, np.isfinite(values).sum(), "valid of", len(values))


if __name__ == "__main__":
    main()
