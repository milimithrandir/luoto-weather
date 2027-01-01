"""Reproduce the pre-issue model archive and WMO station observations for Helsinki.

One location only. Respect the free personal API limits and cache immutable months.
Run with 'python calibration/download.py' from the repository root.
"""

import calendar
import datetime as dt
import gzip
import json
from pathlib import Path
import time

import requests

CACHE = Path(__file__).parent / "cache"
MODELS = {
    "ifs": "ecmwf_ifs",
    "aifs": "ecmwf_aifs025_single",
    "icon": "icon_seamless",
    "gfs": "gfs_seamless",
    "ukmo": "ukmo_global_deterministic_10km",
    "gem": "gem_global",
    "jma": "jma_seamless",
    "arpege": "meteofrance_seamless",
    "nordic": "metno_nordic",
    "dmi": "dmi_harmonie_arome_europe",
    "knmi": "knmi_harmonie_arome_europe",
    "aigfs": "ncep_aigfs025",
    "aicon": "dwd_aicon_global_native",
}
FIELDS = {
    "temp": "temperature_2m",
    "wind": "wind_speed_10m",
    "rain": "precipitation",
    "rh": "relative_humidity_2m",
    "dir": "wind_direction_10m",
}
YEARS = [2024, 2025, 2026]
URL = "https://previous-runs-api.open-meteo.com/v1/forecast"
STATION = "FIM00002978"


def fetch(session, url, params=None):
    for attempt in range(5):
        try:
            resp = session.get(url, params=params, timeout=60)
            if resp.status_code not in (429, 502, 503, 504):
                if not resp.ok:
                    print(resp.text[:500], flush=True)
                resp.raise_for_status()
                return resp
            delay = 65 if resp.status_code == 429 else 5 * (2**attempt)
        except (requests.Timeout, requests.ConnectionError):
            delay = 5 * (2**attempt)
        time.sleep(delay)
    raise RuntimeError(f"No data received from {url}")


def main():
    CACHE.mkdir(exist_ok=True)
    s = requests.Session()
    s.headers["User-Agent"] = (
        "LuotoWeather/1.0 (personal Finnish forecast, historical verification)"
    )
    for y in YEARS:
        path = CACHE / f"{y}.parquet"
        if not path.exists():
            url = f"https://noaa-ghcnh-pds.s3.amazonaws.com/hourly/access/by-year/{y}/parquet/GHCNh_{STATION}_{y}.parquet"
            body = fetch(s, url).content
            assert body.startswith(b"PAR1") and body.endswith(b"PAR1")
            path.write_bytes(body)
    monthly = [(y, m) for y in YEARS for m in range(1, 13)]
    budget, t0 = 0, time.monotonic()
    for year, month in reversed(monthly):
        file = CACHE / f"{year}-{month:02d}.json.gz"
        if file.exists():
            continue
        start = dt.date(year, month, 1)
        end = min(
            dt.date(year, month, calendar.monthrange(year, month)[1]),
            dt.date(2026, 12, 27),
        )
        q = dict(
            latitude=60.1699,
            longitude=24.9384,
            timeformat="unixtime",
            wind_speed_unit="ms",
            start_date=str(start),
            end_date=str(end),
            models=",".join(MODELS.values()),
            hourly=",".join(
                f"{field}_previous_day{lead}"
                for field in FIELDS.values()
                for lead in range(1, 6)
            ),
        )
        res = fetch(s, URL, q)
        h = res.json()["hourly"]
        assert len(h["time"]) == 24 * ((end - start).days + 1)
        assert any(
            x is not None for x in h["temperature_2m_previous_day1_gfs_seamless"]
        )
        file.write_bytes(gzip.compress(res.content, compresslevel=5, mtime=0))
        cost = float(res.headers.get("X-RateLimit-Cost", 90))
        budget += cost
        print(
            file.name,
            round(cost, 1),
            "units, total",
            round(budget, 1),
            "available in window",
            res.headers.get("X-RateLimit-Remaining"),
            flush=True,
        )
        if file.name == "2024-01.json.gz":
            break
        if budget >= 4300:
            time.sleep(max(0, 3602 - (time.monotonic() - t0)))
            budget, t0 = 0, time.monotonic()
        else:
            time.sleep(max(3.0, cost * 0.175))


if __name__ == "__main__":
    main()
