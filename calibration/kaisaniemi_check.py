"""Audit the fixed Helsinki field forecast from the same raw station query.
Uses the original forecasts and derives all 68 time matches from first principles.
"""

import csv
import json
from datetime import UTC, datetime, timedelta
from hashlib import sha256
from pathlib import Path
from statistics import fmean
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parents[1] / "artifacts/evaluation"
OUT = ROOT / "helsinki"
FIRST = datetime(2027, 1, 1, 4, tzinfo=UTC)
HOUR = timedelta(hours=1)
LAST = FIRST + 22 * HOUR
NAMES = ("luoto", "fmi", "met")
FIELDS = ("temp", "wind", "rain")


def read(name):
    return json.loads((OUT / name).read_text())


def valid(x, lo, hi):
    return type(x) in (int, float) and lo <= x <= hi


def main():
    source = (ROOT / "issued.json").read_bytes()
    assert (
        sha256(source).hexdigest()
        == "c8a79c82ea2eb1e39a112f6eb1f425f1457bc10f0c2054463b5bba373b80d315"
    )
    original = json.loads(source)["sets"]["helsinki"]
    forecasts = {datetime.fromisoformat(r[0]): r[1:] for r in original["values"]}
    assert len(forecasts) == len(original["values"])
    actual = read("observations.json")
    latest = datetime.fromisoformat(actual["requested"])
    assert latest <= datetime.fromisoformat(actual["retrieved"])
    url = urlparse(actual["url"])
    assert (
        url.scheme == "https"
        and url.netloc == "opendata.fmi.fi"
        and url.path == "/timeseries"
    )
    query = parse_qs(url.query)
    assert query["fmisid"] == ["100971"]
    assert query["tz"] == ["UTC"] and query["timestep"] == ["60"]
    assert datetime.fromisoformat(query["starttime"][0]) == FIRST
    assert datetime.fromisoformat(query["endtime"][0]) == min(
        LAST, latest.replace(minute=0, second=0, microsecond=0)
    )
    truth = {}
    for v in actual["rows"]:
        assert v["fmisid"] == original["station"]["id"] == 100971
        t = datetime.strptime(v["utctime"], "%Y%m%dT%H%M%S").replace(tzinfo=UTC)
        assert (
            FIRST <= t <= min(latest, LAST)
            and t.minute == t.second == 0
            and t not in truth
        )
        temp, speed, rain = v.get("t2m"), v.get("ws_10min"), v.get("r_1h")
        truth[t] = [
            temp if valid(temp, -70, 55) else None,
            speed if valid(speed, 0, 90) else None,
            max(0, rain) if valid(rain, -1, 300) else None,
        ]
    result = read("results.json")
    assert (
        result["issued"] == original["issued"]
        and result["retrieved"] == actual["retrieved"]
    )
    with (OUT / "pairs.csv").open() as f:
        rows = list(csv.DictReader(f))
    assert len(rows) == len(result["rows"]) == 68
    for i, axis in enumerate(FIELDS):
        possible = 22 if i == 2 else 23
        deltas = {n: [] for n in NAMES}
        n = {k: 0 for k in ("pending", "missingReading", "missingForecast", "n")}
        for h in range(possible):
            row = rows[3 * h + i]
            published = result["rows"][3 * h + i]
            t = FIRST + h * HOUR
            end = t + HOUR if i == 2 else t
            values = forecasts[t][i::3]
            y = truth.get(end, [None] * 3)[i]
            status = "matched"
            if end > latest:
                status = "pending"
            elif None in values:
                status = "missingForecast"
            elif y is None:
                status = "missingReading"
            else:
                for k, v in zip(NAMES, values, strict=True):
                    deltas[k].append(v - y)
            n["n" if status == "matched" else status] += 1
            assert row["site"] == "helsinki" and row["station"] == "100971"
            assert row["variable"] == published["key"] == axis
            assert row["status"] == published["status"] == status
            assert (
                datetime.fromisoformat(row["target_utc"])
                == datetime.fromisoformat(published["t"])
                == t
            )
            assert (
                datetime.fromisoformat(row["measured_at_utc"])
                == datetime.fromisoformat(published["end"])
                == end
            )
            assert (
                values
                == published["triple"]
                == [
                    float(row[k]) if row[k] else None
                    for k in ("luoto", "fmi", "met_norway")
                ]
            )
            assert (
                published["obs"]
                == y
                == (float(row["observed"]) if row["observed"] else None)
            )
        score = result["metrics"][axis]
        assert score["possible"] == possible and all(
            score[k] == v for k, v in n.items()
        )
        for system, errors in deltas.items():
            for kind, stat in (
                ("bias", fmean),
                ("mae", lambda v: fmean(map(abs, v))),
                ("worst", lambda v: max(map(abs, v))),
            ):
                reported = score[kind][system]
                assert (
                    (abs(stat(errors) - reported) <= 5.01e-8)
                    if errors
                    else reported is None
                )
        print(axis, n["n"], "matched,", n["pending"], "pending", score["mae"])


if __name__ == "__main__":
    main()
