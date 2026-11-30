import { z } from "zod";
import {
  runAiVenueAgent,
  type AiAgentTraceStep,
} from "../pipeline/ai-venue-agent";
import { extractSource } from "../pipeline/orchestrator";
import { discoverTunisiaSeeds } from "../pipeline/discovery";
import {
  type ExtractedMenuItem,
  type ExtractedVenue,
  type ExtractionDiagnostic,
  type MenuVariant,
  type TransportOptions,
} from "../schema/venue-ingestion";
import { detectLanguage, normalizeMultilingualText } from "../tunisia/normalize";
import { resolveInternalOcrRunner } from "./ocr-node";
import {
  extractMenuHybrid,
  extractMenuWithVision,
  resolveVisionConfig,
  type VisionImageInput,
  type VisionProvider,
} from "./vision-menu";

const PLACE_ID_RE = /^[A-Za-z0-9_-]{10,200}$/;

export type MenuScraperMode = "hybrid" | "ai_agent" | "vision_only";

export const InlineMenuImageSchema = z.object({
  base64: z.string().min(1).max(14_000_000),
  mimeType: z
    .string()
    .trim()
    .regex(/^image\/[a-z0-9.+-]+$/i)
    .optional(),
  label: z.string().trim().max(200).optional(),
});

export const MapsMenuScraperInputSchema = z.object({
  startUrls: z.array(z.string().trim().min(1).max(2048)).max(50).optional(),
  placeIds: z.array(z.string().trim().min(1).max(200)).max(50).optional(),
  textQueries: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
  imageUrls: z.array(z.string().trim().min(1).max(2048)).max(16).optional(),
  inlineImages: z.array(InlineMenuImageSchema).max(8).optional(),
  placeName: z.string().trim().max(200).optional(),
  mode: z.enum(["hybrid", "ai_agent", "vision_only"]).default("hybrid"),
  agentMaxSteps: z.number().int().min(2).max(10).default(6),
  maxPlacesPerQuery: z.number().int().min(1).max(60).default(5),
  maxMenuImages: z.number().int().min(1).max(8).default(4),
  maxItems: z.number().int().min(1).max(250).default(100),
  menuLanguage: z
    .string()
    .trim()
    .regex(/^[a-z]{2}(?:-[a-z]{2})?$/i)
    .optional(),
  defaultCurrency: z.string().trim().min(3).max(6).default("TND"),
  minConfidence: z.number().min(0).max(1).default(0),
  preferVision: z.boolean().default(true),
  visionModel: z.string().trim().min(1).max(120).optional(),
  saveToCatalog: z.boolean().default(false),
});

export type MapsMenuScraperInput = z.input<typeof MapsMenuScraperInputSchema>;
export type ParsedMapsMenuScraperInput = z.infer<typeof MapsMenuScraperInputSchema>;

export interface MenuScraperDatasetRow {
  placeId: string | null;
  placeName: string;
  placeUrl: string;
  category: string | null;
  name: string;
  description: string | null;
  price: number | null;
  currency: string | null;
  priceText: string | null;
  language: string;
  confidence: number;
  menuImageUrl: string | null;
  scrapedAt: string;
  variants?: MenuVariant[];
}

export interface MapsMenuScraperAgentRunTrace {
  target: string;
  summary: string;
  steps: AiAgentTraceStep[];
}

export interface MapsMenuScraperStats {
  mode: MenuScraperMode;
  placesRequested: number;
  placesScraped: number;
  placesWithMenu: number;
  photosAnalyzed: number;
  ocrPhotosProcessed: number;
  textLlmCalls: number;
  visionPhotosAnalyzed: number;
  agentSteps: number;
  itemsExtracted: number;
  averageConfidence: number;
  provider: VisionProvider | null;
  model: string | null;
  durationMs: number;
}

export interface MapsMenuScraperResult {
  ok: boolean;
  items: MenuScraperDatasetRow[];
  venues: ExtractedVenue[];
  agentTrace: MapsMenuScraperAgentRunTrace[];
  stats: MapsMenuScraperStats;
  diagnostics: ExtractionDiagnostic[];
}

export function isValidPlaceId(raw: string): boolean {
  return PLACE_ID_RE.test(raw.trim());
}

export function placeIdToMapsUrl(placeId: string): string {
  const clean = placeId.trim();
  const url = new URL("https://www.google.com/maps/search/");
  url.searchParams.set("api", "1");
  url.searchParams.set("query", "Google");
  url.searchParams.set("query_place_id", clean);
  return url.href;
}

export function millimesToDecimalPrice(
  priceMillimes: number | null | undefined,
): number | null {
  if (typeof priceMillimes !== "number" || !Number.isFinite(priceMillimes)) {
    return null;
  }
  return Math.round(priceMillimes) / 1000;
}

function formatFallbackPriceText(
  price: number | null,
  currency: string | null,
): string | null {
  if (price === null) return null;
  const cur = (currency || "TND").toUpperCase();
  if (cur === "TND") return `${price.toFixed(3)} DT`;
  if (cur === "USD") return `$${price.toFixed(2)}`;
  if (cur === "EUR") return `€${price.toFixed(2)}`;
  if (cur === "GBP") return `£${price.toFixed(2)}`;
  return `${price.toFixed(2)} ${cur}`;
}

function menuItemToDatasetRow(
  item: ExtractedMenuItem,
  place: { placeId: string | null; placeName: string; placeUrl: string },
  fallbackScrapedAt: string,
  fallbackLanguage?: string,
): MenuScraperDatasetRow {
  const price = millimesToDecimalPrice(item.priceMillimes);
  const currency = item.currency?.trim() ? item.currency.trim().toUpperCase() : null;
  const priceText =
    item.priceText?.trim() || formatFallbackPriceText(price, currency);
  const language =
    item.language?.trim().toLowerCase().slice(0, 2) ||
    detectLanguage([item.name, item.details].filter(Boolean).join(" ")) ||
    fallbackLanguage?.trim().toLowerCase().slice(0, 2) ||
    "fr";
  const confidence =
    typeof item.confidence === "number" && Number.isFinite(item.confidence)
      ? Math.max(0, Math.min(1, Math.round(item.confidence * 100) / 100))
      : 0.85;

  return {
    placeId: place.placeId,
    placeName: place.placeName,
    placeUrl: place.placeUrl,
    category: item.category?.trim() ? item.category.trim() : null,
    name: item.name.trim(),
    description: item.details?.trim() ? item.details.trim() : null,
    price,
    currency,
    priceText,
    language,
    confidence,
    menuImageUrl: item.menuImageUrl ?? item.sourceUrl ?? item.photoUrl ?? null,
    scrapedAt: item.scrapedAt || fallbackScrapedAt,
    ...(item.variants?.length ? { variants: item.variants } : {}),
  };
}

function dedupeDatasetRows(
  rows: readonly MenuScraperDatasetRow[],
  maxPerPlace: number,
  minConfidence: number,
): MenuScraperDatasetRow[] {
  const out: MenuScraperDatasetRow[] = [];
  const indexByKey = new Map<string, number>();
  const countByPlace = new Map<string, number>();

  for (const row of rows) {
    if (row.confidence < minConfidence) continue;
    const placeKey = (row.placeId || row.placeUrl || row.placeName).toLowerCase();
    const priceKey =
      row.price !== null
        ? String(row.price)
        : `text:${normalizeMultilingualText(row.priceText ?? "")}`;
    const itemKey = `${placeKey}::${normalizeMultilingualText(row.name)}::${priceKey}`;

    const existingIdx = indexByKey.get(itemKey);
    if (existingIdx !== undefined) {
      const existing = out[existingIdx];
      const existingScore =
        existing.confidence +
        (existing.description ? 0.05 : 0) +
        (existing.variants?.length ? 0.05 : 0);
      const nextScore =
        row.confidence +
        (row.description ? 0.05 : 0) +
        (row.variants?.length ? 0.05 : 0);
      if (nextScore >= existingScore) {
        out[existingIdx] = {
          ...existing,
          ...row,
          description: row.description ?? existing.description,
          menuImageUrl: row.menuImageUrl ?? existing.menuImageUrl,
          variants: row.variants?.length ? row.variants : existing.variants,
        };
      }
      continue;
    }

    const currentPlaceCount = countByPlace.get(placeKey) ?? 0;
    if (currentPlaceCount >= maxPerPlace) continue;

    indexByKey.set(itemKey, out.length);
    countByPlace.set(placeKey, currentPlaceCount + 1);
    out.push(row);
  }

  return out;
}

export function toFlatMenuDatasetRows(
  venues: readonly ExtractedVenue[],
  opts?: {
    maxItemsPerPlace?: number;
    minConfidence?: number;
    scrapedAt?: string;
  },
): MenuScraperDatasetRow[] {
  const nowIso = opts?.scrapedAt || new Date().toISOString();
  const maxPerPlace = Math.max(1, opts?.maxItemsPerPlace ?? 250);
  const minConfidence = Math.max(0, Math.min(1, opts?.minConfidence ?? 0));
  const rawRows: MenuScraperDatasetRow[] = [];

  for (const venue of venues) {
    const place = {
      placeId: venue.placeId ?? null,
      placeName: venue.name,
      placeUrl: venue.canonicalUrl || venue.sourceUrl,
    };
    const fallbackMenuPhoto = venue.gallery[0] ?? venue.photos[0] ?? null;
    for (const item of venue.menu ?? []) {
      const row = menuItemToDatasetRow(item, place, nowIso, venue.language);
      if (!row.menuImageUrl && fallbackMenuPhoto) {
        row.menuImageUrl = fallbackMenuPhoto;
      }
      rawRows.push(row);
    }
  }

  return dedupeDatasetRows(rawRows, maxPerPlace, minConfidence);
}

const MENU_DATASET_CSV_HEADERS = [
  "placeId",
  "placeName",
  "placeUrl",
  "category",
  "name",
  "description",
  "price",
  "currency",
  "priceText",
  "language",
  "confidence",
  "menuImageUrl",
  "scrapedAt",
] as const;

function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? "" : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportMenuDatasetToCsv(
  rows: readonly MenuScraperDatasetRow[],
): string {
  const lines: string[] = [MENU_DATASET_CSV_HEADERS.join(",")];
  for (const row of rows) {
    const cells = MENU_DATASET_CSV_HEADERS.map((col) => row[col]);
    lines.push(cells.map(escapeCsvCell).join(","));
  }
  return lines.join("\n") + "\n";
}

export function exportMenuDatasetToJson(
  rows: readonly MenuScraperDatasetRow[],
): string {
  return JSON.stringify(rows, null, 2) + "\n";
}

export function exportMenuDatasetToJsonl(
  rows: readonly MenuScraperDatasetRow[],
): string {
  if (rows.length === 0) return "";
  return rows.map((row) => JSON.stringify(row)).join("\n") + "\n";
}

async function resolveTextQueryToTargets(
  query: string,
  maxPlaces: number,
  transport: TransportOptions | undefined,
  diagnostics: ExtractionDiagnostic[],
): Promise<string[]> {
  const cleanQuery = query.trim();
  if (!cleanQuery) return [];
  const targets: string[] = [];
  const seen = new Set<string>();
  const addTarget = (url: string) => {
    const trimmed = url.trim();
    if (!trimmed || seen.has(trimmed) || targets.length >= maxPlaces) return;
    seen.add(trimmed);
    targets.push(trimmed);
  };

  // Strategy 1: Official Google Places Text Search API when configured
  if (transport?.googlePlacesApiKey?.trim()) {
    const fetchImpl = transport.fetch ?? globalThis.fetch;
    try {
      const res = await fetchImpl(
        "https://places.googleapis.com/v1/places:searchText",
        {
          method: "POST",
          signal: AbortSignal.timeout(
            Math.min(transport.timeoutMs ?? 15_000, 12_000),
          ),
          headers: {
            "Content-Type": "application/json",
            "X-Goog-Api-Key": transport.googlePlacesApiKey.trim(),
            "X-Goog-FieldMask":
              "places.id,places.displayName,places.googleMapsUri",
          },
          body: JSON.stringify({
            textQuery: cleanQuery,
            pageSize: Math.min(20, maxPlaces),
          }),
        },
      );
      if (res.ok) {
        const payload = (await res.json()) as {
          places?: Array<{ id?: string; googleMapsUri?: string }>;
        };
        for (const place of payload.places ?? []) {
          if (place.googleMapsUri) {
            addTarget(place.googleMapsUri);
          } else if (place.id && isValidPlaceId(place.id)) {
            addTarget(placeIdToMapsUrl(place.id));
          }
        }
        if (targets.length > 0) return targets;
      } else {
        await res.body?.cancel().catch(() => {});
        diagnostics.push({
          stage: "menu_scraper",
          code: `places_search_http_${res.status}`,
          message: `Google Places text search returned HTTP ${res.status} for "${cleanQuery}". Falling back to local directory/Maps search.`,
          recoverable: true,
        });
      }
    } catch {
      diagnostics.push({
        stage: "menu_scraper",
        code: "places_search_failed",
        message: `Google Places text search failed for "${cleanQuery}". Falling back to local directory/Maps search.`,
        recoverable: true,
      });
    }
  }

  // Strategy 2: Regional Overture directory fuzzy match (offline / zero-key)
  try {
    const tokens = normalizeMultilingualText(cleanQuery)
      .split(/\s+/)
      .filter((t) => t.length >= 2);
    if (tokens.length > 0) {
      const seeds = discoverTunisiaSeeds({ governorate: "all", kind: "all" });
      const scored: Array<{ url: string; score: number }> = [];
      for (const seed of seeds) {
        const haystack = normalizeMultilingualText(
          [seed.name, seed.city, seed.governorate, seed.kind]
            .filter(Boolean)
            .join(" "),
        );
        let score = 0;
        for (const token of tokens) {
          if (haystack.includes(token)) score += 1;
        }
        if (score > 0 && seed.url) {
          scored.push({ url: seed.url, score });
        }
      }
      scored.sort((a, b) => b.score - a.score);
      for (const match of scored.slice(0, maxPlaces)) {
        addTarget(match.url);
      }
    }
  } catch {
    // Non-fatal: continue to direct Maps search URL fallback
  }

  // Strategy 3: Direct Google Maps search URL fallback
  if (targets.length === 0) {
    const searchUrl = new URL("https://www.google.com/maps/search/");
    searchUrl.searchParams.set("api", "1");
    searchUrl.searchParams.set("query", cleanQuery);
    addTarget(searchUrl.href);
  }

  return targets;
}

export async function runMapsMenuScraper(
  rawInput: MapsMenuScraperInput,
  transport?: TransportOptions,
): Promise<MapsMenuScraperResult> {
  const startedAt = Date.now();
  const input = MapsMenuScraperInputSchema.parse(rawInput);
  const diagnostics: ExtractionDiagnostic[] = [];
  const scrapedAt = new Date().toISOString();

  const visionConfig = resolveVisionConfig({
    visionApiKey: transport?.visionApiKey,
    provider: transport?.visionProvider,
    model: input.visionModel ?? transport?.visionModel,
    apiBaseUrl: transport?.visionBaseUrl,
  });

  if (!visionConfig) {
    diagnostics.push({
      stage: "vision",
      code: "vision_no_api_key",
      message:
        "No OpenAI / Vision LLM API key configured (set OPENAI_API_KEY or VITRINE_VISION_API_KEY). Menu photo AI extraction will be skipped; text/HTML menu extraction still runs where available.",
      recoverable: true,
    });
  }

  // 1. Collect all place URLs from startUrls, placeIds, and textQueries
  const targetUrls: string[] = [];
  const seenTargets = new Set<string>();
  const pushTarget = (url: string) => {
    const clean = url.trim();
    if (!clean || seenTargets.has(clean)) return;
    seenTargets.add(clean);
    targetUrls.push(clean);
  };

  for (const url of input.startUrls ?? []) {
    if (isValidPlaceId(url) && !url.includes("://")) {
      pushTarget(placeIdToMapsUrl(url));
    } else {
      pushTarget(url);
    }
  }

  for (const rawPlaceId of input.placeIds ?? []) {
    const clean = rawPlaceId.trim();
    if (!isValidPlaceId(clean)) {
      diagnostics.push({
        stage: "menu_scraper",
        code: "invalid_place_id",
        message: `Skipped invalid Google Maps Place ID: "${clean.slice(0, 60)}".`,
        recoverable: true,
      });
      continue;
    }
    pushTarget(placeIdToMapsUrl(clean));
  }

  for (const query of input.textQueries ?? []) {
    const resolved = await resolveTextQueryToTargets(
      query,
      input.maxPlacesPerQuery,
      transport,
      diagnostics,
    );
    for (const url of resolved) {
      pushTarget(url);
    }
  }

  const effectiveTransport: TransportOptions = {
    ...transport,
    visionModel: input.visionModel ?? transport?.visionModel,
    visionMaxImages: input.maxMenuImages,
    visionMenuLanguage: input.menuLanguage,
    visionMinConfidence: input.minConfidence,
    visionPreferExtraction: input.preferVision,
    extractionMode: input.mode,
    agentMaxSteps: input.agentMaxSteps,
    timeoutMs: transport?.timeoutMs ?? (input.mode === "ai_agent" ? 45_000 : 25_000),
  };

  const venues: ExtractedVenue[] = [];
  const rawRows: MenuScraperDatasetRow[] = [];
  const agentTrace: MapsMenuScraperAgentRunTrace[] = [];
  let placesScraped = 0;
  let ocrPhotosProcessed = 0;
  let textLlmCalls = 0;
  let visionPhotosAnalyzed = 0;
  let agentSteps = 0;

  // 2. Scrape places with bounded concurrency (2)
  const concurrency = Math.min(2, Math.max(1, targetUrls.length));
  let cursor = 0;

  async function runPlaceWorker() {
    while (cursor < targetUrls.length) {
      const idx = cursor++;
      const url = targetUrls[idx];
      placesScraped += 1;
      try {
        if (input.mode === "ai_agent") {
          const agentRes = await runAiVenueAgent(url, {
            maxSteps: input.agentMaxSteps,
            maxMenuImages: input.maxMenuImages,
            menuLanguage: input.menuLanguage,
            defaultCurrency: input.defaultCurrency,
            minConfidence: input.minConfidence,
            visionModel: effectiveTransport.visionModel,
            timeoutMs: effectiveTransport.timeoutMs,
            transport: effectiveTransport,
          });
          diagnostics.push(...agentRes.diagnostics);
          ocrPhotosProcessed += agentRes.ocrPhotosProcessed;
          textLlmCalls += agentRes.textLlmCalls;
          visionPhotosAnalyzed += agentRes.visionPhotosAnalyzed;
          agentSteps += agentRes.stepsExecuted;
          agentTrace.push({
            target: url,
            summary: agentRes.summary,
            steps: agentRes.trace,
          });
          if (agentRes.venue) {
            venues.push(agentRes.venue);
            const rows = toFlatMenuDatasetRows([agentRes.venue], {
              maxItemsPerPlace: input.maxItems,
              minConfidence: input.minConfidence,
              scrapedAt,
            });
            rawRows.push(...rows);
          }
        } else {
          const res = await extractSource(url, effectiveTransport);
          diagnostics.push(...res.diagnostics);
          if (res.venue) {
            venues.push(res.venue);
            const candidatePhotos = Array.from(
              new Set([...res.venue.gallery, ...res.venue.photos]),
            );
            const photoBudget = Math.min(candidatePhotos.length, input.maxMenuImages);
            if (res.attemptedStrategies.includes("enrich_ocr_menu")) {
              ocrPhotosProcessed += photoBudget;
            }
            if (res.attemptedStrategies.includes("enrich_text_llm_menu")) {
              textLlmCalls += 1;
            }
            if (res.attemptedStrategies.includes("enrich_vision_menu")) {
              visionPhotosAnalyzed += photoBudget;
            }
            const rows = toFlatMenuDatasetRows([res.venue], {
              maxItemsPerPlace: input.maxItems,
              minConfidence: input.minConfidence,
              scrapedAt,
            });
            rawRows.push(...rows);
          }
        }
      } catch (err) {
        diagnostics.push({
          stage: "menu_scraper",
          code: "place_scrape_failed",
          message:
            err instanceof Error
              ? err.message.slice(0, 500)
              : `Failed to scrape place: ${url}`,
          recoverable: true,
        });
      }
    }
  }

  if (targetUrls.length > 0) {
    await Promise.all(
      Array.from({ length: concurrency }, () => runPlaceWorker()),
    );
  }

  // 3. Direct photo URLs and/or uploaded base64 menu photos
  const directInputs: VisionImageInput[] = [
    ...(input.imageUrls ?? []).map((url) => ({ url })),
    ...(input.inlineImages ?? []).map((img) => ({
      base64: img.base64,
      mimeType: img.mimeType || "image/jpeg",
    })),
  ];

  if (directInputs.length > 0) {
    const directMax = Math.min(Math.max(input.maxMenuImages, directInputs.length), 8);
    let directItems: ExtractedMenuItem[] = [];

    if (input.mode === "vision_only") {
      const visionRes = await extractMenuWithVision(directInputs, {
        visionApiKey: effectiveTransport.visionApiKey,
        provider: effectiveTransport.visionProvider,
        model: effectiveTransport.visionModel,
        apiBaseUrl: effectiveTransport.visionBaseUrl,
        maxImages: directMax,
        menuLanguage: input.menuLanguage,
        minConfidence: input.minConfidence,
        defaultCurrency: input.defaultCurrency,
        fetch: effectiveTransport.fetch,
        resolveDns: effectiveTransport.resolveDns,
        timeoutMs: effectiveTransport.timeoutMs,
      });
      diagnostics.push(...visionRes.diagnostics);
      visionPhotosAnalyzed += visionRes.photosAnalyzed ?? 0;
      directItems = visionRes.items;
    } else {
      const ocrRunner = resolveInternalOcrRunner(effectiveTransport);
      const hybridRes = await extractMenuHybrid(directInputs, {
        ocrRunner,
        visionApiKey: effectiveTransport.visionApiKey,
        provider: effectiveTransport.visionProvider,
        model: effectiveTransport.visionModel,
        apiBaseUrl: effectiveTransport.visionBaseUrl,
        maxImages: directMax,
        menuLanguage: input.menuLanguage,
        minConfidence: input.minConfidence,
        defaultCurrency: input.defaultCurrency,
        fetch: effectiveTransport.fetch,
        resolveDns: effectiveTransport.resolveDns,
        timeoutMs: effectiveTransport.timeoutMs,
      });
      diagnostics.push(...hybridRes.diagnostics);
      ocrPhotosProcessed += hybridRes.ocrPhotosProcessed;
      textLlmCalls += hybridRes.textLlmCalls;
      visionPhotosAnalyzed += hybridRes.visionPhotosAnalyzed;
      directItems = hybridRes.items;
    }

    if (directItems.length > 0) {
      const placeName = input.placeName?.trim() || "Direct Menu Photo";
      const placeUrl = input.imageUrls?.[0] || "uploaded://menu-photo";
      for (const item of directItems) {
        rawRows.push(
          menuItemToDatasetRow(
            item,
            { placeId: null, placeName, placeUrl },
            scrapedAt,
            input.menuLanguage,
          ),
        );
      }
    }
  }

  const finalRows = dedupeDatasetRows(rawRows, input.maxItems, input.minConfidence);
  const placesWithMenu = venues.filter((v) => v.menu.length > 0).length;
  const photosAnalyzed = Math.max(visionPhotosAnalyzed, ocrPhotosProcessed);
  const averageConfidence =
    finalRows.length > 0
      ? Math.round(
          (finalRows.reduce((sum, r) => sum + r.confidence, 0) /
            finalRows.length) *
            100,
        ) / 100
      : 0;

  return {
    ok: finalRows.length > 0 || venues.length > 0,
    items: finalRows,
    venues,
    agentTrace,
    stats: {
      mode: input.mode,
      placesRequested: targetUrls.length,
      placesScraped,
      placesWithMenu,
      photosAnalyzed,
      ocrPhotosProcessed,
      textLlmCalls,
      visionPhotosAnalyzed,
      agentSteps,
      itemsExtracted: finalRows.length,
      averageConfidence,
      provider: visionConfig?.provider ?? null,
      model: visionConfig?.model ?? null,
      durationMs: Math.max(0, Date.now() - startedAt),
    },
    diagnostics,
  };
}
