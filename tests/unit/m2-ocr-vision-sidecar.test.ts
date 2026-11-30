import { describe, it, expect, vi } from "vitest";
import { readdirSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import {
  extractMenuFromImageBuffer,
  extractMenuFromImageUrl,
  extractMenuFromImages,
  extractMenuFromOcrText,
  hasValidImageMagicBytes,
} from "@/lib/extractors/ocr-node";
import {
  extractMenuWithVision,
  resolveVisionConfig,
} from "@/lib/extractors/vision-menu";

describe("M2 Node OCR, Vision LLM & Decoupled Playwright Sidecar", () => {
  it("ocr-node extracts Tunisian FR/AR/EN menus via ocrRunner and rejects noise/empty text cleanly", async () => {
    const res = await extractMenuFromImageUrl("https://cdn.example.tn/menu1.jpg", {
      ocrRunner: async () =>
        [
          "Boissons Chaudes",
          "Espresso 3,500 DT",
          "Thé aux pignons 7d500",
          "Pizzas",
          "Pizza Thon 26cm 15 DT / 33cm 20 DT",
        ].join("\n"),
    });

    expect(res.ok).toBe(true);
    expect(res.items.length).toBe(3);
    expect(res.items[0]).toMatchObject({
      name: "Espresso",
      category: "Boissons Chaudes",
      priceMillimes: 3500,
      currency: "TND",
    });
    expect(res.items[1]).toMatchObject({
      name: "Thé aux pignons",
      priceMillimes: 7500,
    });
    expect(res.items[2].variants).toEqual([
      { label: "26cm", priceMillimes: 15000 },
      { label: "33cm", priceMillimes: 20000 },
    ]);

    // Empty and gibberish noise MUST return 0 items
    expect(extractMenuFromOcrText("")).toEqual([]);
    expect(extractMenuFromOcrText("!!! ### --- 12345 @@@ ...")).toEqual([]);
    expect(extractMenuFromOcrText("Tél: +216 71 234 567\nWiFi: cafe2026")).toEqual([]);

    // Multi-image batch via ocrRunner deduplicates cleanly
    const batch = await extractMenuFromImages(
      ["https://cdn.example.tn/p1.jpg", "https://cdn.example.tn/p2.jpg"],
      {
        ocrRunner: async (url) =>
          url.endsWith("p1.jpg")
            ? "Cafés\nEspresso 4 DT\n"
            : "Cafés\nEspresso 4 DT\nLatte 6 DT\n",
      },
    );
    expect(batch.ok).toBe(true);
    expect(batch.items.length).toBe(2);

    // SSRF image URL blocked with 0 fetches when no ocrRunner
    const ssrfFetch = vi.fn<typeof fetch>();
    const blocked = await extractMenuFromImageUrl("https://127.0.0.1/secret.png", {
      fetch: ssrfFetch,
    });
    expect(blocked.ok).toBe(false);
    expect(ssrfFetch).not.toHaveBeenCalled();
    expect(blocked.diagnostics.some((d) => d.code === "ssrf_blocked")).toBe(true);
  });

  it("vision-menu performs strict 0-fetch no-op when unconfigured and parses Gemini/OpenAI/Anthropic responses", async () => {
    const spyFetch = vi.fn<typeof fetch>();
    expect(resolveVisionConfig({ env: {} })).toBeNull();

    const skipped = await extractMenuWithVision(["https://cdn.example.tn/m.jpg"], {
      fetch: spyFetch,
      env: {},
    });
    expect(skipped.skipped).toBe(true);
    expect(skipped.ok).toBe(false);
    expect(skipped.items).toEqual([]);
    expect(spyFetch).not.toHaveBeenCalled();

    // Mock OpenAI-compatible response with variants & variable price
    const openAiRes = await extractMenuWithVision(
      ["https://cdn.example.tn/menu-board.jpg"],
      {
        visionApiKey: "sk-test-openai-secret",
        apiBaseUrl: "https://mock-vision.local/v1",
        fetch: async (input) => {
          expect(String(input)).toBe("https://mock-vision.local/v1/chat/completions");
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      currency: "TND",
                      items: [
                        {
                          name: "Pizza Margherita",
                          category: "Pizzas",
                          priceMillimes: 14000,
                          variants: [
                            { label: "26cm", priceMillimes: 14000 },
                            { label: "33cm", priceMillimes: 19000 },
                          ],
                        },
                        {
                          name: "Dorade",
                          category: "Poissons",
                          priceMillimes: null,
                          priceText: "Selon arrivage",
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
    expect(openAiRes.ok).toBe(true);
    expect(openAiRes.skipped).toBe(false);
    expect(openAiRes.provider).toBe("openai");
    expect(openAiRes.items.length).toBe(2);
    expect(openAiRes.items[0].variants?.length).toBe(2);
    expect(openAiRes.items[1].priceMillimes).toBeNull();
    expect(openAiRes.items[1].priceText).toBe("Selon arrivage");

    // Mock Gemini response (with inline base64)
    const geminiRes = await extractMenuWithVision(
      [{ base64: "AAAA", mimeType: "image/jpeg" }],
      {
        apiKey: "AIzaFakeGeminiKey999",
        fetch: async () =>
          new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [
                      {
                        text: '```json\n{"currency":"TND","items":[{"name":"Brik au thon","category":"Entrées","priceMillimes":4500}]}\n```',
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      },
    );
    expect(geminiRes.ok).toBe(true);
    expect(geminiRes.provider).toBe("gemini");
    expect(geminiRes.items[0]).toMatchObject({
      name: "Brik au thon",
      priceMillimes: 4500,
    });

    // Mock Anthropic response + API key redaction on error
    const anthRes = await extractMenuWithVision(
      ["https://cdn.example.tn/menu.jpg"],
      {
        apiKey: "sk-ant-secret-key-999",
        fetch: async () => {
          throw new Error("Upstream failed with sk-ant-secret-key-999");
        },
      },
    );
    expect(anthRes.ok).toBe(false);
    expect(anthRes.provider).toBe("anthropic");
    expect(anthRes.diagnostics[0].message).not.toContain("sk-ant-secret-key-999");
    expect(anthRes.diagnostics[0].message).toContain("[REDACTED]");
  });

  it("decoupled sidecar starts cleanly without VITRINE_GOSOM_BIN, serves GET /health, broadens mapsLink, and blocks SSRF on POST /render-page", async () => {
    const prevGosom = process.env.VITRINE_GOSOM_BIN;
    delete process.env.VITRINE_GOSOM_BIN;

    const sidecarModule = (await import(
      "../../scripts/gosom-service.mjs"
    )) as {
      createSidecarServer: (opts?: Record<string, unknown>) => import("node:http").Server;
      mapsLink: (value: string) => URL | null;
    };

    // Broadened mapsLink validation
    expect(sidecarModule.mapsLink("https://www.google.tn/maps/place/Cafe")).not.toBeNull();
    expect(sidecarModule.mapsLink("https://maps.google.fr/place/Cafe")).not.toBeNull();
    expect(sidecarModule.mapsLink("https://g.page/cafe-marsa")).not.toBeNull();
    expect(sidecarModule.mapsLink("https://g.co/kgs/AbCdEf1")).not.toBeNull();
    expect(sidecarModule.mapsLink("https://maps.app.goo.gl/AbCd123")).not.toBeNull();
    expect(sidecarModule.mapsLink("https://evil.tn/maps")).toBeNull();

    const renderSpy = vi.fn(async () => ({
      url: "https://cafe.tn",
      title: "Cafe",
      html: "<html></html>",
      text: "Cafe",
      links: [],
    }));

    const server = sidecarModule.createSidecarServer({
      gosomBinary: "",
      resolveDns: async (host: string) =>
        host === "internal.tn" ? ["10.0.0.5"] : ["93.184.216.34"],
      renderPageDom: renderSpy,
      readMapsMenuLinks: async () => ({
        name: "Café Sidi Bou",
        address: "Sidi Bou Saïd, Tunis",
        phone: "+216 71 740 000",
        orders: [],
        gallery: [],
        menuItems: [{ name: "Thé à la menthe", category: "Thés", priceText: "5 DT" }],
      }),
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    try {
      // GET /health
      const healthRes = await fetch(`${base}/health`);
      expect(healthRes.status).toBe(200);
      const healthJson = (await healthRes.json()) as Record<string, unknown>;
      expect(healthJson.ok).toBe(true);
      expect(healthJson.mode).toBe("playwright-primary");
      expect(healthJson.gosomAvailable).toBe(false);
      expect(typeof healthJson.browserAvailable).toBe("boolean");

      // POST /lookup returns Playwright-primary listing without Gosom
      const lookupRes = await fetch(`${base}/lookup`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://www.google.tn/maps/place/Cafe+Sidi+Bou" }),
      });
      expect(lookupRes.status).toBe(200);
      const lookupJson = (await lookupRes.json()) as {
        listing: { name: string; menuItems: unknown[] };
      };
      expect(lookupJson.listing.name).toBe("Café Sidi Bou");
      expect(lookupJson.listing.menuItems.length).toBe(1);

      // POST /render-page blocks SSRF targets (localhost, 127.0.0.1, private DNS) with 0 browser calls
      for (const badUrl of [
        "https://localhost/admin",
        "https://127.0.0.1/secret",
        "https://internal.tn/secret",
      ]) {
        const ssrfRes = await fetch(`${base}/render-page`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: badUrl }),
        });
        expect(ssrfRes.status).toBe(403);
      }
      expect(renderSpy).not.toHaveBeenCalled();

      // POST /render-page succeeds on public URL
      const okRender = await fetch(`${base}/render-page`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://cafe-public.tn/menu" }),
      });
      expect(okRender.status).toBe(200);
      expect(renderSpy).toHaveBeenCalledTimes(1);

      // POST /render-page blocks trailing-dot FQDN SSRF (localhost.)
      const trailingDotRes = await fetch(`${base}/render-page`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://localhost./admin" }),
      });
      expect(trailingDotRes.status).toBe(403);
      expect(renderSpy).toHaveBeenCalledTimes(1);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (prevGosom !== undefined) process.env.VITRINE_GOSOM_BIN = prevGosom;
    }
  });

  it("Gemini Vision enforces SSRF/DNS/Content-Type/10MB bounds and short-circuits with 0 Gemini calls when no valid images load", async () => {
    const spyFetch = vi.fn<typeof fetch>(async (input) => {
      const u = String(input);
      if (u === "https://not-image.example.tn/page") {
        return new Response("<html>secret</html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        });
      }
      if (u === "https://huge-image.example.tn/menu.jpg") {
        return new Response(new Uint8Array([0xff, 0xd8, 0xff]), {
          status: 200,
          headers: {
            "content-type": "image/jpeg",
            "content-length": String(15_000_000),
          },
        });
      }
      return new Response("unexpected", { status: 200 });
    });

    // 1. Metadata IP / HTTP / trailing-dot SSRF -> 0 fetch calls (neither image nor Gemini!)
    const ssrfRes = await extractMenuWithVision(
      [
        "http://169.254.169.254/latest/meta-data/iam",
        "https://localhost./secret.jpg",
        "https://evil.internal.tn/menu.jpg",
      ],
      {
        provider: "gemini",
        apiKey: "AIzaFakeGeminiKey123",
        fetch: spyFetch,
        resolveDns: async (host) =>
          host === "evil.internal.tn" ? ["10.0.0.5"] : ["93.184.216.34"],
      },
    );
    expect(ssrfRes.ok).toBe(false);
    expect(spyFetch).not.toHaveBeenCalled();
    expect(ssrfRes.diagnostics.some((d) => d.code === "ssrf_blocked")).toBe(true);
    expect(ssrfRes.diagnostics.some((d) => d.code === "vision_no_valid_images")).toBe(true);

    // 2. Non-image content-type & oversized image -> rejected before calling Gemini API
    const invalidMediaRes = await extractMenuWithVision(
      [
        "https://not-image.example.tn/page",
        "https://huge-image.example.tn/menu.jpg",
      ],
      {
        provider: "gemini",
        apiKey: "AIzaFakeGeminiKey123",
        fetch: spyFetch,
        resolveDns: async () => ["93.184.216.34"],
      },
    );
    expect(invalidMediaRes.ok).toBe(false);
    expect(
      spyFetch.mock.calls.some(([u]) => String(u).includes("generativelanguage.googleapis.com")),
    ).toBe(false);
    expect(invalidMediaRes.diagnostics.some((d) => d.code === "vision_invalid_content_type")).toBe(true);
    expect(invalidMediaRes.diagnostics.some((d) => d.code === "vision_image_too_large")).toBe(true);
    expect(invalidMediaRes.diagnostics.some((d) => d.code === "vision_no_valid_images")).toBe(true);
  });

  it("sidecar browser safety checker blocks trailing-dot/private DNS hops and POST /render-page enforces concurrency capacity", async () => {
    const linksModule = (await import(
      "../../scripts/gosom-menu-links.mjs"
    )) as {
      isSafeBrowserHostname: (host: string) => boolean;
      createBrowserHostSafetyChecker: (
        resolveDns?: (host: string) => Promise<string[]>,
      ) => (host: string) => Promise<boolean>;
    };
    const sidecarModule = (await import(
      "../../scripts/gosom-service.mjs"
    )) as {
      createSidecarServer: (opts?: Record<string, unknown>) => import("node:http").Server;
    };

    expect(linksModule.isSafeBrowserHostname("localhost.")).toBe(false);
    expect(linksModule.isSafeBrowserHostname("metadata.google.internal.")).toBe(false);

    const dnsSpy = vi.fn(async (host: string) =>
      host === "rebind.evil.tn" ? ["127.0.0.1"] : ["93.184.216.34"],
    );
    const checkHost = linksModule.createBrowserHostSafetyChecker(dnsSpy);
    expect(await checkHost("rebind.evil.tn")).toBe(false);
    expect(await checkHost("cafe-public.tn")).toBe(true);
    // Cached second call avoids redundant DNS lookup
    expect(await checkHost("cafe-public.tn")).toBe(true);
    expect(dnsSpy).toHaveBeenCalledTimes(2);

    // Concurrency cap on POST /render-page (capacity = 1)
    let releaseFirst!: () => void;
    const gate = new Promise<void>((r) => {
      releaseFirst = r;
    });
    const server = sidecarModule.createSidecarServer({
      gosomBinary: "",
      capacity: 1,
      resolveDns: async () => ["93.184.216.34"],
      renderPageDom: async () => {
        await gate;
        return { url: "https://cafe-public.tn", title: "Cafe", html: "", text: "", links: [] };
      },
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;
    try {
      const req1 = fetch(`${base}/render-page`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://cafe-public.tn/1" }),
      });
      await new Promise((r) => setTimeout(r, 25));
      const req2 = await fetch(`${base}/render-page`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://cafe-public.tn/2" }),
      });
      expect(req2.status).toBe(429);
      releaseFirst();
      expect((await req1).status).toBe(200);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("ocr-node safely rejects corrupted/non-image bytes without crashing Node or polluting public/ocr/", async () => {
    expect(hasValidImageMagicBytes(new TextEncoder().encode("SECRET"))).toBe(false);
    expect(
      hasValidImageMagicBytes(
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]),
      ),
    ).toBe(true);

    const corruptBufRes = await extractMenuFromImageBuffer(
      new TextEncoder().encode("<html>not an image</html>"),
    );
    expect(corruptBufRes.ok).toBe(false);
    expect(corruptBufRes.diagnostics.some((d) => d.code === "ocr_invalid_image")).toBe(true);

    const corruptUrlRes = await extractMenuFromImageUrl("https://cafe.tn/disguised.jpg", {
      resolveDns: async () => ["93.184.216.34"],
      fetch: async () =>
        new Response(new TextEncoder().encode("SECRET"), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        }),
    });
    expect(corruptUrlRes.ok).toBe(false);
    expect(corruptUrlRes.diagnostics.some((d) => d.code === "ocr_invalid_image")).toBe(true);

    // Ensure no uncompressed .traineddata files were written into public/ocr/
    const ocrFiles = readdirSync(resolve(process.cwd(), "public/ocr"));
    expect(ocrFiles.filter((f) => f.endsWith(".traineddata"))).toEqual([]);
  });
});
