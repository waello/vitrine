import { env } from "cloudflare:workers";
import { z } from "zod";
import { getVitrineUser } from "../../../vitrine-auth";
import {
  MapsMenuScraperInputSchema,
  runMapsMenuScraper,
} from "../../../../lib/extractors/maps-menu-scraper";
import {
  OPENAI_VISION_MODELS,
  getVisionRuntimeStatus,
  readVisionTransportFromEnv,
  testOpenAiConnection,
} from "../../../../lib/extractors/vision-menu";
import {
  ensureSchema,
  upsertVenue,
  type D1LikeDatabase,
  type D1LikePreparedStatement,
} from "../../../../lib/pipeline/persistence";
import type {
  ExtractionDiagnostic,
  TransportOptions,
} from "../../../../lib/schema/venue-ingestion";
import { database } from "../../../../lib/vitrine-db";
import { createResilientFetch } from "../../../../lib/vitrine-fetcher";
import { parseSidecarUrls } from "../../../../lib/vitrine-swarm";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 12_000_000;
const PER_PLACE_TIMEOUT_MS = 28_000;

function json(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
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

function collectSecrets(): string[] {
  const keys = [
    "OPENAI_API_KEY",
    "VITRINE_VISION_API_KEY",
    "GEMINI_API_KEY",
    "ANTHROPIC_API_KEY",
    "GOOGLE_PLACES_API_KEY",
    "VITRINE_SIDECAR_TOKEN",
    "VITRINE_IG_SESSIONID",
    "VITRINE_SOCIAL_PROXY_URL",
  ];
  const out: string[] = [];
  for (const key of keys) {
    const val = readRuntimeEnv(key);
    if (val && val.length >= 4) out.push(val);
  }
  return out.sort((a, b) => b.length - a.length);
}

function redactText(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of secrets) {
    if (secret.length >= 4 && out.includes(secret)) {
      out = out.split(secret).join("[REDACTED]");
    }
  }
  return out;
}

function redactDiagnostics(
  diagnostics: readonly ExtractionDiagnostic[],
  secrets: readonly string[],
): ExtractionDiagnostic[] {
  if (secrets.length === 0) return diagnostics.map((d) => ({ ...d }));
  return diagnostics.map((d) => ({
    ...d,
    message: redactText(d.message, secrets),
    ...(d.hint ? { hint: redactText(d.hint, secrets) } : {}),
  }));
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

function buildTransportOptions(): TransportOptions {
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
    enableOcr: false,
    timeoutMs: PER_PLACE_TIMEOUT_MS,
  };
}

export async function GET() {
  const user = await getVitrineUser();
  if (!user) {
    return json(
      { error: "Sign in as an administrator to access the menu scraper." },
      401,
    );
  }
  if (user.role !== "admin") {
    return json({ error: "Admin access required." }, 403);
  }

  const vision = getVisionRuntimeStatus(readRuntimeEnv);
  const sidecarUrls = parseSidecarUrls(
    readRuntimeEnv("VITRINE_SIDECAR_URL"),
    readRuntimeEnv("VITRINE_SIDECAR_URLS"),
  );

  const sidecarConfigured = Boolean(
    env.CUSTOMER_HTTP_MAPS_IMPORT || sidecarUrls.length > 0,
  );
  const internalOcrAvailable =
    sidecarConfigured ||
    (typeof process !== "undefined" && Boolean(process.versions?.node));

  return json({
    vision,
    availableModels: OPENAI_VISION_MODELS,
    googlePlacesConfigured: Boolean(readRuntimeEnv("GOOGLE_PLACES_API_KEY")),
    sidecarConfigured,
    internalOcrAvailable,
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
      { error: "Sign in as an administrator to run the menu scraper." },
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
    return json({ error: "Request payload exceeds the 12 MB limit." }, 413);
  }

  const raw = await request.text().catch(() => "");
  if (raw.length > MAX_BODY_BYTES) {
    return json({ error: "Request payload exceeds the 12 MB limit." }, 413);
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(raw);
  } catch {
    return json({ error: "Invalid JSON body." }, 400);
  }

  const rawObj =
    parsedRaw && typeof parsedRaw === "object"
      ? (parsedRaw as Record<string, unknown>)
      : {};
  const suppliedKeySchema = z.string().trim().min(1).max(300).optional();
  const parsedSuppliedKey = suppliedKeySchema.safeParse(
    typeof rawObj.openaiApiKey === "string" && rawObj.openaiApiKey.trim()
      ? rawObj.openaiApiKey.trim()
      : undefined,
  );
  const suppliedApiKey = parsedSuppliedKey.success
    ? parsedSuppliedKey.data
    : undefined;

  const secrets = collectSecrets();
  if (suppliedApiKey && suppliedApiKey.length >= 4) {
    secrets.push(suppliedApiKey);
    secrets.sort((a, b) => b.length - a.length);
  }

  const baseTransportOpts = buildTransportOptions();
  const transportOpts: TransportOptions = suppliedApiKey
    ? {
        ...baseTransportOpts,
        visionApiKey: suppliedApiKey,
        visionProvider: "openai",
      }
    : baseTransportOpts;

  // Quick OpenAI API connection & model verification
  if (rawObj.action === "test-connection") {
    const model =
      typeof rawObj.visionModel === "string" && rawObj.visionModel.trim()
        ? rawObj.visionModel.trim().slice(0, 120)
        : transportOpts.visionModel;
    const testResult = await testOpenAiConnection({
      visionApiKey: transportOpts.visionApiKey,
      provider: transportOpts.visionProvider,
      model,
      apiBaseUrl: transportOpts.visionBaseUrl,
      fetch: globalThis.fetch,
      timeoutMs: 15_000,
    });
    return json({
      ...testResult,
      message: redactText(testResult.message, secrets),
    });
  }

  const parsed = MapsMenuScraperInputSchema.safeParse(parsedRaw);
  if (!parsed.success) {
    return json(
      {
        error: "Invalid menu scraper input.",
        details: parsed.error.issues,
      },
      400,
    );
  }

  const data = parsed.data;
  const hasAnyInput = Boolean(
    (data.startUrls && data.startUrls.length > 0) ||
      (data.placeIds && data.placeIds.length > 0) ||
      (data.textQueries && data.textQueries.length > 0) ||
      (data.imageUrls && data.imageUrls.length > 0) ||
      (data.inlineImages && data.inlineImages.length > 0),
  );
  if (!hasAnyInput) {
    return json(
      {
        error:
          "Provide at least one Google Maps URL, Place ID, text query, or menu photo.",
      },
      400,
    );
  }

  const result = await runMapsMenuScraper(data, transportOpts);
  const savedVenues: Array<{
    slug: string;
    name: string;
    action: string;
    menuCount: number;
  }> = [];

  if (data.saveToCatalog && result.venues.length > 0 && env.DB) {
    const db = toD1Like(database());
    await ensureSchema(db);
    for (const venue of result.venues) {
      try {
        const persisted = await upsertVenue(db, venue, {
          owner: user.userId,
          published: false,
        });
        savedVenues.push({
          slug: persisted.slug,
          name: venue.name,
          action: persisted.action,
          menuCount: venue.menu.length,
        });
      } catch (err) {
        result.diagnostics.push({
          stage: "persistence",
          code: "catalog_save_failed",
          message:
            err instanceof Error
              ? err.message.slice(0, 300)
              : `Could not save ${venue.name} to catalog.`,
          recoverable: true,
        });
      }
    }
  }

  return json({
    ok: result.ok,
    items: result.items,
    venues: result.venues,
    agentTrace: result.agentTrace,
    savedVenues,
    stats: result.stats,
    diagnostics: redactDiagnostics(result.diagnostics, secrets),
    vision: getVisionRuntimeStatus(readRuntimeEnv),
  });
}
