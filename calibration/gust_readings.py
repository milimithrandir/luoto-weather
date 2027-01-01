"""Download the nine monthly slices only with the published forecast files.

This script does not train a model, assemble predictions, or compute scores.
The default mode checks only the retained, local copies.
"""

import argparse

import numpy as np
from gust_inputs import (
    DEST,
    Fetcher,
    dump,
    guard,
    lock,
    observations,
    read,
    station_download,
)
from gust_score import FIRST, READINGS, STOP

METHODS = "6775284501b522b8ade02d774d0fdc6dcf44c252f7da1ca8751e4d44240bfbd4"
ISSUED = "6edc2a5817d784fbb036cdfb032393ff30e2410cc9de92f955b59cd2d56e20d0"


def verify(download=False):
    guard()
    lock("methods.sha256", METHODS)
    lock("predictions.sha256", ISSUED)
    if download and not READINGS.exists():
        parts = station_download(Fetcher(), FIRST, STOP, DEST / "verification")
        dump(READINGS, parts)
    readings = observations(read(READINGS), FIRST, STOP)
    assert readings.shape == (6480, 6)
    print(
        "Gust hours with all six readings",
        np.isfinite(readings).all(axis=1).sum(),
        "of",
        len(readings),
    )


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--download", action="store_true")
    verify(p.parse_args().download)
