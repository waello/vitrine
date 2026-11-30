import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  exportMenuDatasetToCsv,
  exportMenuDatasetToJson,
  exportMenuDatasetToJsonl,
  placeIdToMapsUrl,
  runMapsMenuScraper,
  toFlatMenuDatasetRows,
} from "../../lib/extractors/maps-menu-scraper";
import {
  buildOpenAiChatBody,
  extractMenuWithVision,
  getVisionRuntimeStatus,
  readVisionTransportFromEnv,
  resolveVisionConfig,
} from "../../lib/extractors/vision-menu";
import type { ExtractedVenue } from "../../lib/schema/venue-ingestion";

function createD1Adapter(sqlite: DatabaseSync) {
  function prepare(sql: string) {
    let params: unknown[] = [];
    const normalize = (v: unknown) =>
      v === undefined || v === null
        ? null
        : typeof v === "boolean"
          ? v
            ? 1
            : 0
          : v;

    const stmtObj = {
      bind(...values: unknown[]) {
        params = values.map(normalize);
        return stmtObj;
      },
      async first<T = Record<string, unknown>>() {
        const stmt = sqlite.prepare(sql);
        const row = stmt.get(...(params as never[]));
        return (row ?? null) as T | null;
      },
      async all<T = Record<string, unknown>>() {
        const stmt = sqlite.prepare(sql);
        const rows = stmt.all(...(params as never[]));
        return { results: rows as T[] };
      },
      async run() {
        const stmt = sqlite.prepare(sql);
        const res = stmt.run(...(params as never[]));
        return {
          success: true,
          meta: {
            changes: Number(res.changes ?? 0),
            last_row_id: Number(res.lastInsertRowid ?? 0),
          },
        };
      },
    };
    return stmtObj;
  }

  return {
    prepare,
    async batch<T = unknown>(statements: ReturnType<typeof prepare>[]) {
      const out: Array<{ results: T[] }> = [];
      for (const s of statements) {
        out.push(await s.all<T>());
      }
      return out;
    },
    async exec(query: string) {
      sqlite.exec(query);
    },
  };
}

let activeSqlite: DatabaseSync | null = null;
let activeSessionCookie: string | null = null;

vi.mock("cloudflare:workers", () => ({
  env: {
    get DB() {
      return activeSqlite ? createD1Adapter(activeSqlite) : undefined;
    },
    CUSTOMER_HTTP_MAPS_IMPORT: undefined,
  },
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get(name: string) {
      if (
        activeSessionCookie &&
        (name === "__Host-vitrine_session" || name === "vitrine_session")
      ) {
        return { name, value: activeSessionCookie };
      }
      return undefined;
    },
  }),
  headers: async () => new Headers(),
}));

import {
  GET as MENU_SCRAPER_GET,
  POST as MENU_SCRAPER_POST,
} from "../../app/api/admin/menu-scraper/route";
import { GET as BATCH_GET } from "../../app/api/batch-import/route";
import { ensureSchema, upsertVenue } from "../../lib/pipeline/persistence";

function initTestDb(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  const drizzleDir = path.resolve(process.cwd(), "drizzle");
  const migrations = readdirSync(drizzleDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of migrations) {
    const sql = readFileSync(path.join(drizzleDir, file), "utf8");
    for (const part of sql.split("--> statement-breakpoint")) {
      const trimmed = part.trim();
      if (trimmed) db.exec(trimmed);
    }
  }
  return db;
}

function seedSession(db: DatabaseSync, role: "admin" | "user"): string {
  const accountId = `acct-${role}-${Math.random().toString(16).slice(2, 10)}`;
  const token = createHash("sha256")
    .update(`token-${accountId}`)
    .digest("hex");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const now = Date.now();
  db.prepare(
    "INSERT INTO accounts (id, email, password, role, disabled, created_at) VALUES (?, ?, 'hash', ?, 0, ?)",
  ).run(accountId, `${accountId}@vitrine.tn`, role, now);
  db.prepare(
    "INSERT INTO account_sessions (token_hash, account, expires_at) VALUES (?, ?, ?)",
  ).run(tokenHash, accountId, now + 86_400_000);
  return token;
}

describe("M7 OpenAI Vision LLM & Internal Google Maps Menu Scraper", () => {
  const prevEnv: Record<string, string | undefined> = {};
  const watchedKeys = [
    "OPENAI_API_KEY",
    "OPENAI_BASE_URL",
    "OPENAI_VISION_MODEL",
    "VITRINE_VISION_API_KEY",
    "VITRINE_VISION_PROVIDER",
    "VITRINE_VISION_MODEL",
    "VITRINE_VISION_BASE_URL",
    "GEMINI_API_KEY",
    "ANTHROPIC_API_KEY",
  ];

  beforeEach(() => {
    for (const key of watchedKeys) {
      prevEnv[key] = process.env[key];
      delete process.env[key];
    }
    activeSqlite = initTestDb();
    activeSessionCookie = null;
  });

  afterEach(() => {
    for (const key of watchedKeys) {
      if (prevEnv[key] === undefined) delete process.env[key];
      else process.env[key] = prevEnv[key];
    }
    vi.restoreAllMocks();
    activeSqlite?.close();
    activeSqlite = null;
    activeSessionCookie = null;
  });

  it("prioritizes OpenAI env config, supports custom OpenAI-compatible endpoints, and never leaks keys in runtime status", () => {
    const envMap: Record<string, string | undefined> = {
      OPENAI_API_KEY: "sk-proj-secret-openai-value",
      OPENAI_VISION_MODEL: "gpt-4.1-mini",
      OPENAI_BASE_URL: "https://custom-llm.example.com/v1",
      GEMINI_API_KEY: "AIzaFakeGemini",
    };

    const resolved = resolveVisionConfig({ env: envMap });
    expect(resolved).toEqual({
      provider: "openai",
      apiKey: "sk-proj-secret-openai-value",
      model: "gpt-4.1-mini",
      apiBaseUrl: "https://custom-llm.example.com/v1",
    });

    const transport = readVisionTransportFromEnv((k) => envMap[k]);
    expect(transport).toMatchObject({
      visionProvider: "openai",
      visionModel: "gpt-4.1-mini",
      visionBaseUrl: "https://custom-llm.example.com/v1",
    });

    const status = getVisionRuntimeStatus((k) => envMap[k]);
    expect(status).toEqual({
      configured: true,
      provider: "openai",
      model: "gpt-4.1-mini",
      baseUrlHost: "custom-llm.example.com",
      customBaseUrl: true,
    });
    expect(JSON.stringify(status)).not.toContain("sk-proj-secret-openai-value");

    // Keyless custom local OpenAI-compatible server (e.g. Ollama / vLLM)
    const localResolved = resolveVisionConfig({
      apiBaseUrl: "http://localhost:11434/v1",
      model: "qwen2.5vl:7b",
      env: {},
    });
    expect(localResolved).toEqual({
      provider: "openai",
      apiKey: "",
      model: "qwen2.5vl:7b",
      apiBaseUrl: "http://localhost:11434/v1",
    });
  });

  it("extracts confidence, language, imageIndex attribution, deduplicates across photos, and filters by minConfidence", async () => {
    const res = await extractMenuWithVision(
      [
        "https://lh3.googleusercontent.com/gps-cs-s/menu-page-1",
        "https://lh3.googleusercontent.com/gps-cs-s/menu-page-2",
      ],
      {
        visionApiKey: "sk-openai-test-123",
        model: "gpt-4o",
        menuLanguage: "en",
        minConfidence: 0.7,
        defaultCurrency: "USD",
        fetch: async (_url, init) => {
          const payload = JSON.parse(String(init?.body)) as {
            model: string;
            temperature: number;
            response_format?: { type: string };
          };
          expect(payload.model).toBe("gpt-4o");
          expect(payload.temperature).toBe(0);
          expect(payload.response_format).toEqual({ type: "json_object" });

          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      isMenuPhoto: true,
                      currency: "USD",
                      items: [
                        {
                          category: "Pizzas",
                          name: "Margherita",
                          description: null,
                          price: 14,
                          priceText: "$14.00",
                          language: "en",
                          confidence: 0.78,
                          imageIndex: 0,
                        },
                        {
                          category: "Pizzas",
                          name: "Margherita",
                          description:
                            "Tomato sauce, fior di latte mozzarella, fresh basil",
                          price: 14,
                          priceText: "$14.00",
                          language: "en",
                          confidence: 0.95,
                          imageIndex: 1,
                        },
                        {
                          category: "Desserts",
                          name: "Blurry Item",
                          price: 7,
                          priceText: "$7.00",
                          language: "en",
                          confidence: 0.42,
                          imageIndex: 1,
                        },
                      ],
                    }),
                  },
                },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        },
      },
    );

    expect(res.ok).toBe(true);
    expect(res.provider).toBe("openai");
    expect(res.model).toBe("gpt-4o");
    expect(res.photosAnalyzed).toBe(2);
    // Low-confidence item (0.42 < 0.7) filtered out; Margherita deduped keeping 0.95 version with description & photo #2
    expect(res.items.length).toBe(1);
    expect(res.items[0]).toMatchObject({
      name: "Margherita",
      category: "Pizzas",
      details: "Tomato sauce, fior di latte mozzarella, fresh basil",
      priceMillimes: 14000,
      currency: "USD",
      priceText: "$14.00",
      language: "en",
      confidence: 0.95,
      menuImageUrl: "https://lh3.googleusercontent.com/gps-cs-s/menu-page-2",
    });
    expect(res.items[0].scrapedAt).toBeTruthy();
  });

  it("auto-recovers via base64 image inlining on OpenAI HTTP 400 image download failure and without json_object when rejected", async () => {
    let openAiCalls = 0;
    const mockFetch: typeof fetch = async (input, init) => {
      const u = String(input);
      if (u === "https://lh3.googleusercontent.com/gps-cs-s/photo-1") {
        return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        });
      }
      if (u === "https://api.openai.com/v1/chat/completions") {
        openAiCalls += 1;
        const body = JSON.parse(String(init?.body)) as {
          response_format?: unknown;
          messages: Array<{ content: unknown }>;
        };
        if (openAiCalls === 1) {
          return new Response(
            JSON.stringify({
              error: {
                message:
                  "Timeout while downloading image url and unsupported response_format json_object",
              },
            }),
            { status: 400, headers: { "content-type": "application/json" } },
          );
        }
        expect(body.response_format).toBeUndefined();
        const userParts = body.messages[1].content as Array<{
          type: string;
          image_url?: { url: string };
        }>;
        const imagePart = userParts.find((p) => p.type === "image_url");
        expect(imagePart?.image_url?.url.startsWith("data:image/jpeg;base64,")).toBe(
          true,
        );
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    currency: "TND",
                    items: [
                      {
                        category: "Cafés",
                        name: "Cappuccino",
                        price: 5.5,
                        priceText: "5,500 DT",
                        language: "fr",
                        confidence: 0.91,
                      },
                    ],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    };

    const res = await extractMenuWithVision(
      ["https://lh3.googleusercontent.com/gps-cs-s/photo-1"],
      {
        visionApiKey: "sk-openai-inline-fallback",
        fetch: mockFetch,
        resolveDns: async () => ["142.250.72.14"],
      },
    );

    expect(openAiCalls).toBe(2);
    expect(res.ok).toBe(true);
    expect(res.items[0]).toMatchObject({
      name: "Cappuccino",
      priceMillimes: 5500,
      currency: "TND",
      confidence: 0.91,
    });
  });

  it("runs Maps Menu Scraper on direct menu photos & exports flat Apify-compatible CSV/JSON/JSONL datasets", async () => {
    expect(placeIdToMapsUrl("ChIJZ2rw6ac5qBQRKgoWMAqIY3E")).toBe(
      "https://www.google.com/maps/search/?api=1&query=Google&query_place_id=ChIJZ2rw6ac5qBQRKgoWMAqIY3E",
    );

    const runRes = await runMapsMenuScraper(
      {
        placeName: "Mercanti Pizzeria",
        inlineImages: [
          {
            base64: Buffer.from("fake-image").toString("base64"),
            mimeType: "image/jpeg",
            label: "menu-page-1.jpg",
          },
        ],
        defaultCurrency: "USD",
        menuLanguage: "en",
        visionModel: "gpt-4o-mini",
      },
      {
        visionApiKey: "sk-test-scraper-key",
        visionProvider: "openai",
        fetch: async () =>
          new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      currency: "USD",
                      items: [
                        {
                          category: "Pizzas",
                          name: "Margherita",
                          description: "Tomato sauce, basil",
                          price: 14,
                          priceText: "$14.00",
                          language: "en",
                          confidence: 0.93,
                        },
                      ],
                    }),
                  },
                },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      },
    );

    expect(runRes.ok).toBe(true);
    expect(runRes.stats.itemsExtracted).toBe(1);
    expect(runRes.stats.model).toBe("gpt-4o-mini");
    expect(runRes.items[0]).toMatchObject({
      placeName: "Mercanti Pizzeria",
      category: "Pizzas",
      name: "Margherita",
      description: "Tomato sauce, basil",
      price: 14,
      currency: "USD",
      priceText: "$14.00",
      language: "en",
      confidence: 0.93,
    });

    const csv = exportMenuDatasetToCsv(runRes.items);
    expect(csv.split("\n")[0]).toBe(
      "placeId,placeName,placeUrl,category,name,description,price,currency,priceText,language,confidence,menuImageUrl,scrapedAt",
    );
    expect(csv).toContain('"Tomato sauce, basil"');
    expect(JSON.parse(exportMenuDatasetToJson(runRes.items))).toHaveLength(1);
    expect(
      exportMenuDatasetToJsonl(runRes.items).trim().split("\n"),
    ).toHaveLength(1);

    // Also test toFlatMenuDatasetRows from ExtractedVenue
    const sampleVenue: ExtractedVenue = {
      name: "Café El Ali",
      kind: "cafe",
      sourceUrl: "https://www.google.com/maps/place/Cafe+El+Ali",
      canonicalUrl: "https://www.google.com/maps/place/Cafe+El+Ali",
      platform: "google_maps",
      placeId: "ChIJTestPlaceId12345",
      language: "fr",
      currency: "TND",
      photos: ["https://lh3.googleusercontent.com/gps-cs-s/el-ali-menu"],
      gallery: ["https://lh3.googleusercontent.com/gps-cs-s/el-ali-menu"],
      reviews: [],
      socialLinks: {},
      menu: [
        {
          name: "Thé aux pignons",
          category: "Thés",
          priceMillimes: 7500,
          priceText: "7,500 DT",
          currency: "TND",
          language: "fr",
          confidence: 0.96,
        },
      ],
      dedupeKeys: [],
      diagnostics: [],
    };
    const flatRows = toFlatMenuDatasetRows([sampleVenue]);
    expect(flatRows[0]).toMatchObject({
      placeId: "ChIJTestPlaceId12345",
      placeName: "Café El Ali",
      price: 7.5,
      currency: "TND",
      menuImageUrl: "https://lh3.googleusercontent.com/gps-cs-s/el-ali-menu",
    });
  });

  it("enforces admin auth/CSRF on /api/admin/menu-scraper and supports GET /api/batch-import?dataset=menus", async () => {
    process.env.OPENAI_API_KEY = "sk-live-super-secret-value-999";

    // Unauthenticated GET -> 401
    const unauth = await MENU_SCRAPER_GET();
    expect(unauth.status).toBe(401);

    // Non-admin user -> 403
    activeSessionCookie = seedSession(activeSqlite!, "user");
    const nonAdmin = await MENU_SCRAPER_GET();
    expect(nonAdmin.status).toBe(403);

    // Admin GET -> 200 with safe status (no key leak)
    activeSessionCookie = seedSession(activeSqlite!, "admin");
    const adminGet = await MENU_SCRAPER_GET();
    expect(adminGet.status).toBe(200);
    const statusText = await adminGet.text();
    expect(statusText).not.toContain("sk-live-super-secret-value-999");
    const statusJson = JSON.parse(statusText) as {
      vision: { configured: boolean; provider: string; model: string };
    };
    expect(statusJson.vision.configured).toBe(true);
    expect(statusJson.vision.provider).toBe("openai");
    expect(statusJson.vision.model).toBe("gpt-6-luna");

    // Verify gpt-6-luna uses max_completion_tokens while gpt-4o uses max_tokens
    const lunaBody = buildOpenAiChatBody("gpt-6-luna", [
      { role: "user", content: "hi" },
    ]);
    expect(lunaBody.max_completion_tokens).toBe(4096);
    expect(lunaBody.max_tokens).toBeUndefined();
    const gpt4Body = buildOpenAiChatBody("gpt-4o", [
      { role: "user", content: "hi" },
    ]);
    expect(gpt4Body.max_tokens).toBe(4096);
    expect(gpt4Body.max_completion_tokens).toBeUndefined();

    // Cross-origin POST -> 403
    const crossOrigin = await MENU_SCRAPER_POST(
      new Request("https://vitrine.tn/api/admin/menu-scraper", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://evil.example",
        },
        body: JSON.stringify({
          imageUrls: ["https://lh3.googleusercontent.com/gps-cs-s/photo"],
        }),
      }),
    );
    expect(crossOrigin.status).toBe(403);

    // Admin POST with mocked OpenAI fetch (covers test-connection + extraction)
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  currency: "TND",
                  items: [
                    {
                      category: "Boissons",
                      name: "Espresso",
                      price: 3.5,
                      priceText: "3,500 DT",
                      language: "fr",
                      confidence: 0.94,
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const testConnRes = await MENU_SCRAPER_POST(
      new Request("https://vitrine.tn/api/admin/menu-scraper", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://vitrine.tn",
        },
        body: JSON.stringify({
          action: "test-connection",
          visionModel: "gpt-6-luna",
          openaiApiKey: "sk-session-override-secret-777",
        }),
      }),
    );
    expect(testConnRes.status).toBe(200);
    const testConnText = await testConnRes.text();
    expect(testConnText).not.toContain("sk-session-override-secret-777");
    const testConnJson = JSON.parse(testConnText) as {
      ok: boolean;
      model: string;
    };
    expect(testConnJson.ok).toBe(true);
    expect(testConnJson.model).toBe("gpt-6-luna");

    const postRes = await MENU_SCRAPER_POST(
      new Request("https://vitrine.tn/api/admin/menu-scraper", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://vitrine.tn",
        },
        body: JSON.stringify({
          placeName: "Café Test",
          inlineImages: [
            {
              base64: Buffer.from("img").toString("base64"),
              mimeType: "image/jpeg",
            },
          ],
        }),
      }),
    );
    expect(postRes.status).toBe(200);
    const postJson = (await postRes.json()) as {
      ok: boolean;
      items: Array<{ name: string; price: number }>;
    };
    expect(postJson.ok).toBe(true);
    expect(postJson.items[0]).toMatchObject({ name: "Espresso", price: 3.5 });

    // Seed a venue with menu in D1 and verify GET /api/batch-import?dataset=menus&format=csv
    const db = createD1Adapter(activeSqlite!);
    await ensureSchema(db);
    await upsertVenue(
      db,
      {
        name: "Bistro Marsa",
        kind: "restaurant",
        sourceUrl: "https://www.google.com/maps/place/Bistro+Marsa",
        canonicalUrl: "https://www.google.com/maps/place/Bistro+Marsa",
        platform: "google_maps",
        placeId: "ChIJMarsa1234567890",
        language: "fr",
        currency: "TND",
        photos: [],
        gallery: [],
        reviews: [],
        socialLinks: {},
        menu: [
          {
            name: "Salade César",
            category: "Entrées",
            priceMillimes: 18500,
            priceText: "18,500 DT",
            currency: "TND",
          },
        ],
        dedupeKeys: ["name:bistro marsa"],
        diagnostics: [],
      },
      { owner: "admin", published: false },
    );

    const exportRes = await BATCH_GET(
      new Request(
        "https://vitrine.tn/api/batch-import?dataset=menus&format=csv",
      ),
    );
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers.get("content-type")).toContain("text/csv");
    const csvText = await exportRes.text();
    expect(csvText).toContain("placeId,placeName,placeUrl,category,name");
    expect(csvText).toContain("Salade César");
    expect(csvText).toContain("18.5");
  });
});
