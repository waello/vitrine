import type { AddressInfo } from "node:net";
import { describe, expect, it, vi } from "vitest";
import { runMapsMenuScraper } from "../../lib/extractors/maps-menu-scraper";
import { createSidecarOcrRunner } from "../../lib/extractors/ocr-node";
import {
  extractMenuHybrid,
  structureMenuTextWithLlm,
} from "../../lib/extractors/vision-menu";
import { runAiVenueAgent } from "../../lib/pipeline/ai-venue-agent";

describe("M8 Combined Hybrid OCR -> Text LLM -> Vision Escalation & Autonomous AI Venue Agent", () => {
  it("sidecar POST /ocr enforces auth & SSRF protection and integrates via createSidecarOcrRunner", async () => {
    const sidecarModule = (await import(
      "../../scripts/gosom-service.mjs"
    )) as {
      createSidecarServer: (
        opts?: Record<string, unknown>,
      ) => import("node:http").Server;
    };

    const runOcrSpy = vi.fn(async () => ({
      ok: true,
      text: "Cafés\nEspresso 3,500 DT\nCappuccino 5,500 DT",
      confidence: 0.91,
      langs: ["eng", "fra"],
    }));

    const server = sidecarModule.createSidecarServer({
      gosomBinary: "",
      authToken: "sidecar-secret-token",
      resolveDns: async (host: string) =>
        host === "private.internal.tn" ? ["10.0.0.5"] : ["93.184.216.34"],
      runOcr: runOcrSpy,
    });

    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", () => resolve()),
    );
    const { port } = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    try {
      // GET /health advertises ocrAvailable
      const health = await fetch(`${base}/health`);
      expect(health.status).toBe(200);
      const healthJson = (await health.json()) as { ocrAvailable?: boolean };
      expect(healthJson.ocrAvailable).toBe(true);

      // Missing auth -> 401
      const unauth = await fetch(`${base}/ocr`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: "https://cdn.example.tn/menu.jpg" }),
      });
      expect(unauth.status).toBe(401);

      // SSRF private DNS host -> 403 and runOcr never called
      const ssrf = await fetch(`${base}/ocr`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer sidecar-secret-token",
        },
        body: JSON.stringify({ url: "https://private.internal.tn/secret.jpg" }),
      });
      expect(ssrf.status).toBe(403);
      expect(runOcrSpy).not.toHaveBeenCalled();

      // Valid public URL via createSidecarOcrRunner -> 200
      const runner = createSidecarOcrRunner({
        sidecarUrl: base,
        sidecarToken: "sidecar-secret-token",
      });
      expect(runner).toBeDefined();
      const ocrText = await runner!("https://cdn.example.tn/menu.jpg");
      expect(ocrText).toContain("Espresso 3,500 DT");
      expect(runOcrSpy).toHaveBeenCalledTimes(1);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("extractMenuHybrid saves Vision tokens by structuring clean OCR text with cheap Text LLM, and escalates to Vision only when OCR fails", async () => {
    // 1. Clean OCR -> cheap text-only LLM -> ZERO image_url / Vision calls!
    const textOnlyFetch = vi.fn<typeof fetch>(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as {
        messages: Array<{ content: unknown }>;
      };
      // Verify NO image_url payload was sent (text-only call!)
      expect(typeof body.messages[1].content).toBe("string");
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
                    {
                      category: "Boissons",
                      name: "Thé aux pignons",
                      price: 7.5,
                      priceText: "7,500 DT",
                      language: "fr",
                      confidence: 0.92,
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

    const cheapRes = await extractMenuHybrid(
      ["https://lh3.googleusercontent.com/gps-cs-s/clean-menu"],
      {
        ocrRunner: async () =>
          "Boissons\nEspresso 3,500 DT\nThé aux pignons 7,500 DT\n",
        visionApiKey: "sk-openai-hybrid-test",
        fetch: textOnlyFetch,
      },
    );

    expect(cheapRes.ok).toBe(true);
    expect(cheapRes.strategyUsed).toBe("ocr_plus_text_llm");
    expect(cheapRes.ocrPhotosProcessed).toBe(1);
    expect(cheapRes.textLlmCalls).toBe(1);
    expect(cheapRes.visionPhotosAnalyzed).toBe(0);
    expect(textOnlyFetch).toHaveBeenCalledTimes(1);
    expect(cheapRes.items).toHaveLength(2);

    // 2. Empty/garbled OCR -> escalates cleanly to Vision LLM
    const escalationFetch = vi.fn<typeof fetch>(async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as {
        messages: Array<{ content: unknown }>;
      };
      // Verify Vision image_url array WAS sent on escalation
      expect(Array.isArray(body.messages[1].content)).toBe(true);
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  currency: "TND",
                  items: [
                    {
                      category: "Pizzas",
                      name: "Pizza Neptune",
                      price: 16,
                      priceText: "16 DT",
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
    });

    const escalatedRes = await extractMenuHybrid(
      ["https://lh3.googleusercontent.com/gps-cs-s/handwritten-menu"],
      {
        ocrRunner: async () => "",
        visionApiKey: "sk-openai-hybrid-test",
        fetch: escalationFetch,
      },
    );

    expect(escalatedRes.ok).toBe(true);
    expect(escalatedRes.strategyUsed).toBe("hybrid_escalated_vision");
    expect(escalatedRes.ocrPhotosProcessed).toBe(1);
    expect(escalatedRes.textLlmCalls).toBe(0);
    expect(escalatedRes.visionPhotosAnalyzed).toBe(1);
    expect(escalatedRes.items[0]).toMatchObject({
      name: "Pizza Neptune",
      priceMillimes: 16000,
    });

    // Direct structureMenuTextWithLlm check
    const directText = await structureMenuTextWithLlm(
      "Pizzas: Margherita 14 DT / Quatre Fromages 18 DT",
      {
        visionApiKey: "sk-openai-hybrid-test",
        fetch: textOnlyFetch,
      },
    );
    expect(directText.ok).toBe(true);
    expect(directText.items.length).toBe(2);
  });

  it("runAiVenueAgent autonomously orchestrates Maps -> Internal OCR -> submit_final_venue and integrates into runMapsMenuScraper(mode: ai_agent)", async () => {
    let openAiTurn = 0;
    const mockFetch: typeof fetch = async (input) => {
      const u = String(input);

      // Sidecar lookup returning a Maps listing with a menu photo and no text menu
      if (u.includes("maps-import.invalid/lookup")) {
        return new Response(
          JSON.stringify({
            listing: {
              name: "Café Dar El Medina",
              address: "Rue de la Kasbah, Tunis",
              phone: "+216 71 563 022",
              website: "",
              source: "https://www.google.com/maps/place/Cafe+Dar+El+Medina",
              placeId: "ChIJMedinaTest12345",
              rating: 4.7,
              reviewCount: 312,
              galleryUrls: [
                "https://lh3.googleusercontent.com/gps-cs-s/medina-menu-photo",
              ],
              photoUrls: [
                "https://lh3.googleusercontent.com/gps-cs-s/medina-menu-photo",
              ],
              reviews: ["Superbe terrasse"],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      // OpenAI tool-calling multi-turn conversation
      if (u === "https://api.openai.com/v1/chat/completions") {
        openAiTurn += 1;
        if (openAiTurn === 1) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    role: "assistant",
                    content: null,
                    tool_calls: [
                      {
                        id: "call_maps_1",
                        type: "function",
                        function: {
                          name: "read_google_maps",
                          arguments: JSON.stringify({
                            url_or_place_id:
                              "https://www.google.com/maps/place/Cafe+Dar+El+Medina",
                          }),
                        },
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (openAiTurn === 2) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    role: "assistant",
                    content: null,
                    tool_calls: [
                      {
                        id: "call_ocr_2",
                        type: "function",
                        function: {
                          name: "run_internal_ocr",
                          arguments: JSON.stringify({
                            image_url:
                              "https://lh3.googleusercontent.com/gps-cs-s/medina-menu-photo",
                          }),
                        },
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: "assistant",
                  content: null,
                  tool_calls: [
                    {
                      id: "call_submit_3",
                      type: "function",
                      function: {
                        name: "submit_final_venue",
                        arguments: JSON.stringify({
                          name: "Café Dar El Medina",
                          kind: "cafe",
                          address: "Rue de la Kasbah, Tunis",
                          city: "Tunis",
                          governorate: "Tunis",
                          phone: "+216 71 563 022",
                          currency: "TND",
                          language: "fr",
                          summary:
                            "Recovered full Maps listing and structured 2 menu items from free internal OCR without needing Vision.",
                          menu: [
                            {
                              category: "Thés",
                              name: "Thé à la menthe aux pignons",
                              price: 8,
                              priceText: "8,000 DT",
                              currency: "TND",
                              language: "fr",
                              confidence: 0.95,
                              menuImageUrl:
                                "https://lh3.googleusercontent.com/gps-cs-s/medina-menu-photo",
                            },
                            {
                              category: "Pâtisseries",
                              name: "Bambalouni",
                              price: 4.5,
                              priceText: "4,500 DT",
                              currency: "TND",
                              language: "fr",
                              confidence: 0.92,
                              menuImageUrl:
                                "https://lh3.googleusercontent.com/gps-cs-s/medina-menu-photo",
                            },
                          ],
                        }),
                      },
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }

      return new Response("not found", { status: 404 });
    };

    const agentRes = await runAiVenueAgent(
      "https://www.google.com/maps/place/Cafe+Dar+El+Medina",
      {
        maxSteps: 6,
        transport: {
          visionApiKey: "sk-openai-agent-test",
          visionModel: "gpt-4o-mini",
          fetch: mockFetch,
          sidecarFetcher: { fetch: mockFetch },
          ocrRunner: async () =>
            "Thés\nThé à la menthe aux pignons 8 DT\nPâtisseries\nBambalouni 4,500 DT",
        },
      },
    );

    expect(agentRes.ok).toBe(true);
    expect(agentRes.stepsExecuted).toBe(3);
    expect(agentRes.ocrPhotosProcessed).toBe(1);
    expect(agentRes.visionPhotosAnalyzed).toBe(0);
    expect(agentRes.trace.map((t) => t.tool)).toEqual([
      "read_google_maps",
      "run_internal_ocr",
      "submit_final_venue",
    ]);
    expect(agentRes.venue).toMatchObject({
      name: "Café Dar El Medina",
      kind: "cafe",
      placeId: "ChIJMedinaTest12345",
      phone: "+21671563022",
      governorate: "Tunis",
    });
    expect(agentRes.venue?.menu).toHaveLength(2);

    // End-to-end via runMapsMenuScraper({ mode: "ai_agent" })
    openAiTurn = 0;
    const scraperRes = await runMapsMenuScraper(
      {
        startUrls: ["https://www.google.com/maps/place/Cafe+Dar+El+Medina"],
        mode: "ai_agent",
        agentMaxSteps: 6,
      },
      {
        visionApiKey: "sk-openai-agent-test",
        visionModel: "gpt-4o-mini",
        fetch: mockFetch,
        sidecarFetcher: { fetch: mockFetch },
        ocrRunner: async () =>
          "Thés\nThé à la menthe aux pignons 8 DT\nPâtisseries\nBambalouni 4,500 DT",
      },
    );

    expect(scraperRes.ok).toBe(true);
    expect(scraperRes.stats.mode).toBe("ai_agent");
    expect(scraperRes.stats.agentSteps).toBe(3);
    expect(scraperRes.stats.ocrPhotosProcessed).toBe(1);
    expect(scraperRes.stats.visionPhotosAnalyzed).toBe(0);
    expect(scraperRes.agentTrace).toHaveLength(1);
    expect(scraperRes.venues).toHaveLength(1);
    expect(scraperRes.items).toHaveLength(2);
    expect(scraperRes.items[0]).toMatchObject({
      placeId: "ChIJMedinaTest12345",
      placeName: "Café Dar El Medina",
      name: "Thé à la menthe aux pignons",
      price: 8,
      currency: "TND",
    });
  });
});
