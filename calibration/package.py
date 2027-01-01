"""Bundle the exact public inputs consumed by the two Helsinki replays.

Only include known weather JSON. Use fixed ZIP dates and relative paths.
This archive deliberately excludes API headers, local reports, programs
and unrelated cached data.
"""

from datetime import date, timedelta
from pathlib import Path
import gzip
import json
from hashlib import sha256
from zipfile import ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / "calibration/cache"
OUT = ROOT / "artifacts/Luoto-verification.zip"


def dates(start, end):
    d, last = date.fromisoformat(start), date.fromisoformat(end)
    while d <= last:
        yield d.isoformat()
        d += timedelta(days=1)


def files():
    for year in (2024, 2025, 2026):
        yield f"kaisaniemi-{year}.json.gz"
        for month in range(1, 13):
            yield f"{year}-{month:02d}.json.gz"
    for month in (4, 7, 10):
        yield f"means-{month:02d}.json.gz"
    for group in (
        dates("2026-04-02", "2026-09-18"),
        dates("2026-09-30", "2026-12-22"),
    ):
        for d in group:
            yield f"cycles/{d}.json.gz"


def public_weather(name):
    path = CACHE / name
    body = path.read_bytes()
    source = gzip.decompress(body)
    obj = json.loads(source)
    if name.startswith("kaisaniemi-"):
        assert obj and all(row["fmisid"] == 100971 for row in obj)
        assert obj[0]["utctime"][:4] == name[11:15]
    else:
        if name.startswith("cycles/"):
            assert set(obj) == {"run", "keys", "fields", "body"}
            assert obj["run"] == name[7:17] + "T12:00"
            obj = obj["body"]
        assert abs(obj["latitude"] - 60.1699) < 0.3
        assert abs(obj["longitude"] - 24.9384) < 0.3
        assert obj["hourly"]["time"]
        assert not set(obj).difference(
            {
                "latitude",
                "longitude",
                "generationtime_ms",
                "utc_offset_seconds",
                "timezone",
                "timezone_abbreviation",
                "elevation",
                "hourly_units",
                "hourly",
            }
        )
    return body


def main():
    names = list(files())
    assert len(set(names)) == len(names) == 296
    manifest = []
    stamp = (2026, 12, 31, 0, 0, 0)
    OUT.parent.mkdir(exist_ok=True)
    with ZipFile(OUT, "w") as archive:

        def add(name, body):
            entry = ZipInfo("calibration/cache/" + name, date_time=stamp)
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, body)

        for name in names:
            body = public_weather(name)
            manifest.append(f"{sha256(body).hexdigest()}  {name}\n")
            add(name, body)
        add("SHA256SUMS", "".join(manifest).encode())
        add("SOURCES.md", (ROOT / "DATA.md").read_bytes())
        add(
            "README.txt",
            b"Luoto historical forecast verification for Helsinki\n\n"
            b"Unzip in the source checkout. Steps are in docs/verification.md.\n"
            b"Weather data via Open-Meteo and the Finnish Meteorological Institute.\n"
            b"Creative Commons Attribution 4.0. See SOURCES.md for full credits.\n"
            b"FMI hourly observations (station 100971), Open-Meteo Previous Runs,\n"
            b"and exact 12 UTC cycles from Open-Meteo Single Runs. The files are\n"
            b"compressed JSON. Their hashes are listed in SHA256SUMS.\n"
            b"https://github.com/milimithrandir/luoto-weather\n",
        )
    with ZipFile(OUT) as archive:
        assert archive.testzip() is None
    print(len(names), "inputs in", OUT.name, sha256(OUT.read_bytes()).hexdigest())


if __name__ == "__main__":
    main()
