"""Use current European EPS products, never the older discontinued global mean."""

import datetime as dt
import gzip
import json
import time
import requests
from download import CACHE, FIELDS, URL, fetch

EU = {
    "ifsmean": "ecmwf_ifs_europe_ensemble_mean",
    "aifsmean": "ecmwf_aifs_europe_ensemble_mean",
}
if __name__ == "__main__":
    s = requests.Session()
    s.headers["User-Agent"] = (
        "LuotoWeather/1.0 (personal Finnish forecast, historical verification)"
    )
    for m in [4, 7, 10]:
        file = CACHE / f"means-{m:02d}.json.gz"
        if file.exists():
            continue
        start = dt.date(2026, m, 30 if m == 4 else 1)
        end = (
            dt.date(2026, m + 3, 1) - dt.timedelta(days=1)
            if m < 10
            else dt.date(2026, 12, 27)
        )
        params = dict(
            latitude=60.1699,
            longitude=24.9384,
            timeformat="unixtime",
            wind_speed_unit="ms",
            start_date=str(start),
            end_date=str(end),
            models=",".join(EU.values()),
            hourly=",".join(
                f"{f}_previous_day{d}" for f in FIELDS.values() for d in range(1, 6)
            ),
        )
        res = fetch(s, URL, params)
        assert len(res.json()["hourly"]["time"]) == 24 * ((end - start).days + 1)
        file.write_bytes(gzip.compress(res.content, compresslevel=5, mtime=0))
        print(file.name, res.headers.get("X-RateLimit-Cost"), flush=True)
        if m < 10:
            time.sleep(18)
