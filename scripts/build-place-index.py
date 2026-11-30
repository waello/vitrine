"""Build Vitrine's regional restaurant index from Overture Places, without API credentials."""
import argparse
import concurrent.futures
import io
import itertools
import json
import math
import re
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlsplit
from urllib.request import Request, urlopen

import pyarrow.parquet as pq
from overturemaps.core import _coerce_bbox, _get_files_from_stac

RELEASE = "2026-11-18.0"
BUCKET = "https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/"
REGIONS = {
    "Greater Tunis": (10.08, 36.71, 10.38, 36.99),
    "Paris": (2.22, 48.79, 2.47, 48.92),
    "Central London": (-0.22, 51.46, -0.02, 51.57),
    "New York City centre": (-74.04, 40.69, -73.90, 40.82),
}
FOOD = re.compile(r"(?:restaurant|coffee|cafe|bakery|pizza|pizzeria|bistro|pub|diner|eatery|fast_food|food_truck|ice_cream)", re.I)
SOCIAL = re.compile(r"^(?:www\.|m\.)?(instagram\.com|tiktok\.com)$", re.I)


class PublicParquet(io.RawIOBase):
    def __init__(self, url):
        self.url = url
        self.position = 0
        self.cached = b""
        self.cached_at = 0
        _, total = self._range("-8")
        self.size = total

    def _range(self, region):
        request = Request(self.url, headers={"Range": "bytes=" + region, "User-Agent": "VitrinePlaceIndex/1.0"})
        for attempt in range(3):
            try:
                with urlopen(request, timeout=25) as response:
                    if response.status != 206 or not response.headers.get("Content-Range"):
                        raise OSError("Overture storage did not return the requested byte range")
                    return response.read(), int(response.headers["Content-Range"].rsplit("/", 1)[1])
            except (HTTPError, URLError, TimeoutError) as error:
                if attempt == 2 or isinstance(error, HTTPError) and error.code not in (429, 500, 502, 503, 504):
                    raise
                time.sleep(2 ** attempt)

    def readable(self):
        return True

    def seekable(self):
        return True

    def tell(self):
        return self.position

    def seek(self, offset, whence=io.SEEK_SET):
        origins = {io.SEEK_SET: 0, io.SEEK_CUR: self.position, io.SEEK_END: self.size}
        self.position = origins[whence] + offset
        if self.position < 0:
            raise OSError("Invalid byte offset")
        return self.position

    def read(self, size=-1):
        remaining = max(0, self.size - self.position)
        length = remaining if size < 0 else min(size, remaining)
        if not length:
            return b""
        if length > 120_000_000:
            raise OSError("Unexpectedly large parquet read")
        offset = self.position - self.cached_at
        if 0 <= offset and offset + length <= len(self.cached):
            data = self.cached[offset:offset + length]
        else:
            data, _ = self._range(f"{self.position}-{self.position + length - 1}")
        if len(data) != length:
            raise OSError("Incomplete parquet read")
        self.position += length
        return data

    def prefetch(self, metadata, groups):
        first = metadata.row_group(groups[0])
        last = metadata.row_group(groups[-1])
        beginning = [column_offset(first.column(i)) for i in range(first.num_columns)]
        ends = [column_offset(last.column(i)) + last.column(i).total_compressed_size for i in range(last.num_columns)]
        start, end = min(beginning), max(ends)
        if 0 < end - start <= 32_000_000:
            chunks = (self._range(f"{offset}-{min(offset + 6_000_000, end) - 1}")[0] for offset in range(start, end, 6_000_000))
            self.cached = b"".join(chunks)
            self.cached_at = start


def column_offset(column):
    return column.dictionary_page_offset or column.data_page_offset


def covering_groups(metadata, bounds):
    fields = {metadata.schema.column(i).path: i for i in range(metadata.num_columns)}
    for i in range(metadata.num_row_groups):
        group = metadata.row_group(i)
        intervals = [group.column(fields[f"bbox.{name}"]).statistics for name in ("xmin", "ymin", "xmax", "ymax")]
        if any(stat is None or not stat.has_min_max for stat in intervals):
            yield i
            continue
        west, south, east, north = intervals
        if west.min <= bounds[2] and east.max >= bounds[0] and south.min <= bounds[3] and north.max >= bounds[1]:
            yield i


def parts(values):
    return [value for value in (values or []) if isinstance(value, str) and value.strip()]


def contact_links(place):
    website = instagram = tiktok = ""
    for value in parts(place.get("websites")) + parts(place.get("socials")):
        candidate = value.strip() if "://" in value else "https://" + value.strip()
        try:
            info = urlsplit(candidate)
            host = info.hostname or ""
            if info.scheme not in ("http", "https") or not host or info.username or info.password or info.port:
                continue
        except ValueError:
            continue
        social = SOCIAL.fullmatch(host)
        handle = info.path.strip("/")
        if social:
            if social[1].lower() == "instagram.com" and re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.]{0,29}", handle):
                instagram = "https://www.instagram.com/" + handle + "/"
            if social[1].lower() == "tiktok.com" and re.fullmatch(r"@[a-zA-Z0-9_][a-zA-Z0-9_.]{0,29}", handle):
                tiktok = "https://www.tiktok.com/" + handle
        elif value in parts(place.get("websites")) and not website and not re.search(r"(?:^|\.)(?:facebook\.com|fb\.com|yelp\.com|tripadvisor\.[a-z.]+|google\.[a-z.]+|goo\.gl|linktr\.ee)$", host, re.I):
            website = info._replace(scheme="https", query="", fragment="").geturl()[:380]
    return website, instagram, tiktok


def listing(place, bounds):
    box = place["bbox"]
    lat, lon = box["ymin"], box["xmin"]
    if not (math.isfinite(lat) and math.isfinite(lon) and bounds[0] <= lon <= bounds[2] and bounds[1] <= lat <= bounds[3]):
        return None
    name = (place.get("names") or {}).get("primary") or ""
    if not name or not FOOD.search(json.dumps([place.get("basic_category"), place.get("taxonomy"), place.get("categories")])):
        return None
    if place.get("operating_status") not in (None, "open") or (place.get("confidence") or 0) < .55:
        return None
    website, instagram, tiktok = contact_links(place)
    if not any((website, instagram, tiktok)):
        return None
    address = (place.get("addresses") or [{}])[0] or {}
    mail = ", ".join(dict.fromkeys(value for value in (address.get("freeform"), address.get("locality"), address.get("postcode")) if value))
    phone = next((value.strip() for value in parts(place.get("phones")) if re.fullmatch(r"[+\d(). -]{6,35}", value.strip())), "")
    return [round(lat, 6), round(lon, 6), name.strip()[:75], website, phone, mail[:200], instagram, tiktok, place["id"]]


def build_region(name, bounds, release):
    files = _get_files_from_stac("places", "place", _coerce_bbox(bounds), release)
    if not files:
        raise RuntimeError(f"No Overture shards for {name}")
    rows = {}
    for filename in files:
        key = filename.removeprefix("overturemaps-us-west-2/")
        with PublicParquet(BUCKET + quote(key, safe="/=")) as source:
            document = pq.ParquetFile(source)
            groups = list(covering_groups(document.metadata, bounds))
            columns = set(document.schema_arrow.names).intersection({"id", "bbox", "names", "categories", "basic_category", "taxonomy", "addresses", "phones", "websites", "socials", "operating_status", "confidence"})
            for _, consecutive in itertools.groupby(enumerate(groups), key=lambda pair: pair[1] - pair[0]):
                remaining = [group for _, group in consecutive]
                for offset in range(0, len(remaining), 5):
                    subset = remaining[offset:offset + 5]
                    source.prefetch(document.metadata, subset)
                    for batch in document.iter_batches(batch_size=4096, row_groups=subset, columns=sorted(columns)):
                        for place in batch.to_pylist():
                            if row := listing(place, bounds):
                                rows[row[-1]] = row
    if not rows:
        raise RuntimeError(f"No qualifying restaurant records for {name}")
    print(f"{name}: {len(rows)} records", flush=True)
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--release", default=RELEASE)
    parser.add_argument("--region", action="append", choices=REGIONS, help="Limit the index to named regions")
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parents[1] / "lib/vitrine-place-index.json")
    args = parser.parse_args()
    rows = {}
    regions = args.region or list(REGIONS)
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        results = [pool.submit(build_region, name, REGIONS[name], args.release) for name in regions]
        for result in results:
            rows.update(result.result())
    content = {"release": args.release, "regions": regions, "rows": sorted(row[:-1] for row in rows.values())}
    temporary = args.output.with_suffix(".tmp")
    temporary.write_text(json.dumps(content, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    temporary.replace(args.output)


if __name__ == "__main__":
    main()
