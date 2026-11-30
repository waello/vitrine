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
import type { MapsEvidence } from "./vitrine-maps-data";
import {
  classifyDestinationUrl,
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
  const fetcher = reader ?? opts?.sidecarFetcher;
  const sidecarUrl = opts?.sidecarUrl?.trim();
  if (!fetcher && !sidecarUrl) return null;

  const endpoint = fetcher
    ? "https://maps-import.invalid/lookup"
    : `${sidecarUrl!.replace(/\/+$/, "")}/lookup`;
  const timeoutMs = Math.min(opts?.timeoutMs ?? 36_000, 45_000);
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(timeoutMs)]);

  try {
    const fetchFn = fetcher
      ? (input: string, init: RequestInit) => fetcher.fetch(input, init)
      : (opts?.fetch ?? globalThis.fetch);
    const response = await fetchFn(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url: preview.url }),
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      diagnostics.push({
        stage: "sidecar",
        code: `sidecar_http_${response.status}`,
        message: `Maps sidecar returned HTTP ${response.status}.`,
        recoverable: true,
      });
      return null;
    }
    const payload = (await response.json()) as {
      listing?: Record<string, unknown>;
    };
    return payload?.listing && typeof payload.listing === "object"
      ? payload.listing
      : null;
  } catch (error) {
    const rawMsg = error instanceof Error ? error.message.trim() : "";
    diagnostics.push({
      stage: "sidecar",
      code:
        error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError")
          ? "sidecar_timeout"
          : "sidecar_unavailable",
      message: (rawMsg || "Sidecar lookup failed.").slice(0, 1000),
      recoverable: true,
    });
    return null;
  }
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
    photoUrls: [],
    galleryUrls: [],
    orderUrls: [],
  };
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

  // 1. Optional Sidecar tier
  if (reader || opts?.sidecarFetcher || opts?.sidecarUrl) {
    attemptedStrategies.push("sidecar_lookup");
    sidecarListing = await readSidecarPlace(
      preview,
      requestSignal,
      diagnostics,
      reader,
      opts,
    );
  }

  // 2. If Google Places API key is set and we already have a placeId, try Places API immediately
  if (opts?.googlePlacesApiKey && preview.placeId && !requestSignal.aborted) {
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

  if ((!existingMatches || sidecarNeedsMetadata) && !requestSignal.aborted) {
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
