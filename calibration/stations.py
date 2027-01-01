"""Download the hourly Helsinki Kaisaniemi record from FMI's public API."""

import datetime as dt
import gzip
import json
import requests
import pandas as pd
import numpy as np
from download import fetch, CACHE, YEARS

URL = "https://opendata.fmi.fi/timeseries"
STATION = 100971
FIELDS = "utctime,fmisid,stationname,stationlat,stationlon,t2m,ws_10min,r_1h,rh,p_sea,td,wg_10min,wd_10min,n_man,snow_aws,vis,wawa"
LAST = dt.datetime(2026, 12, 27, 23)


def download():
    CACHE.mkdir(exist_ok=True)
    s = requests.Session()
    s.headers["User-Agent"] = (
        "LuotoWeather/1.0 (Finland, personal historical forecast checks)"
    )
    for y in YEARS:
        file = CACHE / f"kaisaniemi-{y}.json.gz"
        if file.exists():
            continue
        rows = []
        for m in range(1, 13):
            start = dt.datetime(y, m, 1)
            next_start = (
                dt.datetime(y, m + 1, 1) if m < 12 else dt.datetime(y + 1, 1, 1)
            )
            end = min(next_start - dt.timedelta(hours=1), LAST)
            params = dict(
                producer="opendata",
                precision="double",
                tz="UTC",
                format="json",
                fmisid=STATION,
                starttime=start.isoformat() + "Z",
                endtime=end.isoformat() + "Z",
                timestep=60,
                param=FIELDS,
            )
            part = fetch(s, URL, params).json()
            print(y, m, len(part), flush=True)
            assert len(part) == int((end - start).total_seconds() // 3600) + 1, (
                y,
                m,
                len(part),
            )
            assert all(r["fmisid"] == STATION for r in part)
            rows.extend(part)
        file.write_bytes(
            gzip.compress(
                json.dumps(rows, separators=(",", ":")).encode(),
                compresslevel=7,
                mtime=0,
            )
        )
        print(file.name, len(rows), flush=True)


def station():
    obs = []
    for y in YEARS:
        with gzip.open(CACHE / f"kaisaniemi-{y}.json.gz") as f:
            obs.extend(json.load(f))
    frame = pd.DataFrame(obs)
    frame.index = pd.to_datetime(frame.utctime, format="%Y%m%dT%H%M%S")
    assert frame.index.is_unique and frame.index.equals(
        pd.date_range("2024-01-01", LAST, freq="h")
    )
    assert frame.fmisid.eq(STATION).all()
    assert (
        abs(frame.stationlat - 60.1752).max() < 0.01
        and abs(frame.stationlon - 24.9446).max() < 0.01
    )
    # FMI uses -1 for no precipitation and 0 for trace. Both are below
    # the 0.1 mm event threshold. Missing gauge values stay missing.
    frame["rain"] = frame.r_1h.where(frame.r_1h.between(-1, 300)).clip(lower=0)
    frame["temp"] = frame.t2m.where(frame.t2m.between(-70, 55))
    frame["wind"] = frame.ws_10min.where(frame.ws_10min.between(0, 100))
    return frame


def compare_station():
    x = station()
    print(x[["temp", "wind", "rain"]].describe())
    noaa = pd.concat(
        [
            pd.read_parquet(
                CACHE / f"{year}.parquet",
                columns=[
                    "DATE",
                    "Minute",
                    "STATION",
                    "precipitation_Report_Type",
                    "temperature",
                    "wind_speed",
                    "precipitation",
                ],
            )
            for year in YEARS
        ]
    )
    noaa.index = pd.to_datetime(noaa.DATE)
    assert (
        (noaa.STATION == "FIM00002978").all()
        and (noaa.Minute == "00").all()
        and noaa.index.is_unique
    )
    z = x.join(noaa)
    for k, target in [
        ("temp", "temperature"),
        ("wind", "wind_speed"),
        ("rain", "precipitation"),
    ]:
        for label, group in z.groupby("precipitation_Report_Type", dropna=False):
            d = (group[k] - group[target]).dropna()
            if len(d):
                print(
                    k,
                    label,
                    len(d),
                    "MAE",
                    round(d.abs().mean(), 4),
                    "matches",
                    round((d.abs() < 0.001).mean(), 4),
                    "max",
                    np.max(np.abs(d)),
                )


if __name__ == "__main__":
    download()
    compare_station()
