"""Build Vitrine's regional cafe & restaurant index from Overture Places, without API credentials."""
import argparse
import concurrent.futures
import io
import itertools
import json
import math
import re
import sqlite3
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qsl, quote, urlencode, urlsplit
from urllib.request import Request, urlopen

RELEASE = "2026-11-18.0"
BUCKET = "https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/"
TUNISIA_BBOX = (7.52, 30.23, 11.60, 37.55)
REGIONS = {
    "Tunisia": (7.52, 30.23, 11.60, 37.55),
    "Greater Tunis": (10.08, 36.71, 10.38, 36.99),
    "Paris": (2.22, 48.79, 2.47, 48.92),
    "Central London": (-0.22, 51.46, -0.02, 51.57),
    "New York City centre": (-74.04, 40.69, -73.90, 40.82),
}
FOOD = re.compile(
    r"(?:restaurant|coffee|cafe|café|bakery|boulangerie|patisserie|pâtisserie|pizza|pizzeria|"
    r"bistro|pub|diner|eatery|fast_food|food_truck|ice_cream|glacier|salon_de_the|salon de th[eé]|"
    r"tea_house|tea_room|creperie|cr[eê]perie|sandwich|kebab|shawarma|grill|barbecue|seafood|"
    r"brasserie|steakhouse|burger|sushi|tacos|juice|smoothie|dessert|chicha|hookah|lounge|"
    r"roastery|cafeteria|snack|caterer|traiteur|eat_and_drink|مقهى|قهوة|مطعم)",
    re.I,
)
CAFE_RE = re.compile(
    r"(?:coffee|cafe|café|salon_de_the|salon de th[eé]|tea_house|tea_room|patisserie|pâtisserie|"
    r"boulangerie|bakery|glacier|ice_cream|creperie|cr[eê]perie|chicha|hookah|lounge|roastery|"
    r"cafeteria|juice|smoothie|مقهى|قهوة)",
    re.I,
)
SOCIAL = re.compile(
    r"^(?:www\.|m\.)?(instagram\.com|instagr\.am|tiktok\.com|vm\.tiktok\.com|vt\.tiktok\.com)$",
    re.I,
)
FACEBOOK_HOST = re.compile(r"^(?:www\.|m\.|mbasic\.)?(?:facebook\.com|fb\.com)$", re.I)
QR_HUB_HOST = re.compile(
    r"(?:^|\.)(?:linktr\.ee|taplink\.(?:ws|cc)|beacons\.ai|lnksy\.me|linkmeasy\.com|"
    r"me-qr\.com|bio\.site|heylink\.me|canva\.site|solo\.to|campsite\.bio|flowcode\.com|"
    r"menuqrcode\.tn|digiresto\.tn|ola\.click|drive\.google\.com|foodbooking\.com|"
    r"order\.online|lnk\.bio|carrd\.co)$",
    re.I,
)
EXCLUDED_DIRECTORY_HOST = re.compile(
    r"(?:^|\.)(?:facebook\.com|fb\.com|yelp\.com|tripadvisor\.[a-z.]+|goo\.gl)$",
    re.I,
)
GOOGLE_NON_DRIVE_HOST = re.compile(r"(?:^|\.)google\.[a-z.]+$", re.I)
TRACKING_PARAM_PREFIXES = ("utm_", "mc_")
TRACKING_PARAM_EXACT = frozenset({
    "fbclid",
    "gclid",
    "igshid",
    "ttclid",
    "si",
    "ref",
    "ref_src",
    "ref_url",
    "src",
})


def clean_url(info):
    """Preserve functional query params while stripping ad/analytics tracking params."""
    kept_params = []
    for k, v in parse_qsl(info.query, keep_blank_values=True):
        lower = k.lower()
        if lower.startswith(TRACKING_PARAM_PREFIXES) or lower in TRACKING_PARAM_EXACT:
            continue
        kept_params.append((k, v))
    cleaned_query = urlencode(kept_params, doseq=True)
    return info._replace(scheme="https", query=cleaned_query, fragment="").geturl()[:380]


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


def is_excluded_website_host(host):
    if QR_HUB_HOST.search(host):
        return False
    if EXCLUDED_DIRECTORY_HOST.search(host):
        return True
    if GOOGLE_NON_DRIVE_HOST.search(host) and host.lower() != "drive.google.com":
        return True
    return False


def contact_links(place):
    """Extract (website, instagram, tiktok) preserving Link-in-Bio / QR hubs and menu query params."""
    website = instagram = tiktok = ""
    websites_list = parts(place.get("websites"))
    socials_list = parts(place.get("socials"))
    websites_set = set(websites_list)

    for value in websites_list + socials_list:
        candidate = value.strip() if "://" in value else "https://" + value.strip()
        try:
            info = urlsplit(candidate)
            host = (info.hostname or "").lower()
            if info.scheme not in ("http", "https") or not host or info.username or info.password or info.port:
                continue
        except ValueError:
            continue

        social = SOCIAL.fullmatch(host)
        handle = info.path.strip("/")
        if social:
            domain = social[1].lower()
            if domain in ("instagram.com", "instagr.am"):
                if re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.]{0,29}", handle):
                    instagram = "https://www.instagram.com/" + handle + "/"
                elif not instagram and handle:
                    instagram = clean_url(info)
            elif domain in ("tiktok.com", "vm.tiktok.com", "vt.tiktok.com"):
                if re.fullmatch(r"@[a-zA-Z0-9_][a-zA-Z0-9_.]{0,29}", handle):
                    tiktok = "https://www.tiktok.com/" + handle
                elif not tiktok and handle:
                    tiktok = clean_url(info)
        elif not website and (value in websites_set or QR_HUB_HOST.search(host)) and not is_excluded_website_host(host):
            website = clean_url(info)

    return website, instagram, tiktok


def extract_facebook(place):
    for value in parts(place.get("socials")) + parts(place.get("websites")):
        candidate = value.strip() if "://" in value else "https://" + value.strip()
        try:
            info = urlsplit(candidate)
            host = (info.hostname or "").lower()
            if info.scheme in ("http", "https") and FACEBOOK_HOST.fullmatch(host):
                return clean_url(info)
        except ValueError:
            continue
    return ""


def infer_kind(place, name):
    meta = json.dumps([place.get("basic_category"), place.get("taxonomy"), place.get("categories")], ensure_ascii=False)
    combined = f"{meta} {name}"
    if CAFE_RE.search(combined) and not re.search(r"restaurant|pizzeria|steakhouse|seafood|sushi|bistro", combined, re.I):
        return "cafe"
    return "restaurant"


def listing(place, bounds, require_website=False, min_confidence=0.55):
    """Extract a normalized place row tuple for `place` within `bounds`.
    Retains cafes and restaurants even when no website or social link is present
    (unless `require_website=True`).
    """
    box = place.get("bbox") or {}
    lat, lon = box.get("ymin"), box.get("xmin")
    if lat is None or lon is None:
        return None
    if not (math.isfinite(lat) and math.isfinite(lon) and bounds[0] <= lon <= bounds[2] and bounds[1] <= lat <= bounds[3]):
        return None
    name = (place.get("names") or {}).get("primary") or ""
    if not name or not FOOD.search(json.dumps([place.get("basic_category"), place.get("taxonomy"), place.get("categories")], ensure_ascii=False)):
        return None
    if place.get("operating_status") not in (None, "open") or (place.get("confidence") or 0) < min_confidence:
        return None
    website, instagram, tiktok = contact_links(place)
    if require_website and not any((website, instagram, tiktok)):
        return None
    address = (place.get("addresses") or [{}])[0] or {}
    mail = ", ".join(dict.fromkeys(value for value in (address.get("freeform"), address.get("locality"), address.get("postcode")) if value))
    phone = next((value.strip() for value in parts(place.get("phones")) if re.fullmatch(r"[+\d(). -]{6,35}", value.strip())), "")
    place_id = place.get("id") or f"{round(lat, 6)}:{round(lon, 6)}:{name.strip()[:40]}"
    return [round(lat, 6), round(lon, 6), name.strip()[:75], website, phone, mail[:200], instagram, tiktok, place_id]


def listing_record(place, bounds, region="Tunisia", require_website=False, min_confidence=0.55):
    row = listing(place, bounds, require_website=require_website, min_confidence=min_confidence)
    if row is None:
        return None
    cat = place.get("basic_category") or (place.get("categories") or {}).get("primary") or ""
    return {
        "id": row[8],
        "lat": row[0],
        "lon": row[1],
        "name": row[2],
        "kind": infer_kind(place, row[2]),
        "category": str(cat),
        "website": row[3],
        "phone": row[4],
        "address": row[5],
        "instagram": row[6],
        "tiktok": row[7],
        "facebook": extract_facebook(place),
        "confidence": float(place.get("confidence") or 0.0),
        "region": region,
        "_tuple": row,
    }


def resolve_regions(requested):
    if not requested:
        return ["Tunisia"]
    lookup = {k.lower(): k for k in REGIONS}
    selected = []
    seen = set()
    for item in requested:
        key = item.strip().lower()
        if key == "all":
            for name in ("Tunisia", "Paris", "Central London", "New York City centre"):
                if name not in seen:
                    seen.add(name)
                    selected.append(name)
            continue
        if key not in lookup:
            raise ValueError(f"Unknown region {item!r}. Valid options: all, {', '.join(REGIONS)}")
        canonical = lookup[key]
        if canonical not in seen:
            seen.add(canonical)
            selected.append(canonical)
    return selected


def build_region(name, bounds, release, require_website=False, min_confidence=0.55):
    try:
        import pyarrow.parquet as pq
        from overturemaps.core import _coerce_bbox, _get_files_from_stac
    except ImportError as exc:
        raise RuntimeError(
            "Overture Parquet fetching requires 'pyarrow' and 'overturemaps'. "
            "Install with: python3 -m pip install 'overturemaps==2.1.1' pyarrow"
        ) from exc

    files = _get_files_from_stac("places", "place", _coerce_bbox(bounds), release)
    if not files:
        raise RuntimeError(f"No Overture shards for {name}")
    records = {}
    for filename in files:
        key = filename.removeprefix("overturemaps-us-west-2/")
        with PublicParquet(BUCKET + quote(key, safe="/=")) as source:
            document = pq.ParquetFile(source)
            groups = list(covering_groups(document.metadata, bounds))
            columns = set(document.schema_arrow.names).intersection({
                "id", "bbox", "names", "categories", "basic_category", "taxonomy",
                "addresses", "phones", "websites", "socials", "operating_status", "confidence",
            })
            for _, consecutive in itertools.groupby(enumerate(groups), key=lambda pair: pair[1] - pair[0]):
                remaining = [group for _, group in consecutive]
                for offset in range(0, len(remaining), 5):
                    subset = remaining[offset:offset + 5]
                    source.prefetch(document.metadata, subset)
                    for batch in document.iter_batches(batch_size=4096, row_groups=subset, columns=sorted(columns)):
                        for place in batch.to_pylist():
                            rec = listing_record(
                                place,
                                bounds,
                                region=name,
                                require_website=require_website,
                                min_confidence=min_confidence,
                            )
                            if rec is not None:
                                records[rec["id"]] = rec
    if not records:
        raise RuntimeError(f"No qualifying cafe/restaurant records for {name}")
    print(f"{name}: {len(records)} records", flush=True)
    return records


def write_output(records, regions, release, out_path, fmt):
    out_path.parent.mkdir(parents=True, exist_ok=True)
    if fmt == "json":
        rows = sorted(rec["_tuple"][:-1] for rec in records.values())
        content = {"release": release, "regions": regions, "rows": rows}
        temporary = out_path.with_suffix(out_path.suffix + ".tmp")
        temporary.write_text(json.dumps(content, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
        temporary.replace(out_path)
    elif fmt == "jsonl":
        ordered = sorted(records.values(), key=lambda r: (r["lat"], r["lon"], r["name"]))
        lines = [
            json.dumps({k: v for k, v in rec.items() if k != "_tuple"}, ensure_ascii=False, separators=(",", ":"))
            for rec in ordered
        ]
        temporary = out_path.with_suffix(out_path.suffix + ".tmp")
        temporary.write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")
        temporary.replace(out_path)
    elif fmt == "sqlite":
        conn = sqlite3.connect(str(out_path))
        try:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS places (
                    id TEXT PRIMARY KEY NOT NULL,
                    lat REAL NOT NULL,
                    lon REAL NOT NULL,
                    name TEXT NOT NULL,
                    kind TEXT NOT NULL,
                    category TEXT NOT NULL DEFAULT '',
                    website TEXT NOT NULL DEFAULT '',
                    phone TEXT NOT NULL DEFAULT '',
                    address TEXT NOT NULL DEFAULT '',
                    instagram TEXT NOT NULL DEFAULT '',
                    tiktok TEXT NOT NULL DEFAULT '',
                    facebook TEXT NOT NULL DEFAULT '',
                    confidence REAL NOT NULL DEFAULT 0,
                    region TEXT NOT NULL DEFAULT '',
                    release TEXT NOT NULL DEFAULT ''
                )
                """
            )
            conn.execute("CREATE INDEX IF NOT EXISTS places_lat_lon ON places (lat, lon)")
            conn.execute("CREATE INDEX IF NOT EXISTS places_region ON places (region)")
            conn.executemany(
                """
                INSERT INTO places (
                    id, lat, lon, name, kind, category, website, phone, address,
                    instagram, tiktok, facebook, confidence, region, release
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    lat=excluded.lat, lon=excluded.lon, name=excluded.name, kind=excluded.kind,
                    category=excluded.category, website=excluded.website, phone=excluded.phone,
                    address=excluded.address, instagram=excluded.instagram, tiktok=excluded.tiktok,
                    facebook=excluded.facebook, confidence=excluded.confidence,
                    region=excluded.region, release=excluded.release
                """,
                [
                    (
                        rec["id"], rec["lat"], rec["lon"], rec["name"], rec["kind"], rec["category"],
                        rec["website"], rec["phone"], rec["address"], rec["instagram"], rec["tiktok"],
                        rec["facebook"], rec["confidence"], rec["region"], release,
                    )
                    for rec in records.values()
                ],
            )
            conn.commit()
        finally:
            conn.close()
    else:
        raise ValueError(f"Unsupported format: {fmt}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--release", default=RELEASE, help="Overture Maps release tag")
    parser.add_argument(
        "--region",
        action="append",
        help="Target region(s): tunisia, all, Greater Tunis, Paris, Central London, New York City centre",
    )
    parser.add_argument(
        "--format",
        choices=("json", "jsonl", "sqlite"),
        default="json",
        help="Output format (default: json 8-tuple compatible with lib/vitrine-listing.ts)",
    )
    parser.add_argument(
        "--out",
        "--output",
        dest="out",
        type=Path,
        default=Path(__file__).resolve().parents[1] / "lib/vitrine-place-index.json",
        help="Destination file path",
    )
    parser.add_argument(
        "--require-website",
        action="store_true",
        default=False,
        help="Drop venues that have neither website nor Instagram/TikTok (default: keep all venues)",
    )
    parser.add_argument(
        "--min-confidence",
        type=float,
        default=0.55,
        help="Minimum Overture place confidence score (default: 0.55)",
    )
    args = parser.parse_args()
    regions = resolve_regions(args.region)
    records = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        results = [
            pool.submit(
                build_region,
                name,
                REGIONS[name],
                args.release,
                args.require_website,
                args.min_confidence,
            )
            for name in regions
        ]
        for result in results:
            records.update(result.result())
    write_output(records, regions, args.release, args.out, args.format)


if __name__ == "__main__":
    main()
