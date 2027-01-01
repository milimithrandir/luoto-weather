"""FMI training measurements and native 00 UTC lead groups, Helsinki only.

The station table can be reconstructed from the original release inputs.
The fitted comparisons can also be replayed directly from the smaller
derived table in the source checkout, without any service calls.
"""

import argparse
from dataclasses import dataclass
from functools import lru_cache

import numpy as np
import pandas as pd
from archive import NAMES, features
from local_archive import DATES, extract
from local_grid import EVALUATE, FIELDS, FIT_FIRST, FIT_LAST, OUT, TIMES, guard
from stations import STATION, station
from weather_fit import CUTOFF
from weather_inputs import DAYS
from weather_stats import store

OBS = OUT / "training.csv.gz"
FIELDS4 = ("temp", "wind", "dir", "rh")
AXES = tuple(FIELDS)
assert AXES == (*FIELDS4, "rain")
TARGETS = pd.date_range(str(FIT_FIRST), periods=TIMES, freq="h")
assert TARGETS[-1] == pd.Timestamp(FIT_LAST) + pd.Timedelta(hours=23)
LIMITS = {"temp": TIMES, "wind": int((TARGETS.values < CUTOFF).sum())}
assert LIMITS["wind"] == 19560
assert STATION == 100971 and DATES[-1] == DAYS[-1]


def source(write=False):
    """Subset the same released measurements Luoto used, with explicit dates."""
    frame = station().loc[TARGETS, ["temp", "wind", "rain"]].copy()
    frame.loc[TARGETS.values >= CUTOFF, ["wind", "rain"]] = np.nan
    frame.insert(0, "station", STATION)
    frame.insert(0, "utc", TARGETS.strftime("%Y-%m-%dT%H:%M:%SZ"))
    store(OBS, frame, write)
    np.testing.assert_equal(
        readings().to_numpy(), frame[["temp", "wind", "rain"]].to_numpy()
    )
    print(
        "Station",
        STATION,
        "training hours",
        LIMITS,
        frame[["temp", "wind", "rain"]].count().to_dict(),
    )


def readings():
    frame = pd.read_csv(OBS, dtype={"temp": str, "wind": str, "rain": str})
    for key in ("temp", "wind", "rain"):
        frame[key] = frame[key].astype(float)
    assert np.array_equal(frame["utc"], TARGETS.strftime("%Y-%m-%dT%H:%M:%SZ"))
    assert frame["station"].eq(STATION).all()
    assert frame.loc[TARGETS.values >= CUTOFF, ["wind", "rain"]].isna().all().all()
    for k, lo, hi in (("temp", -70, 55), ("wind", 0, 100), ("rain", 0, 300)):
        assert frame[k].dropna().between(lo, hi).all()
    frame.index = TARGETS
    return frame[["temp", "wind", "rain"]]


@dataclass(frozen=True)
class Archive:
    # Date x lead-hour x field, starting 1 hour after the issue reference.
    grid: np.ndarray
    statuses: np.ndarray

    def __post_init__(self):
        assert self.grid.shape == (len(DATES), 48, 5)
        assert self.statuses.shape == (len(DATES),)
        assert np.isnan(self.grid[self.statuses != "eligible"]).all()


def forecast():
    guard()
    book = extract("history") | extract("weather")
    assert list(book) == [str(d) for d in DATES]
    return Archive(
        np.stack([v for v, _ in book.values()]),
        np.array([r["status"] for _, r in book.values()]),
    )


@lru_cache(maxsize=2)
def evaluation_days(field):
    assert field in LIMITS
    dates = EVALUATE if field == "temp" else DAYS
    start = DATES.index(dates[0])
    assert DATES[start : start + len(dates)] == tuple(dates)
    return slice(start, start + len(dates))


def calendar(dates):
    return pd.DatetimeIndex(dates).repeat(48) + pd.to_timedelta(
        np.tile(np.arange(1, 49), len(dates)), unit="h"
    )


@lru_cache(maxsize=4)
def addresses(field, group):
    # At midnight the forecast being evaluated is from the preceding
    # calendar day at lead 24 or two days earlier at lead 48.
    assert group in (0, 1)
    n = LIMITS[field]
    t = np.arange(n)
    issue = (t + 47) // 24 - group
    slot = (t + 23) % 24 + group * 24
    assert (slot >= 24 * group).all() and (slot < 24 * (group + 1)).all()
    targets = pd.DatetimeIndex(DATES)[issue] + pd.to_timedelta(slot + 1, unit="h")
    assert targets.equals(TARGETS[:n]) and targets.is_unique
    return issue, slot


def layout(archive, group, field):
    dates, slots = addresses(field, group)
    return archive.grid[dates, slots, :], archive.statuses[dates]


def weather_matrix(cells, times, field):
    assert cells.shape == (len(times), 5)
    assert np.isfinite(cells[:, :4]).all()
    data = {}
    for i, k in enumerate(FIELDS4):
        values = np.full((len(times), len(NAMES)), np.nan)
        values[:, NAMES.index("nordic")] = cells[:, i]
        data[k] = values
    center, x, spread = features(data, times, field)
    assert np.isfinite(x).all() and not spread.any()
    np.testing.assert_equal(center, cells[:, AXES.index(field)])
    assert not x[:, : len(NAMES)].any()
    return center, x


def reasons(states, available, target):
    # The first failing check explains an exclusion, keeping issue-level
    # gaps separate from station gaps and ancillary forecast gaps.
    assert states.shape == available.shape == target.shape
    return np.select(
        [states != "eligible", ~available, ~np.isfinite(target)],
        [states, "missing_predictor", "missing_reading"],
        default="used",
    )


def gaps(task, group, times, status):
    assert len(times) == len(status)
    table = pd.DataFrame({"month": times.strftime("%Y-%m"), "status": status})
    totals = (
        table.value_counts(sort=False)
        .reset_index(name="n")
        .sort_values(["month", "status"])
    )
    totals.insert(0, "group", group + 1)
    totals.insert(0, "series", task)
    assert totals["n"].sum() == len(times)
    return totals


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--write", action="store_true")
    guard()
    source(p.parse_args().write)
