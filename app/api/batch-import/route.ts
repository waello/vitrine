import { env } from "cloudflare:workers";
import { z } from "zod";
import { getVitrineUser } from "../../vitrine-auth";
import {
  exportMenuDatasetToCsv,
  exportMenuDatasetToJson,
  exportMenuDatasetToJsonl,
  isValidPlaceId,
  placeIdToMapsUrl,
  toFlatMenuDatasetRows,
} from "../../../lib/extractors/maps-menu-scraper";
import {
  getVisionRuntimeStatus,
  readVisionTransportFromEnv,
} from "../../../lib/extractors/vision-menu";
import { runAiVenueAgent } from "../../../lib/pipeline/ai-venue-agent";
import { parseBatchInputs } from "../../../lib/pipeline/batch-runner";
import {
  discoverTunisiaSeeds,
  resolveGovernorateFilter,
  validateDiscoveryKind,
} from "../../../lib/pipeline/discovery";
import { extractSource } from "../../../lib/pipeline/orchestrator";
import { createResilientFetch } from "../../../lib/vitrine-fetcher";
import { parseSidecarUrls } from "../../../lib/vitrine-swarm";
import {
  createImportJob,
  ensureSchema,
  exportVenuesToCsv,
  exportVenuesToJson,
  exportVenuesToJsonl,
  readVenuesFromDb,
  updateImportJob,
  upsertImportJobItem,
  upsertVenue,
  type D1LikeDatabase,
  type D1LikePreparedStatement,
} from "../../../lib/pipeline/persistence";
import {
  ExtractedVenueSchema,
  type BatchInputItem,
  type BatchJobItemStatus,
  type BatchJobStatus,
  type ExtractedMenuItem,
  type ExtractedVenue,
  type ExtractionDiagnostic,
  type MenuVariant,
  type OpeningHoursEntry,
  type SocialLinks,
  type SourcePlatform,
  type TransportOptions,
  type VenueLanguage,
} from "../../../lib/schema/venue-ingestion";
import type { ImportJobItem } from "../../../lib/vitrine";
import {
  database,
  getImportJob,
  getImportJobItems,
  listImportJobs,
  VENUE_FIELDS,
} from "../../../lib/vitrine-db";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 512_000;
const MAX_BATCH_INPUTS = 500;
const MAX_SYNC_EXECUTE = 20;
const MAX_SYNC_CLAMP = 25;
const SYNC_CONCURRENCY = 2;
const PER_ITEM_TIMEOUT_MS = 12_000;
const SQL_IN_CHUNK_SIZE = 80;

const postBodySchema = z.object({
  action: z.enum(["create", "retry-failed", "process-pending"]).optional(),
  jobId: z.string().trim().min(1).max(120).optional(),
  maxItems: z.number().int().min(1).max(MAX_SYNC_CLAMP).optional(),
  maxExecute: z.number().int().min(0).max(MAX_SYNC_CLAMP).optional(),
  name: z.string().trim().max(200).optional(),
  urls: z.array(z.string()).max(MAX_BATCH_INPUTS + 1).optional(),
  placeIds: z.array(z.string().trim().min(1).max(200)).max(MAX_BATCH_INPUTS + 1).optional(),
  csv: z.string().max(MAX_BODY_BYTES).optional(),
  jsonl: z.string().max(MAX_BODY_BYTES).optional(),
  governorate: z.string().trim().max(200).optional(),
  kind: z.string().trim().max(40).optional(),
  publish: z.boolean().optional(),
  visionModel: z.string().trim().min(1).max(120).optional(),
  maxMenuImages: z.number().int().min(1).max(8).optional(),
  menuLanguage: z.string().trim().regex(/^[a-z]{2}(?:-[a-z]{2})?$/i).optional(),
  minConfidence: z.number().min(0).max(1).optional(),
  preferVision: z.boolean().optional(),
  extractionMode: z.enum(["hybrid", "vision_only", "ai_agent"]).optional(),
  agentMaxSteps: z.number().int().min(2).max(10).optional(),
  openaiApiKey: z.string().trim().min(1).max(300).optional(),
});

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

function collectConfiguredSecrets(): string[] {
  const keys = [
    "VITRINE_IG_SESSIONID",
    "VITRINE_SOCIAL_PROXY_URL",
    "GOOGLE_PLACES_API_KEY",
    "VITRINE_VISION_API_KEY",
    "OPENAI_API_KEY",
    "GEMINI_API_KEY",
    "ANTHROPIC_API_KEY",
    "VITRINE_SIDECAR_TOKEN",
  ];
  const out: string[] = [];
  for (const key of keys) {
    const val = readRuntimeEnv(key);
    if (val) out.push(val);
  }
  return out;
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

function buildTransportOptions(overrides?: {
  visionModel?: string;
  maxMenuImages?: number;
  menuLanguage?: string;
  minConfidence?: number;
  preferVision?: boolean;
  extractionMode?: "hybrid" | "vision_only" | "ai_agent";
  agentMaxSteps?: number;
  openaiApiKey?: string;
}): TransportOptions {
  const visionEnv = readVisionTransportFromEnv(readRuntimeEnv);
  return {
    fetch: createResilientFetch(globalThis.fetch),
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
    ...visionEnv,
    ...(overrides?.openaiApiKey
      ? { visionApiKey: overrides.openaiApiKey, visionProvider: "openai" as const }
      : {}),
    ...(overrides?.visionModel ? { visionModel: overrides.visionModel } : {}),
    ...(overrides?.maxMenuImages
      ? { visionMaxImages: overrides.maxMenuImages }
      : {}),
    ...(overrides?.menuLanguage
      ? { visionMenuLanguage: overrides.menuLanguage }
      : {}),
    ...(overrides?.minConfidence !== undefined
      ? { visionMinConfidence: overrides.minConfidence }
      : {}),
    ...(overrides?.preferVision !== undefined
      ? { visionPreferExtraction: overrides.preferVision }
      : {}),
    ...(overrides?.extractionMode
      ? { extractionMode: overrides.extractionMode }
      : {}),
    ...(overrides?.agentMaxSteps
      ? { agentMaxSteps: overrides.agentMaxSteps }
      : {}),
    enableOcr: false,
    timeoutMs:
      overrides?.extractionMode === "ai_agent" ? 35_000 : PER_ITEM_TIMEOUT_MS,
  };
}

function toD1Like(rawDb: D1Database): D1LikeDatabase {
  function wrapStatement(stmt: D1PreparedStatement): D1LikePreparedStatement {
    return {
      bind(...values: unknown[]) {
        return wrapStatement(stmt.bind(...values));
      },
      async first<T = Record<string, unknown>>(): Promise<T | null> {
        return stmt.first<T>();
      },
      async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
        const res = await stmt.all<T>();
        return { results: res.results };
      },
      async run(): Promise<{ success?: boolean; meta?: { changes?: number } }> {
        const res = await stmt.run();
        return {
          success: res.success,
          meta: { changes: res.meta?.changes },
        };
      },
    };
  }

  return {
    prepare(query: string): D1LikePreparedStatement {
      return wrapStatement(rawDb.prepare(query));
    },
    async batch<T = unknown>(
      statements: D1LikePreparedStatement[],
    ): Promise<Array<{ results: T[] }>> {
      const results: Array<{ results: T[] }> = [];
      for (const stmt of statements) {
        const res = await stmt.all<T>();
        results.push({ results: res.results ?? [] });
      }
      return results;
    },
    async exec(query: string): Promise<unknown> {
      return rawDb.exec(query);
    },
  };
}

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function detectPlatformFallback(url: string): string {
  const lower = url.toLowerCase();
  if (
    lower.includes("maps.app.goo.gl") ||
    lower.includes("goo.gl/maps") ||
    lower.includes("google.") && lower.includes("/maps") ||
    lower.includes("g.page") ||
    lower.includes("share.google")
  ) {
    return "google_maps";
  }
  if (lower.includes("instagram.com") || lower.includes("instagr.am")) {
    return "instagram";
  }
  if (lower.includes("tiktok.com")) {
    return "tiktok";
  }
  if (
    lower.includes("linktr.ee") ||
    lower.includes("taplink") ||
    lower.includes("beacons.ai") ||
    lower.includes("lnksy") ||
    lower.includes("me-qr")
  ) {
    return "linkinbio";
  }
  return "website";
}

interface AggregatedJobStats {
  total: number;
  processed: number;
  succeeded: number;
  failed: number;
  skippedDuplicates: number;
  mergedCount: number;
  withMenuCount: number;
  pendingCount: number;
  status: BatchJobStatus;
  byPlatform: Record<string, number>;
  byGovernorate: Record<string, number>;
}

function aggregateJobItems(items: ImportJobItem[]): AggregatedJobStats {
  let processed = 0;
  let succeeded = 0;
  let failed = 0;
  let skippedDuplicates = 0;
  let mergedCount = 0;
  let withMenuCount = 0;
  let pendingCount = 0;
  const byPlatform: Record<string, number> = {};
  const byGovernorate: Record<string, number> = {};

  for (const item of items) {
    if (item.status === "pending" || item.status === "running") {
      pendingCount++;
      continue;
    }
    processed++;
    if (item.status === "succeeded") {
      succeeded++;
      if (item.menu_item_count > 0) withMenuCount++;
    } else if (item.status === "duplicate") {
      succeeded++;
      skippedDuplicates++;
      mergedCount++;
      if (item.menu_item_count > 0) withMenuCount++;
    } else if (item.status === "failed") {
      failed++;
    }

    const plat = item.platform || "unknown";
    byPlatform[plat] = (byPlatform[plat] ?? 0) + 1;
    if (item.governorate) {
      byGovernorate[item.governorate] = (byGovernorate[item.governorate] ?? 0) + 1;
    }
  }

  let status: BatchJobStatus;
  if (pendingCount > 0) {
    status = "running";
  } else if (failed > 0 && succeeded === 0) {
    status = "failed";
  } else if (failed > 0) {
    status = "partial";
  } else {
    status = "completed";
  }

  return {
    total: items.length,
    processed,
    succeeded,
    failed,
    skippedDuplicates,
    mergedCount,
    withMenuCount,
    pendingCount,
    status,
    byPlatform,
    byGovernorate,
  };
}

interface ItemWorkUnit {
  itemId: string;
  inputUrl: string;
  previousAttempts: number;
  hintGovernorate?: string;
  hintCity?: string;
  hintKind?: "cafe" | "restaurant";
  hintWebsite?: string;
}

async function runWorkUnits(params: {
  db: D1LikeDatabase;
  jobId: string;
  owner: string;
  publish: boolean;
  units: ItemWorkUnit[];
  transportOpts: TransportOptions;
  secrets: string[];
}): Promise<void> {
  const { db, jobId, owner, publish, units, transportOpts, secrets } = params;
  if (units.length === 0) return;

  let cursor = 0;
  let commitChain = Promise.resolve();
  const seenSuccessUrls = new Set<string>();

  const enqueueCommit = (fn: () => Promise<void>): Promise<void> => {
    const next = commitChain.then(fn, fn);
    commitChain = next.catch(() => {});
    return next;
  };

  async function worker() {
    while (true) {
      const idx = cursor++;
      if (idx >= units.length) break;
      const unit = units[idx];
      const startedAt = Date.now();

      try {
        const res =
          transportOpts.extractionMode === "ai_agent"
            ? await runAiVenueAgent(unit.inputUrl, {
                maxSteps: transportOpts.agentMaxSteps ?? 6,
                maxMenuImages: transportOpts.visionMaxImages ?? 4,
                menuLanguage: transportOpts.visionMenuLanguage,
                minConfidence: transportOpts.visionMinConfidence,
                visionModel: transportOpts.visionModel,
                timeoutMs: transportOpts.timeoutMs,
                transport: transportOpts,
              })
            : await extractSource(unit.inputUrl, transportOpts);
        const durationMs = Math.max(0, res.durationMs || Date.now() - startedAt);

        await enqueueCommit(async () => {
          if (res.ok && res.venue) {
            const enrichedVenue: ExtractedVenue = {
              ...res.venue,
              governorate: res.venue.governorate ?? unit.hintGovernorate,
              city: res.venue.city ?? unit.hintCity,
              kind: res.venue.kind ?? unit.hintKind ?? "restaurant",
            };

            const upsertRes = await upsertVenue(db, enrichedVenue, {
              owner,
              published: publish,
              redactSecrets: secrets,
            });

            const normInput = unit.inputUrl.trim();
            const isDuplicate =
              upsertRes.action === "merged" || seenSuccessUrls.has(normInput);
            seenSuccessUrls.add(normInput);

            const status: BatchJobItemStatus = isDuplicate
              ? "duplicate"
              : "succeeded";

            await upsertImportJobItem(
              db,
              {
                id: unit.itemId,
                jobId,
                inputUrl: unit.inputUrl,
                canonicalUrl: upsertRes.venue.canonicalUrl,
                platform: upsertRes.venue.platform,
                status,
                attempts: unit.previousAttempts + 1,
                venueId: upsertRes.venueId,
                dedupeKey: upsertRes.dedupeKey,
                governorate: upsertRes.venue.governorate ?? unit.hintGovernorate ?? "",
                menuItemCount: upsertRes.menuCount,
                resultJson: JSON.stringify(upsertRes.venue),
                diagnostics: res.diagnostics,
                error: "",
                durationMs,
              },
              secrets,
            );
          } else {
            const primaryDiag = res.diagnostics[0];
            const errMsg =
              primaryDiag?.message ||
              "Extraction did not produce a valid venue record.";
            await upsertImportJobItem(
              db,
              {
                id: unit.itemId,
                jobId,
                inputUrl: unit.inputUrl,
                canonicalUrl: "",
                platform: detectPlatformFallback(unit.inputUrl),
                status: "failed",
                attempts: unit.previousAttempts + 1,
                venueId: null,
                dedupeKey: null,
                governorate: unit.hintGovernorate ?? "",
                menuItemCount: 0,
                resultJson: null,
                diagnostics: res.diagnostics.length
                  ? res.diagnostics
                  : [
                      {
                        stage: "extract",
                        code: "extraction_failed",
                        message: errMsg,
                        recoverable: true,
                      },
                    ],
                error: errMsg,
                durationMs,
              },
              secrets,
            );
          }
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Unexpected extraction error.";
        const durationMs = Math.max(0, Date.now() - startedAt);
        await enqueueCommit(async () => {
          await upsertImportJobItem(
            db,
            {
              id: unit.itemId,
              jobId,
              inputUrl: unit.inputUrl,
              canonicalUrl: "",
              platform: detectPlatformFallback(unit.inputUrl),
              status: "failed",
              attempts: unit.previousAttempts + 1,
              venueId: null,
              dedupeKey: null,
              governorate: unit.hintGovernorate ?? "",
              menuItemCount: 0,
              resultJson: null,
              diagnostics: [
                {
                  stage: "batch",
                  code: "unexpected_error",
                  message,
                  recoverable: true,
                },
              ],
              error: message,
              durationMs,
            },
            secrets,
          );
        });
      }
    }
  }

  const poolSize = Math.min(SYNC_CONCURRENCY, units.length);
  await Promise.all(Array.from({ length: poolSize }, () => worker()));
  await commitChain;
}

interface RawDbVenueRow {
  id: string;
  slug: string;
  name: string;
  kind: string;
  source: string;
  description: string;
  address: string;
  phone: string;
  photo: string;
  currency: string;
  latitude: number | null;
  longitude: number | null;
  governorate: string | null;
  city: string | null;
  place_id: string | null;
  maps_cid: string | null;
  maps_ftid: string | null;
  website_url: string | null;
  instagram_url: string | null;
  tiktok_url: string | null;
  facebook_url: string | null;
  rating: number | null;
  review_count: number | null;
  hours_json: string | null;
  language: string;
  dedupe_key: string | null;
  source_metadata_json: string | null;
}

interface RawDbMenuRow {
  id: string;
  venue: string;
  name: string;
  category: string;
  details: string;
  price: number;
  tags: string;
  photo: string;
  variants_json: string | null;
  confidence: number | null;
  sort_order: number;
}

interface StoredSourceMeta {
  platform?: SourcePlatform;
  sourceUrl?: string;
  canonicalUrl?: string;
  dedupeKeys?: string[];
  photos?: string[];
  gallery?: string[];
  reviews?: string[];
  socialLinks?: SocialLinks;
  menuUrl?: string;
  diagnostics?: ExtractionDiagnostic[];
  menuMeta?: Array<{
    index: number;
    priceIsNull?: boolean;
    priceText?: string;
    currency?: string;
    sourceUrl?: string;
  }>;
}

function reconstructVenueFromRows(
  row: RawDbVenueRow,
  menuRows: RawDbMenuRow[],
): ExtractedVenue {
  const meta = safeParseJson<StoredSourceMeta>(row.source_metadata_json, {});
  const hours = safeParseJson<OpeningHoursEntry[] | undefined>(
    row.hours_json,
    undefined,
  );
  const language: VenueLanguage =
    row.language === "ar" || row.language === "fr" || row.language === "en"
      ? row.language
      : "fr";
  const kind = row.kind === "cafe" ? "cafe" : "restaurant";
  const platform: SourcePlatform = meta.platform ?? "website";
  const sourceUrl = meta.sourceUrl || row.source || `https://vitrine.tn/s/${row.slug}`;
  const canonicalUrl = meta.canonicalUrl || sourceUrl;

  const socialLinks: SocialLinks = {
    ...(meta.socialLinks ?? {}),
    ...(row.website_url ? { website: row.website_url } : {}),
    ...(row.instagram_url ? { instagram: row.instagram_url } : {}),
    ...(row.tiktok_url ? { tiktok: row.tiktok_url } : {}),
    ...(row.facebook_url ? { facebook: row.facebook_url } : {}),
  };

  const photos = Array.isArray(meta.photos) && meta.photos.length > 0
    ? meta.photos
    : row.photo && /^https?:\/\//i.test(row.photo)
      ? [row.photo]
      : [];

  const menuMetaByIndex = new Map<
    number,
    NonNullable<StoredSourceMeta["menuMeta"]>[number]
  >();
  if (Array.isArray(meta.menuMeta)) {
    for (const entry of meta.menuMeta) {
      menuMetaByIndex.set(entry.index, entry);
    }
  }

  const menu: ExtractedMenuItem[] = menuRows.map((m, idx) => {
    const mm = menuMetaByIndex.get(idx);
    const variants = safeParseJson<MenuVariant[] | undefined>(
      m.variants_json,
      undefined,
    );
    const tags = m.tags
      ? m.tags
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean)
      : undefined;
    return {
      name: m.name,
      category: m.category || "Menu",
      ...(m.details ? { details: m.details } : {}),
      priceMillimes: mm?.priceIsNull ? null : Number(m.price ?? 0),
      ...(mm?.priceText ? { priceText: mm.priceText } : {}),
      currency: mm?.currency || row.currency || "TND",
      ...(variants?.length ? { variants } : {}),
      ...(tags?.length ? { tags } : {}),
      ...(m.photo && /^https?:\/\//i.test(m.photo) ? { photoUrl: m.photo } : {}),
      ...(mm?.sourceUrl ? { sourceUrl: mm.sourceUrl } : {}),
      ...(typeof m.confidence === "number" ? { confidence: m.confidence } : {}),
    };
  });

  const dedupeKeys = Array.isArray(meta.dedupeKeys) && meta.dedupeKeys.length > 0
    ? meta.dedupeKeys
    : row.dedupe_key
      ? [row.dedupe_key]
      : [];

  return {
    name: row.name,
    kind,
    sourceUrl,
    canonicalUrl,
    platform,
    ...(row.place_id ? { placeId: row.place_id } : {}),
    ...(row.maps_cid ? { cid: row.maps_cid } : {}),
    ...(row.maps_ftid ? { featureId: row.maps_ftid } : {}),
    ...(row.description ? { description: row.description } : {}),
    ...(row.address ? { address: row.address } : {}),
    ...(row.governorate ? { governorate: row.governorate } : {}),
    ...(row.city ? { city: row.city } : {}),
    ...(typeof row.latitude === "number" ? { latitude: row.latitude } : {}),
    ...(typeof row.longitude === "number" ? { longitude: row.longitude } : {}),
    ...(row.phone ? { phone: row.phone } : {}),
    ...(typeof row.rating === "number" ? { rating: row.rating } : {}),
    ...(typeof row.review_count === "number" ? { reviewCount: row.review_count } : {}),
    language,
    currency: row.currency || "TND",
    ...(Array.isArray(hours) && hours.length > 0 ? { hours } : {}),
    photos,
    gallery: Array.isArray(meta.gallery) ? meta.gallery : [],
    reviews: Array.isArray(meta.reviews) ? meta.reviews : [],
    socialLinks,
    ...(meta.menuUrl ? { menuUrl: meta.menuUrl } : {}),
    menu,
    dedupeKeys,
    diagnostics: Array.isArray(meta.diagnostics) ? meta.diagnostics : [],
  };
}

async function readVenuesForJob(
  db: D1LikeDatabase,
  items: ImportJobItem[],
): Promise<ExtractedVenue[]> {
  const venueIds: string[] = [];
  const seenIds = new Set<string>();
  const fallbackVenues: ExtractedVenue[] = [];

  for (const item of items) {
    if (item.venue_id) {
      if (!seenIds.has(item.venue_id)) {
        seenIds.add(item.venue_id);
        venueIds.push(item.venue_id);
      }
    } else if (item.result_json) {
      const parsed = ExtractedVenueSchema.safeParse(
        safeParseJson<unknown>(item.result_json, null),
      );
      if (parsed.success) {
        fallbackVenues.push(parsed.data);
      }
    }
  }

  if (venueIds.length === 0) {
    return fallbackVenues;
  }

  const venueRows: RawDbVenueRow[] = [];
  const menuRows: RawDbMenuRow[] = [];

  for (let i = 0; i < venueIds.length; i += SQL_IN_CHUNK_SIZE) {
    const chunk = venueIds.slice(i, i + SQL_IN_CHUNK_SIZE);
    const placeholders = chunk.map(() => "?").join(", ");
    const vRes = await db
      .prepare(`SELECT ${VENUE_FIELDS} FROM venues WHERE id IN (${placeholders})`)
      .bind(...chunk)
      .all<RawDbVenueRow>();
    venueRows.push(...vRes.results);

    const mRes = await db
      .prepare(
        `SELECT id, venue, name, category, details, price, tags, photo, variants_json, confidence, sort_order
         FROM menu WHERE venue IN (${placeholders}) ORDER BY sort_order ASC, rowid ASC`,
      )
      .bind(...chunk)
      .all<RawDbMenuRow>();
    menuRows.push(...mRes.results);
  }

  const menusByVenue = new Map<string, RawDbMenuRow[]>();
  for (const m of menuRows) {
    const list = menusByVenue.get(m.venue);
    if (list) list.push(m);
    else menusByVenue.set(m.venue, [m]);
  }

  const venueById = new Map<string, RawDbVenueRow>();
  for (const v of venueRows) {
    venueById.set(v.id, v);
  }

  const ordered: ExtractedVenue[] = [];
  for (const id of venueIds) {
    const row = venueById.get(id);
    if (row) {
      ordered.push(reconstructVenueFromRows(row, menusByVenue.get(id) ?? []));
    }
  }

  return [...ordered, ...fallbackVenues];
}

function serializeItemsForResponse(items: ImportJobItem[]) {
  return items.map((item) => ({
    ...item,
    diagnostics: safeParseJson<ExtractionDiagnostic[]>(item.diagnostics_json, []),
  }));
}

async function finalizeJobState(db: D1LikeDatabase, jobId: string) {
  const allItems = await getImportJobItems(jobId);
  const stats = aggregateJobItems(allItems);
  const now = Date.now();
  const summary = {
    byPlatform: stats.byPlatform,
    byGovernorate: stats.byGovernorate,
    pendingCount: stats.pendingCount,
  };
  await updateImportJob(db, jobId, {
    status: stats.status,
    total: stats.total,
    processed: stats.processed,
    succeeded: stats.succeeded,
    failed: stats.failed,
    skippedDuplicates: stats.skippedDuplicates,
    mergedCount: stats.mergedCount,
    withMenuCount: stats.withMenuCount,
    summaryJson: JSON.stringify(summary),
    updatedAt: now,
    completedAt: stats.pendingCount === 0 ? now : null,
  });
  return { stats, summary, allItems };
}

export async function GET(request: Request) {
  const user = await getVitrineUser();
  if (!user) {
    return json(
      { error: "Sign in as an administrator to view batch imports." },
      401,
    );
  }
  if (user.role !== "admin") {
    return json({ error: "Admin access required." }, 403);
  }

  const db = toD1Like(database());
  await ensureSchema(db);

  const searchParams = new URL(request.url).searchParams;
  const jobId = searchParams.get("jobId")?.trim() || "";
  const format = searchParams.get("format")?.trim().toLowerCase() || "";
  const dataset = searchParams.get("dataset")?.trim().toLowerCase() || "";

  if (format) {
    if (format !== "csv" && format !== "json" && format !== "jsonl") {
      return json(
        { error: "Unsupported export format. Use csv, json, or jsonl." },
        400,
      );
    }

    let venues: ExtractedVenue[];
    let fileSlug = dataset === "menus" ? "tunisia-menus" : "tunisia-catalog";
    if (jobId) {
      const job = await getImportJob(jobId);
      if (!job) {
        return json({ error: "Batch import job not found." }, 404);
      }
      const items = await getImportJobItems(jobId);
      venues = await readVenuesForJob(db, items);
      const safeId =
        jobId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || "export";
      fileSlug = dataset === "menus" ? `batch-${safeId}-menus` : `batch-${safeId}`;
    } else {
      venues = await readVenuesFromDb(db);
    }

    let body: string;
    let contentType: string;
    let ext: string;
    if (dataset === "menus") {
      const menuRows = toFlatMenuDatasetRows(venues);
      if (format === "csv") {
        body = exportMenuDatasetToCsv(menuRows);
        contentType = "text/csv; charset=utf-8";
        ext = "csv";
      } else if (format === "jsonl") {
        body = exportMenuDatasetToJsonl(menuRows);
        contentType = "application/x-ndjson; charset=utf-8";
        ext = "jsonl";
      } else {
        body = exportMenuDatasetToJson(menuRows);
        contentType = "application/json; charset=utf-8";
        ext = "json";
      }
    } else if (format === "csv") {
      body = exportVenuesToCsv(venues);
      contentType = "text/csv; charset=utf-8";
      ext = "csv";
    } else if (format === "jsonl") {
      body = exportVenuesToJsonl(venues);
      contentType = "application/x-ndjson; charset=utf-8";
      ext = "jsonl";
    } else {
      body = exportVenuesToJson(venues);
      contentType = "application/json; charset=utf-8";
      ext = "json";
    }

    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `attachment; filename="${fileSlug}.${ext}"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  if (jobId) {
    const job = await getImportJob(jobId);
    if (!job) {
      return json({ error: "Batch import job not found." }, 404);
    }
    const items = await getImportJobItems(jobId);
    return json({
      jobId: job.id,
      status: job.status,
      total: job.total,
      job,
      summary: safeParseJson<Record<string, unknown>>(job.summary_json, {}),
      items: serializeItemsForResponse(items),
    });
  }

  const rawLimit = Number(searchParams.get("limit") ?? "50");
  const limit = Number.isFinite(rawLimit) ? clamp(rawLimit, 1, 200) : 50;
  const jobs = await listImportJobs(limit);
  return json({
    vision: getVisionRuntimeStatus(readRuntimeEnv),
    jobs: jobs.map((job) => ({
      ...job,
      summary: safeParseJson<Record<string, unknown>>(job.summary_json, {}),
    })),
  });
}

export async function POST(request: Request) {
  const expectedOrigin = new URL(request.url).origin;
  const origin = request.headers.get("origin");
  if (origin !== null && origin !== expectedOrigin) {
    return json({ error: "Invalid request origin." }, 403);
  }

  const user = await getVitrineUser();
  if (!user) {
    return json(
      { error: "Sign in as an administrator to start a batch import." },
      401,
    );
  }
  if (user.role !== "admin") {
    return json({ error: "Admin access required." }, 403);
  }

  if (origin !== expectedOrigin) {
    return json({ error: "Invalid request origin." }, 403);
  }

  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) {
    return json({ error: "Batch payload exceeds the 512 KB limit." }, 413);
  }

  const raw = await request.text().catch(() => "");
  if (raw.length > MAX_BODY_BYTES) {
    return json({ error: "Batch payload exceeds the 512 KB limit." }, 413);
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(raw);
  } catch {
    return json({ error: "Invalid JSON body." }, 400);
  }

  const parsed = postBodySchema.safeParse(parsedRaw);
  if (!parsed.success) {
    return json(
      { error: "Invalid batch import payload.", details: parsed.error.issues },
      400,
    );
  }

  const data = parsed.data;
  const db = toD1Like(database());
  await ensureSchema(db);

  const transportOpts = buildTransportOptions({
    visionModel: data.visionModel,
    maxMenuImages: data.maxMenuImages,
    menuLanguage: data.menuLanguage,
    minConfidence: data.minConfidence,
    preferVision: data.preferVision,
    extractionMode: data.extractionMode,
    agentMaxSteps: data.agentMaxSteps,
    openaiApiKey: data.openaiApiKey,
  });
  const secrets = collectConfiguredSecrets();
  if (data.openaiApiKey && data.openaiApiKey.length >= 4) {
    secrets.push(data.openaiApiKey);
  }

  if (data.action === "retry-failed" || data.action === "process-pending") {
    if (!data.jobId) {
      return json({ error: "jobId is required for this action." }, 400);
    }
    const job = await getImportJob(data.jobId);
    if (!job) {
      return json({ error: "Batch import job not found." }, 404);
    }

    const targetStatus = data.action === "retry-failed" ? "failed" : "pending";
    const maxItems = clamp(data.maxItems ?? MAX_SYNC_EXECUTE, 1, MAX_SYNC_CLAMP);
    const existingItems = await getImportJobItems(data.jobId);
    const selected = existingItems
      .filter((item) => item.status === targetStatus)
      .slice(0, maxItems);

    if (selected.length === 0) {
      const stats = aggregateJobItems(existingItems);
      return json({
        jobId: job.id,
        status: job.status,
        total: job.total,
        processed: job.processed,
        succeeded: job.succeeded,
        failed: job.failed,
        skippedDuplicates: job.skipped_duplicates,
        mergedCount: job.merged_count,
        withMenuCount: job.with_menu_count,
        pendingCount: stats.pendingCount,
        retried: 0,
        items: serializeItemsForResponse(existingItems),
        summary: safeParseJson<Record<string, unknown>>(job.summary_json, {}),
        message:
          data.action === "retry-failed"
            ? "No failed items to retry."
            : "No pending items remaining.",
      });
    }

    const units: ItemWorkUnit[] = selected.map((item) => ({
      itemId: item.id,
      inputUrl: item.input_url,
      previousAttempts: item.attempts,
      hintGovernorate: item.governorate || job.governorate || undefined,
    }));

    await runWorkUnits({
      db,
      jobId: job.id,
      owner: user.userId,
      publish: Boolean(data.publish),
      units,
      transportOpts,
      secrets,
    });

    const { stats, summary, allItems } = await finalizeJobState(db, job.id);
    return json({
      jobId: job.id,
      status: stats.status,
      total: stats.total,
      processed: stats.processed,
      succeeded: stats.succeeded,
      failed: stats.failed,
      skippedDuplicates: stats.skippedDuplicates,
      mergedCount: stats.mergedCount,
      withMenuCount: stats.withMenuCount,
      pendingCount: stats.pendingCount,
      retried: selected.length,
      items: serializeItemsForResponse(allItems),
      summary,
    });
  }

  // Mode C: Create a new batch job
  let canonicalGovernorate = "";
  if (data.governorate && data.governorate.trim().length > 0) {
    try {
      const matched = resolveGovernorateFilter(data.governorate);
      canonicalGovernorate =
        matched.length === 1 ? matched[0].name : data.governorate.trim();
    } catch (err) {
      return json(
        {
          error:
            err instanceof Error
              ? err.message
              : "Unknown Tunisia governorate.",
        },
        400,
      );
    }
  }

  let validatedKind: "cafe" | "restaurant" | "all" = "all";
  if (data.kind && data.kind.trim().length > 0) {
    try {
      validatedKind = validateDiscoveryKind(data.kind);
    } catch (err) {
      return json(
        {
          error: err instanceof Error ? err.message : "Invalid business kind.",
        },
        400,
      );
    }
  }

  const collectedItems: BatchInputItem[] = [];
  const parseErrors: Array<{ line: number; raw: string; error: string }> = [];
  let sourceType = "urls";

  if (Array.isArray(data.urls) && data.urls.length > 0) {
    for (let i = 0; i < data.urls.length; i++) {
      const trimmed = data.urls[i].trim();
      if (!trimmed) continue;
      if (trimmed.length > 2048) {
        parseErrors.push({
          line: i + 1,
          raw: trimmed.slice(0, 200),
          error: "URL exceeds maximum length of 2048 characters.",
        });
        continue;
      }
      const normalizedUrl =
        !trimmed.includes("://") && /^ChIJ[A-Za-z0-9_-]{6,}$/.test(trimmed)
          ? placeIdToMapsUrl(trimmed)
          : trimmed;
      collectedItems.push({
        url: normalizedUrl,
        ...(canonicalGovernorate && canonicalGovernorate.toLowerCase() !== "all"
          ? { governorate: canonicalGovernorate }
          : {}),
        ...(validatedKind !== "all" ? { kind: validatedKind } : {}),
      });
    }
  }

  if (Array.isArray(data.placeIds) && data.placeIds.length > 0) {
    sourceType = collectedItems.length > 0 ? "mixed" : "place_ids";
    for (let i = 0; i < data.placeIds.length; i++) {
      const rawId = data.placeIds[i].trim();
      if (!rawId) continue;
      if (!isValidPlaceId(rawId)) {
        parseErrors.push({
          line: i + 1,
          raw: rawId.slice(0, 200),
          error: "Invalid Google Maps Place ID.",
        });
        continue;
      }
      collectedItems.push({
        url: placeIdToMapsUrl(rawId),
        ...(canonicalGovernorate && canonicalGovernorate.toLowerCase() !== "all"
          ? { governorate: canonicalGovernorate }
          : {}),
        ...(validatedKind !== "all" ? { kind: validatedKind } : {}),
      });
    }
  }

  if (data.csv && data.csv.trim().length > 0) {
    sourceType = collectedItems.length > 0 ? "mixed" : "csv";
    try {
      const parsedCsv = parseBatchInputs(data.csv, "csv");
      for (const item of parsedCsv.items) {
        collectedItems.push({
          ...item,
          governorate:
            item.governorate ||
            (canonicalGovernorate && canonicalGovernorate.toLowerCase() !== "all"
              ? canonicalGovernorate
              : undefined),
          kind: item.kind ?? (validatedKind !== "all" ? validatedKind : undefined),
        });
      }
      parseErrors.push(...parsedCsv.parseErrors);
    } catch (err) {
      return json(
        {
          error:
            err instanceof Error ? err.message : "Could not parse CSV input.",
        },
        400,
      );
    }
  }

  if (data.jsonl && data.jsonl.trim().length > 0) {
    sourceType = collectedItems.length > 0 ? "mixed" : "jsonl";
    try {
      const parsedJsonl = parseBatchInputs(data.jsonl, "jsonl");
      for (const item of parsedJsonl.items) {
        collectedItems.push({
          ...item,
          governorate:
            item.governorate ||
            (canonicalGovernorate && canonicalGovernorate.toLowerCase() !== "all"
              ? canonicalGovernorate
              : undefined),
          kind: item.kind ?? (validatedKind !== "all" ? validatedKind : undefined),
        });
      }
      parseErrors.push(...parsedJsonl.parseErrors);
    } catch (err) {
      return json(
        {
          error:
            err instanceof Error ? err.message : "Could not parse JSONL input.",
        },
        400,
      );
    }
  }

  if (
    collectedItems.length === 0 &&
    parseErrors.length === 0 &&
    canonicalGovernorate
  ) {
    sourceType = "discovery";
    const seedLimit = clamp(data.maxExecute ?? MAX_SYNC_EXECUTE, 1, 100);
    const seeds = discoverTunisiaSeeds({
      governorate: canonicalGovernorate,
      kind: validatedKind,
      limit: seedLimit,
    });
    for (const seed of seeds) {
      collectedItems.push({
        id: seed.id,
        url: seed.url,
        name: seed.name,
        governorate: seed.governorate,
        city: seed.city,
        kind: seed.kind,
        website: seed.website,
      });
    }
  }

  const total = collectedItems.length + parseErrors.length;
  if (total === 0) {
    return json(
      {
        error:
          "Provide at least one URL, CSV file, JSONL input, or Tunisia governorate.",
      },
      400,
    );
  }
  if (total > MAX_BATCH_INPUTS) {
    return json(
      {
        error: `Maximum ${MAX_BATCH_INPUTS} URLs per batch request. Use scripts/tunisia-ingest.mjs CLI for larger runs.`,
      },
      400,
    );
  }

  const jobId = crypto.randomUUID();
  const now = Date.now();
  const jobName = data.name?.trim() || "Tunisia Batch Import";
  const syncLimit =
    data.maxExecute === 0
      ? 0
      : clamp(data.maxExecute ?? MAX_SYNC_EXECUTE, 1, MAX_SYNC_CLAMP);

  await createImportJob(db, {
    id: jobId,
    owner: user.userId,
    name: jobName,
    sourceType,
    governorate: canonicalGovernorate,
    status: "running",
    total,
    configJson: JSON.stringify({
      publish: Boolean(data.publish),
      governorate: canonicalGovernorate || undefined,
      kind: validatedKind,
      syncLimit,
    }),
    createdAt: now,
    updatedAt: now,
  });

  // Record parse errors immediately as failed items
  for (const errRow of parseErrors) {
    await upsertImportJobItem(
      db,
      {
        id: crypto.randomUUID(),
        jobId,
        inputUrl: errRow.raw.slice(0, 2048) || "(invalid row)",
        canonicalUrl: "",
        platform: "",
        status: "failed",
        attempts: 1,
        venueId: null,
        dedupeKey: null,
        governorate: canonicalGovernorate,
        menuItemCount: 0,
        resultJson: null,
        diagnostics: [
          {
            stage: "parse",
            code: "invalid_batch_row",
            message: errRow.error,
            recoverable: false,
          },
        ],
        error: errRow.error,
        durationMs: 0,
        createdAt: now,
        updatedAt: now,
      },
      secrets,
    );
  }

  const immediateItems = collectedItems.slice(0, syncLimit);
  const deferredItems = collectedItems.slice(syncLimit);

  // Pre-create work units with stable UUIDs so DB item count always matches total
  const units: ItemWorkUnit[] = immediateItems.map((item) => ({
    itemId: crypto.randomUUID(),
    inputUrl: item.url,
    previousAttempts: 0,
    hintGovernorate: item.governorate || canonicalGovernorate || undefined,
    hintCity: item.city,
    hintKind: item.kind,
    hintWebsite: item.website,
  }));

  for (const item of deferredItems) {
    await upsertImportJobItem(
      db,
      {
        id: crypto.randomUUID(),
        jobId,
        inputUrl: item.url,
        canonicalUrl: "",
        platform: detectPlatformFallback(item.url),
        status: "pending",
        attempts: 0,
        venueId: null,
        dedupeKey: null,
        governorate: item.governorate || canonicalGovernorate || "",
        menuItemCount: 0,
        resultJson: null,
        diagnostics: [],
        error: "",
        durationMs: 0,
        createdAt: now,
        updatedAt: now,
      },
      secrets,
    );
  }

  await runWorkUnits({
    db,
    jobId,
    owner: user.userId,
    publish: Boolean(data.publish),
    units,
    transportOpts,
    secrets,
  });

  const { stats, summary, allItems } = await finalizeJobState(db, jobId);

  return json({
    jobId,
    status: stats.status,
    total: stats.total,
    processed: stats.processed,
    succeeded: stats.succeeded,
    failed: stats.failed,
    skippedDuplicates: stats.skippedDuplicates,
    mergedCount: stats.mergedCount,
    withMenuCount: stats.withMenuCount,
    pendingCount: stats.pendingCount,
    items: serializeItemsForResponse(allItems),
    summary,
  });
}
