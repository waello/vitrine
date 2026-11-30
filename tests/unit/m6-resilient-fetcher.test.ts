import { describe, expect, it, vi } from "vitest";
import type { AddressInfo } from "node:net";
import { DatabaseSync } from "node:sqlite";
import { extractMapsLink } from "@/lib/extractors/maps";
import { createResilientFetch } from "@/lib/vitrine-fetcher";
import {
  readSourcePreviewCache,
  writeSourcePreviewCache,
  type D1Like,
} from "@/lib/vitrine-source-cache";
import {
  callSidecarSwarm,
  parseSidecarUrls,
  resetSwarmState,
} from "@/lib/vitrine-swarm";
import type { ExtractedVenue } from "@/lib/schema/venue-ingestion";

function createSqliteD1(sqlite: DatabaseSync): D1Like {
  return {
    prepare(sql: string) {
      let params: unknown[] = [];
      const stmtObj = {
        bind(...values: unknown[]) {
          params = values;
          return stmtObj;
        },
        async first<T = Record<string, unknown>>() {
          const row = sqlite.prepare(sql).get(...(params as never[]));
          return (row ?? null) as T | null;
        },
        async run() {
          return sqlite.prepare(sql).run(...(params as never[]));
        },
      };
      return stmtObj;
    },
    async exec(query: string) {
      sqlite.exec(query);
    },
  };
}

describe("M6 Internal Resilient Fetcher, D1 Cache, Places Fast-Path & Overpass Fallback", () => {
  it("trips Google Maps circuit breaker on 429, short-circuits subsequent hits in 0ms, and recovers via half-open probe", async () => {
    let clock = 1_000_000;
    let upstreamCalls = 0;
    let shouldRateLimit = true;

    const fetcher = createResilientFetch(
      async () => {
        upstreamCalls++;
        if (shouldRateLimit) {
          return new Response("Too Many Requests", { status: 429 });
        }
        return new Response("OK", {
          status: 200,
          headers: { "content-type": "text/plain" },
        });
      },
      {
        isolated: true,
        google429CooldownMs: 30_000,
        disablePacing: true,
        now: () => clock,
      },
    );

    // 1. First hit gets 429 and opens circuit
    const r1 = await fetcher("https://www.google.com/maps/place/YaBon");
    expect(r1.status).toBe(429);
    expect(upstreamCalls).toBe(1);

    // 2. Second hit during cooldown short-circuits without hitting upstream
    const r2 = await fetcher("https://www.google.com/maps/place/OtherPlace");
    expect(r2.status).toBe(429);
    expect(r2.headers.get("x-vitrine-circuit")).toBe("open");
    expect(upstreamCalls).toBe(1);

    // 3. Advance clock past cooldown -> half-open probe succeeds and closes circuit
    clock += 31_000;
    shouldRateLimit = false;
    const r3 = await fetcher("https://www.google.com/maps/place/Recovered");
    expect(r3.status).toBe(200);
    expect(upstreamCalls).toBe(2);

    // 4. Next hit proceeds normally
    const r4 = await fetcher("https://www.google.com/maps/place/Normal");
    expect(r4.status).toBe(200);
    expect(upstreamCalls).toBe(3);
  });

  it("coalesces concurrent identical GET requests (singleflight), caches 200 & 302 redirects, and retries transient 503", async () => {
    let calls = 0;
    const fetcher = createResilientFetch(
      async (input) => {
        calls++;
        const u = String(input);
        if (u.includes("maps.app.goo.gl/ShortTest")) {
          return new Response(null, {
            status: 302,
            headers: { location: "https://www.google.com/maps/place/Test" },
          });
        }
        if (u.includes("flaky.example")) {
          if (calls === 1) {
            return new Response("Bad Gateway", { status: 503 });
          }
          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        await new Promise((r) => setTimeout(r, 25));
        return new Response(JSON.stringify({ hello: "world" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
      { isolated: true, disablePacing: true, maxTransientRetries: 1 },
    );

    // Transient 503 auto-retries to 200
    const retryRes = await fetcher("https://flaky.example/api");
    expect(retryRes.status).toBe(200);
    expect(calls).toBe(2);

    // 5 concurrent identical GETs coalesce into 1 upstream call
    calls = 0;
    const burst = await Promise.all(
      Array.from({ length: 5 }, () => fetcher("https://api.example/same")),
    );
    expect(calls).toBe(1);
    for (const r of burst) {
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ hello: "world" });
    }

    // Subsequent call hits LRU cache (0 upstream calls)
    const cached = await fetcher("https://api.example/same");
    expect(calls).toBe(1);
    expect(await cached.json()).toEqual({ hello: "world" });

    // Short-link 302 redirect is cached
    calls = 0;
    const redir1 = await fetcher("https://maps.app.goo.gl/ShortTest", {
      redirect: "manual",
    });
    const redir2 = await fetcher("https://maps.app.goo.gl/ShortTest", {
      redirect: "manual",
    });
    expect(calls).toBe(1);
    expect(redir1.status).toBe(302);
    expect(redir2.headers.get("location")).toBe(
      "https://www.google.com/maps/place/Test",
    );
  });

  it("uses Google Places API fast-path before scraping www.google.com and resolves Places photos cleanly", async () => {
    const fetchSpy = vi.fn(async (input: RequestInfo | URL) => {
      const u = String(input);
      if (u.includes("maps.app.goo.gl/FastPath1")) {
        return new Response(null, {
          status: 302,
          headers: {
            location:
              "https://www.google.com/maps/place/YaBon/@36.8802852,10.3277684,17z/data=!4m2!3m1!1s0x12e2b48d49f87673:0x5e2b3058dcbbc35c",
          },
        });
      }
      if (u.includes("places.googleapis.com/v1/places:searchText")) {
        return new Response(
          JSON.stringify({
            places: [
              {
                id: "ChIJc3b4SY204hIRXMO73FgwK14",
                displayName: { text: "YaBon" },
                formattedAddress: "Rue 2 mars 1924, La Marsa 2070, Tunisia",
                location: { latitude: 36.8802852, longitude: 10.3277684 },
                internationalPhoneNumber: "+216 98 345 160",
                rating: 4.6,
                userRatingCount: 112,
                primaryType: "seafood_restaurant",
                types: ["seafood_restaurant", "restaurant"],
                photos: [
                  { name: "places/ChIJc3b4SY204hIRXMO73FgwK14/photos/PhotoRef001" },
                ],
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (u.includes("places.googleapis.com/v1/places/ChIJc3b4SY204hIRXMO73FgwK14/photos/PhotoRef001/media")) {
        return new Response(
          JSON.stringify({
            photoUri: "https://lh3.googleusercontent.com/places/YaBonHero001=w1200",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      // www.google.com/maps MUST NEVER BE HIT when Places API succeeds!
      throw new Error(`Unexpected upstream scrape: ${u}`);
    });

    const res = await extractMapsLink("https://maps.app.goo.gl/FastPath1", {
      googlePlacesApiKey: "AIzaFakeKeyFastPath",
      resolveDns: async () => ["93.184.216.34"],
      fetch: fetchSpy as unknown as typeof fetch,
    });

    expect(res.ok).toBe(true);
    expect(res.venue?.name).toBe("YaBon");
    expect(res.venue?.rating).toBe(4.6);
    expect(res.venue?.photos).toContain(
      "https://lh3.googleusercontent.com/places/YaBonHero001=w1200",
    );
    expect(res.attemptedStrategies).toContain("google_places_api");
    expect(res.attemptedStrategies).not.toContain("maps_preview_place");
  });

  it("falls back to OpenStreetMap Overpass spatial POI query when Nominatim text search returns empty", async () => {
    const res = await extractMapsLink(
      "https://www.google.com/maps/place/Chez+Marsa/@36.8802,10.3277,17z/data=!4m2!3m1!1s0x12e2b48d49f87673:0x9999999999999999",
      {
        resolveDns: async () => ["93.184.216.34"],
        fetch: async (input) => {
          const u = String(input);
          if (u.includes("google.com/maps")) {
            return new Response("Too Many Requests", { status: 429 });
          }
          if (u.includes("nominatim.openstreetmap.org/search")) {
            return new Response("[]", {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          if (u.includes("overpass-api.de/api/interpreter")) {
            return new Response(
              JSON.stringify({
                elements: [
                  {
                    lat: 36.88021,
                    lon: 10.32772,
                    tags: {
                      name: "Chez Marsa",
                      amenity: "restaurant",
                      cuisine: "tunisian;seafood",
                      phone: "+216 71 740 555",
                      "contact:instagram": "@chezmarsa_tn",
                      "addr:street": "Avenue Habib Bourguiba",
                      "addr:city": "La Marsa",
                      "addr:postcode": "2070",
                    },
                  },
                ],
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          return new Response("Not Found", { status: 404 });
        },
      },
    );

    expect(res.ok).toBe(true);
    expect(res.attemptedStrategies).toContain("osm_overpass_lookup");
    expect(res.venue?.name).toBe("Chez Marsa");
    expect(res.venue?.phone).toBe("+21671740555");
    expect(res.venue?.socialLinks.instagram).toBe(
      "https://www.instagram.com/chezmarsa_tn/",
    );
    expect(res.venue?.address).toContain("Avenue Habib Bourguiba");
  });

  it("persists and retrieves venue payloads in D1 source_preview_cache by both short URL and canonical URL", async () => {
    const sqlite = new DatabaseSync(":memory:");
    const db = createSqliteD1(sqlite);

    const venue: ExtractedVenue = {
      name: "YaBon",
      kind: "restaurant",
      sourceUrl: "https://maps.app.goo.gl/scEfu9xRiUREznGB6",
      canonicalUrl:
        "https://www.google.com/maps/place/YaBon/@36.8802852,10.3277684,17z",
      platform: "google_maps",
      featureId: "0x12e2b48d49f87673:0x5e2b3058dcbbc35c",
      address: "Rue du 2 Mars 1934, La Marsa, Tunis, 2070, Tunisie",
      governorate: "Tunis",
      city: "La Marsa",
      latitude: 36.8802852,
      longitude: 10.3277684,
      phone: "+21698345160",
      language: "fr",
      currency: "TND",
      photos: [],
      gallery: [],
      reviews: [],
      socialLinks: { facebook: "https://www.facebook.com/YABON.LaMarsa/" },
      menu: [],
      dedupeKeys: ["phone:+21698345160"],
      diagnostics: [],
    };

    await writeSourcePreviewCache(
      db,
      "https://maps.app.goo.gl/scEfu9xRiUREznGB6",
      null,
      {
        venue,
        diagnostics: [],
        attemptedStrategies: ["resolve_redirects", "osm_nominatim_lookup"],
      },
    );

    const byShort = await readSourcePreviewCache(
      db,
      "https://maps.app.goo.gl/scEfu9xRiUREznGB6",
      null,
    );
    expect(byShort?.venue.name).toBe("YaBon");

    const byCanonical = await readSourcePreviewCache(
      db,
      "https://www.google.com/maps/place/YaBon/@36.8802852,10.3277684,17z",
      null,
    );
    expect(byCanonical?.venue.phone).toBe("+21698345160");

    sqlite.close();
  });

  it("routes across multi-node VITRINE_SIDECAR_URLS swarm with round-robin, Bearer auth, instant 429 failover, and Fetcher Node cache", async () => {
    resetSwarmState();

    expect(
      parseSidecarUrls(
        "https://node1.example/",
        "https://node2.example, https://node1.example ; not-a-url",
      ),
    ).toEqual(["https://node2.example", "https://node1.example"]);

    const sidecarMod = (await import("../../scripts/gosom-service.mjs")) as {
      createSidecarServer: (opts?: Record<string, unknown>) => import("node:http").Server;
    };
    const fastPbMod = (await import("../../scripts/vitrine-fast-pb.mjs")) as {
      ProxyPool: new (raw: string) => {
        size: number;
        pickEntry: () => { url: string } | null;
        markRateLimited: (entry: { url: string } | null, ms?: number) => void;
      };
    };

    // ProxyPool rotates & skips rate-limited proxies
    const pool = new fastPbMod.ProxyPool("http://p1.local:8080,http://p2.local:8080");
    expect(pool.size).toBe(2);
    const p1 = pool.pickEntry();
    expect(p1?.url).toBe("http://p1.local:8080/");
    pool.markRateLimited(p1, 30_000);
    expect(pool.pickEntry()?.url).toBe("http://p2.local:8080/");

    // Spin up a real Vitrine Fetcher Node with Bearer auth + mocked Fast HTTP PB
    let fastPbCalls = 0;
    const authToken = "swarm-secret-token-2026";
    const healthyNode = sidecarMod.createSidecarServer({
      gosomBinary: "",
      authToken,
      enableFastPb: true,
      getPlaywrightStatus: async () => ({
        playwrightAvailable: false,
        chromiumPath: null,
        browserAvailable: false,
      }),
      fastLookupMapsPlace: async () => {
        fastPbCalls++;
        return {
          name: "YaBon",
          source: "https://www.google.com/maps/place/YaBon/@36.8802852,10.3277684,17z",
          address: "Rue 2 mars 1924, La Marsa 2070, Tunisia",
          phone: "+216 98 345 160",
          rating: 4.6,
          reviewCount: 112,
          latitude: 36.8802852,
          longitude: 10.3277684,
          orderUrls: ["https://glovoapp.com/tn/fr/tunis/yabon-tis"],
          socialLinks: { facebook: "https://facebook.com/YABON.LaMarsa" },
          photoUrls: [],
          galleryUrls: [],
          reviews: ["Great grilled fish"],
        };
      },
    });

    await new Promise<void>((resolve) =>
      healthyNode.listen(0, "127.0.0.1", () => resolve()),
    );
    const { port } = healthyNode.address() as AddressInfo;
    const healthyUrl = `http://127.0.0.1:${port}`;

    try {
      // Unauthenticated request rejected with 401; /health stays 200
      const hRes = await fetch(`${healthyUrl}/health`);
      expect(hRes.status).toBe(200);
      const hJson = (await hRes.json()) as Record<string, unknown>;
      expect(hJson.fastHttpPbAvailable).toBe(true);
      expect(hJson.authEnabled).toBe(true);

      const unauthRes = await fetch(`${healthyUrl}/lookup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://maps.app.goo.gl/scEfu9xRiUREznGB6" }),
      });
      expect(unauthRes.status).toBe(401);

      // Swarm call: Node 1 returns 429 -> instantly fails over to Node 2 (healthyNode) with Bearer auth!
      const origFetch = globalThis.fetch;
      const swarmRes = await callSidecarSwarm<{ listing?: { name: string; rating: number } }>(
        "/lookup",
        { url: "https://maps.app.goo.gl/scEfu9xRiUREznGB6" },
        AbortSignal.timeout(10_000),
        {
          sidecarUrls: ["http://throttled-node-1.invalid", healthyUrl],
          sidecarToken: authToken,
          fetch: async (input, init) => {
            if (String(input).includes("throttled-node-1.invalid")) {
              return new Response("Busy", { status: 429, headers: { "Retry-After": "30" } });
            }
            return origFetch(input, init);
          },
        },
      );

      expect(swarmRes.ok).toBe(true);
      expect(swarmRes.usedSwarmFailover).toBe(true);
      expect(swarmRes.data?.listing?.name).toBe("YaBon");
      expect(swarmRes.data?.listing?.rating).toBe(4.6);
      expect(fastPbCalls).toBe(1);

      // Second lookup hits Fetcher Node's LRU cache (fastPbCalls remains 1!)
      const cachedRes = await callSidecarSwarm<{ listing?: { name: string }; cached?: boolean }>(
        "/lookup",
        { url: "https://maps.app.goo.gl/scEfu9xRiUREznGB6" },
        AbortSignal.timeout(10_000),
        {
          sidecarUrls: ["http://throttled-node-1.invalid", healthyUrl],
          sidecarToken: authToken,
          fetch: origFetch,
        },
      );
      expect(cachedRes.ok).toBe(true);
      expect(cachedRes.data?.cached).toBe(true);
      expect(cachedRes.attempts).toBe(1); // Skipped cooling throttled-node-1 immediately!
      expect(fastPbCalls).toBe(1);
    } finally {
      await new Promise<void>((resolve) => healthyNode.close(() => resolve()));
      resetSwarmState();
    }
  });

  it("isolates Google Maps circuit buckets (HTML vs PB vs tbm=map), recovers via /search?tbm=map, and passes unresolved short links to sidecar", async () => {
    // 1. HTML 429 on /maps/place MUST NOT short-circuit /maps/preview/place or /search?tbm=map
    const fetcher = createResilientFetch(
      async (input) => {
        const u = String(input);
        if (u.includes("/maps/place/")) {
          return new Response("Too Many Requests", { status: 429 });
        }
        return new Response(")]}'[]", {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      },
      { isolated: true, disablePacing: true },
    );

    const htmlRes = await fetcher("https://www.google.com/maps/place/YaBon");
    expect(htmlRes.status).toBe(429);
    const pbRes = await fetcher(
      "https://www.google.com/maps/preview/place?authuser=0&hl=en&pb=123",
    );
    expect(pbRes.status).toBe(200);
    const tbmRes = await fetcher(
      "https://www.google.com/search?tbm=map&authuser=0&hl=en&q=YaBon&pb=123",
    );
    expect(tbmRes.status).toBe(200);

    // 2. When /maps/preview/place and HTML both return 429, /search?tbm=map still extracts full venue
    const placeArr: unknown[] = new Array(210).fill(null);
    placeArr[4] = [null, null, "$$", null, null, null, null, 4.6, 112];
    placeArr[9] = [null, null, 36.8802852, 10.3277684];
    placeArr[10] = "0x12e2b48d49f87673:0x5e2b3058dcbbc35c";
    placeArr[11] = "YaBon";
    placeArr[13] = ["Fish restaurant"];
    placeArr[39] = "Rue 2 mars 1924, La Marsa 2070, Tunisia";
    placeArr[78] = "ChIJc3b4SY204hIRXMO73FgwK14";
    placeArr[178] = [["+216 98 345 160"]];
    const searchRow: unknown[] = new Array(15).fill(null);
    searchRow[14] = placeArr;
    const tbmJson = ")]}'" + JSON.stringify([[null, [searchRow]]]);

    const tbmExtract = await extractMapsLink(
      "https://www.google.com/maps/place/YaBon/@36.8802852,10.3277684,17z/data=!4m2!3m1!1s0x12e2b48d49f87673:0x5e2b3058dcbbc35c",
      {
        resolveDns: async () => ["93.184.216.34"],
        fetch: createResilientFetch(
          async (input) => {
            const u = String(input);
            if (u.includes("/search?tbm=map")) {
              return new Response(tbmJson, {
                status: 200,
                headers: { "content-type": "application/json" },
              });
            }
            return new Response("Too Many Requests", { status: 429 });
          },
          { isolated: true, disablePacing: true },
        ),
      },
    );
    expect(tbmExtract.ok).toBe(true);
    expect(tbmExtract.venue?.name).toBe("YaBon");
    expect(tbmExtract.venue?.rating).toBe(4.6);
    expect(tbmExtract.venue?.phone).toBe("+21698345160");
    expect(tbmExtract.attemptedStrategies).toContain("maps_search_tbm");

    // 3. Short link blocked/429 on Worker still passes through to configured sidecar
    const shortPassthrough = await extractMapsLink(
      "https://maps.app.goo.gl/BlockedOnEdge123",
      {
        sidecarUrl: "http://127.0.0.1:8788",
        resolveDns: async () => ["93.184.216.34"],
        fetch: async (input) => {
          const u = String(input);
          if (u.includes("maps.app.goo.gl/BlockedOnEdge123")) {
            return new Response("Too Many Requests", { status: 429 });
          }
          if (u === "http://127.0.0.1:8788/lookup") {
            return new Response(
              JSON.stringify({
                listing: {
                  name: "Zit w Zitoon",
                  source:
                    "https://www.google.com/maps/place/Zit+w+Zitoon/@36.8842924,10.3311013,17z/data=!4m2!3m1!1s0x12e2b5906a3790c9:0xf86767777b1d6938",
                  address: "Rue Salambo, Marsa 2070, Tunisia",
                  phone: "+216 26 636 251",
                  rating: 4.7,
                  reviewCount: 451,
                  hours: [{ day: 1, open: "12:00", close: "23:30" }],
                  reviews: ["Authentic Tunisian food"],
                  photoUrls: [],
                  galleryUrls: [],
                  orderUrls: [],
                },
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          return new Response("Not Found", { status: 404 });
        },
      },
    );
    expect(shortPassthrough.ok).toBe(true);
    expect(shortPassthrough.venue?.name).toBe("Zit w Zitoon");
    expect(shortPassthrough.venue?.rating).toBe(4.7);
    expect(shortPassthrough.attemptedStrategies).toContain("sidecar_lookup");
  });
});

