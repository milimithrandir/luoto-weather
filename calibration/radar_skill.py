"""Advance estimates over the next full hour at Helsinki Kaisaniemi.

This program cannot fetch observations or images. Predictions are created
separately. Comparing with the original 00:55 forecasts requires the signed
off 266-date ledger from the operational Nordic study.
"""

import argparse
import gzip
from datetime import UTC, datetime, timedelta
from hashlib import sha256

import numpy as np
import pandas as pd
from download import CACHE
from weather_hits import count_at
from weather_inputs import DAYS, HOUR, ROOT, dump, midnight, read
from weather_inputs import OUT as WX
from weather_readings import STA, stamp, valid
from weather_stats import errors, n, num, paired, store

OUT = WX.parent / "helsinki-radar"
PLAN = "c0fdd80ce9ea17104ea5d4113f79e8d6e36e14fd44ecdb25973b4b8f0b304eeb"
READINGS = OUT / "gauge.json.gz"
BEGIN = datetime(2025, 12, 26, tzinfo=UTC)
TARGETS = tuple(BEGIN + (1 + i * 6) * HOUR for i in range(364 * 4))
MINUTE = timedelta(minutes=1)
VARIABLES = ("utctime", "fmisid", "stationlat", "stationlon", "r_1h")
TRIALS = 20000
SEED = 20270104
TAKE = 0.0125
LEVELS = (0.1, 1)
METHODS = ("motion", "persistence", "zero")
assert TARGETS[-1] == midnight(DAYS[-1]) + 19 * HOUR
assert tuple(t.date() for t in TARGETS[98 * 4 :: 4]) == DAYS


def guard():
    manifest = (OUT / "fixed.sha256").read_bytes()
    assert sha256(manifest).hexdigest() == PLAN
    for line in manifest.decode().splitlines():
        checksum, file = line.split("  ")
        assert sha256((ROOT / file).read_bytes()).hexdigest() == checksum, file


def gauge(data):
    ids = {stamp(t + HOUR): i for i, t in enumerate(TARGETS)}
    measurements = np.full(len(TARGETS), np.nan)
    seen = set()
    for row in data:
        t = row["utctime"]
        assert t in ids and t not in seen and row["fmisid"] == STA
        assert set(row) == set(VARIABLES)
        assert abs(row["stationlat"] - 60.17523) < 0.00005
        assert abs(row["stationlon"] - 24.94459) < 0.00005
        measurements[ids[t]] = valid(row["r_1h"], -1, 300)
        seen.add(t)
    return measurements


def extract():
    targets = {stamp(t + HOUR) for t in TARGETS}
    data = []
    for year in (2025, 2026):
        for row in read(CACHE / f"kaisaniemi-{year}.json.gz"):
            if row["utctime"] in targets:
                data.append({k: row[k] for k in VARIABLES})
    assert len(data) == len(targets)
    gauge(data)
    dump(READINGS, data)


def samples(block):
    count = 364 // block
    assert block in (7, 14) and count * block == 364
    return (
        np.random.Generator(np.random.PCG64(SEED))
        .integers(count, size=(TRIALS, count))
        .astype(np.uint8)
    )


def record_draws(write):
    path = OUT / "draws.bin.gz"
    buffer = samples(7).tobytes() + samples(14).tobytes()
    if write and not path.exists():
        with path.open("xb") as file:
            file.write(gzip.compress(buffer, mtime=0))
    assert gzip.decompress(path.read_bytes()) == buffer


def central(x):
    return (
        list(map(num, np.quantile(x, [TAKE, 1 - TAKE])))
        if np.isfinite(x).all()
        else None
    )


def verdict(coverage, intervals):
    if coverage < 0.9:
        return "insufficient"
    if all(intervals[k] and intervals[k][0] > 0 for k in ("7", "14")):
        return "motion"
    if all(intervals[k] and intervals[k][1] < 0 for k in ("7", "14")):
        return "persistence"
    return "inconclusive"


def uncertainty(a, b, y):
    mask = paired(a, b, y)
    assert a.shape == (1456,)
    delta = np.where(mask, abs(b - y) - abs(a - y), 0)
    happened = y >= 0.1
    daily = [mask, delta]
    for x in (a, b):
        calls = x >= 0.1
        daily.extend((mask & calls & happened, mask & (calls | happened)))
    numbers = np.column_stack(daily)
    intervals = {"mae": {}, "csi": {}}

    def changes(totals):
        amount, gain, ah, au, bh, bu = totals.T
        with np.errstate(divide="ignore", invalid="ignore"):
            return {"mae": gain / amount, "csi": ah / au - bh / bu}

    for size in (7, 14):
        groups = numbers.reshape(364 // size, 4 * size, 6).sum(axis=1)
        draws = samples(size)
        # Sum one block at a time to bound memory without splitting issues.
        totals = np.zeros((TRIALS, 6))
        for column in draws.T:
            totals += groups[column]
        for metric, values in changes(totals).items():
            intervals[metric][str(size)] = central(values)
    result = {}
    for metric, gain in changes(numbers.sum(axis=0)).items():
        result[metric] = {
            "gain": num(gain),
            "intervals": intervals[metric],
            "decision": verdict(n(mask) / len(y), intervals[metric]),
        }
    return result


def compare(values, y, subset):
    ok = subset & np.isfinite(y)
    for x in values.values():
        ok &= np.isfinite(x)
    rows = {}
    for name, x in values.items():
        scores = errors(x[ok], y[ok])
        for z in LEVELS:
            scores[str(z)] = count_at(
                (x >= z)[:, None], (y >= z)[:, None], ok[:, None]
            )[0]
        rows[name] = scores
    return {"possible": n(subset), "n": n(ok), "forecasts": rows}


def original():
    data = pd.read_csv(WX / "pairs.csv.gz", float_precision="round_trip")
    first = data[(data.variable == "rain") & (data.hours == 1) & (data.hour == 1)]
    assert len(first) == 266 and first.date.tolist() == list(map(str, DAYS))
    return first


def combine(frame, y, first):
    assert len(frame) == len(y) == len(TARGETS)

    def iso(t):
        return t.strftime("%Y-%m-%dT%H:%M:%SZ")

    for field, times in [
        ("start", TARGETS),
        ("cutoff", [t - 5 * MINUTE for t in TARGETS]),
        ("end", [t + HOUR for t in TARGETS]),
    ]:
        assert frame[field].tolist() == list(map(iso, times))
    assert frame.date.tolist() == [str(t.date()) for t in TARGETS]
    assert set(frame.status) <= {"tracked", "unresolved", "no_pair", "incomplete"}
    motion, still = [frame[k].to_numpy(dtype=float) for k in ("motion", "persistence")]
    present = frame.status.isin(("tracked", "unresolved")).to_numpy()
    for x in (motion, still):
        assert np.array_equal(np.isfinite(x), present)
        assert ((x[present] >= 0) & (x[present] <= 65.534 + 1e-10)).all()
    assert np.array_equal(
        motion[frame.status == "unresolved"], still[frame.status == "unresolved"]
    )
    log = frame.copy()
    log["observed"] = y
    log["pair"] = np.where(
        ~present, frame.status, np.where(np.isfinite(y), "matched", "missing_reading")
    )
    earlier = np.zeros(len(y), dtype=bool)
    earlier[98 * 4 :: 4] = True
    assert frame.start[earlier].tolist() == first.start_utc.tolist()
    assert frame.end[earlier].tolist() == first.last_observation_utc.tolist()
    np.testing.assert_equal(y[earlier], first.observed.to_numpy(dtype=float))
    for label, col in (("luoto", "luoto"), ("nordic", "reference")):
        values = np.full(len(y), np.nan)
        values[earlier] = first[col].to_numpy(dtype=float)
        log[label] = values
    common = earlier & paired(log.luoto.to_numpy(), log.nordic.to_numpy(), y, present)
    log["common"] = common.astype(int)
    return log, earlier


def decisions(primary, overlap):
    radar = overlap["forecasts"]["motion"]
    model = overlap["forecasts"]["luoto"]
    speed = [r["mae"] for r in (radar, model)]
    csi = [r["0.1"]["csi"] for r in (radar, model)]
    return {
        "mae_primary": primary["mae"]["decision"] == "motion",
        "csi_primary": primary["csi"]["decision"] == "motion",
        "coverage": overlap["n"] * 10 >= 9 * overlap["possible"],
        "mae_existing": None not in speed and speed[0] <= speed[1],
        "csi_existing": None not in csi and csi[0] >= csi[1],
    }


def assess(frame, measurements, first):
    log, part = combine(frame, measurements, first)
    values = {k: log[k].to_numpy(dtype=float) for k in ("motion", "persistence")}
    primary = uncertainty(values["motion"], values["persistence"], measurements)
    values["zero"] = np.zeros(len(log))
    additional = values | {k: log[k].to_numpy(dtype=float) for k in ("luoto", "nordic")}
    secondary = compare(additional, measurements, part)
    assert secondary["n"] == int(log.common.sum())
    clocks = np.array([v.hour for v in TARGETS])
    months = frame.date.str[:7]
    sections = {"all": np.ones(len(part), dtype=bool)}
    for m in months.unique():
        sections[m] = months.eq(m).to_numpy()
    for h in sorted(set(clocks)):
        sections[f"{h:02d} UTC"] = clocks == h
    for key in ("tracked", "unresolved"):
        sections[key] = frame.status.eq(key).to_numpy()
    detailed = {
        k: compare(values, measurements, flags) for k, flags in sections.items()
    }
    checks = decisions(primary, secondary)

    def counts(col):
        return {str(k): int(v) for k, v in col.value_counts().items()}

    report = {
        "station": STA,
        "scheduled": len(log),
        "status": counts(log.status),
        "pairs": counts(log.pair),
        "ages": counts(log.age.dropna().astype(int)),
        "tests": primary,
        "annual": detailed.pop("all"),
        "common": secondary,
        "gates": checks,
        "offer": all(checks.values()),
    }
    return report, detailed, log


def score(write):
    record_draws(write)
    frame = pd.read_csv(OUT / "forecasts.csv", float_precision="round_trip")
    report, splits, pairs = assess(frame, gauge(read(READINGS)), original())
    store(OUT / "results.json", report, write)
    store(OUT / "groups.json", splits, write)
    store(OUT / "pairs.csv.gz", pairs, write)
    print(report["status"], report["pairs"], report["ages"])
    for k in ("annual", "common"):
        print(k, report[k]["n"])
        for name, value in report[k]["forecasts"].items():
            print(name, value["mae"], value["0.1"])
    print(report["tests"], report["gates"])


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--draws", action="store_true")
    p.add_argument("--gauge", action="store_true")
    p.add_argument("--write", action="store_true")
    args = p.parse_args()
    guard()
    if args.draws:
        record_draws(True)
    elif args.gauge:
        assert (OUT / "forecasts.csv").exists()
        extract()
    else:
        score(args.write)
