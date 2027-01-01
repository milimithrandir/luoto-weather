"""Primary MEPS scores and secondary comparisons on identical Helsinki hours."""

import argparse

import numpy as np
from meps_gather import OUT, extract
from weather_hits import run as detections
from weather_readings import read_station
from weather_score import evaluate, luoto, nordic, publish, scores
from weather_stats import LEVELS, index_cases, observations, paired, paired_loss, store

LABEL = "HARMONIE MEPS"


def compare(field, a, b, y, mask, tests=None):
    # Gaps remain on the daily issue clock for block resampling.
    left = np.where(mask, a, np.nan)
    table = scores(field, 1, left, b, y, index_cases(48))
    if tests:
        uncertainty = paired_loss(abs(b - y) - abs(left - y), tests)
        for k in ("gain", "n", "possible"):
            assert table[k] == uncertainty[k]
        table.update(uncertainty)
    return table


def supplemental(ours, fields, other, station, negative):
    result = {
        "station": 100971,
        "negative_increments": negative,
        "sensitivity": {},
        "common": {},
    }
    for key in LEVELS:
        truth = observations(station, key, 48)
        a = ours[key]
        main = fields[key]
        original = paired(a, main, truth)
        for alternative in ["nearest_" + key] + (
            ["vector_wind"] if key == "wind" else []
        ):
            result["sensitivity"][alternative] = compare(
                key, a, fields[alternative], truth, original
            )
        inside = original & np.isfinite(other[key])
        # These 4 intervals are descriptive. Neither reference may replace
        # the other in either of the two primary comparisons.
        result["common"][key] = {
            "meps": compare(key, a, main, truth, inside, 4),
            "nordic": compare(key, a, other[key], truth, inside, 4),
        }
        pair = result["common"][key]
        for k in ("n", "possible", "luoto", "distinct_windows"):
            assert pair["meps"][k] == pair["nordic"][k]
    return result


def run(write):
    fields, manifest = extract()
    ours, station = luoto(), read_station()
    tables = evaluate(
        ours,
        {k: fields[k] for k in LEVELS},
        station,
        manifest["status"].to_numpy(dtype=str),
        LABEL,
    )
    publish(OUT, *tables, write)
    detections(OUT, LABEL, write)
    other, _ = nordic()
    result = supplemental(ours, fields, other, station, int(manifest["negative"].sum()))
    store(OUT / "additional.json", result, write)
    print("Negative corner increments", result["negative_increments"])
    for k, item in result["sensitivity"].items():
        print(k, item["n"], item["luoto"]["mae"], item["reference"]["mae"])
    for key, summary in result["common"].items():
        for label, item in summary.items():
            print(
                "Common",
                key,
                label,
                item["n"],
                item["luoto"]["mae"],
                item["reference"]["mae"],
                item["intervals"],
            )


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--write", action="store_true")
    run(p.parse_args().write)
