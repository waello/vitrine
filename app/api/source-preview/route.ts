import { createHash } from "node:crypto";
import { env } from "cloudflare:workers";
import { extractSource } from "../../../lib/pipeline/orchestrator";
import type {
  ExtractedVenue,
  ExtractionDiagnostic,
  TransportOptions,
} from "../../../lib/schema/venue-ingestion";
import { computeDedupeKeys, mergeVenues } from "../../../lib/tunisia/dedupe";
import { checkOrigin, database } from "../../../lib/vitrine-db";
import { createResilientFetch } from "../../../lib/vitrine-fetcher";
import { findPublicListing } from "../../../lib/vitrine-listing";
import type { ProfilePreview, PublicListing } from "../../../lib/vitrine-listing-data";
import type { MapsEvidence } from "../../../lib/vitrine-maps-data";
import type { MenuDraftRow } from "../../../lib/vitrine-menu-import";
import { inspectSource, type SourcePreview } from "../../../lib/vitrine-source";
import {
  readSourcePreviewCache,
  writeSourcePreviewCache,
  type D1Like,
} from "../../../lib/vitrine-source-cache";
import {
  assertSafePublicUrl,
  resolveSourceUrlWithDiagnostics,
} from "../../../lib/vitrine-source-resolve";
import { parseSidecarUrls } from "../../../lib/vitrine-swarm";
import type { WebsiteImport } from "../../../lib/vitrine-website-data";
import {
  isPrivateOrBlockedHost,
  publicWebsiteUrl,
} from "../../../lib/vitrine-website-url";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 4096;
const MAX_URL_LENGTH = 2048;

function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

function readRuntimeEnv(key: string): string | undefined {
  const fromWorker = (env as unknown as Record<string, unknown>)[key];
  if (typeof fromWorker === "string" && fromWorker.trim()) {
    return fromWorker.trim();
  }
  if (typeof process !== "undefined" && process.env) {
    const fromNode = process.env[key];
    if (typeof fromNode === "string" && fromNode.trim()) {
      return fromNode.trim();
    }
  }
  return undefined;
}

function toSidecarFetcher(
  binding: Fetcher | undefined,
): TransportOptions["sidecarFetcher"] {
  if (!binding) return undefined;
  return {
    fetch: ((input: RequestInfo | URL, init?: RequestInit) =>
      binding.fetch(
        input as Parameters<Fetcher["fetch"]>[0],
        init as Parameters<Fetcher["fetch"]>[1],
      ) as unknown as Promise<Response>) as typeof fetch,
  };
}

async function requestAllowed(limits: { label: string; count: number }[]): Promise<boolean> {
  if (!env.DB) return true;
  const now = Date.now();
  const windowMs = 10 * 60_000;
  try {
    const db = database();
    const increments = await db.batch(
      limits.map(({ label }) =>
        db
          .prepare(
            `INSERT INTO account_throttle (bucket, count, expires_at) VALUES (?,1,?)
             ON CONFLICT(bucket) DO UPDATE SET
               count=CASE WHEN expires_at<=? THEN 1 ELSE count+1 END,
               expires_at=CASE WHEN expires_at<=? THEN excluded.expires_at ELSE expires_at END
             RETURNING count`,
          )
          .bind(
            createHash("sha256").update(label).digest("hex"),
            now + windowMs,
            now,
            now,
          ),
      ),
    );
    return increments.every(
      (entry, index) =>
        Number((entry.results[0] as { count: number } | undefined)?.count ?? 0) <=
        limits[index].count,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/no such table/i.test(message)) return true;
    return true;
  }
}

function extractHandleFromUrl(url: string | undefined, platform: "tiktok" | "instagram"): string {
  if (!url) return "";
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split("/").filter(Boolean);
    if (platform === "tiktok") {
      const handleSeg = segments.find((seg) => seg.startsWith("@"));
      return handleSeg ? handleSeg.slice(1) : "";
    }
    const first = segments[0] ?? "";
    if (!first || ["p", "reel", "reels", "stories", "explore", "share", "accounts"].includes(first.toLowerCase())) {
      return "";
    }
    return first.replace(/^@/, "");
  } catch {
    return "";
  }
}

function toMenuDraftRows(venue: ExtractedVenue): MenuDraftRow[] {
  return venue.menu.map((item) => ({
    name: item.name,
    category: item.category || "Menu",
    details: item.details ?? "",
    price: item.priceMillimes ?? 0,
    ...(item.priceText ? { priceText: item.priceText } : {}),
    ...(item.variants?.length ? { variants: item.variants } : {}),
  }));
}

function buildResolvedPreview(input: SourcePreview, venue: ExtractedVenue | null): SourcePreview {
  if (!venue) return input;
  let updated: SourcePreview = { ...input };
  if (venue.canonicalUrl && venue.canonicalUrl !== input.url) {
    try {
      updated = inspectSource(venue.canonicalUrl);
    } catch {
      updated = { ...input, url: venue.canonicalUrl };
    }
  }
  return {
    ...updated,
    name: venue.name || updated.name,
    address: venue.address || updated.address,
    ...(typeof venue.latitude === "number" ? { latitude: venue.latitude } : {}),
    ...(typeof venue.longitude === "number" ? { longitude: venue.longitude } : {}),
    ...(venue.placeId ? { placeId: venue.placeId } : {}),
    ...(venue.cid ? { cid: venue.cid } : {}),
    ...(venue.featureId ? { featureId: venue.featureId } : {}),
  };
}

function buildLegacyProjections(
  preview: SourcePreview,
  venue: ExtractedVenue | null,
  listing: PublicListing | null,
  diagnostics: ExtractionDiagnostic[],
) {
  let maps: MapsEvidence | undefined;
  let website: WebsiteImport | undefined;
  let tiktok: { name: string; handle?: string; url: string } | undefined;
  let instagram: { name: string; handle?: string; url: string } | undefined;
  let profile: ProfilePreview | null = null;

  if (venue) {
    const isMaps =
      venue.platform === "google_maps" ||
      Boolean(venue.placeId || venue.cid || venue.featureId);

    if (isMaps) {
      maps = {
        source: venue.canonicalUrl || venue.sourceUrl,
        name: venue.name,
        address: venue.address ?? "",
        phone: venue.phone ?? "",
        rating: venue.rating ?? null,
        reviewCount: venue.reviewCount ?? null,
        photos: venue.photos,
        ...(venue.gallery.length ? { gallery: venue.gallery } : {}),
        reviews: venue.reviews,
        ...(venue.placeId ? { placeId: venue.placeId } : {}),
        ...(venue.cid ? { cid: venue.cid } : {}),
        ...(venue.featureId ? { featureId: venue.featureId } : {}),
        ...(typeof venue.latitude === "number" ? { latitude: venue.latitude } : {}),
        ...(typeof venue.longitude === "number" ? { longitude: venue.longitude } : {}),
        kind: venue.kind,
        ...(venue.description ? { description: venue.description } : {}),
        ...(venue.hours?.length ? { hours: venue.hours } : {}),
        socialLinks: venue.socialLinks,
        ...(venue.socialLinks.website ? { website: venue.socialLinks.website } : {}),
        ...(venue.menuUrl ? { menuUrl: venue.menuUrl } : {}),
        ...(venue.socialLinks.orderingUrls?.length
          ? { orderUrls: venue.socialLinks.orderingUrls }
          : {}),
        ...(venue.menu.length ? { menuItems: venue.menu } : {}),
      };
    }

    const websiteSource =
      venue.socialLinks.website ||
      venue.menuUrl ||
      (venue.platform === "website" || venue.platform === "linkinbio"
        ? venue.canonicalUrl
        : "");

    if (venue.menu.length > 0 || websiteSource) {
      const effectiveSource = websiteSource || venue.canonicalUrl || venue.sourceUrl;
      website = {
        source: effectiveSource,
        ...(venue.cid ? { mapsCid: venue.cid } : {}),
        name: venue.name,
        address: venue.address ?? "",
        phone: venue.phone ?? "",
        description: venue.description ?? "",
        currency: venue.currency || "TND",
        menu: toMenuDraftRows(venue),
        menuUrl: venue.menuUrl || effectiveSource,
        ...(venue.socialLinks.orderingUrls?.[0]
          ? { orderingLink: venue.socialLinks.orderingUrls[0] }
          : {}),
        photos: venue.photos.map((url) => ({
          url,
          source: effectiveSource,
          alt: venue.name,
        })),
        reviews: venue.reviews.map((excerpt) => ({
          excerpt,
          source: effectiveSource,
        })),
        reviewUrl: "",
      };
    }

    const tiktokUrl =
      venue.platform === "tiktok" ? venue.canonicalUrl : venue.socialLinks.tiktok;
    if (tiktokUrl) {
      const handle = extractHandleFromUrl(tiktokUrl, "tiktok");
      tiktok = {
        name: venue.name,
        ...(handle ? { handle } : {}),
        url: tiktokUrl,
      };
      if (handle && !profile) {
        profile = { name: venue.name, handle, url: tiktokUrl };
      }
    }

    const instagramUrl =
      venue.platform === "instagram"
        ? venue.canonicalUrl
        : venue.socialLinks.instagram;
    if (instagramUrl) {
      const handle = extractHandleFromUrl(instagramUrl, "instagram");
      instagram = {
        name: venue.name,
        ...(handle ? { handle } : {}),
        url: instagramUrl,
      };
      if (handle && !profile && preview.platform === "Instagram") {
        profile = { name: venue.name, handle, url: instagramUrl };
      }
    }
  }

  let websiteError: string | undefined;
  if (!venue) {
    const primaryDiag =
      diagnostics.find((d) => Boolean(d.hint)) ?? diagnostics[0];
    websiteError =
      primaryDiag?.hint ||
      primaryDiag?.message ||
      "Could not extract business details from this link.";
  } else if (venue.menu.length === 0) {
    const actionableDiag =
      diagnostics.find((d) =>
        [
          "maps_rate_limited_osm_fallback",
          "maps_rate_limited_overture_fallback",
          "maps_rate_limited_partial_fallback",
        ].includes(d.code),
      ) ??
      diagnostics.find((d) =>
        [
          "instagram_auth_wall",
          "tiktok_challenge",
          "robots_disallowed",
          "pdf_parse_failed",
          "not_found",
          "timeout",
          "vision_timeout",
          "rate_limited",
        ].includes(d.code),
      );
    if (actionableDiag) {
      websiteError = actionableDiag.hint || actionableDiag.message;
    }
  }

  return {
    listing,
    maps,
    website,
    tiktok,
    instagram,
    profile,
    websiteError,
  };
}

function isBlockingDiagnostic(diag: ExtractionDiagnostic): boolean {
  return (
    diag.code === "ssrf_blocked" ||
    diag.code === "dns_rebind_blocked" ||
    diag.code === "invalid_url"
  );
}

export async function POST(request: Request) {
  if (!checkOrigin(request)) {
    return json({ error: "Open the preview from Vitrine and try again." }, 403);
  }
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) {
    return json({ error: "That link is too long." }, 413);
  }

  const raw = await request.text().catch(() => "");
  if (raw.length > MAX_BODY_BYTES) {
    return json({ error: "That link is too long." }, 413);
  }

  let body: { source?: unknown; website?: unknown; forceRefresh?: unknown } | null = null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return json(
        {
          error: "Paste one business profile link.",
          diagnostics: [
            {
              stage: "parse",
              code: "invalid_url",
              message: "Request body must be a JSON object with a source field.",
              recoverable: false,
            },
          ],
          attemptedStrategies: [],
        },
        400,
      );
    }
    body = parsed as { source?: unknown; website?: unknown; forceRefresh?: unknown };
  } catch {
    return json(
      {
        error: "Paste one business profile link.",
        diagnostics: [
          {
            stage: "parse",
            code: "invalid_url",
            message: "Malformed JSON request body.",
            recoverable: false,
          },
        ],
        attemptedStrategies: [],
      },
      400,
    );
  }

  if (
    typeof body.source !== "string" ||
    body.source.trim().length === 0 ||
    body.source.length > MAX_URL_LENGTH
  ) {
    return json(
      {
        error:
          typeof body.source === "string" && body.source.length > MAX_URL_LENGTH
            ? "That link is too long (maximum 2048 characters)."
            : "Paste one business profile link.",
        diagnostics: [
          {
            stage: "parse",
            code: "invalid_url",
            message:
              typeof body.source === "string" && body.source.length > MAX_URL_LENGTH
                ? "Source URL exceeds 2048 characters."
                : "Empty or missing source link.",
            recoverable: false,
          },
        ],
        attemptedStrategies: [],
      },
      400,
    );
  }

  const trimmedSource = body.source.trim();
  try {
    const rawCandidate = new URL(trimmedSource);
    if (
      (rawCandidate.protocol === "http:" || rawCandidate.protocol === "https:") &&
      isPrivateOrBlockedHost(rawCandidate.hostname)
    ) {
      const reason = `Blocked private or internal host: ${rawCandidate.hostname}`;
      return json(
        {
          error: reason,
          diagnostics: [
            {
              stage: "security",
              code: "ssrf_blocked",
              message: reason,
              recoverable: false,
            },
          ],
          attemptedStrategies: ["security_preflight"],
        },
        400,
      );
    }
  } catch {
    // Non-URL share text will be parsed by inspectSource below.
  }

  let input: SourcePreview;
  try {
    input = inspectSource(body.source);
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Paste a valid business profile link.";
    return json(
      {
        error: message,
        diagnostics: [
          {
            stage: "parse",
            code: "invalid_url",
            message,
            recoverable: false,
          },
        ],
        attemptedStrategies: [],
      },
      400,
    );
  }

  let inputUrl: URL;
  try {
    inputUrl = new URL(input.url);
  } catch {
    return json(
      {
        error: "Paste a valid public business URL.",
        diagnostics: [
          {
            stage: "parse",
            code: "invalid_url",
            message: "Invalid source URL.",
            recoverable: false,
          },
        ],
        attemptedStrategies: [],
      },
      400,
    );
  }

  const preflight = await assertSafePublicUrl(inputUrl);
  if (!preflight.ok) {
    const reason = preflight.reason || "Blocked unsafe or non-public URL.";
    const code = /resolved to non-public ip/i.test(reason)
      ? "dns_rebind_blocked"
      : "ssrf_blocked";
    return json(
      {
        error: reason,
        diagnostics: [
          {
            stage: "security",
            code,
            message: reason,
            recoverable: false,
          },
        ],
        attemptedStrategies: ["security_preflight"],
      },
      400,
    );
  }

  let suppliedWebsite: URL | null = null;
  if (typeof body.website === "string" && body.website.trim().length > 0) {
    const rawWeb = body.website.trim();
    if (rawWeb.length > MAX_URL_LENGTH) {
      return json(
        {
          error: "Enter a valid public website URL for this business.",
          diagnostics: [
            {
              stage: "parse",
              code: "invalid_url",
              message: "Website URL exceeds 2048 characters.",
              recoverable: false,
            },
          ],
          attemptedStrategies: [],
        },
        400,
      );
    }
    const candidateWeb = /^https?:\/\//i.test(rawWeb)
      ? rawWeb
      : `https://${rawWeb}`;
    const parsedWeb = publicWebsiteUrl(candidateWeb);
    if (!parsedWeb) {
      return json(
        {
          error: "Enter a valid public website URL for this business.",
          diagnostics: [
            {
              stage: "parse",
              code: "invalid_url",
              message: "Invalid or non-public website URL.",
              recoverable: false,
            },
          ],
          attemptedStrategies: [],
        },
        400,
      );
    }
    const webPreflight = await assertSafePublicUrl(parsedWeb);
    if (!webPreflight.ok) {
      const reason = webPreflight.reason || "Blocked unsafe or non-public website URL.";
      return json(
        {
          error: reason,
          diagnostics: [
            {
              stage: "security",
              code: /resolved to non-public ip/i.test(reason)
                ? "dns_rebind_blocked"
                : "ssrf_blocked",
              message: reason,
              recoverable: false,
            },
          ],
          attemptedStrategies: ["security_preflight"],
        },
        400,
      );
    }
    suppliedWebsite = parsedWeb;
  } else if (body.website !== undefined && body.website !== null && body.website !== "") {
    return json(
      {
        error: "Enter a valid public website URL for this business.",
        diagnostics: [
          {
            stage: "parse",
            code: "invalid_url",
            message: "Website field must be a string.",
            recoverable: false,
          },
        ],
        attemptedStrategies: [],
      },
      400,
    );
  }

  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  const throttleLimits: { label: string; count: number }[] = [
    { label: "source-preview-client:" + ip, count: 40 },
  ];
  if (suppliedWebsite) {
    throttleLimits.push({
      label: "website-host:" + suppliedWebsite.hostname.replace(/^www\./, ""),
      count: 30,
    });
  }
  const allowed = await requestAllowed(throttleLimits);
  if (!allowed) {
    return json(
      {
        error: "Import limit reached. Try again in 10 minutes.",
        source: input,
        preview: input,
        venue: null,
        diagnostics: [
          {
            stage: "throttle",
            code: "rate_limited",
            message: "Import limit reached. Try again in 10 minutes.",
            recoverable: true,
          },
        ],
        attemptedStrategies: [],
        websiteError: "Import limit reached. Try again in 10 minutes.",
      },
      429,
    );
  }

  const forceRefresh = body.forceRefresh === true;
  const cacheDb = env.DB ? (database() as unknown as D1Like) : undefined;
  const cacheExtraKeys: string[] = [];
  if (!suppliedWebsite) {
    if (input.placeId) {
      cacheExtraKeys.push(
        createHash("sha256").update(`place_id:${input.placeId}`).digest("hex"),
      );
    }
    if (input.featureId) {
      cacheExtraKeys.push(
        createHash("sha256")
          .update(`feature_id:${input.featureId.toLowerCase()}`)
          .digest("hex"),
      );
    }
  }

  if (!forceRefresh && cacheDb) {
    const cached = await readSourcePreviewCache(
      cacheDb,
      input.url,
      suppliedWebsite?.href ?? null,
      cacheExtraKeys,
    );
    if (cached) {
      const resolvedPreview = buildResolvedPreview(input, cached.venue);
      const listing = findPublicListing(resolvedPreview);
      const legacy = buildLegacyProjections(
        resolvedPreview,
        cached.venue,
        listing,
        cached.diagnostics,
      );
      return json({
        ok: true,
        cached: true,
        source: resolvedPreview,
        preview: resolvedPreview,
        venue: cached.venue,
        diagnostics: cached.diagnostics,
        attemptedStrategies: Array.from(
          new Set(["d1_cache", ...cached.attemptedStrategies]),
        ),
        durationMs: 0,
        ...legacy,
      });
    }
  }

  const resilientFetch = createResilientFetch(globalThis.fetch, {
    isolated: forceRefresh,
  });

  const transportOpts: TransportOptions = {
    fetch: resilientFetch,
    sidecarFetcher: toSidecarFetcher(env.CUSTOMER_HTTP_MAPS_IMPORT),
    sidecarUrl: readRuntimeEnv("VITRINE_SIDECAR_URL"),
    sidecarUrls: parseSidecarUrls(
      readRuntimeEnv("VITRINE_SIDECAR_URL"),
      readRuntimeEnv("VITRINE_SIDECAR_URLS"),
    ),
    sidecarToken: readRuntimeEnv("VITRINE_SIDECAR_TOKEN"),
    igSessionId: readRuntimeEnv("VITRINE_IG_SESSIONID"),
    socialProxyUrl: readRuntimeEnv("VITRINE_SOCIAL_PROXY_URL"),
    googlePlacesApiKey: readRuntimeEnv("GOOGLE_PLACES_API_KEY"),
    visionApiKey:
      readRuntimeEnv("VITRINE_VISION_API_KEY") ||
      readRuntimeEnv("GEMINI_API_KEY") ||
      readRuntimeEnv("OPENAI_API_KEY"),
    enableOcr: false,
    timeoutMs: 22_000,
  };

  const primary = await extractSource(body.source, transportOpts);

  const primaryBlocking = primary.diagnostics.find(isBlockingDiagnostic);
  if (!primary.ok && !primary.venue && primaryBlocking) {
    return json(
      {
        error: primaryBlocking.message,
        diagnostics: primary.diagnostics,
        attemptedStrategies: primary.attemptedStrategies,
        durationMs: primary.durationMs,
      },
      400,
    );
  }

  let venue: ExtractedVenue | null = primary.venue;
  let diagnostics: ExtractionDiagnostic[] = [...primary.diagnostics];
  const strategiesSet = new Set<string>(primary.attemptedStrategies);
  let durationMs = primary.durationMs;

  if (suppliedWebsite && suppliedWebsite.href !== input.url) {
    const webResult = await extractSource(suppliedWebsite.href, transportOpts);
    const webBlocking = webResult.diagnostics.find(isBlockingDiagnostic);
    if (!webResult.ok && !webResult.venue && webBlocking) {
      return json(
        {
          error: webBlocking.message,
          diagnostics: [...diagnostics, ...webResult.diagnostics],
          attemptedStrategies: Array.from(
            new Set([...strategiesSet, ...webResult.attemptedStrategies]),
          ),
          durationMs: durationMs + webResult.durationMs,
        },
        400,
      );
    }

    durationMs += webResult.durationMs;
    diagnostics = [...diagnostics, ...webResult.diagnostics];
    for (const strat of webResult.attemptedStrategies) {
      strategiesSet.add(strat);
    }

    if (venue && webResult.venue) {
      const merged = mergeVenues(venue, webResult.venue);
      venue = {
        ...merged,
        menu: merged.menu.length > 0 ? merged.menu : webResult.venue.menu,
        menuUrl: webResult.venue.menuUrl || merged.menuUrl,
        socialLinks: {
          ...merged.socialLinks,
          website:
            webResult.venue.socialLinks.website ||
            merged.socialLinks.website ||
            suppliedWebsite.href,
        },
      };
      venue.dedupeKeys = computeDedupeKeys(venue);
    } else if (!venue && webResult.venue) {
      venue = webResult.venue;
    }
  }

  const attemptedStrategies = Array.from(strategiesSet);

  if (venue && cacheDb) {
    await writeSourcePreviewCache(
      cacheDb,
      input.url,
      suppliedWebsite?.href ?? null,
      {
        venue,
        diagnostics,
        attemptedStrategies,
      },
    );
  }

  let basePreview = input;
  if (!venue && input.short) {
    try {
      const resolved = await resolveSourceUrlWithDiagnostics(input, {
        fetch: resilientFetch,
        timeoutMs: 6_000,
      });
      if (!resolved.preview.short) {
        basePreview = resolved.preview;
      }
    } catch {
      // Keep original input preview
    }
  }

  const resolvedPreview = buildResolvedPreview(basePreview, venue);
  const listing = findPublicListing(resolvedPreview);
  const legacy = buildLegacyProjections(
    resolvedPreview,
    venue,
    listing,
    diagnostics,
  );

  return json({
    ok: Boolean(venue),
    source: resolvedPreview,
    preview: resolvedPreview,
    venue,
    diagnostics,
    attemptedStrategies,
    durationMs,
    ...legacy,
  });
}
