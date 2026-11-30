import {
  ExtractedMenuItemSchema,
  OpeningHoursEntrySchema,
  type ExtractedMenuItem,
  type ExtractionDiagnostic,
  type OpeningHoursEntry,
  type SocialLinks,
  type TransportOptions,
} from "./schema/venue-ingestion";
import { parseTunisianPrice } from "./tunisia/normalize";
import { findPublicListing } from "./vitrine-listing";
import type { MapsEvidence } from "./vitrine-maps-data";
import {
  classifyDestinationUrl,
  extractMapsUrlCategoryHints,
  inferVenueKind,
  isAllowedMapsPhotoUrl,
  readPublicPlaceDetailed,
} from "./vitrine-maps-public";
import {
  consistentBusinessName,
  inspectSource,
  mapsPin,
  type SourcePreview,
} from "./vitrine-source";
import {
  callSidecarSwarm,
  hasConfiguredSidecar,
} from "./vitrine-swarm";
import { externalLink, publicWebsiteUrl } from "./vitrine-website-url";

const text = (value: unknown, max: number) =>
  typeof value === "string"
    ? value.replace(/[\x00-\x1f\x7f]/g, " ").trim().slice(0, max)
    : "";
const array = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

function publicDestination(value: unknown): URL | null {
  if (typeof value !== "string" || value.trim().length > 2048) return null;
  const cleaned = value.replace(/[\x00-\x1f\x7f]/g, " ").trim();
  if (!cleaned || cleaned.length > 2048) return null;
  const source = cleaned.replace(/^http:/i, "https:");
  return publicWebsiteUrl(source);
}

function mergeSocialLinks(
  base: SocialLinks,
  incoming?: SocialLinks | null,
): SocialLinks {
  if (!incoming) return base;
  const orderingUrls = [
    ...new Set([
      ...(base.orderingUrls ?? []),
      ...(incoming.orderingUrls ?? []),
    ]),
  ];
  return {
    instagram: base.instagram || incoming.instagram,
    tiktok: base.tiktok || incoming.tiktok,
    facebook: base.facebook || incoming.facebook,
    whatsapp: base.whatsapp || incoming.whatsapp,
    linkinbio: base.linkinbio || incoming.linkinbio,
    website: base.website || incoming.website,
    ...(orderingUrls.length ? { orderingUrls } : {}),
  };
}

function classifyAndAddSocial(
  socials: SocialLinks,
  raw: unknown,
  asOrdering = false,
): void {
  const classified = classifyDestinationUrl(raw);
  if (classified.kind === "none" || !classified.url) return;
  switch (classified.kind) {
    case "instagram":
      socials.instagram ||= classified.url;
      break;
    case "tiktok":
      socials.tiktok ||= classified.url;
      break;
    case "facebook":
      socials.facebook ||= classified.url;
      break;
    case "whatsapp":
      socials.whatsapp ||= classified.url;
      break;
    case "linkinbio":
      socials.linkinbio ||= classified.url;
      break;
    case "website":
      if (asOrdering) {
        const list = socials.orderingUrls ?? [];
        if (!list.includes(classified.url)) {
          socials.orderingUrls = [...list, classified.url];
        }
      } else {
        socials.website ||= classified.url;
      }
      break;
  }
}

function normalizeRawMenuItems(rawItems: unknown): ExtractedMenuItem[] {
  const items: ExtractedMenuItem[] = [];
  const seen = new Set<string>();
  for (const entry of array(rawItems)) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const name = text(rec.name, 200);
    if (!name) continue;
    const category = text(rec.category, 100) || "Menu";
    const details = text(rec.details, 500) || undefined;
    const priceText = text(rec.priceText, 100) || undefined;

    let priceMillimes: number | null = null;
    let currency = text(rec.currency, 6).toUpperCase() || "TND";
    if (typeof rec.priceMillimes === "number" && Number.isFinite(rec.priceMillimes)) {
      priceMillimes = Math.max(0, Math.round(rec.priceMillimes));
    } else if (typeof rec.price === "number" && Number.isFinite(rec.price)) {
      priceMillimes = Math.max(0, Math.round(rec.price));
    } else if (priceText) {
      const parsed = parseTunisianPrice(priceText, {
        defaultCurrency: currency,
        allowBare: true,
      });
      if (parsed) {
        priceMillimes = parsed.priceMillimes;
        currency = parsed.currency;
      }
    }

    const candidate = {
      name,
      category,
      ...(details ? { details } : {}),
      priceMillimes,
      ...(priceText ? { priceText } : {}),
      currency,
      ...(Array.isArray(rec.variants) ? { variants: rec.variants } : {}),
      ...(typeof rec.photoUrl === "string" && rec.photoUrl ? { photoUrl: rec.photoUrl } : {}),
      ...(typeof rec.sourceUrl === "string" && rec.sourceUrl ? { sourceUrl: rec.sourceUrl } : {}),
      ...(typeof rec.confidence === "number" ? { confidence: rec.confidence } : {}),
    };
    const parsedSchema = ExtractedMenuItemSchema.safeParse(candidate);
    if (!parsedSchema.success) continue;
    const key = `${parsedSchema.data.name.toLowerCase()}:${parsedSchema.data.priceMillimes}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(parsedSchema.data);
  }
  return items;
}

async function readSidecarPlace(
  preview: SourcePreview,
  requestSignal: AbortSignal,
  diagnostics: ExtractionDiagnostic[],
  reader?: Pick<Fetcher, "fetch">,
  opts?: TransportOptions,
): Promise<Record<string, unknown> | null> {
  if (!hasConfiguredSidecar(reader, opts)) return null;

  const swarmRes = await callSidecarSwarm<{
    listing?: Record<string, unknown>;
  }>("/lookup", { url: preview.url }, requestSignal, opts, reader, "sidecar");
  diagnostics.push(...swarmRes.diagnostics);
  if (!swarmRes.ok || !swarmRes.data) return null;
  return swarmRes.data.listing && typeof swarmRes.data.listing === "object"
    ? swarmRes.data.listing
    : null;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function parsePlacesApiOpeningHours(raw: unknown): OpeningHoursEntry[] {
  if (!raw || typeof raw !== "object") return [];
  const periods = array((raw as Record<string, unknown>).periods);
  const out: OpeningHoursEntry[] = [];
  for (const period of periods) {
    if (!period || typeof period !== "object") continue;
    const p = period as Record<string, unknown>;
    const openObj = p.open as Record<string, unknown> | undefined;
    const closeObj = p.close as Record<string, unknown> | undefined;
    if (!openObj || typeof openObj.day !== "number") continue;
    const day = openObj.day;
    if (day < 0 || day > 6) continue;
    const openH = typeof openObj.hour === "number" ? openObj.hour : 0;
    const openM = typeof openObj.minute === "number" ? openObj.minute : 0;
    const closeH =
      closeObj && typeof closeObj.hour === "number" ? closeObj.hour : 24;
    const closeM =
      closeObj && typeof closeObj.minute === "number" ? closeObj.minute : 0;
    const candidate = {
      day,
      open: `${pad2(openH)}:${pad2(openM)}`,
      close: closeH === 24 && closeM === 0 ? "24:00" : `${pad2(closeH)}:${pad2(closeM)}`,
    };
    const parsed = OpeningHoursEntrySchema.safeParse(candidate);
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}

const PLACES_FIELD_MASK = [
  "id",
  "displayName",
  "formattedAddress",
  "location",
  "nationalPhoneNumber",
  "internationalPhoneNumber",
  "rating",
  "userRatingCount",
  "websiteUri",
  "regularOpeningHours",
  "types",
  "primaryType",
  "editorialSummary",
  "photos",
  "reviews",
  "googleMapsUri",
].join(",");

async function readGooglePlacesApi(
  preview: SourcePreview,
  requestSignal: AbortSignal,
  diagnostics: ExtractionDiagnostic[],
  opts: TransportOptions,
): Promise<Record<string, unknown> | null> {
  const apiKey = opts.googlePlacesApiKey?.trim();
  if (!apiKey) return null;

  const fetchImpl = opts.fetch ?? globalThis.fetch;
  const timeoutMs = Math.min(opts.timeoutMs ?? 12_000, 20_000);
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(timeoutMs)]);

  let rawPlace: Record<string, unknown> | null = null;
  try {
    if (preview.placeId) {
      const res = await fetchImpl(
        `https://places.googleapis.com/v1/places/${encodeURIComponent(preview.placeId)}`,
        {
          method: "GET",
          signal,
          headers: {
            "X-Goog-Api-Key": apiKey,
            "X-Goog-FieldMask": PLACES_FIELD_MASK,
          },
        },
      );
      if (res.ok) {
        rawPlace = (await res.json()) as Record<string, unknown>;
      } else {
        await res.body?.cancel().catch(() => {});
        diagnostics.push({
          stage: "google_places_api",
          code: res.status === 429 ? "http_429_rate_limited" : `http_${res.status}`,
          message: `Google Places API returned HTTP ${res.status}.`,
          recoverable: res.status === 429 || res.status >= 500,
        });
      }
    }

    if (!rawPlace) {
      const pin = mapsPin(preview);
      const queryText =
        preview.name ||
        new URL(preview.url).searchParams.get("query") ||
        new URL(preview.url).searchParams.get("q") ||
        "";
      if (!queryText) return null;

      const body: Record<string, unknown> = { textQuery: queryText };
      if (pin) {
        body.locationBias = {
          circle: {
            center: { latitude: pin.latitude, longitude: pin.longitude },
            radius: 500,
          },
        };
      }

      const res = await fetchImpl(
        "https://places.googleapis.com/v1/places:searchText",
        {
          method: "POST",
          signal,
          headers: {
            "Content-Type": "application/json",
            "X-Goog-Api-Key": apiKey,
            "X-Goog-FieldMask": PLACES_FIELD_MASK.split(",")
              .map((f) => `places.${f}`)
              .join(","),
          },
          body: JSON.stringify(body),
        },
      );
      if (res.ok) {
        const data = (await res.json()) as { places?: Record<string, unknown>[] };
        rawPlace = data.places?.[0] ?? null;
      } else {
        await res.body?.cancel().catch(() => {});
        diagnostics.push({
          stage: "google_places_api",
          code: res.status === 429 ? "http_429_rate_limited" : `http_${res.status}`,
          message: `Google Places API searchText returned HTTP ${res.status}.`,
          recoverable: res.status === 429 || res.status >= 500,
        });
      }
    }
  } catch (error) {
    const isTimeout =
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError");
    const rawMsg = error instanceof Error ? error.message.trim() : "";
    diagnostics.push({
      stage: "google_places_api",
      code: isTimeout ? "timeout" : "places_api_error",
      message: (rawMsg || "Google Places API request failed.").slice(0, 1000),
      recoverable: true,
    });
    return null;
  }

  if (!rawPlace) return null;

  const displayName = rawPlace.displayName as { text?: string } | undefined;
  const name = text(displayName?.text ?? rawPlace.name, 120);
  if (!name) return null;

  const location = rawPlace.location as
    | { latitude?: number; longitude?: number }
    | undefined;
  const editorial = rawPlace.editorialSummary as { text?: string } | undefined;
  const types = [
    ...(typeof rawPlace.primaryType === "string" ? [rawPlace.primaryType] : []),
    ...array(rawPlace.types).filter((t): t is string => typeof t === "string"),
  ];
  const socialLinks: SocialLinks = {};
  if (rawPlace.websiteUri) {
    classifyAndAddSocial(socialLinks, rawPlace.websiteUri, false);
  }
  const reviews = array(rawPlace.reviews)
    .map((r) => {
      const rec = r as { text?: { text?: string }; originalText?: { text?: string } };
      return text(rec?.originalText?.text ?? rec?.text?.text, 220);
    })
    .filter(Boolean);

  const photoNames = array(rawPlace.photos)
    .map((p) => {
      const rec = p as { name?: unknown };
      const rawName = typeof rec?.name === "string" ? rec.name.trim() : "";
      return /^places\/[A-Za-z0-9_-]+\/photos\/[A-Za-z0-9_-]+$/.test(rawName)
        ? rawName
        : "";
    })
    .filter(Boolean)
    .slice(0, 5);

  const photoUrls: string[] = [];
  if (photoNames.length > 0 && !requestSignal.aborted) {
    const photoSignal = AbortSignal.any([
      requestSignal,
      AbortSignal.timeout(Math.min(timeoutMs, 5_000)),
    ]);
    const settled = await Promise.allSettled(
      photoNames.map(async (photoName) => {
        const res = await fetchImpl(
          `https://places.googleapis.com/v1/${photoName}/media?maxWidthPx=1200&skipHttpRedirect=true`,
          {
            method: "GET",
            signal: photoSignal,
            headers: { "X-Goog-Api-Key": apiKey },
          },
        );
        if (!res.ok) {
          await res.body?.cancel().catch(() => {});
          return "";
        }
        const media = (await res.json().catch(() => null)) as {
          photoUri?: unknown;
        } | null;
        return typeof media?.photoUri === "string" &&
          media.photoUri.startsWith("https://")
          ? media.photoUri
          : "";
      }),
    );
    for (const item of settled) {
      if (item.status === "fulfilled" && item.value) {
        photoUrls.push(item.value);
      }
    }
  }

  return {
    name,
    source: text(rawPlace.googleMapsUri, 2048) || preview.url,
    placeId: text(rawPlace.id, 200) || preview.placeId,
    address: text(rawPlace.formattedAddress, 300),
    phone:
      text(rawPlace.internationalPhoneNumber, 36) ||
      text(rawPlace.nationalPhoneNumber, 36),
    rating: typeof rawPlace.rating === "number" ? rawPlace.rating : null,
    reviewCount:
      typeof rawPlace.userRatingCount === "number"
        ? rawPlace.userRatingCount
        : null,
    latitude:
      typeof location?.latitude === "number" ? location.latitude : undefined,
    longitude:
      typeof location?.longitude === "number" ? location.longitude : undefined,
    categories: types,
    kind: inferVenueKind(types, name),
    description: text(editorial?.text, 2000) || undefined,
    hours: parsePlacesApiOpeningHours(rawPlace.regularOpeningHours),
    website: socialLinks.website,
    socialLinks,
    reviews,
    photoUrls,
    galleryUrls: photoUrls.filter(isAllowedMapsPhotoUrl),
    orderUrls: [],
  };
}

const OSM_USER_AGENT = "VitrineLocalStudio/1.0 (+https://vitrine.tn)";
const OSM_DAY_MAP: Record<string, number> = {
  su: 0,
  mo: 1,
  tu: 2,
  we: 3,
  th: 4,
  fr: 5,
  sa: 6,
};

function distanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const dx = (lon2 - lon1) * Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180);
  return 111_200 * Math.hypot(lat2 - lat1, dx);
}

function parseOsmOpeningHours(raw: unknown): OpeningHoursEntry[] {
  if (typeof raw !== "string") return [];
  const cleaned = raw.trim();
  if (!cleaned || cleaned.length > 240) return [];
  if (/^24\/7$/i.test(cleaned)) {
    return [0, 1, 2, 3, 4, 5, 6].map((day) => ({
      day,
      open: "00:00",
      close: "24:00",
    }));
  }
  const out: OpeningHoursEntry[] = [];
  const seen = new Set<string>();
  const rules = cleaned.split(";").map((part) => part.trim()).filter(Boolean);
  for (const rule of rules) {
    const match = rule.match(
      /^([A-Za-z,-]+)\s+(off|closed|(\d{1,2}:\d{2})\s*[-–]\s*(\d{1,2}:\d{2}))$/i,
    );
    if (!match) continue;
    const dayExpr = match[1];
    const isOff = /^(?:off|closed)$/i.test(match[2]);
    const open = match[3] ? match[3].padStart(5, "0") : "";
    const close = match[4] ? match[4].padStart(5, "0") : "";

    const days: number[] = [];
    for (const seg of dayExpr.split(",")) {
      const range = seg.trim().toLowerCase().split("-");
      if (range.length === 1 && range[0] in OSM_DAY_MAP) {
        days.push(OSM_DAY_MAP[range[0]]);
      } else if (
        range.length === 2 &&
        range[0] in OSM_DAY_MAP &&
        range[1] in OSM_DAY_MAP
      ) {
        let cur = OSM_DAY_MAP[range[0]];
        const end = OSM_DAY_MAP[range[1]];
        for (let step = 0; step < 7; step++) {
          days.push(cur);
          if (cur === end) break;
          cur = (cur + 1) % 7;
        }
      }
    }

    for (const day of days) {
      const candidate = isOff
        ? { day, open: "", close: "", closed: true }
        : { day, open, close };
      const parsed = OpeningHoursEntrySchema.safeParse(candidate);
      if (!parsed.success) continue;
      const key = `${parsed.data.day}:${parsed.data.open}:${parsed.data.close}:${Boolean(parsed.data.closed)}`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push(parsed.data);
      }
    }
  }
  return out;
}

function formatOsmAddress(
  addr: Record<string, unknown> | undefined,
  includeHouseNumber: boolean,
): string {
  if (!addr || typeof addr !== "object") return "";
  const road = text(addr.road ?? addr.pedestrian ?? addr.street, 120);
  const houseNumber = includeHouseNumber ? text(addr.house_number, 24) : "";
  const streetPart = [houseNumber, road].filter(Boolean).join(" ").trim();
  const locality = text(
    addr.residential ??
      addr.town ??
      addr.village ??
      addr.suburb ??
      addr.neighbourhood ??
      addr.municipality,
    80,
  );
  const city = text(addr.city ?? addr.county, 80);
  const postcode = text(addr.postcode, 24);
  const country = text(addr.country, 60);

  const parts: string[] = [];
  const pushUnique = (val: string) => {
    if (!val) return;
    const norm = val.toLowerCase();
    if (!parts.some((existing) => existing.toLowerCase() === norm)) {
      parts.push(val);
    }
  };
  pushUnique(streetPart);
  pushUnique(locality);
  pushUnique(city);
  pushUnique(postcode);
  pushUnique(country);
  return parts.join(", ").slice(0, 200);
}

function normalizeOsmSocialValue(
  key: string,
  raw: unknown,
): string | undefined {
  const val = text(raw, 500);
  if (!val) return undefined;
  if (/^https?:\/\//i.test(val)) return val;
  if (/^[a-z0-9][a-z0-9.-]+\.[a-z]{2,}(?:\/|$)/i.test(val)) {
    return `https://${val}`;
  }
  const lowerKey = key.toLowerCase();
  if (lowerKey.includes("instagram")) {
    const handle = val.replace(/^@/, "").replace(/^\/+|\/+$/g, "");
    if (/^[a-z0-9_.]{1,40}$/i.test(handle)) {
      return `https://www.instagram.com/${handle}/`;
    }
  } else if (lowerKey.includes("tiktok")) {
    const handle = val.replace(/^@/, "").replace(/^\/+|\/+$/g, "");
    if (/^[a-z0-9_.]{1,40}$/i.test(handle)) {
      return `https://www.tiktok.com/@${handle}`;
    }
  } else if (lowerKey.includes("facebook")) {
    const slug = val.replace(/^\/+|\/+$/g, "");
    if (/^[a-z0-9._-]{2,80}$/i.test(slug)) {
      return `https://www.facebook.com/${slug}`;
    }
  } else if (lowerKey.includes("whatsapp")) {
    const digits = val.replace(/[^\d]/g, "");
    if (digits.length >= 8 && digits.length <= 15) {
      return `https://wa.me/${digits}`;
    }
  }
  return undefined;
}

function readOvertureFallback(
  preview: SourcePreview,
  pin: { latitude: number; longitude: number } | null,
  expected: ExpectedPreviewIdentity,
): Record<string, unknown> | null {
  const matched = findPublicListing(preview);
  if (!matched) return null;

  const socialLinks: SocialLinks = {};
  classifyAndAddSocial(socialLinks, matched.website, false);
  classifyAndAddSocial(socialLinks, matched.instagram, false);
  classifyAndAddSocial(socialLinks, matched.tiktok, false);

  const urlHints = extractMapsUrlCategoryHints(preview.url);
  const name =
    preview.name &&
    preview.name.toLowerCase() === matched.name.toLowerCase()
      ? preview.name
      : matched.name || preview.name;

  return {
    name,
    source: preview.url,
    address: matched.address || preview.address || "",
    phone: matched.phone || "",
    website: socialLinks.website,
    rating: null,
    reviewCount: null,
    latitude: pin?.latitude,
    longitude: pin?.longitude,
    featureId: expected.feature || undefined,
    cid: expected.cid || undefined,
    placeId: expected.placeId || undefined,
    categories: urlHints,
    kind: inferVenueKind(urlHints, name),
    socialLinks,
    photoUrls: [],
    galleryUrls: [],
    orderUrls: [],
    reviews: [],
  };
}

interface NominatimItem {
  name?: string;
  display_name?: string;
  lat?: string;
  lon?: string;
  category?: string;
  type?: string;
  address?: Record<string, unknown>;
  extratags?: Record<string, unknown>;
}

interface PhotonResponse {
  features?: Array<{
    geometry?: { coordinates?: [number, number] };
    properties?: Record<string, unknown>;
  }>;
}

async function readOpenStreetMapFallback(
  preview: SourcePreview,
  pin: { latitude: number; longitude: number } | null,
  expected: ExpectedPreviewIdentity,
  requestSignal: AbortSignal,
  diagnostics: ExtractionDiagnostic[],
  attemptedStrategies: string[],
  sawRateLimit: boolean,
  opts?: TransportOptions,
): Promise<Record<string, unknown> | null> {
  if (!preview.name || requestSignal.aborted) return null;

  const fetchImpl = opts?.fetch ?? globalThis.fetch;
  const timeoutMs = Math.min(opts?.timeoutMs ?? 8_000, 8_000);
  const makeSignal = () =>
    AbortSignal.any([requestSignal, AbortSignal.timeout(timeoutMs)]);
  const urlHints = extractMapsUrlCategoryHints(preview.url);

  // 1. Bounded Nominatim POI search (returns address, phone, website/socials, cuisine, opening_hours)
  attemptedStrategies.push("osm_nominatim_lookup");
  let nominatimHealthy = false;
  let nominatimBusy = false;

  try {
    const searchUrl = new URL("https://nominatim.openstreetmap.org/search");
    searchUrl.searchParams.set("format", "jsonv2");
    searchUrl.searchParams.set("q", preview.name);
    searchUrl.searchParams.set("addressdetails", "1");
    searchUrl.searchParams.set("extratags", "1");
    searchUrl.searchParams.set("limit", "5");
    if (pin) {
      const dLon = 0.015;
      const dLat = 0.015;
      searchUrl.searchParams.set(
        "viewbox",
        `${(pin.longitude - dLon).toFixed(5)},${(pin.latitude + dLat).toFixed(5)},${(pin.longitude + dLon).toFixed(5)},${(pin.latitude - dLat).toFixed(5)}`,
      );
      searchUrl.searchParams.set("bounded", "1");
    }

    const res = await fetchImpl(searchUrl.href, {
      method: "GET",
      signal: makeSignal(),
      headers: {
        "User-Agent": OSM_USER_AGENT,
        Accept: "application/json",
        "Accept-Language": "fr,en,ar",
      },
    });

    if (res.ok) {
      let items: unknown = null;
      try {
        items = await res.json();
      } catch {
        items = null;
      }
      if (Array.isArray(items)) {
        nominatimHealthy = true;
        const candidates = (items as NominatimItem[])
          .map((item) => {
            const lat = Number(item.lat);
            const lon = Number(item.lon);
            if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
            const addrName = text(
              item.address?.amenity ??
                item.address?.shop ??
                item.address?.tourism,
              120,
            );
            const candName = text(item.name, 120) || addrName;
            if (!candName || !consistentBusinessName(preview.name, candName)) {
              return null;
            }
            const dist = pin
              ? distanceMeters(pin.latitude, pin.longitude, lat, lon)
              : 0;
            if (pin && dist > 450) return null;
            return { item, candName, lat, lon, dist };
          })
          .filter(
            (entry): entry is NonNullable<typeof entry> => entry !== null,
          )
          .sort((a, b) => a.dist - b.dist);

        const best = candidates[0];
        if (best) {
          const extra = best.item.extratags ?? {};
          const socialLinks: SocialLinks = {};
          const socialKeys = [
            "website",
            "contact:website",
            "url",
            "facebook",
            "contact:facebook",
            "instagram",
            "contact:instagram",
            "tiktok",
            "contact:tiktok",
            "whatsapp",
            "contact:whatsapp",
          ];
          for (const key of socialKeys) {
            const normalized = normalizeOsmSocialValue(key, extra[key]);
            if (normalized) {
              classifyAndAddSocial(socialLinks, normalized, false);
            }
          }

          const phone =
            text(extra.phone, 36) ||
            text(extra["contact:phone"], 36) ||
            text(extra["contact:mobile"], 36);
          const cuisineTokens =
            typeof extra.cuisine === "string"
              ? extra.cuisine
                  .split(/[;,]/)
                  .map((c) => c.replace(/_/g, " ").trim())
                  .filter(Boolean)
              : [];
          const categories = [
            ...new Set(
              [
                text(best.item.type, 60).replace(/_/g, " "),
                ...cuisineTokens,
                ...urlHints,
              ].filter(Boolean),
            ),
          ];
          const displayName =
            preview.name.toLowerCase() === best.candName.toLowerCase()
              ? preview.name
              : best.candName;
          const formattedAddr =
            formatOsmAddress(best.item.address, true) ||
            text(best.item.display_name, 200);
          const hours = parseOsmOpeningHours(extra.opening_hours);

          diagnostics.push({
            stage: "osm_fallback",
            code: sawRateLimit
              ? "maps_rate_limited_osm_fallback"
              : "maps_osm_fallback",
            message: sawRateLimit
              ? "Google Maps returned HTTP 429; imported business details from OpenStreetMap."
              : "Google Maps details were unavailable; imported business details from OpenStreetMap.",
            hint: "Google Maps rate-limited this server, so business details were imported from OpenStreetMap. Add your website, Instagram, or a menu photo to import your menu.",
            recoverable: true,
          });

          return {
            name: displayName,
            source: preview.url,
            address: formattedAddr,
            phone,
            website: socialLinks.website,
            rating: null,
            reviewCount: null,
            latitude: pin?.latitude ?? best.lat,
            longitude: pin?.longitude ?? best.lon,
            featureId: expected.feature || undefined,
            cid: expected.cid || undefined,
            placeId: expected.placeId || undefined,
            categories,
            kind: inferVenueKind(categories, displayName),
            hours: hours.length ? hours : undefined,
            socialLinks,
            photoUrls: [],
            galleryUrls: [],
            orderUrls: [],
            reviews: [],
          };
        }
      }
    } else {
      await res.body?.cancel().catch(() => {});
      if (res.status === 429 || res.status >= 500) {
        nominatimBusy = true;
      }
    }
  } catch {
    if (!requestSignal.aborted) {
      nominatimBusy = true;
    }
  }

  // 2. If Nominatim text search returned 200 [] and we have a pin, query Overpass for nearby hospitality POIs
  if (nominatimHealthy && pin && !requestSignal.aborted) {
    attemptedStrategies.push("osm_overpass_lookup");
    try {
      const ovQuery = `[out:json][timeout:5];(node(around:120,${pin.latitude.toFixed(6)},${pin.longitude.toFixed(6)})["name"]["amenity"~"^(restaurant|cafe|fast_food|bar|pub|ice_cream|food_court)$"];way(around:120,${pin.latitude.toFixed(6)},${pin.longitude.toFixed(6)})["name"]["amenity"~"^(restaurant|cafe|fast_food|bar|pub|ice_cream|food_court)$"];node(around:120,${pin.latitude.toFixed(6)},${pin.longitude.toFixed(6)})["name"]["shop"~"^(bakery|pastry|coffee|tea|confectionery)$"];);out tags center 10;`;
      const ovSignal = AbortSignal.any([
        requestSignal,
        AbortSignal.timeout(Math.min(timeoutMs, 5_000)),
      ]);
      const ovRes = await fetchImpl("https://overpass-api.de/api/interpreter", {
        method: "POST",
        signal: ovSignal,
        headers: {
          "User-Agent": OSM_USER_AGENT,
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
        },
        body: `data=${encodeURIComponent(ovQuery)}`,
      });
      if (ovRes.ok) {
        const ovData = (await ovRes.json().catch(() => null)) as {
          elements?: Array<{
            lat?: number;
            lon?: number;
            center?: { lat?: number; lon?: number };
            tags?: Record<string, string>;
          }>;
        } | null;
        const elements = Array.isArray(ovData?.elements) ? ovData.elements : [];
        const bestOv = elements
          .map((el) => {
            const tags = el.tags;
            const candName = text(tags?.name ?? tags?.["name:fr"] ?? tags?.["name:en"], 120);
            if (!tags || !candName || !consistentBusinessName(preview.name, candName)) {
              return null;
            }
            const lat = typeof el.lat === "number" ? el.lat : el.center?.lat;
            const lon = typeof el.lon === "number" ? el.lon : el.center?.lon;
            const dist =
              typeof lat === "number" && typeof lon === "number"
                ? distanceMeters(pin.latitude, pin.longitude, lat, lon)
                : 0;
            return { tags, candName, lat, lon, dist };
          })
          .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
          .sort((a, b) => a.dist - b.dist)[0];

        if (bestOv) {
          const tags = bestOv.tags;
          const socialLinks: SocialLinks = {};
          for (const key of [
            "website",
            "contact:website",
            "url",
            "facebook",
            "contact:facebook",
            "instagram",
            "contact:instagram",
            "tiktok",
            "contact:tiktok",
            "whatsapp",
            "contact:whatsapp",
          ]) {
            const normalized = normalizeOsmSocialValue(key, tags[key]);
            if (normalized) {
              classifyAndAddSocial(socialLinks, normalized, false);
            }
          }
          const phone =
            text(tags.phone, 36) ||
            text(tags["contact:phone"], 36) ||
            text(tags["contact:mobile"], 36);
          const addrParts = [
            [text(tags["addr:housenumber"], 24), text(tags["addr:street"], 120)]
              .filter(Boolean)
              .join(" "),
            text(tags["addr:suburb"] ?? tags["addr:neighbourhood"], 80),
            text(tags["addr:city"], 80),
            text(tags["addr:postcode"], 24),
          ].filter(Boolean);
          const cuisineTokens =
            typeof tags.cuisine === "string"
              ? tags.cuisine
                  .split(/[;,]/)
                  .map((c) => c.replace(/_/g, " ").trim())
                  .filter(Boolean)
              : [];
          const categories = [
            ...new Set(
              [
                text(tags.amenity ?? tags.shop, 60).replace(/_/g, " "),
                ...cuisineTokens,
                ...urlHints,
              ].filter(Boolean),
            ),
          ];
          const displayName =
            preview.name.toLowerCase() === bestOv.candName.toLowerCase()
              ? preview.name
              : bestOv.candName;
          const hours = parseOsmOpeningHours(tags.opening_hours);

          diagnostics.push({
            stage: "osm_fallback",
            code: sawRateLimit
              ? "maps_rate_limited_osm_fallback"
              : "maps_osm_fallback",
            message:
              "Google Maps was unavailable; imported business details from OpenStreetMap Overpass.",
            hint: "Google Maps rate-limited this server, so business details were imported from OpenStreetMap. Add your website, Instagram, or a menu photo to import your menu.",
            recoverable: true,
          });

          return {
            name: displayName,
            source: preview.url,
            address: addrParts.join(", ").slice(0, 200),
            phone,
            website: socialLinks.website,
            rating: null,
            reviewCount: null,
            latitude: pin.latitude,
            longitude: pin.longitude,
            featureId: expected.feature || undefined,
            cid: expected.cid || undefined,
            placeId: expected.placeId || undefined,
            categories,
            kind: inferVenueKind(categories, displayName),
            hours: hours.length ? hours : undefined,
            socialLinks,
            photoUrls: [],
            galleryUrls: [],
            orderUrls: [],
            reviews: [],
          };
        }
      } else {
        await ovRes.body?.cancel().catch(() => {});
      }
    } catch {
      // Non-fatal Overpass error; continue to reverse geocode
    }
  }

  // 3. If Nominatim was healthy (200 []) and we have a pin + business name, reverse-geocode the street address
  if (nominatimHealthy && pin && !requestSignal.aborted) {
    attemptedStrategies.push("osm_nominatim_reverse");
    try {
      const revUrl = new URL("https://nominatim.openstreetmap.org/reverse");
      revUrl.searchParams.set("format", "jsonv2");
      revUrl.searchParams.set("lat", String(pin.latitude));
      revUrl.searchParams.set("lon", String(pin.longitude));
      revUrl.searchParams.set("zoom", "18");
      revUrl.searchParams.set("addressdetails", "1");

      const res = await fetchImpl(revUrl.href, {
        method: "GET",
        signal: makeSignal(),
        headers: {
          "User-Agent": OSM_USER_AGENT,
          Accept: "application/json",
          "Accept-Language": "fr,en,ar",
        },
      });
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as {
          address?: Record<string, unknown>;
        } | null;
        const formattedAddr = formatOsmAddress(data?.address, false);
        if (formattedAddr) {
          diagnostics.push({
            stage: "osm_fallback",
            code: "maps_rate_limited_partial_fallback",
            message:
              "Google Maps was unavailable; extracted business name from the link and street location from OpenStreetMap.",
            hint: "Google Maps rate-limited this server, so basic name and location were read from the link. Add your phone, website, or menu photo below.",
            recoverable: true,
          });
          return {
            name: preview.name,
            source: preview.url,
            address: formattedAddr,
            phone: "",
            rating: null,
            reviewCount: null,
            latitude: pin.latitude,
            longitude: pin.longitude,
            featureId: expected.feature || undefined,
            cid: expected.cid || undefined,
            placeId: expected.placeId || undefined,
            categories: urlHints,
            kind: inferVenueKind(urlHints, preview.name),
            socialLinks: {},
            photoUrls: [],
            galleryUrls: [],
            orderUrls: [],
            reviews: [],
          };
        }
      } else {
        await res.body?.cancel().catch(() => {});
      }
    } catch {
      // Non-fatal fallback error
    }
  }

  // 3. Secondary open geocoder (Photon) if Nominatim itself was busy (429/5xx) and pin exists
  if (nominatimBusy && pin && !requestSignal.aborted) {
    attemptedStrategies.push("photon_geocoder_lookup");
    try {
      const photonUrl = new URL("https://photon.komoot.io/api/");
      photonUrl.searchParams.set("q", preview.name);
      photonUrl.searchParams.set("lat", String(pin.latitude));
      photonUrl.searchParams.set("lon", String(pin.longitude));
      photonUrl.searchParams.set("limit", "5");

      const res = await fetchImpl(photonUrl.href, {
        method: "GET",
        signal: makeSignal(),
        headers: {
          "User-Agent": OSM_USER_AGENT,
          Accept: "application/json",
        },
      });
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as PhotonResponse | null;
        const features = Array.isArray(data?.features) ? data.features : [];
        const match = features
          .map((feature) => {
            const coords = feature.geometry?.coordinates;
            const props = feature.properties;
            if (!Array.isArray(coords) || coords.length < 2 || !props) {
              return null;
            }
            const [lon, lat] = coords;
            if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
            const candName = text(props.name, 120);
            if (!candName || !consistentBusinessName(preview.name, candName)) {
              return null;
            }
            const dist = distanceMeters(pin.latitude, pin.longitude, lat, lon);
            if (dist > 450) return null;
            return { props, candName, lat, lon, dist };
          })
          .filter(
            (entry): entry is NonNullable<typeof entry> => entry !== null,
          )
          .sort((a, b) => a.dist - b.dist)[0];

        if (match) {
          const props = match.props;
          const streetPart = [
            text(props.housenumber, 24),
            text(props.street, 120),
          ]
            .filter(Boolean)
            .join(" ");
          const addrParts = [
            streetPart,
            text(props.locality ?? props.district, 80),
            text(props.city, 80),
            text(props.postcode, 24),
            text(props.country, 60),
          ].filter(Boolean);
          const categories = [
            ...new Set(
              [
                text(props.osm_value, 60).replace(/_/g, " "),
                ...urlHints,
              ].filter(Boolean),
            ),
          ];
          const displayName =
            preview.name.toLowerCase() === match.candName.toLowerCase()
              ? preview.name
              : match.candName;

          diagnostics.push({
            stage: "osm_fallback",
            code: sawRateLimit
              ? "maps_rate_limited_osm_fallback"
              : "maps_osm_fallback",
            message:
              "Google Maps was unavailable; imported business details from OpenStreetMap (Photon).",
            hint: "Google Maps rate-limited this server, so business details were imported from OpenStreetMap. Add your website, Instagram, or a menu photo to import your menu.",
            recoverable: true,
          });

          return {
            name: displayName,
            source: preview.url,
            address: addrParts.join(", ").slice(0, 200),
            phone: "",
            rating: null,
            reviewCount: null,
            latitude: pin.latitude,
            longitude: pin.longitude,
            featureId: expected.feature || undefined,
            cid: expected.cid || undefined,
            placeId: expected.placeId || undefined,
            categories,
            kind: inferVenueKind(categories, displayName),
            socialLinks: {},
            photoUrls: [],
            galleryUrls: [],
            orderUrls: [],
            reviews: [],
          };
        }
      } else {
        await res.body?.cancel().catch(() => {});
      }
    } catch {
      // Non-fatal fallback error
    }
  }

  return null;
}

function extractListingCid(listing: Record<string, unknown>): string {
  const cid = text(listing.cid, 64);
  if (cid) return cid;
  const feat = text(listing.featureId, 128);
  if (/^0x[\da-f]+:0x[\da-f]+$/i.test(feat)) {
    try {
      return BigInt(feat.split(":")[1]).toString();
    } catch {
      return "";
    }
  }
  return "";
}

interface ExpectedPreviewIdentity {
  feature?: string | null;
  cid?: string;
  placeId?: string;
}

function featureIdsCompatible(a: string, b: string): boolean {
  const aNorm = a.trim().toLowerCase();
  const bNorm = b.trim().toLowerCase();
  if (!aNorm || !bNorm) return true;
  if (aNorm === bNorm) return true;
  const [aLeft, aRight] = aNorm.split(":");
  const [bLeft, bRight] = bNorm.split(":");
  return Boolean(
    aRight && bRight && aRight === bRight && (aLeft === "0x0" || bLeft === "0x0"),
  );
}

function hasConflictingPreviewId(
  expected: ExpectedPreviewIdentity,
  listing: Record<string, unknown> | null | undefined,
): boolean {
  if (!listing) return false;
  const listingFeature = text(listing.featureId, 128);
  const listingCid = extractListingCid(listing);
  const listingPlaceId = text(listing.placeId, 200);

  if (
    expected.feature &&
    listingFeature &&
    !featureIdsCompatible(expected.feature, listingFeature)
  ) {
    return true;
  }
  if (expected.cid && listingCid && expected.cid !== listingCid) {
    return true;
  }
  if (expected.placeId && listingPlaceId && expected.placeId !== listingPlaceId) {
    return true;
  }
  return false;
}

function isCompatibleListing(
  primary: Record<string, unknown>,
  secondary: Record<string, unknown>,
): boolean {
  const pFeat = text(primary.featureId, 128).toLowerCase();
  const sFeat = text(secondary.featureId, 128).toLowerCase();
  const pCid = extractListingCid(primary);
  const sCid = extractListingCid(secondary);
  const pPlace = text(primary.placeId, 200);
  const sPlace = text(secondary.placeId, 200);

  if (pFeat && sFeat && !featureIdsCompatible(pFeat, sFeat)) {
    return false;
  }
  if (pCid && sCid && pCid !== sCid) return false;
  if (pPlace && sPlace && pPlace !== sPlace) return false;

  const exactIdMatch = Boolean(
    (pFeat && sFeat && featureIdsCompatible(pFeat, sFeat)) ||
      (pCid && sCid && pCid === sCid) ||
      (pPlace && sPlace && pPlace === sPlace),
  );
  if (exactIdMatch) return true;

  const pName = text(primary.name, 120);
  const sName = text(secondary.name, 120);
  if (pName && sName && !consistentBusinessName(pName, sName)) {
    return false;
  }
  return true;
}

function mergeListings(
  primary: Record<string, unknown>,
  secondary: Record<string, unknown>,
): Record<string, unknown> {
  const mergedSocials = mergeSocialLinks(
    (primary.socialLinks as SocialLinks | undefined) ?? {},
    secondary.socialLinks as SocialLinks | undefined,
  );
  const photoUrls = [
    ...new Set([...array(primary.photoUrls), ...array(secondary.photoUrls)]),
  ];
  const galleryUrls = [
    ...new Set([...array(primary.galleryUrls), ...array(secondary.galleryUrls)]),
  ];
  const orderUrls = [
    ...new Set([...array(primary.orderUrls), ...array(secondary.orderUrls)]),
  ];
  const reviews = [
    ...new Set([...array(primary.reviews), ...array(secondary.reviews)]),
  ];
  const menuItems = [
    ...array(primary.menuItems),
    ...array(secondary.menuItems),
  ];

  return {
    ...secondary,
    ...primary,
    name: primary.name || secondary.name,
    address: primary.address || secondary.address,
    phone: primary.phone || secondary.phone,
    website: primary.website || secondary.website,
    menuUrl: primary.menuUrl || secondary.menuUrl,
    rating: primary.rating ?? secondary.rating ?? null,
    reviewCount: primary.reviewCount ?? secondary.reviewCount ?? null,
    placeId: primary.placeId || secondary.placeId,
    cid: primary.cid || secondary.cid,
    featureId: primary.featureId || secondary.featureId,
    latitude: primary.latitude ?? secondary.latitude,
    longitude: primary.longitude ?? secondary.longitude,
    description: primary.description || secondary.description,
    categories: array(primary.categories).length
      ? primary.categories
      : secondary.categories,
    hours: array(primary.hours).length ? primary.hours : secondary.hours,
    ownerPosts: array(primary.ownerPosts).length
      ? primary.ownerPosts
      : secondary.ownerPosts,
    socialLinks: mergedSocials,
    photoUrls,
    galleryUrls,
    orderUrls,
    reviews,
    menuItems,
  };
}

export interface ReadMapsSourceResult {
  maps: MapsEvidence;
  menu: URL | null;
  orders: URL[];
  website: URL | null;
  socialLinks?: SocialLinks;
  menuItems?: ExtractedMenuItem[];
  diagnostics?: ExtractionDiagnostic[];
  attemptedStrategies?: string[];
}

export async function readMapsSourceDetailed(
  reader: Pick<Fetcher, "fetch"> | undefined,
  preview: SourcePreview,
  requestSignal: AbortSignal,
  opts?: TransportOptions,
): Promise<{
  result: ReadMapsSourceResult | null;
  diagnostics: ExtractionDiagnostic[];
  attemptedStrategies: string[];
}> {
  const attemptedStrategies: string[] = [];
  const diagnostics: ExtractionDiagnostic[] = [];

  let sidecarListing: Record<string, unknown> | null = null;
  let publicListing: Record<string, unknown> | null = null;
  let placesListing: Record<string, unknown> | null = null;

  // 1. Optional Sidecar / Multi-Node Fetcher Swarm tier
  if (hasConfiguredSidecar(reader, opts)) {
    attemptedStrategies.push("sidecar_lookup");
    sidecarListing = await readSidecarPlace(
      preview,
      requestSignal,
      diagnostics,
      reader,
      opts,
    );
  }

  // 2. If Google Places API key is set and we have a placeId or business name, try official Places API immediately (zero 429s)
  let triedPlacesApi = false;
  if (
    opts?.googlePlacesApiKey &&
    (preview.placeId || preview.name) &&
    !requestSignal.aborted
  ) {
    triedPlacesApi = true;
    attemptedStrategies.push("google_places_api");
    placesListing = await readGooglePlacesApi(
      preview,
      requestSignal,
      diagnostics,
      opts,
    );
  }

  let source: URL | null = null;
  try {
    source = new URL(preview.url);
  } catch {
    source = null;
  }

  const feature =
    preview.featureId ||
    source?.pathname.match(/!1s(0x[\da-f]+:0x[\da-f]+)/i)?.[1] ||
    source?.searchParams.get("ftid") ||
    null;
  const expectedCid =
    preview.cid ||
    source?.searchParams.get("cid") ||
    source?.searchParams.get("ludocid") ||
    (feature && /^0x[\da-f]+:0x[\da-f]+$/i.test(feature)
      ? (() => {
          try {
            return BigInt(feature.split(":")[1]).toString();
          } catch {
            return "";
          }
        })()
      : "");
  const expectedPlaceId =
    preview.placeId || source?.searchParams.get("query_place_id") || "";
  const expected: ExpectedPreviewIdentity = {
    feature,
    cid: expectedCid,
    placeId: expectedPlaceId,
  };

  const hasExactPreviewIdMatch = (
    candidate: Record<string, unknown>,
  ): boolean => {
    const candidateFeature = text(candidate.featureId, 128);
    const candidateCid = extractListingCid(candidate);
    const candidatePlaceId = text(candidate.placeId, 200);
    return Boolean(
      (feature &&
        candidateFeature &&
        featureIdsCompatible(feature, candidateFeature)) ||
        (expectedCid && candidateCid && expectedCid === candidateCid) ||
        (expectedPlaceId &&
          candidatePlaceId &&
          expectedPlaceId === candidatePlaceId),
    );
  };

  const matchesPreviewIdentity = (
    candidate: Record<string, unknown> | null,
  ): boolean => {
    if (!candidate) return false;
    const candidateName = text(candidate.name, 120);
    if (!candidateName) return false;
    if (hasConflictingPreviewId(expected, candidate)) return false;
    if (
      preview.name &&
      !consistentBusinessName(preview.name, candidateName) &&
      !hasExactPreviewIdMatch(candidate)
    ) {
      return false;
    }
    return true;
  };

  // 3. Public Maps multi-strategy tier (run when sidecar/places didn't match OR when sidecar lacks structured metadata)
  const existingMatches =
    matchesPreviewIdentity(placesListing) ||
    matchesPreviewIdentity(sidecarListing);

  const sidecarNeedsMetadata =
    Boolean(sidecarListing) &&
    matchesPreviewIdentity(sidecarListing) &&
    !placesListing &&
    !array(sidecarListing?.hours).length &&
    !array(sidecarListing?.reviews).length;

  if (
    !preview.short &&
    (!existingMatches || sidecarNeedsMetadata) &&
    !requestSignal.aborted
  ) {
    const publicRes = await readPublicPlaceDetailed(
      preview.url,
      requestSignal,
      opts,
    );
    attemptedStrategies.push(...publicRes.attemptedStrategies);
    diagnostics.push(...publicRes.diagnostics);
    if (publicRes.place) {
      publicListing = publicRes.place as unknown as Record<string, unknown>;
    }
  }

  // 4. Optional Google Places API searchText fallback when key is configured and previous tiers failed
  if (
    opts?.googlePlacesApiKey &&
    !triedPlacesApi &&
    !placesListing &&
    !publicListing &&
    !existingMatches &&
    !requestSignal.aborted
  ) {
    attemptedStrategies.push("google_places_api");
    placesListing = await readGooglePlacesApi(
      preview,
      requestSignal,
      diagnostics,
      opts,
    );
  }

  // 5 & 6. Non-Google open-data fallbacks (Overture Maps index & OpenStreetMap Nominatim/Photon)
  // when Google Maps failed or returned HTTP 429 (common on shared cloud/Worker egress IPs).
  const hasHardMapsBlock = diagnostics.some((d) =>
    [
      "http_404_not_found",
      "non_google_redirect",
      "consent_loop",
      "invalid_url",
    ].includes(d.code),
  );
  if (
    !placesListing &&
    !publicListing &&
    !existingMatches &&
    !hasHardMapsBlock &&
    !requestSignal.aborted
  ) {
    const pin = mapsPin(preview);
    const sawRateLimit = diagnostics.some(
      (d) => d.code === "http_429_rate_limited",
    );

    // Tier 5: Bundled regional Overture Maps index (instant, zero network calls)
    if (preview.name || pin || preview.address) {
      const overture = readOvertureFallback(preview, pin, expected);
      if (overture) {
        attemptedStrategies.push("overture_place_index");
        if (sawRateLimit) {
          diagnostics.push({
            stage: "overture_fallback",
            code: "maps_rate_limited_overture_fallback",
            message:
              "Google Maps returned HTTP 429; matched business details from the Overture Maps directory.",
            hint: "Google Maps rate-limited this server, so business details were matched from the Overture Maps directory.",
            recoverable: true,
          });
        }
        publicListing = overture;
      }
    }

    // Tier 6: OpenStreetMap Nominatim POI search / reverse geocode (and Photon fallback)
    if (!publicListing && preview.name && !requestSignal.aborted) {
      const osmListing = await readOpenStreetMapFallback(
        preview,
        pin,
        expected,
        requestSignal,
        diagnostics,
        attemptedStrategies,
        sawRateLimit,
        opts,
      );
      if (osmListing) {
        publicListing = osmListing;
      }
    }
  }

  // Combine listings ONLY when identity-compatible (never contaminate with mismatched sidecar!)
  let listing: Record<string, unknown> | null = null;
  if (placesListing && sidecarListing) {
    if (
      !hasConflictingPreviewId(expected, placesListing) &&
      !hasConflictingPreviewId(expected, sidecarListing) &&
      isCompatibleListing(placesListing, sidecarListing)
    ) {
      listing = mergeListings(placesListing, sidecarListing);
    } else {
      listing = matchesPreviewIdentity(placesListing)
        ? placesListing
        : matchesPreviewIdentity(sidecarListing)
          ? sidecarListing
          : placesListing;
    }
  } else if (publicListing && sidecarListing) {
    if (
      !hasConflictingPreviewId(expected, publicListing) &&
      !hasConflictingPreviewId(expected, sidecarListing) &&
      isCompatibleListing(publicListing, sidecarListing)
    ) {
      listing = mergeListings(publicListing, sidecarListing);
    } else {
      // Prefer whichever listing actually matches preview identity without conflicting IDs
      const publicMatchesPreview = matchesPreviewIdentity(publicListing);
      const sidecarMatchesPreview = matchesPreviewIdentity(sidecarListing);
      listing = publicMatchesPreview
        ? publicListing
        : sidecarMatchesPreview
          ? sidecarListing
          : publicListing;
    }
  } else {
    listing = placesListing ?? publicListing ?? sidecarListing;
  }

  if (!listing || !source) {
    return { result: null, diagnostics, attemptedStrategies };
  }

  const name = text(listing.name, 75);
  const listingFeature = text(listing.featureId, 128);
  const listingCid = extractListingCid(listing);
  const listingPlaceId = text(listing.placeId, 200);
  const matchedId = hasExactPreviewIdMatch(listing);

  if (
    !name ||
    hasConflictingPreviewId(expected, listing) ||
    (!matchedId && preview.name && !consistentBusinessName(preview.name, name))
  ) {
    diagnostics.push({
      stage: "maps_reader",
      code: "listing_mismatch",
      message: "Extracted Maps listing did not match the requested business identity.",
      recoverable: true,
    });
    return { result: null, diagnostics, attemptedStrategies };
  }

  let readSource = preview;
  if (typeof listing.source === "string" && listing.source) {
    try {
      const candidate = inspectSource(listing.source);
      if (candidate.platform === "Google Maps") {
        readSource = candidate;
      }
    } catch {
      readSource = preview;
    }
  }
  if (readSource.platform !== "Google Maps") {
    return { result: null, diagnostics, attemptedStrategies };
  }

  const sourceUrl = new URL(readSource.url);
  const photos = array(listing.photoUrls).flatMap((value) => {
    const href = externalLink(value, sourceUrl);
    return href &&
      /(?:^|\.)(?:googleusercontent\.com|ggpht\.com|maps\.gstatic\.com)$/.test(
        new URL(href).hostname,
      )
      ? [href]
      : [];
  });

  const gallery = [...array(listing.galleryUrls), ...array(listing.photoUrls)].flatMap(
    (value) => {
      const href = externalLink(value, sourceUrl);
      if (!href || !isAllowedMapsPhotoUrl(href)) return [];
      const baseHref = href.split("=")[0];
      return [`${baseHref}=w1200`];
    },
  );

  // Preserve ALL social links (never drop IG/TikTok/FB/WhatsApp/Link-in-Bio!)
  const socialLinks: SocialLinks = mergeSocialLinks(
    {},
    listing.socialLinks as SocialLinks | undefined,
  );
  classifyAndAddSocial(socialLinks, listing.website, false);
  classifyAndAddSocial(socialLinks, listing.menuUrl, false);
  for (const orderRaw of array(listing.orderUrls)) {
    classifyAndAddSocial(socialLinks, orderRaw, true);
  }

  const menuUrlObj = publicDestination(listing.menuUrl);
  const websiteObj = publicDestination(listing.website);
  const orderUrlObjs = array(listing.orderUrls)
    .slice(0, 5)
    .flatMap((value) => {
      const u = publicDestination(value);
      return u &&
        !/(?:^|\.)(?:opentable|exploretock|resy)\.com$/.test(u.hostname)
        ? [u]
        : [];
    });

  if (websiteObj) socialLinks.website ||= websiteObj.href;
  if (orderUrlObjs.length) {
    socialLinks.orderingUrls = [
      ...new Set([
        ...(socialLinks.orderingUrls ?? []),
        ...orderUrlObjs.map((u) => u.href),
      ]),
    ];
  }

  const phone = text(listing.phone, 36);
  const rating = Number(listing.rating);
  const reviewCount = Number(listing.reviewCount);
  const categories = array(listing.categories)
    .map((c) => text(c, 80))
    .filter(Boolean);
  const kind: "cafe" | "restaurant" =
    listing.kind === "cafe" || listing.kind === "restaurant"
      ? listing.kind
      : inferVenueKind(categories, name);

  const validHours: OpeningHoursEntry[] = [];
  for (const h of array(listing.hours)) {
    const parsed = OpeningHoursEntrySchema.safeParse(h);
    if (parsed.success) validHours.push(parsed.data);
  }

  const menuItems = normalizeRawMenuItems(listing.menuItems);
  const rawLat =
    typeof listing.latitude === "number" && Number.isFinite(listing.latitude)
      ? listing.latitude
      : undefined;
  const rawLng =
    typeof listing.longitude === "number" && Number.isFinite(listing.longitude)
      ? listing.longitude
      : undefined;
  const validCoordPair =
    rawLat !== undefined &&
    rawLng !== undefined &&
    Math.abs(rawLat) <= 90 &&
    Math.abs(rawLng) <= 180 &&
    !(rawLat === 0 && rawLng === 0);
  const lat = validCoordPair ? rawLat : undefined;
  const lng = validCoordPair ? rawLng : undefined;

  const maps: MapsEvidence = {
    name,
    source: readSource.url,
    address: text(listing.address, 200),
    phone: /^[+\d(). -]+$/.test(phone) ? phone : "",
    rating: rating > 0 && rating <= 5 ? rating : null,
    reviewCount:
      Number.isInteger(reviewCount) && reviewCount > 0 ? reviewCount : null,
    gallery: [...new Set(gallery)],
    galleryTotal:
      typeof listing.galleryTotal === "number" ? listing.galleryTotal : undefined,
    photos: [...new Set(photos)].slice(0, 5),
    reviews: [
      ...new Set(
        array(listing.reviews)
          .map((value) => text(value, 220))
          .filter(Boolean),
      ),
    ].slice(0, 3),
    placeId: listingPlaceId || expectedPlaceId || undefined,
    cid: listingCid || expectedCid || undefined,
    featureId: listingFeature || feature || undefined,
    latitude: lat,
    longitude: lng,
    categories: categories.length ? categories : undefined,
    kind,
    description: text(listing.description, 2000) || undefined,
    priceLevel: text(listing.priceLevel, 20) || undefined,
    hours: validHours.length ? validHours : undefined,
    ownerPosts: array(listing.ownerPosts)
      .map((p) => text(p, 400))
      .filter(Boolean),
    socialLinks,
    website: websiteObj?.href ?? socialLinks.website,
    menuUrl:
      menuUrlObj?.href ??
      (typeof listing.menuUrl === "string" &&
      listing.menuUrl.startsWith("https://") &&
      listing.menuUrl.length <= 2048
        ? listing.menuUrl
        : undefined),
    orderUrls: orderUrlObjs.map((u) => u.href),
    menuItems: menuItems.length ? menuItems : undefined,
  };

  return {
    result: {
      maps,
      menu: menuUrlObj,
      orders: orderUrlObjs.slice(0, 3),
      website: websiteObj,
      socialLinks,
      menuItems: menuItems.length ? menuItems : undefined,
      diagnostics,
      attemptedStrategies,
    },
    diagnostics,
    attemptedStrategies,
  };
}

export async function readMapsSource(
  reader: Pick<Fetcher, "fetch"> | undefined,
  preview: SourcePreview,
  requestSignal: AbortSignal,
  opts?: TransportOptions,
): Promise<ReadMapsSourceResult | null> {
  const { result } = await readMapsSourceDetailed(
    reader,
    preview,
    requestSignal,
    opts,
  );
  return result;
}
