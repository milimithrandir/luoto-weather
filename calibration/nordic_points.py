"""Acquire small, timestamped subsets of the Nordic operational forecast archive."""

import time
from urllib.parse import quote

import requests
from met_archive import BASE, path
from regional import AGENT
from regional_met import history, parse_cell, select


class NordicSource:
    """Single connection with deliberate spacing, retries and a persistent cache."""

    def __init__(self, work, pause=4.0):
        self.work = work
        self.work.mkdir(exist_ok=True, parents=True)
        self.pause = pause
        self.http = requests.Session()
        self.http.headers["User-Agent"] = AGENT

    def request(self, relative):
        for attempt in range(6):
            time.sleep(self.pause)
            try:
                reply = self.http.get(BASE + relative, timeout=(15, 110))
                if reply.status_code == 404:
                    return None
                if reply.status_code == 429:
                    time.sleep(max(90, int(reply.headers.get("Retry-After", "90"))))
                    continue
                reply.raise_for_status()
                return reply.content.decode("utf8")
            except requests.RequestException:
                if attempt == 5:
                    raise
                time.sleep(10 * 2**attempt)
        raise RuntimeError(f"Unable to obtain {relative}")

    def metadata(self, d):
        header = self.work / f"{d}.das"
        absent = self.work / f"{d}.missing"
        if not header.exists() and not absent.exists():
            text = self.request("dodsC/" + path(d) + ".das")
            if text is None:
                catalog = self.request(f"catalog/metpparchive/{d:%Y/%m/%d}/catalog.xml")
                assert catalog and "met_forecast_" in catalog and path(d) not in catalog
                absent.write_text(catalog)
            else:
                history(d, text)
                header.write_text(text)
        if absent.exists():
            src = absent.read_text()
            assert "met_forecast_" in src and path(d) not in src
            return {"catalog": src}
        text = header.read_text()
        history(d, text)
        return {"metadata": text}

    def cell(self, d, k, points):
        file = self.work / f"{d}-{k}.ascii"
        if not file.exists():
            query = quote(select(k, points), safe=",:")
            raw = self.request("dodsC/" + path(d) + ".ascii?" + query)
            assert raw, (d, k)
            parse_cell(raw, d, k, points)
            file.write_text(raw)
        raw = file.read_text()
        parse_cell(raw, d, k, points)
        return raw
