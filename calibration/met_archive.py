"""Download only a 3-by-2 neighbourhood around Helsinki, one run at a time.

MET Norway, CC BY 4.0. No observations, analysis fields, interpolation or scores
are involved in this step. See docs/comparison-plan.md for the frozen selection.
"""

from datetime import date, timedelta
from pathlib import Path
import gzip
import json
import sys
import time
from urllib.parse import quote

import requests

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / "calibration/cache/metpp"
FOLDER = ROOT / "artifacts/evaluation/archives"
RAW = FOLDER / "met-nordic.json.gz"
BASE = "https://thredds.met.no/thredds/"
AGENT = "LuotoWeather/1.0 (+https://github.com/milimithrandir/luoto-weather)"
DAYS = [date(2026, 10, 1) + timedelta(days=n) for n in range(84)]
QUERY = (
    "forecast_reference_time,time[0:1:48],"
    "latitude[831:1:833][1445:1:1446],longitude[831:1:833][1445:1:1446],"
    "altitude[831:1:833][1445:1:1446],air_temperature_2m[0:1:48][831:1:833][1445:1:1446]"
)


def path(day):
    return f"metpparchive/{day:%Y/%m/%d}/met_forecast_1_0km_nordic_{day:%Y%m%d}T00Z.nc"


def download():
    CACHE.mkdir(exist_ok=True, parents=True)
    s = requests.Session()
    s.headers["User-Agent"] = AGENT

    def request(url):
        for attempt in range(4):
            try:
                response = s.get(url, timeout=(15, 120))
                if response.status_code == 404:
                    return None
                if response.status_code == 429:
                    time.sleep(max(90, int(response.headers.get("Retry-After", "90"))))
                    continue
                response.raise_for_status()
                return response.content.decode("utf-8")
            except requests.RequestException:
                if attempt == 3:
                    raise
                time.sleep(8 * 2**attempt)
        raise RuntimeError("Too many retries")

    for day in DAYS:
        name = path(day)
        stem = CACHE / day.isoformat()
        missing = stem.with_suffix(".missing")
        if missing.exists():
            continue
        das = stem.with_suffix(".das")
        ascii_file = stem.with_suffix(".ascii")
        if not das.exists():
            data = request(BASE + "dodsC/" + name + ".das")
            time.sleep(1)
            if data is None:
                # A 404 alone could be a delivery problem. Check that the run
                # really is absent from the archive directory as well.
                catalog = request(
                    BASE + f"catalog/metpparchive/{day:%Y/%m/%d}/catalog.xml"
                )
                if not catalog or name in catalog or "met_forecast_" not in catalog:
                    raise ValueError(f"Unconfirmed absence on {day}")
                missing.write_text(catalog)
                print(day, "00 UTC forecast absent in catalogue", flush=True)
                time.sleep(2)
                continue
            assert "air_temperature_2m" in data
            das.write_text(data)
        if not ascii_file.exists():
            raw = request(BASE + "dodsC/" + name + ".ascii?" + quote(QUERY, safe=",:"))
            if (
                not raw
                or name not in raw
                or "air_temperature_2m.air_temperature_2m" not in raw
            ):
                raise ValueError(f"Incomplete OPeNDAP response for {day}")
            ascii_file.write_text(raw)
            print(day, "archived temperature subset", flush=True)
            time.sleep(4)


def package():
    entries = {}
    for day in DAYS:
        stem = CACHE / day.isoformat()
        absent = stem.with_suffix(".missing")
        if absent.exists():
            entries[day.isoformat()] = {"catalog": absent.read_text()}
        else:
            entries[day.isoformat()] = {
                "metadata": stem.with_suffix(".das").read_text(),
                "subset": stem.with_suffix(".ascii").read_text(),
            }
    payload = {
        "provider": "MET Norway",
        "licence": "CC BY 4.0",
        "base": BASE,
        "query": QUERY,
        "forecasts": entries,
    }
    FOLDER.mkdir(parents=True, exist_ok=True)
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()
    with RAW.open("xb") as target:
        target.write(gzip.compress(raw, mtime=0))
    print(len(entries), "dates packed in", RAW.name)


if __name__ == "__main__":
    if sys.argv[1:] == ["--download"]:
        download()
    elif sys.argv[1:] == ["--pack"]:
        package()
    else:
        raise SystemExit(
            "Use --download to retrieve or --pack to preserve the subsets."
        )
