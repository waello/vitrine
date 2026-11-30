import { createHash } from "node:crypto";
import {
  ExtractedVenueSchema,
  type ExtractedVenue,
  type ExtractionDiagnostic,
} from "./schema/venue-ingestion";

export interface SourceCachePayload {
  venue: ExtractedVenue;
  diagnostics: ExtractionDiagnostic[];
  attemptedStrategies: string[];
}

interface CacheRow {
  payload_json: string;
  expires_at: number;
}

export interface D1Like {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      first<T = Record<string, unknown>>(): Promise<T | null>;
      run(): Promise<unknown>;
    };
    run?: () => Promise<unknown>;
  };
  exec?(query: string): Promise<unknown>;
}

const FULL_TTL_MS = 7 * 24 * 60 * 60_000; // 7 days for complete extractions
const FALLBACK_TTL_MS = 12 * 60 * 60_000; // 12 hours for rate-limited fallback extractions

const CACHE_DDL = `CREATE TABLE IF NOT EXISTS source_preview_cache (
  cache_key TEXT PRIMARY KEY NOT NULL,
  source_url TEXT NOT NULL,
  canonical_url TEXT NOT NULL DEFAULT '',
  payload_json TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
)`;

const initializedDbs = new WeakSet<object>();

async function ensureCacheTable(db: D1Like): Promise<boolean> {
  if (initializedDbs.has(db)) return true;
  try {
    if (typeof db.exec === "function") {
      await db.exec(CACHE_DDL);
    } else {
      await db.prepare(CACHE_DDL).bind().run();
    }
    initializedDbs.add(db);
    return true;
  } catch {
    return false;
  }
}

export function normalizeCacheUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    const u = new URL(trimmed);
    u.hash = "";
    u.hostname = u.hostname.toLowerCase();
    return u.href;
  } catch {
    return trimmed.toLowerCase();
  }
}

export function buildSourceCacheKey(
  sourceUrl: string,
  websiteUrl?: string | null,
): string {
  const normSource = normalizeCacheUrl(sourceUrl);
  const normWebsite = websiteUrl ? normalizeCacheUrl(websiteUrl) : "";
  const raw = normWebsite ? `${normSource}|web:${normWebsite}` : normSource;
  return createHash("sha256").update(raw).digest("hex");
}

function buildSecondaryKeys(
  venue: ExtractedVenue,
  websiteUrl?: string | null,
): string[] {
  // Only alias by canonical place identity when no custom website override was supplied
  if (websiteUrl && websiteUrl.trim()) return [];
  const keys: string[] = [];
  if (venue.canonicalUrl) {
    keys.push(buildSourceCacheKey(venue.canonicalUrl));
  }
  if (venue.placeId) {
    keys.push(
      createHash("sha256").update(`place_id:${venue.placeId}`).digest("hex"),
    );
  }
  if (venue.featureId) {
    keys.push(
      createHash("sha256")
        .update(`feature_id:${venue.featureId.toLowerCase()}`)
        .digest("hex"),
    );
  }
  return [...new Set(keys)];
}

export async function readSourcePreviewCache(
  db: D1Like | undefined,
  sourceUrl: string,
  websiteUrl?: string | null,
  extraLookupKeys?: string[],
): Promise<SourceCachePayload | null> {
  if (!db) return null;
  if (!(await ensureCacheTable(db))) return null;

  const now = Date.now();
  const keys = [
    buildSourceCacheKey(sourceUrl, websiteUrl),
    ...(extraLookupKeys ?? []),
  ];

  for (const key of keys) {
    try {
      const row = await db
        .prepare(
          "SELECT payload_json, expires_at FROM source_preview_cache WHERE cache_key = ? AND expires_at > ? LIMIT 1",
        )
        .bind(key, now)
        .first<CacheRow>();
      if (!row?.payload_json) continue;
      const parsed = JSON.parse(row.payload_json) as Partial<SourceCachePayload>;
      const validVenue = ExtractedVenueSchema.safeParse(parsed.venue);
      if (!validVenue.success) continue;
      return {
        venue: validVenue.data,
        diagnostics: Array.isArray(parsed.diagnostics) ? parsed.diagnostics : [],
        attemptedStrategies: Array.isArray(parsed.attemptedStrategies)
          ? parsed.attemptedStrategies.filter((s): s is string => typeof s === "string")
          : [],
      };
    } catch {
      // Ignore corrupt cache row and fall through to live extraction
    }
  }
  return null;
}

export async function writeSourcePreviewCache(
  db: D1Like | undefined,
  sourceUrl: string,
  websiteUrl: string | null | undefined,
  payload: SourceCachePayload,
): Promise<void> {
  if (!db) return;
  if (!(await ensureCacheTable(db))) return;

  const isFallbackOnly = payload.diagnostics.some((d) =>
    [
      "maps_rate_limited_osm_fallback",
      "maps_rate_limited_overture_fallback",
      "maps_rate_limited_partial_fallback",
    ].includes(d.code),
  );
  const ttlMs = isFallbackOnly ? FALLBACK_TTL_MS : FULL_TTL_MS;
  const now = Date.now();
  const expiresAt = now + ttlMs;
  const serialized = JSON.stringify(payload);
  if (serialized.length > 250_000) return;

  const keys = [
    buildSourceCacheKey(sourceUrl, websiteUrl),
    ...buildSecondaryKeys(payload.venue, websiteUrl),
  ];

  for (const key of [...new Set(keys)]) {
    try {
      await db
        .prepare(
          `INSERT INTO source_preview_cache (cache_key, source_url, canonical_url, payload_json, expires_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(cache_key) DO UPDATE SET
             canonical_url = excluded.canonical_url,
             payload_json = excluded.payload_json,
             expires_at = excluded.expires_at,
             updated_at = excluded.updated_at`,
        )
        .bind(
          key,
          sourceUrl.slice(0, 2048),
          (payload.venue.canonicalUrl || "").slice(0, 2048),
          serialized,
          expiresAt,
          now,
        )
        .run();
    } catch {
      // Best-effort cache write; never fail extraction
    }
  }
}
