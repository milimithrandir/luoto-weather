"""Fixed locations, lead times and dates for the seven-station temperature comparison."""

import gzip
import json
from datetime import UTC, date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from hashlib import sha256
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "artifacts/evaluation/stations"
CACHE = ROOT / "calibration/cache/stations"
AGENT = "LuotoWeather/1.0 (+https://github.com/milimithrandir/luoto-weather)"
START = date(2025, 1, 1)
END = date(2026, 3, 25)
DATES = tuple(date(2026, 4, 3) + timedelta(days=i * 5) for i in range(54))
assert DATES[-1] == date(2026, 12, 24)
HOUR = timedelta(hours=1)
SITES = ("turku", "tampere", "oulu", "kuopio", "vaasa", "rovaniemi", "kilpisjarvi")
SOURCE = ROOT / "artifacts/evaluation/issued.json"


def station_details():
    content = SOURCE.read_bytes()
    assert (
        sha256(content).hexdigest()
        == "c8a79c82ea2eb1e39a112f6eb1f425f1457bc10f0c2054463b5bba373b80d315"
    )
    data = json.loads(content)["sets"]

    def fmt(x):
        return float(
            Decimal(str(x)).quantize(Decimal("0.0001"), rounding=ROUND_HALF_UP)
        )

    result = {}
    for key in SITES:
        s = data[key]["station"]
        result[key] = {
            "name": s["name"],
            "id": s["id"],
            "lat": fmt(s["lat"]),
            "lon": fmt(s["lon"]),
        }
    return result


STATIONS = station_details()


def midnight(day):
    return datetime.combine(day, datetime.min.time(), UTC)


def periods(first, last):
    while first <= last:
        nxt = (first.replace(day=28) + timedelta(days=4)).replace(day=1)
        yield first, min(nxt - timedelta(days=1), last)
        first = nxt


def saved(path):
    return json.loads(gzip.decompress(path.read_bytes()))


def store(path, value):
    raw = json.dumps(
        value, ensure_ascii=False, allow_nan=False, separators=(",", ":")
    ).encode()
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("xb") as file:
        file.write(gzip.compress(raw, compresslevel=6, mtime=0))


def selection():
    return {
        "sites": STATIONS,
        "training_start": str(START),
        "training_end_inclusive": str(END),
        "cases": [
            {
                "cutoff": (midnight(d) + timedelta(minutes=55)).isoformat(),
                "model_cycle": (midnight(d) - 12 * HOUR).isoformat(),
                "met_cycle": midnight(d).isoformat(),
                "first_target": (midnight(d) + HOUR).isoformat(),
                "last_met_target": (midnight(d) + 48 * HOUR).isoformat(),
                "last_target": (midnight(d) + 120 * HOUR).isoformat(),
            }
            for d in DATES
        ],
    }


if __name__ == "__main__":
    target = OUT / "sample.json"
    data = selection()
    if not target.exists():
        target.parent.mkdir(parents=True, exist_ok=True)
        with target.open("x") as out:
            json.dump(data, out, indent=2, ensure_ascii=False)
            out.write("\n")
    assert json.loads(target.read_text()) == data
    print(
        len(DATES),
        "cycles",
        len(SITES),
        "stations",
        len(DATES) * len(SITES) * 120,
        "targets",
    )
