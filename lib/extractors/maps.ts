import {
  ExtractedMenuItemSchema,
  ExtractedVenueSchema,
  ExtractionResultSchema,
  OpeningHoursEntrySchema,
  type ExtractedMenuItem,
  type ExtractionDiagnostic,
  type ExtractionResult,
  type OpeningHoursEntry,
  type SocialLinks,
  type TransportOptions,
} from "../schema/venue-ingestion";
import { computeDedupeKeys } from "../tunisia/dedupe";
import { detectTunisiaLocation } from "../tunisia/geography";
import { detectLanguage, normalizeTunisianPhone } from "../tunisia/normalize";
import { inferVenueKind } from "../vitrine-maps-public";
import { readMapsSourceDetailed } from "../vitrine-maps-reader";
import { inspectSource, mapsPin, type SourcePreview } from "../vitrine-source";
import { resolveSourceUrlWithDiagnostics } from "../vitrine-source-resolve";
import { hasConfiguredSidecar } from "../vitrine-swarm";

function uniqueStrings(values: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    if (value && !seen.has(value)) {
      seen.add(value);
      out.push(value);
    }
  }
  return out;
}

function safeMessage(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message.trim() : "";
  return (raw || fallback).slice(0, 1000);
}

function sanitizeDiagnostic(d: ExtractionDiagnostic): ExtractionDiagnostic {
  const stage =
    (typeof d.stage === "string" ? d.stage.trim() : "").slice(0, 100) || "maps";
  const code =
    (typeof d.code === "string" ? d.code.trim() : "").slice(0, 100) ||
    "unknown_error";
  const rawMessage = typeof d.message === "string" ? d.message.trim() : "";
  const message = (rawMessage || `${stage}: ${code}`).slice(0, 1000);
  const hint =
    typeof d.hint === "string" && d.hint.trim()
      ? d.hint.trim().slice(0, 500)
      : undefined;
  return {
    stage,
    code,
    message,
    recoverable: Boolean(d.recoverable),
    ...(hint ? { hint } : {}),
  };
}

export async function extractMapsLink(
  url: string,
  opts?: TransportOptions,
): Promise<ExtractionResult> {
  const startedAt = Date.now();
  const attemptedStrategies: string[] = [];
  const diagnostics: ExtractionDiagnostic[] = [];

  const finish = (
    ok: boolean,
    venue: ExtractionResult["venue"],
  ): ExtractionResult =>
    ExtractionResultSchema.parse({
      ok,
      venue,
      diagnostics: diagnostics.map(sanitizeDiagnostic),
      attemptedStrategies: uniqueStrings(attemptedStrategies),
      durationMs: Math.max(0, Date.now() - startedAt),
    });

  // 1. Parse raw URL / share text
  let parsed: SourcePreview;
  try {
    parsed = inspectSource(url);
  } catch (error) {
    diagnostics.push({
      stage: "parse",
      code: "invalid_url",
      message: safeMessage(error, "Invalid Google Maps URL."),
      recoverable: false,
    });
    return finish(false, null);
  }

  // 2. Resolve short links, wrappers, and consent pages
  let resolved = parsed;
  if (parsed.short) {
    attemptedStrategies.push("resolve_redirects");
  }
  try {
    const res = await resolveSourceUrlWithDiagnostics(parsed, opts);
    resolved = res.preview;
    if (res.hops.length > 1) {
      attemptedStrategies.push("resolve_redirects");
    }
    diagnostics.push(...res.diagnostics);
  } catch (error) {
    const isTimeout =
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError");
    diagnostics.push({
      stage: "resolve",
      code: isTimeout ? "timeout" : "resolve_failed",
      message: safeMessage(error, "Failed to resolve short link."),
      recoverable: true,
    });
    return finish(false, null);
  }

  if (resolved.platform !== "Google Maps") {
    diagnostics.push({
      stage: "parse",
      code: "not_google_maps",
      message: `URL resolved to ${resolved.platform}, not Google Maps.`,
      recoverable: false,
    });
    return finish(false, null);
  }

  const sidecarConfigured = hasConfiguredSidecar(opts?.sidecarFetcher, opts);
  const hasSecurityBlock = diagnostics.some(
    (d) => d.code === "ssrf_blocked" || d.code === "dns_rebind_blocked",
  );

  if (resolved.short && (!sidecarConfigured || hasSecurityBlock)) {
    if (!diagnostics.length) {
      diagnostics.push({
        stage: "resolve",
        code: "unresolved_short_link",
        message: "Short Google Maps link could not be expanded.",
        recoverable: true,
      });
    }
    return finish(false, null);
  }

  // 3. Execute multi-strategy Maps lookup (Sidecar / Public / Optional Places API)
  const timeoutMs = opts?.timeoutMs ?? 20_000;
  const signal = AbortSignal.timeout(timeoutMs);

  let mapsRead: Awaited<ReturnType<typeof readMapsSourceDetailed>>;
  try {
    mapsRead = await readMapsSourceDetailed(
      opts?.sidecarFetcher,
      resolved,
      signal,
      opts,
    );
  } catch (error) {
    const isTimeout =
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError");
    diagnostics.push({
      stage: "maps",
      code: isTimeout ? "timeout" : "maps_unexpected_error",
      message: safeMessage(error, "Unexpected error extracting Maps listing."),
      recoverable: true,
    });
    return finish(false, null);
  }

  attemptedStrategies.push(...mapsRead.attemptedStrategies);
  diagnostics.push(...mapsRead.diagnostics);

  if (!mapsRead.result) {
    if (diagnostics.length === 0) {
      diagnostics.push({
        stage: "maps",
        code: "maps_extraction_failed",
        message: "Could not extract venue details from Google Maps listing.",
        recoverable: true,
      });
    }
    return finish(false, null);
  }

  // 4. Tunisia Domain Enrichment (M1)
  const { maps, website, menu, orders, socialLinks, menuItems } = mapsRead.result;
  const pin = mapsPin(resolved);
  const latitude = maps.latitude ?? pin?.latitude;
  const longitude = maps.longitude ?? pin?.longitude;

  const geo = detectTunisiaLocation({
    address: maps.address || undefined,
    text: [maps.name, maps.description].filter(Boolean).join(" ") || undefined,
    latitude,
    longitude,
  });

  const tnPhone = maps.phone ? normalizeTunisianPhone(maps.phone) : null;
  const phone = tnPhone ?? (maps.phone.trim() || undefined);

  const languageSample = [
    maps.name,
    maps.description,
    maps.address,
    ...(maps.ownerPosts ?? []),
    ...maps.reviews,
  ]
    .filter(Boolean)
    .join(" ");
  const language = detectLanguage(languageSample);

  const kind = maps.kind ?? inferVenueKind(maps.categories ?? [], maps.name);

  // Filter & validate opening hours defensively
  const hours: OpeningHoursEntry[] = [];
  for (const entry of maps.hours ?? []) {
    const parsedHour = OpeningHoursEntrySchema.safeParse(entry);
    if (parsedHour.success) {
      hours.push(parsedHour.data);
    } else {
      diagnostics.push({
        stage: "normalize",
        code: "invalid_opening_hours_entry",
        message: "Skipped malformed opening hours entry.",
        recoverable: true,
      });
    }
  }

  // Filter & validate menu items defensively
  const validatedMenu: ExtractedMenuItem[] = [];
  for (const item of menuItems ?? maps.menuItems ?? []) {
    const parsedItem = ExtractedMenuItemSchema.safeParse(item);
    if (parsedItem.success) {
      validatedMenu.push(parsedItem.data);
    }
  }

  const mergedSocials: SocialLinks = {
    ...(maps.socialLinks ?? {}),
    ...(socialLinks ?? {}),
  };
  if (website?.href && !mergedSocials.website) {
    mergedSocials.website = website.href;
  }
  const allOrderUrls = uniqueStrings([
    ...(mergedSocials.orderingUrls ?? []),
    ...orders.map((u) => u.href),
    ...(maps.orderUrls ?? []),
  ]);
  if (allOrderUrls.length) {
    mergedSocials.orderingUrls = allOrderUrls;
  }

  const descriptionParts = [
    maps.description,
    ...(maps.ownerPosts ?? []).slice(0, 2),
  ].filter((part): part is string => Boolean(part && part.trim()));
  const description = descriptionParts.length
    ? descriptionParts.join("\n").slice(0, 2000)
    : undefined;

  const venueDraft = {
    name: maps.name,
    kind,
    sourceUrl: url.trim().slice(0, 2048),
    canonicalUrl: maps.source || resolved.url,
    platform: "google_maps" as const,
    placeId: maps.placeId || resolved.placeId,
    cid: maps.cid || resolved.cid,
    featureId: maps.featureId || resolved.featureId,
    description,
    address: maps.address || undefined,
    governorate: geo.governorate ?? undefined,
    city: geo.city ?? undefined,
    latitude,
    longitude,
    phone,
    rating: maps.rating ?? undefined,
    reviewCount: maps.reviewCount ?? undefined,
    language,
    currency: "TND",
    hours: hours.length ? hours : undefined,
    photos: maps.photos,
    gallery: maps.gallery ?? [],
    reviews: maps.reviews,
    socialLinks: mergedSocials,
    menuUrl: menu?.href ?? maps.menuUrl,
    menu: validatedMenu,
    dedupeKeys: [] as string[],
    diagnostics: diagnostics.map(sanitizeDiagnostic),
  };

  venueDraft.dedupeKeys = computeDedupeKeys(venueDraft);

  const validatedVenue = ExtractedVenueSchema.safeParse(venueDraft);
  if (!validatedVenue.success) {
    diagnostics.push({
      stage: "validate",
      code: "venue_schema_validation_failed",
      message: validatedVenue.error.issues
        .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
        .join("; ")
        .slice(0, 500),
      recoverable: false,
    });
    return finish(false, null);
  }

  return finish(true, validatedVenue.data);
}
