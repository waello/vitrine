import { describe, it, expect, vi } from "vitest";
import { GET as mapsPhotoGet } from "@/app/api/maps-photo/route";
import { extractMapsLink } from "@/lib/extractors/maps";
import {
  extractAppInitState,
  extractMapsUrlCategoryHints,
  extractOgFallback,
  parseOpeningHours,
  parsePlacePayload,
  readPublicPlaceDetailed,
} from "@/lib/vitrine-maps-public";

function buildFullPlaceArray(overrides?: {
  name?: string;
  ftid?: string;
  placeId?: string;
  website?: string;
  categories?: string[];
}): unknown[] {
  const place: unknown[] = new Array(210).fill(null);
  place[2] = ["Avenue Habib Bourguiba", "La Marsa 2070", "Tunisie"];
  place[4] = [null, null, "$$", null, null, null, null, 4.7, 342];
  place[7] = [
    overrides?.website ?? "/url?q=https://www.instagram.com/cafe_marsa_tn/",
  ];
  place[9] = [null, null, 36.878, 10.325];
  place[10] = overrides?.ftid ?? "0x12e2b4c56c2d1989:0x7d37d0c921bb28e2";
  place[11] = overrides?.name ?? "Café des Délices Marsa";
  place[13] = overrides?.categories ?? ["Café", "Salon de thé"];
  place[32] = [null, ["Ambiance chaleureuse", "Vue sur mer à La Marsa"]];
  place[37] = [
    [
      [
        null,
        null,
        null,
        null,
        null,
        null,
        [
          "https://lh5.googleusercontent.com/places/AbCdEf123456=w800",
          "Menu & Carte des boissons",
        ],
      ],
    ],
    28,
  ];
  place[38] = ["https://linktr.ee/cafemarsa"];
  place[39] = "Avenue Habib Bourguiba, La Marsa 2070, Tunisie";
  place[51] = [
    [
      [
        null,
        null,
        null,
        null,
        null,
        null,
        ["https://lh3.googleusercontent.com/proxy/HeroImg999=w1200", "Hero"],
      ],
    ],
  ];
  place[72] = [
    [
      [
        null,
        null,
        null,
        null,
        null,
        null,
        ["https://lh3.googleusercontent.com/gps-cs-s/ExtraGallery77=s1600", "Terrasse"],
      ],
    ],
  ];
  place[75] = [
    [
      null,
      [
        null,
        null,
        [
          [
            null,
            [
              null,
              null,
              ["https://www.foodbooking.com/api/fb/cafe_marsa_order"],
            ],
          ],
        ],
      ],
    ],
  ];
  place[78] = overrides?.placeId ?? "ChIJMarsaCafePlaceId12345";
  place[122] = [
    ["Nouvelle carte d'hiver disponible dès cette semaine !"],
    ["https://www.tiktok.com/@cafe_marsa_tn"],
  ];
  place[154] = [["Café artisanal face à la mer avec pâtisseries maison."]];
  place[175] = [
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    null,
    [
      [
        [
          [
            [
              null,
              null,
              [
                null,
                null,
                [
                  [
                    null,
                    [
                      null,
                      null,
                      null,
                      null,
                      null,
                      null,
                      ["https://lh3.googleusercontent.com/geougc/MenuBoard01=w1200", "Carte"],
                    ],
                  ],
                ],
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                [["Très bon café et excellente carte des jus frais."]],
              ],
            ],
          ],
        ],
      ],
    ],
  ];
  place[178] = [["+216 71 740 123"]];
  place[190] = [["https://www.facebook.com/cafemarsatn", "https://wa.me/21671740123"]];
  place[203] = [
    [
      ["Monday", 1, [2026, 11, 30], [["8 AM–11 PM", [[8, 0], [23, 0]]]]],
      ["Sunday", 7, [2026, 12, 6], [["Closed"]]],
    ],
  ];
  return place;
}

describe("M2 Multi-Strategy Google Maps Extractor & Photo Proxy", () => {
  it("parses all 22 place[] indices, normalizes hours 0..6, preserves social links, and enriches Tunisia metadata", async () => {
    const place = buildFullPlaceArray();
    const pbResponse = ")]}'" + JSON.stringify([null, null, null, null, null, null, place]);
    const placeUrl =
      "https://www.google.com/maps/place/Caf%C3%A9+des+D%C3%A9lices+Marsa/@36.878,10.325,17z/data=!4m2!3m1!1s0x12e2b4c56c2d1989:0x7d37d0c921bb28e2";

    const result = await extractMapsLink(placeUrl, {
      resolveDns: async () => ["93.184.216.34"],
      fetch: async (input) => {
        const u = String(input);
        if (u.includes("/maps/preview/place")) {
          return new Response(pbResponse, {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response(
          `<html><head><link rel="preload" href="/maps/preview/place?authuser=0&amp;hl=en&amp;pb=!3m2!2i4!5b1"></head></html>`,
          { status: 200, headers: { "content-type": "text/html" } },
        );
      },
    });

    expect(result.ok).toBe(true);
    expect(result.venue).not.toBeNull();
    const venue = result.venue!;
    expect(venue.name).toBe("Café des Délices Marsa");
    expect(venue.kind).toBe("cafe");
    expect(venue.platform).toBe("google_maps");
    expect(venue.placeId).toBe("ChIJMarsaCafePlaceId12345");
    expect(venue.featureId).toBe("0x12e2b4c56c2d1989:0x7d37d0c921bb28e2");
    expect(venue.cid).toBe(BigInt("0x7d37d0c921bb28e2").toString());
    expect(venue.phone).toBe("+21671740123");
    expect(venue.governorate).toBe("Tunis");
    expect(venue.city).toBe("La Marsa");
    expect(venue.latitude).toBe(36.878);
    expect(venue.longitude).toBe(10.325);
    expect(venue.rating).toBe(4.7);
    expect(venue.reviewCount).toBe(342);
    expect(venue.language).toBe("fr");
    expect(venue.hours).toEqual([
      { day: 1, open: "08:00", close: "23:00" },
      { day: 0, open: "", close: "", closed: true },
    ]);
    // Social links preserved!
    expect(venue.socialLinks.instagram).toBe("https://www.instagram.com/cafe_marsa_tn/");
    expect(venue.socialLinks.tiktok).toBe("https://www.tiktok.com/@cafe_marsa_tn");
    expect(venue.socialLinks.facebook).toBe("https://www.facebook.com/cafemarsatn");
    expect(venue.socialLinks.whatsapp).toBe("https://wa.me/21671740123");
    expect(venue.socialLinks.linkinbio).toBe("https://linktr.ee/cafemarsa");
    expect(venue.socialLinks.orderingUrls).toContain(
      "https://www.foodbooking.com/api/fb/cafe_marsa_order",
    );
    expect(venue.dedupeKeys.some((k) => k.startsWith("place_id:"))).toBe(true);
    expect(venue.dedupeKeys.some((k) => k.startsWith("phone:+21671740123"))).toBe(true);
    expect(result.attemptedStrategies).toContain("maps_preview_place");
  });

  it("supports Strategy 2 (direct_pb_lookup), Strategy 3 (APP_INITIALIZATION_STATE), Strategy 4 (preview/search), and Strategy 5 (OG fallback)", async () => {
    // Strategy 2: direct PB lookup by cid when HTML has no preload link
    const place2 = buildFullPlaceArray({
      name: "Bistro Sousse",
      ftid: "0x12e2b4c56c2d1989:0x123456789",
    });
    const cid2 = BigInt("0x123456789").toString();
    const res2 = await extractMapsLink(`https://www.google.com/maps?cid=${cid2}`, {
      resolveDns: async () => ["93.184.216.34"],
      fetch: async (input) => {
        const u = String(input);
        if (u.includes("/maps/preview/place")) {
          return new Response(
            ")]}'" + JSON.stringify([null, null, null, null, null, null, place2]),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("<html><body>No preload link</body></html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        });
      },
    });
    expect(res2.ok).toBe(true);
    expect(res2.venue?.name).toBe("Bistro Sousse");
    expect(res2.attemptedStrategies).toContain("direct_pb_lookup");

    // Strategy 3: APP_INITIALIZATION_STATE
    const place3 = buildFullPlaceArray({
      name: "Dar Zarrouk",
      ftid: "0x12e2b4c56c2d1989:0x222222222",
    });
    const innerPb = ")]}'" + JSON.stringify([null, null, null, null, null, null, place3]);
    const htmlWithAppInit = `<script>window.APP_INITIALIZATION_STATE=[[[1,2]],${JSON.stringify([innerPb])}];</script>`;
    expect(extractAppInitState(htmlWithAppInit)).not.toBeNull();
    const res3 = await extractMapsLink(
      "https://www.google.com/maps/place/Dar+Zarrouk/@36.869,10.341,17z",
      {
        resolveDns: async () => ["93.184.216.34"],
        fetch: async () =>
          new Response(htmlWithAppInit, {
            status: 200,
            headers: { "content-type": "text/html" },
          }),
      },
    );
    expect(res3.ok).toBe(true);
    expect(res3.venue?.name).toBe("Dar Zarrouk");
    expect(res3.attemptedStrategies).toContain("app_initialization_state");

    // Strategy 4: /maps/preview/search
    const place4 = buildFullPlaceArray({
      name: "Restaurant El Ali",
      ftid: "0x12e2b4c56c2d1989:0x333333333",
      categories: ["Restaurant tunisien"],
    });
    const searchRow: unknown[] = new Array(15).fill(null);
    searchRow[14] = place4;
    const searchJson = ")]}'" + JSON.stringify([[null, [searchRow]]]);
    const res4 = await extractMapsLink(
      "https://www.google.com/maps/search/?api=1&query=Restaurant+El+Ali",
      {
        resolveDns: async () => ["93.184.216.34"],
        fetch: async (input) => {
          if (String(input).includes("/maps/preview/search")) {
            return new Response(searchJson, {
              status: 200,
              headers: { "content-type": "application/json" },
            });
          }
          return new Response("<html><body>Search shell</body></html>", {
            status: 200,
            headers: { "content-type": "text/html" },
          });
        },
      },
    );
    expect(res4.ok).toBe(true);
    expect(res4.venue?.name).toBe("Restaurant El Ali");
    expect(res4.venue?.kind).toBe("restaurant");
    expect(res4.attemptedStrategies).toContain("maps_preview_search");

    // Strategy 5: OG meta fallback
    const ogHtml = `<html><head><meta property="og:title" content="Café Panorama · Hammamet, Tunisie - Google Maps"><meta property="og:description" content="★★★★☆ · Café"></head></html>`;
    const ogParsed = extractOgFallback(ogHtml, "https://www.google.com/maps/place/Cafe+Panorama");
    expect(ogParsed?.name).toBe("Café Panorama");
    expect(ogParsed?.rating).toBe(4);
    const res5 = await extractMapsLink(
      "https://www.google.com/maps/place/Caf%C3%A9+Panorama/@36.4,10.6,17z",
      {
        resolveDns: async () => ["93.184.216.34"],
        fetch: async () =>
          new Response(ogHtml, {
            status: 200,
            headers: { "content-type": "text/html" },
          }),
      },
    );
    expect(res5.ok).toBe(true);
    expect(res5.venue?.name).toBe("Café Panorama");
    expect(res5.attemptedStrategies).toContain("og_meta_fallback");
    expect(res5.diagnostics.some((d) => d.code === "og_fallback_only")).toBe(true);
  });

  it("supports optional Google Places API (New) and Playwright Sidecar menu merge", async () => {
    // Google Places API (New) with placeId
    const placesRes = await extractMapsLink(
      "https://www.google.com/maps/search/?api=1&query=Cafe+Sfax&query_place_id=ChIJSfaxPlace999",
      {
        googlePlacesApiKey: "AIzaFakeTestKey123",
        fetch: async (input) => {
          const u = String(input);
          if (u.includes("places.googleapis.com/v1/places/ChIJSfaxPlace999")) {
            return new Response(
              JSON.stringify({
                id: "ChIJSfaxPlace999",
                displayName: { text: "Café Medina Sfax" },
                formattedAddress: "Rue Mongi Slim, Sfax 3000, Tunisie",
                location: { latitude: 34.7406, longitude: 10.7603 },
                internationalPhoneNumber: "+216 74 220 333",
                rating: 4.5,
                userRatingCount: 120,
                primaryType: "coffee_shop",
                types: ["coffee_shop", "cafe"],
                websiteUri: "https://cafemedinasfax.tn",
                regularOpeningHours: {
                  periods: [
                    { open: { day: 1, hour: 7, minute: 30 }, close: { day: 1, hour: 22, minute: 0 } },
                  ],
                },
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          return new Response(null, { status: 404 });
        },
      },
    );

    expect(placesRes.ok).toBe(true);
    expect(placesRes.attemptedStrategies.some((s) => /places/i.test(s))).toBe(true);
    expect(placesRes.venue?.name).toBe("Café Medina Sfax");
    expect(placesRes.venue?.governorate).toBe("Sfax");
    expect(placesRes.venue?.phone).toBe("+21674220333");
    expect(placesRes.venue?.hours).toEqual([{ day: 1, open: "07:30", close: "22:00" }]);

    // Sidecar menu & gallery merge
    const sidecarRes = await extractMapsLink(
      "https://www.google.com/maps/place/Ojja+Sousse/@35.8256,10.6084,17z",
      {
        sidecarUrl: "http://127.0.0.1:8788",
        fetch: async (input) => {
          if (String(input) === "http://127.0.0.1:8788/lookup") {
            return new Response(
              JSON.stringify({
                listing: {
                  name: "Ojja Sousse",
                  address: "Avenue Corniche, Sousse 4000, Tunisie",
                  phone: "+216 73 200 111",
                  rating: 4.6,
                  reviewCount: 88,
                  menuUrl: "https://ojjasousse.tn/menu",
                  orderUrls: ["https://www.foodbooking.com/api/fb/ojja"],
                  galleryUrls: [
                    "https://lh3.googleusercontent.com/places/MenuPhoto123=w1200",
                  ],
                  socialLinks: {
                    instagram: "https://www.instagram.com/ojja_sousse/",
                  },
                  menuItems: [
                    { name: "Ojja Merguez", category: "Ojjas", priceText: "14 DT" },
                    { name: "Brik à l'oeuf", category: "Entrées", priceMillimes: 3500 },
                  ],
                },
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          return new Response(null, { status: 404 });
        },
      },
    );

    expect(sidecarRes.ok).toBe(true);
    expect(sidecarRes.attemptedStrategies).toContain("sidecar_lookup");
    expect(sidecarRes.venue?.governorate).toBe("Sousse");
    expect(sidecarRes.venue?.menu.length).toBe(2);
    expect(sidecarRes.venue?.menu[0].priceMillimes).toBe(14000);
    expect(sidecarRes.venue?.socialLinks.instagram).toBe(
      "https://www.instagram.com/ojja_sousse/",
    );
  });

  it("handles 429, 503, 404, malformed JSON, consent loop, and timeout without throwing", async () => {
    const baseUrl = "https://www.google.com/maps/place/Test+Cafe/@36.8,10.2,17z";

    // HTTP 429
    const r429 = await extractMapsLink(baseUrl, {
      fetch: async () => new Response("Rate limited", { status: 429 }),
    });
    expect(r429.ok).toBe(false);
    expect(r429.diagnostics.some((d) => d.recoverable && /429|rate/i.test(d.code + d.message))).toBe(true);

    // HTTP 404
    const r404 = await extractMapsLink(baseUrl, {
      fetch: async () => new Response("Not Found", { status: 404 }),
    });
    expect(r404.ok).toBe(false);
    expect(r404.diagnostics.some((d) => /404|not_found/i.test(d.code))).toBe(true);

    // Malformed JSON
    const rBadJson = await extractMapsLink(baseUrl, {
      fetch: async (input) => {
        if (String(input).includes("/maps/preview/place")) {
          return new Response(")]}'{broken json", { status: 200 });
        }
        return new Response(
          `<link rel="preload" href="/maps/preview/place?pb=123">`,
          { status: 200, headers: { "content-type": "text/html" } },
        );
      },
    });
    expect(rBadJson.ok).toBe(false);
    expect(rBadJson.diagnostics.some((d) => d.code === "malformed_json")).toBe(true);

    // Consent loop
    const rLoop = await extractMapsLink("https://maps.app.goo.gl/ConsentLoop1", {
      resolveDns: async () => ["93.184.216.34"],
      fetch: async () =>
        new Response(null, {
          status: 302,
          headers: {
            location: "https://consent.google.com/m?continue=https%3A%2F%2Fmaps.app.goo.gl%2FConsentLoop1",
          },
        }),
    });
    expect(rLoop.ok).toBe(false);
    expect(rLoop.diagnostics.some((d) => /loop/i.test(d.code))).toBe(true);

    // Timeout honoring opts.timeoutMs
    const rTimeout = await extractMapsLink(baseUrl, {
      timeoutMs: 40,
      fetch: async (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            const err = new Error("Aborted");
            err.name = "TimeoutError";
            reject(err);
          });
        }),
    });
    expect(rTimeout.ok).toBe(false);
    expect(rTimeout.diagnostics.some((d) => /timeout|abort/i.test(d.code + d.message))).toBe(true);
  });

  it("parses legacy [34] opening hours fallback and broadened maps-photo proxy URLs", async () => {
    const hours = parseOpeningHours(null, [
      null,
      [
        ["Lundi", ["08:00–22:00"]],
        ["Dimanche", ["Fermé"]],
      ],
    ]);
    expect(hours).toEqual([
      { day: 1, open: "08:00", close: "22:00" },
      { day: 0, open: "", close: "", closed: true },
    ]);

    const placeParsed = parsePlacePayload(buildFullPlaceArray(), "https://www.google.com/maps");
    expect(placeParsed?.ownerPosts?.length).toBe(1);

    // maps-photo route rejects non-Google hosts with 400
    const badRes = await mapsPhotoGet(
      new Request("https://vitrine.tn/api/maps-photo?url=https://evil.tn/img.jpg"),
    );
    expect(badRes.status).toBe(400);

    // maps-photo route accepts broadened lh*.googleusercontent.com paths (/proxy/, /places/, =s1600)
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn<typeof fetch>(async () =>
      new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), {
        status: 200,
        headers: { "content-type": "image/jpeg" },
      }),
    );
    try {
      const okProxy = await mapsPhotoGet(
        new Request(
          "https://vitrine.tn/api/maps-photo?url=" +
            encodeURIComponent(
              "https://lh3.googleusercontent.com/proxy/AbCdEf12345=w1200-h900-k-no",
            ),
        ),
      );
      expect(okProxy.status).toBe(200);
      const okPlaces = await mapsPhotoGet(
        new Request(
          "https://vitrine.tn/api/maps-photo?url=" +
            encodeURIComponent(
              "https://lh5.googleusercontent.com/places/AbCdEf12345=s1600",
            ),
        ),
      );
      expect(okPlaces.status).toBe(200);

      // geougc-cs prefix & uppercase Content-Type
      globalThis.fetch = vi.fn<typeof fetch>(async () =>
        new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), {
          status: 200,
          headers: { "content-type": "IMAGE/JPEG; charset=binary" },
        }),
      );
      const okGeougcCs = await mapsPhotoGet(
        new Request(
          "https://vitrine.tn/api/maps-photo?url=" +
            encodeURIComponent(
              "https://lh3.googleusercontent.com/geougc-cs/AbCdEf12345=w1200",
            ),
        ),
      );
      expect(okGeougcCs.status).toBe(200);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("prevents sidecar mismatch contamination and enriches partial sidecar listings with public Maps metadata", async () => {
    const placeUrl =
      "https://www.google.com/maps/place/Cafe+Journal/@36.8,10.18,17z/data=!4m2!3m1!1s0x12e2b4c56c2d1989:0x7d37d0c921bb28e2";
    const validPlace = buildFullPlaceArray({
      name: "Cafe Journal",
      ftid: "0x12e2b4c56c2d1989:0x7d37d0c921bb28e2",
    });
    const pbResponse = ")]}'" + JSON.stringify([null, null, null, null, null, null, validPlace]);

    // 1. Mismatched sidecar MUST NOT contaminate public fallback
    const cleanRes = await extractMapsLink(placeUrl, {
      sidecarUrl: "http://127.0.0.1:8788",
      resolveDns: async () => ["93.184.216.34"],
      fetch: async (input) => {
        const u = String(input);
        if (u === "http://127.0.0.1:8788/lookup") {
          return new Response(
            JSON.stringify({
              listing: {
                name: "Wrong Pizza Place",
                phone: "+21622999888",
                menuItems: [{ name: "Contaminated Pizza", category: "Pizzas", priceMillimes: 19000 }],
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (u.includes("/maps/preview/place")) {
          return new Response(pbResponse, {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response(
          `<link rel="preload" href="/maps/preview/place?authuser=0&amp;hl=en&amp;pb=!3m2!2i4!5b1">`,
          { status: 200, headers: { "content-type": "text/html" } },
        );
      },
    });
    expect(cleanRes.ok).toBe(true);
    expect(cleanRes.venue?.name).toBe("Cafe Journal");
    expect(cleanRes.venue?.menu).toEqual([]);
    expect(cleanRes.venue?.phone).toBe("+21671740123");

    // 2. Partial matching sidecar (menuItems without hours/reviews) gets enriched by public PB JSON
    const enrichedRes = await extractMapsLink(placeUrl, {
      sidecarUrl: "http://127.0.0.1:8788",
      resolveDns: async () => ["93.184.216.34"],
      fetch: async (input) => {
        const u = String(input);
        if (u === "http://127.0.0.1:8788/lookup") {
          return new Response(
            JSON.stringify({
              listing: {
                name: "Cafe Journal",
                menuItems: [{ name: "Café Turc", category: "Cafés", priceMillimes: 4500 }],
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (u.includes("/maps/preview/place")) {
          return new Response(pbResponse, {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response(
          `<link rel="preload" href="/maps/preview/place?authuser=0&amp;hl=en&amp;pb=!3m2!2i4!5b1">`,
          { status: 200, headers: { "content-type": "text/html" } },
        );
      },
    });
    expect(enrichedRes.ok).toBe(true);
    expect(enrichedRes.venue?.menu.length).toBe(1);
    expect(enrichedRes.venue?.menu[0].name).toBe("Café Turc");
    expect(enrichedRes.venue?.hours?.length).toBeGreaterThan(0);
    expect(enrichedRes.venue?.reviews.length).toBeGreaterThan(0);
  });

  it("never throws ZodError on empty/oversized errors, blocks non-standard Google redirect ports, handles Format B hours & linear OG meta parsing", async () => {
    const baseUrl = "https://www.google.com/maps/place/Test+Cafe/@36.8,10.2,17z";

    // Empty Error("") must return ok:false without throwing ZodError
    const emptyErrRes = await extractMapsLink(baseUrl, {
      fetch: async () => {
        throw new Error("");
      },
    });
    expect(emptyErrRes.ok).toBe(false);
    expect(emptyErrRes.diagnostics.every((d) => d.message.length >= 1 && d.message.length <= 1000)).toBe(true);

    // Oversized >1500 char error message must be truncated safely
    const longErrRes = await extractMapsLink(baseUrl, {
      fetch: async () => {
        throw new Error("E".repeat(1800));
      },
    });
    expect(longErrRes.ok).toBe(false);
    expect(longErrRes.diagnostics.every((d) => d.message.length >= 1 && d.message.length <= 1000)).toBe(true);

    // readGooglePage rejects redirects with non-standard port, http:, or credentials
    const fetchedTargets: string[] = [];
    const portRedirectRes = await extractMapsLink(baseUrl, {
      fetch: async (input) => {
        fetchedTargets.push(String(input));
        return new Response(null, {
          status: 302,
          headers: { location: "https://www.google.com:8080/internal" },
        });
      },
    });
    expect(portRedirectRes.ok).toBe(false);
    expect(fetchedTargets.every((u) => !u.includes(":8080"))).toBe(true);
    expect(portRedirectRes.diagnostics.some((d) => d.code === "non_google_redirect")).toBe(true);

    // Consent loop emits exact code "consent_loop"
    const consentRes = await extractMapsLink("https://maps.app.goo.gl/ConsentExact1", {
      resolveDns: async () => ["93.184.216.34"],
      fetch: async () =>
        new Response(null, {
          status: 302,
          headers: {
            location:
              "https://consent.google.com/m?continue=https%3A%2F%2Fmaps.app.goo.gl%2FConsentExact1",
          },
        }),
    });
    expect(consentRes.ok).toBe(false);
    expect(consentRes.diagnostics.some((d) => d.code === "consent_loop")).toBe(true);

    // Single-pair Format B opening hours: [dayIndex, [[openH, openM], [closeH, closeM]]]
    const formatBHours = parseOpeningHours([
      [
        [1, [[8, 0], [22, 30]]],
        [7, [[9, 0], [18, 0]]],
      ],
    ]);
    expect(formatBHours).toEqual([
      { day: 1, open: "08:00", close: "22:30" },
      { day: 0, open: "09:00", close: "18:00" },
    ]);

    // Linear-time OG meta parsing (no cubic ReDoS)
    const t0 = performance.now();
    const evilOg = extractOgFallback(
      '<meta property="og:title" '.repeat(1200),
      "https://www.google.com/maps/place/Test",
    );
    expect(evilOg).toBeNull();
    expect(performance.now() - t0).toBeLessThan(100);
  });

  it("rejects sidecar listings with conflicting featureId/cid (same-name branch & CID-only URL) and resists <link>/<title> ReDoS", async () => {
    const placeUrl =
      "https://www.google.com/maps/place/Cafe+Journal/@36.8,10.18,17z/data=!4m2!3m1!1s0x12e2b4c56c2d1989:0x7d37d0c921bb28e2";
    const expectedFtid = "0x12e2b4c56c2d1989:0x7d37d0c921bb28e2";
    const expectedCid = BigInt("0x7d37d0c921bb28e2").toString();
    const validPlace = buildFullPlaceArray({
      name: "Cafe Journal",
      ftid: expectedFtid,
    });
    const pbResponse = ")]}'" + JSON.stringify([null, null, null, null, null, null, validPlace]);

    // 1. Same business name, conflicting featureId from sidecar (with full hours & reviews)
    // MUST still run readPublicPlaceDetailed and discard the wrong branch!
    const sameNameRes = await extractMapsLink(placeUrl, {
      sidecarUrl: "http://127.0.0.1:8788",
      resolveDns: async () => ["93.184.216.34"],
      fetch: async (input) => {
        const u = String(input);
        if (u === "http://127.0.0.1:8788/lookup") {
          return new Response(
            JSON.stringify({
              listing: {
                name: "Cafe Journal",
                featureId: "0x1111111111111111:0x2222222222222222",
                phone: "+21622999888",
                hours: [{ day: 1, open: "08:00", close: "22:00" }],
                reviews: ["Wrong branch review"],
                menuItems: [{ name: "Wrong Branch Item", category: "Menu", priceMillimes: 12000 }],
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (u.includes("/maps/preview/place")) {
          return new Response(pbResponse, {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response(
          `<link rel="preload" href="/maps/preview/place?authuser=0&amp;hl=en&amp;pb=!3m2!2i4!5b1">`,
          { status: 200, headers: { "content-type": "text/html" } },
        );
      },
    });
    expect(sameNameRes.ok).toBe(true);
    expect(sameNameRes.venue?.featureId).toBe(expectedFtid);
    expect(sameNameRes.venue?.phone).toBe("+21671740123");
    expect(sameNameRes.venue?.menu).toEqual([]);
    expect(sameNameRes.attemptedStrategies).toContain("maps_preview_place");

    // 2. CID-only URL (empty preview.name) where sidecar returns wrong venue with conflicting CID:
    // (a) public fallback succeeds -> returns matching public listing
    const cidUrl = `https://www.google.com/maps?cid=${expectedCid}`;
    const cidFallbackRes = await extractMapsLink(cidUrl, {
      sidecarUrl: "http://127.0.0.1:8788",
      resolveDns: async () => ["93.184.216.34"],
      fetch: async (input) => {
        const u = String(input);
        if (u === "http://127.0.0.1:8788/lookup") {
          return new Response(
            JSON.stringify({
              listing: {
                name: "Wrong Venue",
                featureId: "0x1111111111111111:0x2222222222222222",
                hours: [{ day: 1, open: "08:00", close: "22:00" }],
                reviews: ["Wrong review"],
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        if (u.includes("/maps/preview/place")) {
          return new Response(pbResponse, {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response("<html><body>No preload</body></html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        });
      },
    });
    expect(cidFallbackRes.ok).toBe(true);
    expect(cidFallbackRes.venue?.name).toBe("Cafe Journal");
    expect(cidFallbackRes.venue?.cid).toBe(expectedCid);

    // (b) public fallback fails -> final identity guard rejects conflicting sidecar with listing_mismatch
    const cidRejectRes = await extractMapsLink(cidUrl, {
      sidecarUrl: "http://127.0.0.1:8788",
      resolveDns: async () => ["93.184.216.34"],
      fetch: async (input) => {
        if (String(input) === "http://127.0.0.1:8788/lookup") {
          return new Response(
            JSON.stringify({
              listing: {
                name: "Wrong Venue",
                cid: "1111111111111111111",
                hours: [{ day: 1, open: "08:00", close: "22:00" }],
                reviews: ["Wrong review"],
              },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("Service Unavailable", { status: 503 });
      },
    });
    expect(cidRejectRes.ok).toBe(false);
    expect(cidRejectRes.diagnostics.some((d) => d.code === "listing_mismatch")).toBe(true);

    // 3. Linear-time <title> and <link> scanning (15,000 repeats complete well under 100ms)
    const tTitle = performance.now();
    expect(
      extractOgFallback("<title ".repeat(15_000), "https://www.google.com/maps/place/Test"),
    ).toBeNull();
    expect(performance.now() - tTitle).toBeLessThan(100);

    const evilLinkHtml = "<link ".repeat(15_000);
    const tLink = performance.now();
    const linkRes = await readPublicPlaceDetailed(
      "https://www.google.com/maps/place/Test+Cafe/@36.8,10.2,17z",
      AbortSignal.timeout(5000),
      {
        fetch: async () =>
          new Response(evilLinkHtml, {
            status: 200,
            headers: { "content-type": "text/html" },
          }),
      },
    );
    expect(linkRes.place).toBeNull();
    expect(performance.now() - tLink).toBeLessThan(100);
  });

  it("recovers from Google Maps HTTP 429 via OpenStreetMap Nominatim POI, reverse geocode, Photon, and Overture index fallbacks", async () => {
    const yabonCanonical =
      "https://www.google.com/maps/place/YaBon/@36.8843079,10.3213435,16z/data=!4m7!3m6!1s0x12e2b48d49f87673:0x5e2b3058dcbbc35c!8m2!3d36.8802852!4d10.3277684!15sCgtSZXN0YXVyYW50c1oNIgtyZXN0YXVyYW50c5IBD2Zpc2hfcmVzdGF1cmFudJoBJENoZERTVWhOTUc5blMwVkpRMEZuU1VRMU4wcHBMV3RuUlJBQuABAPoBBAgAEEY!16s%2Fg%2F11cp5v_vmr";

    // !15s category hint decoder
    expect(extractMapsUrlCategoryHints(yabonCanonical)).toContain("fish restaurant");

    // 1. Short link -> 302 -> Google Maps 429 -> OSM Nominatim POI match (YaBon, La Marsa)
    let googleFetches = 0;
    const osmPoiRes = await extractMapsLink(
      "https://maps.app.goo.gl/scEfu9xRiUREznGB6",
      {
        resolveDns: async () => ["93.184.216.34"],
        fetch: async (input) => {
          const u = String(input);
          if (u.includes("maps.app.goo.gl/scEfu9xRiUREznGB6")) {
            return new Response(null, {
              status: 302,
              headers: { location: yabonCanonical },
            });
          }
          if (u.includes("google.com/maps")) {
            googleFetches++;
            return new Response("Too Many Requests", { status: 429 });
          }
          if (u.includes("nominatim.openstreetmap.org/search")) {
            return new Response(
              JSON.stringify([
                {
                  name: "Yabon",
                  lat: "36.8802648",
                  lon: "10.3277505",
                  category: "amenity",
                  type: "restaurant",
                  display_name: "Yabon, Rue du 2 Mars 1934, La Marsa, Tunis, 2070, Tunisie",
                  address: {
                    amenity: "Yabon",
                    road: "Rue du 2 Mars 1934",
                    residential: "La Marsa",
                    city: "Tunis",
                    postcode: "2070",
                    country: "Tunisie",
                  },
                  extratags: {
                    phone: "+216 98 345 160",
                    cuisine: "greek",
                    website: "https://www.facebook.com/YABON.LaMarsa/",
                    opening_hours: "Mo-Su 12:00-23:00",
                  },
                },
              ]),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          return new Response("Not Found", { status: 404 });
        },
      },
    );

    expect(osmPoiRes.ok).toBe(true);
    // Stops hammering www.google.com after 429 (1 HTML + 1 direct PB, never extra /maps?cid= HTML retry)
    expect(googleFetches).toBeLessThanOrEqual(2);
    expect(osmPoiRes.attemptedStrategies).toContain("osm_nominatim_lookup");
    expect(osmPoiRes.venue?.name).toBe("YaBon");
    expect(osmPoiRes.venue?.address).toContain("Rue du 2 Mars 1934");
    expect(osmPoiRes.venue?.phone).toBe("+21698345160");
    expect(osmPoiRes.venue?.governorate).toBe("Tunis");
    expect(osmPoiRes.venue?.city).toBe("La Marsa");
    expect(osmPoiRes.venue?.socialLinks.facebook).toBe(
      "https://www.facebook.com/YABON.LaMarsa/",
    );
    expect(osmPoiRes.venue?.hours?.length).toBe(7);
    expect(
      osmPoiRes.diagnostics.some((d) => d.code === "maps_rate_limited_osm_fallback"),
    ).toBe(true);

    // 2. Google Maps 429 -> Nominatim search empty -> Nominatim reverse geocode (no neighbor shop contamination!)
    const osmRevRes = await extractMapsLink(
      "https://www.google.com/maps/place/Nouveau+Caf%C3%A9/@36.8802852,10.3277684,17z/data=!4m2!3m1!1s0x12e2b48d49f87673:0x1111111111111111",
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
          if (u.includes("nominatim.openstreetmap.org/reverse")) {
            return new Response(
              JSON.stringify({
                address: {
                  shop: "Neighboring Shop",
                  house_number: "4",
                  road: "Rue du 2 Mars 1934",
                  residential: "La Marsa",
                  city: "Tunis",
                  postcode: "2070",
                  country: "Tunisie",
                },
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          return new Response("Not Found", { status: 404 });
        },
      },
    );
    expect(osmRevRes.ok).toBe(true);
    expect(osmRevRes.attemptedStrategies).toContain("osm_nominatim_reverse");
    expect(osmRevRes.venue?.name).toBe("Nouveau Café");
    expect(osmRevRes.venue?.kind).toBe("cafe");
    expect(osmRevRes.venue?.address).toBe("Rue du 2 Mars 1934, La Marsa, Tunis, 2070, Tunisie");
    expect(osmRevRes.venue?.address).not.toContain("Neighboring Shop");
    expect(osmRevRes.venue?.city).toBe("La Marsa");

    // 3. Google Maps 429 -> Bundled Overture Maps index match (Dar Slah, Medina de Tunis)
    const overtureRes = await extractMapsLink(
      "https://www.google.com/maps/place/Dar+Slah/@36.798592,10.171077,17z/data=!4m2!3m1!1s0x12fd347500000001:0x2222222222222222",
      {
        resolveDns: async () => ["93.184.216.34"],
        fetch: async () => new Response("Too Many Requests", { status: 429 }),
      },
    );
    expect(overtureRes.ok).toBe(true);
    expect(overtureRes.attemptedStrategies).toContain("overture_place_index");
    expect(overtureRes.venue?.name).toBe("Dar Slah");
    expect(overtureRes.venue?.phone).toBe("+21658261026");
    expect(overtureRes.venue?.socialLinks.website).toBe("https://darslah.tn/");

    // 4. Google Maps 429 + Nominatim 503 -> Photon fallback
    const photonRes = await extractMapsLink(yabonCanonical, {
      resolveDns: async () => ["93.184.216.34"],
      fetch: async (input) => {
        const u = String(input);
        if (u.includes("google.com/maps")) {
          return new Response("Too Many Requests", { status: 429 });
        }
        if (u.includes("nominatim.openstreetmap.org")) {
          return new Response("Service Unavailable", { status: 503 });
        }
        if (u.includes("photon.komoot.io/api")) {
          return new Response(
            JSON.stringify({
              features: [
                {
                  geometry: { coordinates: [10.3277505, 36.8802648] },
                  properties: {
                    name: "Yabon",
                    osm_value: "restaurant",
                    street: "Rue du 2 Mars 1934",
                    district: "La Marsa Plage",
                    city: "Tunis",
                    postcode: "2070",
                    country: "Tunisie",
                  },
                },
              ],
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          );
        }
        return new Response("Not Found", { status: 404 });
      },
    });
    expect(photonRes.ok).toBe(true);
    expect(photonRes.attemptedStrategies).toContain("photon_geocoder_lookup");
    expect(photonRes.venue?.name).toBe("YaBon");
    expect(photonRes.venue?.address).toContain("Rue du 2 Mars 1934");
  });
});
