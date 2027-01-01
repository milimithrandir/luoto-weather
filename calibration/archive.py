"""Assemble only real station measurements with predictions issued in the past."""

import gzip
import json
import numpy as np
import pandas as pd
from download import MODELS, FIELDS, CACHE
from stations import station
from europe import EU

LIVE = MODELS | EU
NAMES = list(LIVE)
STACK = [
    ["ifs", "ifsmean"],
    ["aifs", "aifsmean"],
    ["icon", "aicon"],
    ["gfs", "aigfs"],
    ["ukmo"],
    ["gem"],
    ["jma"],
    ["arpege"],
    ["nordic"],
    ["dmi"],
    ["knmi"],
]
# Empty multi-product families do not receive a vote.
FAMILIES = [[NAMES.index(model) for model in family] for family in STACK]


def load():
    grids = {}
    for pattern in ["20??-??.json.gz", "means-??.json.gz"]:
        parts = []
        for path in sorted(CACHE.glob(pattern)):
            with gzip.open(path) as f:
                h = json.load(f)["hourly"]
            dates = pd.to_datetime(h.pop("time"), unit="s")
            # Deliberately discard the retired mean series from the initial pull.
            parts.append(
                pd.DataFrame(
                    {
                        k: np.array(v, dtype=float)
                        for k, v in h.items()
                        if not k.endswith(
                            (
                                "_ecmwf_ifs01_ensemble_mean",
                                "_ecmwf_aifs025_ensemble_mean",
                            )
                        )
                    },
                    index=dates,
                )
            )
        grids[pattern] = pd.concat(parts).sort_index()
    h = grids["20??-??.json.gz"].join(grids["means-??.json.gz"])
    assert (
        h.index.is_unique
        and (h.index.to_series().diff().iloc[1:] == pd.Timedelta(hours=1)).all()
    )
    obs = station()
    assert h.index.equals(obs.index)
    truth = {key: obs[key].to_numpy(dtype=float) for key in ["temp", "wind", "rain"]}
    return h, truth


def data_for(h, lead):
    limits = {
        "temp": (-70, 55),
        "wind": (0, 100),
        "dir": (0, 360),
        "rain": (0, 300),
        "rh": (0, 100),
    }
    data = {}
    for field, name in FIELDS.items():
        a = h[
            [f"{name}_previous_day{lead}_{domain}" for domain in LIVE.values()]
        ].to_numpy(dtype=float)
        lo, hi = limits[field]
        data[field] = np.where((a >= lo) & (a <= hi), a, np.nan)
        # During the initial rollout, this series reported implausible hourly
        # values (e.g. 66.53 mm/hour as a monthly mean in July 2026).
        # Withhold the entire early period rather than clipping individual storms.
        if field == "rain":
            data[field][
                h.index < pd.Timestamp("2026-09-01"), NAMES.index("aifsmean")
            ] = np.nan
    return data


def family_values(a):
    cols = []
    for family in FAMILIES:
        sel = a[:, family]
        v = np.nansum(sel, axis=1) / np.maximum(1, np.isfinite(sel).sum(axis=1))
        cols.append(np.where(np.isfinite(sel).any(axis=1), v, np.nan))
    return np.column_stack(cols)


def features(data, times, field):
    # The same transformation is implemented in src/core/local.ts.
    sources = data[field]
    family = family_values(sources)
    middle = np.nanmedian(family, axis=1)
    ordered = np.sort(family, axis=1)

    def pct(q):
        idx = (np.isfinite(ordered).sum(axis=1) - 1) * q
        lo = np.floor(idx).astype(int)
        hi = np.ceil(idx).astype(int)
        row = np.arange(len(lo))
        return ordered[row, lo] + (ordered[row, hi] - ordered[row, lo]) * (idx - lo)

    spread = pct(0.9) - pct(0.1)
    deviations = np.nan_to_num(sources - middle[:, None], nan=0.0)
    temp = np.nanmedian(family_values(data["temp"]), axis=1)
    wind = np.nanmedian(family_values(data["wind"]), axis=1)
    rh = np.nanmedian(family_values(data["rh"]), axis=1)
    rad = np.deg2rad(data["dir"])
    cdir = np.nanmean(family_values(np.cos(rad)), axis=1)
    sdir = np.nanmean(family_values(np.sin(rad)), axis=1)
    day = times.hour.to_numpy() * np.pi / 12
    year = (times.dayofyear.to_numpy() - 1) * 2 * np.pi / 365.25
    d1, d2, y1, y2 = np.sin(day), np.cos(day), np.sin(year), np.cos(year)
    breeze = (wind - 4) / 3
    humid = (rh - 78) / 20
    warmth = (temp - 6 + 10 * y2 + 5 * y1) / 8
    cols = [
        np.ones(len(sources)),
        d1,
        d2,
        y1,
        y2,
        d1 * y1,
        d1 * y2,
        d2 * y1,
        d2 * y2,
        np.cos(2 * day),
        np.sin(2 * year),
        cdir,
        sdir,
        cdir * y1,
        cdir * y2,
        sdir * y1,
        sdir * y2,
        cdir * breeze,
        sdir * breeze,
        cdir**2,
        cdir * sdir,
        breeze,
        humid,
        warmth,
        breeze * d2,
        humid * d2,
        breeze * warmth,
        cdir * warmth,
        humid * y2,
        humid * y1,
        np.clip(spread / 3, 0, 3),
    ]
    inputs = np.column_stack(
        [
            np.clip(deviations, -7, 7),
            np.clip(np.nan_to_num(np.column_stack(cols)), -3, 3),
        ]
    )
    return middle, inputs, spread


def rain_features(data, times):
    family = family_values(data["rain"])
    n = np.maximum(1, np.isfinite(family).sum(axis=1))
    wet = (family >= 0.1).sum(axis=1) / n
    amount = np.nansum(np.minimum(family, 8), axis=1) / n
    heavy = (family >= 0.5).sum(axis=1) / n
    humid = np.nanmedian(family_values(data["rh"]), axis=1)
    wind = np.nanmedian(family_values(data["wind"]), axis=1)
    year = (times.dayofyear.to_numpy() - 1) * 2 * np.pi / 365.25
    return np.column_stack(
        [
            np.ones(len(times)),
            wet,
            np.sqrt(wet),
            heavy,
            np.log1p(5 * amount),
            np.clip((humid - 80) / 15, -3, 2),
            np.minimum(wind / 5, 3),
            np.sin(year),
            np.cos(year),
            np.log1p(5 * np.nan_to_num(np.clip(data["rain"], 0, 8))),
        ]
    )
