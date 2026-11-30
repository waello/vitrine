import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
    async batch(statements: ReturnType<typeof prepare>[]) {
      const out = [];
      for (const s of statements) {
        out.push(await s.all());
      }
      return out;
    },
    async exec(query: string) {
      sqlite.exec(query);
    },
  };
}

let activeSqlite: DatabaseSync | null = null;

vi.mock("cloudflare:workers", () => ({
  env: {
    get DB() {
      return activeSqlite ? createD1Adapter(activeSqlite) : undefined;
    },
    CUSTOMER_HTTP_MAPS_IMPORT: undefined,
  },
}));

vi.mock("node:dns", () => ({
  promises: {
    resolve4: async () => ["93.184.216.34"],
    resolve6: async () => [],
  },
}));

import { POST } from "../../app/api/source-preview/route";
import { resetFetcherState } from "../../lib/vitrine-fetcher";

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

function makeRequest(
  body: unknown,
  opts?: { origin?: string | null; rawBody?: string },
) {
  const headers = new Headers({ "Content-Type": "application/json" });
  const origin =
    opts && "origin" in opts ? opts.origin : "https://vitrine.test";
  if (origin !== null && origin !== undefined) {
    headers.set("origin", origin);
  }
  return new Request("https://vitrine.test/api/source-preview", {
    method: "POST",
    headers,
    body: opts?.rawBody ?? JSON.stringify(body),
  });
}

describe("M5 POST /api/source-preview", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    resetFetcherState();
    activeSqlite = initTestDb();
  });

  afterEach(() => {
    resetFetcherState();
    globalThis.fetch = originalFetch;
    if (activeSqlite) {
      activeSqlite.close();
      activeSqlite = null;
    }
    vi.restoreAllMocks();
  });

  it("rejects cross-origin requests with 403", async () => {
    const res = await POST(
      makeRequest(
        { source: "https://cafe-el-ali.tn/" },
        { origin: "https://evil.example" },
      ),
    );
    expect(res.status).toBe(403);
  });

  it("rejects oversized payloads (>4096 bytes) with 413", async () => {
    const huge = JSON.stringify({
      source: "https://cafe-el-ali.tn/?p=" + "a".repeat(5000),
    });
    const res = await POST(makeRequest(null, { rawBody: huge }));
    expect(res.status).toBe(413);
  });

  it("returns 400 with structured diagnostics for empty, malformed, and oversized URLs", async () => {
    const emptyRes = await POST(makeRequest({ source: "   " }));
    expect(emptyRes.status).toBe(400);
    const emptyJson = (await emptyRes.json()) as {
      error: string;
      diagnostics: Array<{ code: string }>;
    };
    expect(emptyJson.error).toBeTruthy();
    expect(emptyJson.diagnostics[0]?.code).toBe("invalid_url");

    const badJsonRes = await POST(makeRequest(null, { rawBody: "{not json" }));
    expect(badJsonRes.status).toBe(400);

    const tooLongUrl = "https://cafe-el-ali.tn/?" + "x".repeat(2100);
    const longRes = await POST(makeRequest({ source: tooLongUrl }));
    expect(longRes.status).toBe(400);
  });

  it("blocks private/SSRF URLs pre-flight with 400 and zero outbound fetches", async () => {
    const fetchSpy = vi.fn();
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    const imdsRes = await POST(
      makeRequest({ source: "http://169.254.169.254/latest/meta-data/" }),
    );
    expect(imdsRes.status).toBe(400);
    const imdsJson = (await imdsRes.json()) as {
      diagnostics: Array<{ code: string }>;
    };
    expect(imdsJson.diagnostics[0]?.code).toBe("ssrf_blocked");
    expect(fetchSpy).not.toHaveBeenCalled();

    const badWebRes = await POST(
      makeRequest({
        source: "https://cafe-el-ali.tn/",
        website: "http://127.0.0.1:8080/admin",
      }),
    );
    expect(badWebRes.status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("executes live extraction without hardcoded reviewedMenuReference bypass on La Cojina sentinel", async () => {
    const html = `<!doctype html>
      <html lang="fr">
        <head>
          <title>La Cojina Sentinel Live</title>
          <script type="application/ld+json">
            {
              "@context": "https://schema.org",
              "@type": "Restaurant",
              "name": "La Cojina Sentinel Live",
              "address": "La Marsa, Tunis, Tunisia",
              "telephone": "+216 71 987 654",
              "hasMenu": {
                "@type": "Menu",
                "hasMenuSection": [{
                  "@type": "MenuSection",
                  "name": "Plats",
                  "hasMenuItem": [{
                    "@type": "MenuItem",
                    "name": "Sentinel Live Dish",
                    "offers": { "@type": "Offer", "price": "19.500", "priceCurrency": "TND" }
                  }]
                }]
              }
            }
          </script>
        </head>
        <body><h1>La Cojina Sentinel Live</h1></body>
      </html>`;

    const mapsHtml = `<!doctype html>
      <html>
        <head>
          <meta property="og:title" content="La Cojina Sentinel Live · La Marsa" />
          <meta property="og:description" content="Restaurant · La Marsa, Tunis" />
        </head>
        <body>
          <a href="https://sentinel-live.tn/">Official Website</a>
        </body>
      </html>`;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("maps.app.goo.gl/Tb34ZLokzdBrt5CN6")) {
        return new Response(null, {
          status: 302,
          headers: {
            location:
              "https://www.google.com/maps/place/La+Cojina+Sentinel+Live/@36.878,10.324,17z/data=!4m6!3m5!1s0x12e2b54167799213:0x1010101010101010",
          },
        });
      }
      if (url.includes("google.com/maps/preview/place")) {
        return new Response(
          `)]}'\n[null,null,null,null,null,null,[null,null,null,null,null,null,null,["https://sentinel-live.tn/","sentinel-live.tn"],null,null,null,"La Cojina Sentinel Live",null,null,null,null,null,null,"La Marsa, Tunis"]]`,
          { status: 200, headers: { "content-type": "application/json; charset=utf-8" } },
        );
      }
      if (url.includes("google.com/maps/place/")) {
        return new Response(mapsHtml, {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      }
      if (url.includes("robots.txt")) {
        return new Response("User-agent: *\nAllow: /\n", {
          status: 200,
          headers: { "content-type": "text/plain" },
        });
      }
      if (url.includes("sentinel-live.tn")) {
        return new Response(html, {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      }
      return new Response("Not Found", { status: 404 });
    }) as unknown as typeof fetch;

    const res = await POST(
      makeRequest({ source: "https://maps.app.goo.gl/Tb34ZLokzdBrt5CN6" }),
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      ok: boolean;
      source: { url: string };
      preview: { url: string };
      venue: { name: string; menu: Array<{ name: string }> } | null;
      diagnostics: unknown[];
      attemptedStrategies: string[];
      website?: { menu: Array<{ name: string }> };
    };

    expect(data.ok).toBe(true);
    expect(data.source).toBeTruthy();
    expect(data.preview).toBeTruthy();
    expect(Array.isArray(data.diagnostics)).toBe(true);
    expect(Array.isArray(data.attemptedStrategies)).toBe(true);
    expect(data.venue).not.toBeNull();
    expect(data.venue!.menu.some((m) => /Sentinel Live Dish/i.test(m.name))).toBe(true);
    expect(data.venue!.menu.some((m) => /Gargoulette/i.test(m.name))).toBe(false);
    expect(data.website?.menu.some((m) => /Sentinel Live Dish/i.test(m.name))).toBe(true);
  });

  it("extracts website + optional secondary website enrichment and returns canonical + legacy fields", async () => {
    const primaryHtml = `<!doctype html>
      <html lang="fr">
        <head>
          <title>Café El Ali — Médina de Tunis</title>
          <meta name="description" content="Café culturel au cœur de la Médina de Tunis" />
        </head>
        <body>
          <h1>Café El Ali</h1>
          <p>45 Rue Jemaâ Zitouna, Tunis</p>
          <p>+216 71 321 927</p>
          <a href="https://www.instagram.com/cafeelalitunis/">Instagram</a>
        </body>
      </html>`;

    const menuHtml = `<!doctype html>
      <html lang="fr">
        <head>
          <title>Café El Ali — Carte</title>
          <script type="application/ld+json">
            {
              "@context": "https://schema.org",
              "@type": "CafeOrCoffeeShop",
              "name": "Café El Ali",
              "hasMenu": {
                "@type": "Menu",
                "hasMenuSection": [{
                  "@type": "MenuSection",
                  "name": "Boissons",
                  "hasMenuItem": [{
                    "@type": "MenuItem",
                    "name": "Thé aux pignons",
                    "offers": { "@type": "Offer", "price": "7.500", "priceCurrency": "TND" }
                  }]
                }]
              }
            }
          </script>
        </head>
        <body><h1>Carte</h1></body>
      </html>`;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("robots.txt")) {
        return new Response("User-agent: *\nAllow: /\n", { status: 200 });
      }
      if (url.includes("menu.cafe-el-ali.tn")) {
        return new Response(menuHtml, {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      }
      if (url.includes("cafe-el-ali.tn")) {
        return new Response(primaryHtml, {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      }
      return new Response("Not Found", { status: 404 });
    }) as unknown as typeof fetch;

    const res = await POST(
      makeRequest({
        source: "https://cafe-el-ali.tn/",
        website: "https://menu.cafe-el-ali.tn/",
      }),
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      ok: boolean;
      venue: {
        name: string;
        governorate?: string;
        socialLinks: { instagram?: string };
        menu: Array<{ name: string; priceMillimes: number | null }>;
      } | null;
      instagram?: { handle?: string; url: string };
      attemptedStrategies: string[];
    };

    expect(data.ok).toBe(true);
    expect(data.venue?.governorate).toBe("Tunis");
    expect(data.venue?.menu.some((m) => /Thé aux pignons/i.test(m.name))).toBe(true);
    expect(data.instagram?.handle).toBe("cafeelalitunis");
    expect(data.attemptedStrategies.length).toBeGreaterThan(0);
  });

  it("recovers from Google Maps HTTP 429 via OpenStreetMap and preserves resolved short link even on total failure", async () => {
    const yabonCanonical =
      "https://www.google.com/maps/place/YaBon/@36.8843079,10.3213435,16z/data=!4m7!3m6!1s0x12e2b48d49f87673:0x5e2b3058dcbbc35c!8m2!3d36.8802852!4d10.3277684";

    // Case A: Google Maps returns 429, Nominatim returns YaBon -> full recovery
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("maps.app.goo.gl/scEfu9xRiUREznGB6")) {
        return new Response(null, {
          status: 302,
          headers: { location: yabonCanonical },
        });
      }
      if (url.includes("google.com/maps")) {
        return new Response("Rate Limited", { status: 429 });
      }
      if (url.includes("nominatim.openstreetmap.org/search")) {
        return new Response(
          JSON.stringify([
            {
              name: "Yabon",
              lat: "36.8802648",
              lon: "10.3277505",
              type: "restaurant",
              address: {
                road: "Rue du 2 Mars 1934",
                residential: "La Marsa",
                city: "Tunis",
                postcode: "2070",
                country: "Tunisie",
              },
              extratags: {
                phone: "+216 98 345 160",
                website: "https://www.facebook.com/YABON.LaMarsa/",
              },
            },
          ]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("Not Found", { status: 404 });
    }) as unknown as typeof fetch;

    const okRes = await POST(
      makeRequest({ source: "https://maps.app.goo.gl/scEfu9xRiUREznGB6" }),
    );
    expect(okRes.status).toBe(200);
    const okData = (await okRes.json()) as {
      ok: boolean;
      preview: { url: string; name: string; short: boolean };
      venue: { name: string; phone?: string; city?: string; address?: string } | null;
      websiteError?: string;
      attemptedStrategies: string[];
    };
    expect(okData.ok).toBe(true);
    expect(okData.preview.short).toBe(false);
    expect(okData.venue?.name).toBe("YaBon");
    expect(okData.venue?.phone).toBe("+21698345160");
    expect(okData.venue?.city).toBe("La Marsa");
    expect(okData.attemptedStrategies).toContain("osm_nominatim_lookup");
    expect(okData.websiteError).toMatch(/OpenStreetMap/i);

    // Case A2: Second identical request hits D1 cache with ZERO outbound fetches
    const zeroFetchSpy = vi.fn();
    globalThis.fetch = zeroFetchSpy as unknown as typeof fetch;
    const cachedRes = await POST(
      makeRequest({ source: "https://maps.app.goo.gl/scEfu9xRiUREznGB6" }),
    );
    expect(cachedRes.status).toBe(200);
    const cachedData = (await cachedRes.json()) as {
      ok: boolean;
      cached?: boolean;
      venue: { name: string } | null;
      attemptedStrategies: string[];
    };
    expect(cachedData.ok).toBe(true);
    expect(cachedData.cached).toBe(true);
    expect(cachedData.venue?.name).toBe("YaBon");
    expect(cachedData.attemptedStrategies).toContain("d1_cache");
    expect(zeroFetchSpy).not.toHaveBeenCalled();

    // Case B: forceRefresh when BOTH Google Maps and Nominatim return 429 -> resolved short link name/URL still preserved
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("maps.app.goo.gl/scEfu9xRiUREznGB6")) {
        return new Response(null, {
          status: 302,
          headers: { location: yabonCanonical },
        });
      }
      return new Response("Rate Limited", { status: 429 });
    }) as unknown as typeof fetch;

    const failRes = await POST(
      makeRequest({
        source: "https://maps.app.goo.gl/scEfu9xRiUREznGB6",
        forceRefresh: true,
      }),
    );
    expect(failRes.status).toBe(200);
    const failData = (await failRes.json()) as {
      ok: boolean;
      preview: { url: string; name: string; short: boolean };
      venue: null;
    };
    expect(failData.ok).toBe(false);
    expect(failData.preview.short).toBe(false);
    expect(failData.preview.name).toBe("YaBon");
    expect(failData.preview.url).toContain("/maps/place/YaBon/");
  });
});
