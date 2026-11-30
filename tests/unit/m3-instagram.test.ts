import { describe, expect, it } from "vitest";
import { extractInstagramLink } from "../../lib/extractors/instagram";
import type { TransportOptions } from "../../lib/schema/venue-ingestion";

const PUBLIC_DNS = async () => ["197.14.10.20"];

function makeResponse(
  body: string | Record<string, unknown>,
  init?: { status?: number; headers?: Record<string, string> },
): Response {
  const isJson = typeof body !== "string";
  return new Response(isJson ? JSON.stringify(body) : body, {
    status: init?.status ?? 200,
    headers: {
      "content-type": isJson ? "application/json" : "text/html; charset=utf-8",
      ...(init?.headers ?? {}),
    },
  });
}

describe("M3 Instagram Multi-Strategy Extractor (Feature #11)", () => {
  it("extracts post embed JSON (__additionalDataLoaded), carousel slides, caption FR menu, +216 phone, location, and Linktree", async () => {
    const extraPayload = {
      shortcode_media: {
        owner: {
          username: "cafe_marsa_tn",
          full_name: "Café La Marsa",
        },
        location: {
          name: "La Marsa, Tunis",
          slug: "la-marsa-tunis",
        },
        display_url: "https://scontent.cdninstagram.com/v/hero.jpg",
        edge_sidecar_to_children: {
          edges: [
            { node: { display_url: "https://scontent.cdninstagram.com/v/slide1.jpg" } },
            { node: { display_url: "https://scontent.cdninstagram.com/v/slide2.jpg" } },
          ],
        },
        edge_media_to_caption: {
          edges: [
            {
              node: {
                text: [
                  "Bienvenue au Café La Marsa 🌊",
                  "🍽️ Brik au thon - 9 DT",
                  "🍽️ Couscous poisson - 38 DT",
                  "☕ Café turc | 4.5 DT • Thé aux pignons | 8 DT",
                  "📞 +216 71 740 123",
                  "Menu complet: https://linktr.ee/cafemarsa",
                ].join("\n"),
              },
            },
          ],
        },
      },
    };

    const html = `<!doctype html><html><head>
      <link rel="canonical" href="https://www.instagram.com/p/C9TestPost1/" />
    </head><body>
      <script>window.__additionalDataLoaded('extra', ${JSON.stringify(extraPayload)});</script>
    </body></html>`;

    const fetched: string[] = [];
    const transport: TransportOptions = {
      resolveDns: PUBLIC_DNS,
      fetch: async (input) => {
        const url = String(input);
        fetched.push(url);
        if (url.includes("/p/C9TestPost1/embed/captioned/")) {
          return makeResponse(html);
        }
        return makeResponse("", { status: 404 });
      },
    };

    const res = await extractInstagramLink(
      "https://www.instagram.com/p/C9TestPost1/?utm_source=ig_web_copy_link",
      transport,
    );

    expect(res.ok).toBe(true);
    expect(fetched).toEqual([
      "https://www.instagram.com/p/C9TestPost1/embed/captioned/",
    ]);
    expect(res.venue).not.toBeNull();
    expect(res.venue?.platform).toBe("instagram");
    expect(res.venue?.name).toBe("Café La Marsa");
    expect(res.venue?.kind).toBe("cafe");
    expect(res.venue?.phone).toBe("+21671740123");
    expect(res.venue?.governorate).toBe("Tunis");
    expect(res.venue?.city).toBe("La Marsa");
    expect(res.venue?.socialLinks.instagram).toBe("https://www.instagram.com/cafe_marsa_tn/");
    expect(res.venue?.socialLinks.linkinbio).toBe("https://linktr.ee/cafemarsa");
    expect(res.venue?.photos).toContain("https://scontent.cdninstagram.com/v/slide1.jpg");
    expect(res.venue?.photos).toContain("https://scontent.cdninstagram.com/v/slide2.jpg");
    expect(res.venue?.menu.length).toBeGreaterThanOrEqual(2);
    expect(res.venue?.menu.find((m) => /brik/i.test(m.name))?.priceMillimes).toBe(9000);
    expect(res.venue?.menu.find((m) => /couscous/i.test(m.name))?.priceMillimes).toBe(38000);
    expect(res.venue?.dedupeKeys).toContain("ig:cafe_marsa_tn");
    expect(res.venue?.dedupeKeys).toContain("phone:+21671740123");
  });

  it("extracts Arabic & Darija caption prices (Arabic-Indic digits, د.ت, 7d500, مليم) via DOM fallback on /share/reel/", async () => {
    const embedHtml = `<!doctype html><html><head>
      <title>Dar Sfax (@dar_sfax_food)</title>
      <meta property="og:image" content="https://scontent.cdninstagram.com/v/ar_food.jpg" />
    </head><body>
      <div class="UsernameText">dar_sfax_food</div>
      <div class="Location">Sfax, Tunisia</div>
      <div class="Caption">
        <a class="CaptionUsername">dar_sfax_food</a>
        مطعم دار صفاقس - أفضل الأكلات التونسية
        🍲 كسكسي بالعلوش ٣٥ د.ت
        🍳 عجة مرقاز ١٢٫٥ د.ت
        🌯 ملاوي إسكالوب 7d500
        🥟 بريك بالتن 6500 مليم
        ☎️ 74 210 888
      </div>
    </body></html>`;

    const transport: TransportOptions = {
      resolveDns: PUBLIC_DNS,
      fetch: async (input) => {
        const url = String(input);
        if (url.includes("/share/reel/ShareTok123")) {
          return makeResponse("", {
            status: 302,
            headers: { location: "https://www.instagram.com/reel/ReelAr99/" },
          });
        }
        if (url.includes("/reel/ReelAr99/embed/captioned/")) {
          return makeResponse(embedHtml);
        }
        return makeResponse("", { status: 404 });
      },
    };

    const res = await extractInstagramLink(
      "https://www.instagram.com/share/reel/ShareTok123",
      transport,
    );

    expect(res.ok).toBe(true);
    expect(res.venue?.language).toBe("ar");
    expect(res.venue?.governorate).toBe("Sfax");
    expect(res.venue?.phone).toBe("+21674210888");
    expect(res.venue?.menu.length).toBeGreaterThanOrEqual(4);
    const prices = res.venue?.menu.map((m) => m.priceMillimes) ?? [];
    expect(prices).toContain(35000);
    expect(prices).toContain(12500);
    expect(prices).toContain(7500);
    expect(prices).toContain(6500);
  });

  it("extracts profile via igSessionId (Cookie + x-ig-app-id) and falls back to socialProxyUrl without leaking secrets", async () => {
    const secretSession = "secret_session_value_998877";
    let sawCookie = "";
    let sawAppId = "";

    const sessionTransport: TransportOptions = {
      resolveDns: PUBLIC_DNS,
      igSessionId: secretSession,
      fetch: async (input, init) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        if (url.includes("/api/v1/users/web_profile_info/")) {
          sawCookie = headers.get("cookie") ?? "";
          sawAppId = headers.get("x-ig-app-id") ?? "";
          return makeResponse({
            status: "ok",
            data: {
              user: {
                username: "bistro_sousse",
                full_name: "Bistro Corniche Sousse",
                biography: "Cuisine méditerranéenne à Sousse 🌊 📞 73 221 445",
                external_url: "https://bistro-sousse.tn/menu",
                business_phone_number: "+216 73 221 445",
                business_address_json: JSON.stringify({
                  street_address: "Boulevard de la Corniche",
                  city_name: "Sousse",
                  zip_code: "4000",
                }),
                category_name: "Restaurant",
                profile_pic_url_hd: "https://scontent.cdninstagram.com/v/pic.jpg",
              },
            },
          });
        }
        return makeResponse("", { status: 404 });
      },
    };

    const res1 = await extractInstagramLink(
      "https://www.instagram.com/bistro_sousse/",
      sessionTransport,
    );
    expect(res1.ok).toBe(true);
    expect(sawCookie).toBe(`sessionid=${secretSession}`);
    expect(sawAppId).toBe("936619743392459");
    expect(res1.venue?.name).toBe("Bistro Corniche Sousse");
    expect(res1.venue?.governorate).toBe("Sousse");
    expect(res1.venue?.phone).toBe("+21673221445");
    expect(res1.venue?.menuUrl).toBe("https://bistro-sousse.tn/menu");
    expect(JSON.stringify(res1)).not.toContain(secretSession);

    // Operator-configured local socialProxyUrl (127.0.0.1) must NOT be SSRF-blocked
    let proxyCalledUrl = "";
    const proxyTransport: TransportOptions = {
      resolveDns: PUBLIC_DNS,
      socialProxyUrl: "http://127.0.0.1:9999/__social_proxy",
      fetch: async (input) => {
        const url = String(input);
        if (url.startsWith("http://127.0.0.1:9999/__social_proxy")) {
          proxyCalledUrl = url;
          return makeResponse({
            status: "ok",
            data: {
              user: {
                username: "dar_hammamet",
                full_name: "Dar Hammamet",
                biography: "Hammamet Nabeul • Tél 72 280 111",
                external_url: "https://linktr.ee/darhammamet",
              },
            },
          });
        }
        return makeResponse("", { status: 404 });
      },
    };

    const res2 = await extractInstagramLink(
      "https://www.instagram.com/dar_hammamet/",
      proxyTransport,
    );
    expect(res2.ok).toBe(true);
    expect(proxyCalledUrl).toContain("url=https%3A%2F%2Fwww.instagram.com%2Fdar_hammamet%2F");
    expect(res2.venue?.name).toBe("Dar Hammamet");
    expect(res2.venue?.governorate).toBe("Nabeul");
    expect(res2.venue?.socialLinks.linkinbio).toBe("https://linktr.ee/darhammamet");
  });

  it("emits recoverable instagram_auth_wall diagnostic with actionable hint on unauthenticated profile 429/login wall", async () => {
    const transport: TransportOptions = {
      resolveDns: PUBLIC_DNS,
      fetch: async () =>
        makeResponse("", {
          status: 302,
          headers: { location: "https://www.instagram.com/accounts/login/?next=/unknown_tunisia_cafe_xyz/" },
        }),
    };

    const res = await extractInstagramLink(
      "https://www.instagram.com/unknown_tunisia_cafe_xyz/",
      transport,
    );

    expect(res.ok).toBe(false);
    expect(res.venue).toBeNull();
    const authDiag = res.diagnostics.find((d) => d.code === "instagram_auth_wall");
    expect(authDiag).toBeDefined();
    expect(authDiag?.recoverable).toBe(true);
    expect((authDiag?.hint ?? "").length).toBeGreaterThan(10);
  });

  it("blocks DNS-rebind SSRF before issuing any fetch call", async () => {
    let calls = 0;
    const res = await extractInstagramLink("https://www.instagram.com/p/C9Blocked/", {
      resolveDns: async () => ["197.14.10.20", "127.0.0.1"],
      fetch: async () => {
        calls++;
        return makeResponse("");
      },
    });

    expect(res.ok).toBe(false);
    expect(calls).toBe(0);
    expect(res.diagnostics.some((d) => d.code === "dns_rebind_blocked")).toBe(true);
  });

  it("redacts socialProxyUrl credentials, query tokens, and env proxy secrets in diagnostics on proxy error", async () => {
    const proxyUrl =
      "https://admin:PROXY_SECRET_PASS_112233@proxy.vitrine-ops.tn/ig?api_key=PROXY_API_KEY_445566";
    const res = await extractInstagramLink(
      "https://www.instagram.com/nonexistent_secret_test_xyz/",
      {
        resolveDns: PUBLIC_DNS,
        socialProxyUrl: proxyUrl,
        fetch: async (input) => {
          const reqUrl = String(input);
          if (reqUrl.includes("proxy.vitrine-ops.tn")) {
            throw new Error(`ECONNREFUSED connecting to ${reqUrl}`);
          }
          return makeResponse("", { status: 404 });
        },
      },
    );

    const serialized = JSON.stringify(res);
    expect(serialized).not.toContain("PROXY_SECRET_PASS_112233");
    expect(serialized).not.toContain("PROXY_API_KEY_445566");
    expect(serialized).not.toContain(proxyUrl);
    expect(res.diagnostics.some((d) => d.code === "proxy_fetch_failed")).toBe(true);
  });

  it("handles 10,000 repeated unbalanced __additionalDataLoaded markers in strictly O(N) time without CPU DoS", async () => {
    const evilHtml = `<html><script>${"window.__additionalDataLoaded('extra',{".repeat(10_000)}</script></html>`;
    const started = Date.now();
    const res = await extractInstagramLink("https://www.instagram.com/p/StressRepeat1/", {
      resolveDns: PUBLIC_DNS,
      fetch: async () => makeResponse(evilHtml),
    });
    const elapsed = Date.now() - started;

    expect(elapsed).toBeLessThan(1000);
    expect(res.ok).toBe(false);
    expect(res.diagnostics.some((d) => d.code === "instagram_embed_empty")).toBe(true);
  });

  it("aborts immediately on mid-flow DNS rebinding and emits ssrf_blocked before /accounts/login/ on share redirect", async () => {
    // 1. Mid-flow DNS rebind between initial preflight and Strategy 2A / Strategy 3
    let dnsCalls = 0;
    const fetchedUrls: string[] = [];
    const rebindRes = await extractInstagramLink("https://www.instagram.com/rebind_target/", {
      igSessionId: "sess_rebind_test_1234",
      resolveDns: async () => {
        dnsCalls++;
        return dnsCalls === 1 ? ["197.14.10.20"] : ["127.0.0.1"];
      },
      fetch: async (input) => {
        fetchedUrls.push(String(input));
        return makeResponse("<html><title>Should Not Fetch</title></html>");
      },
    });

    expect(rebindRes.ok).toBe(false);
    expect(fetchedUrls).toEqual([]);
    expect(rebindRes.diagnostics.some((d) => d.code === "dns_rebind_blocked")).toBe(true);

    // 2. /share/ redirect to http://127.0.0.1/accounts/login/ must emit ssrf_blocked, not instagram_auth_wall
    const shareSsrfRes = await extractInstagramLink(
      "https://www.instagram.com/share/reel/SsrfLogin1/",
      {
        resolveDns: PUBLIC_DNS,
        fetch: async () =>
          makeResponse("", {
            status: 302,
            headers: { location: "http://127.0.0.1/accounts/login/?next=/p/Fake/" },
          }),
      },
    );

    expect(shareSsrfRes.ok).toBe(false);
    expect(shareSsrfRes.diagnostics.some((d) => d.code === "ssrf_blocked")).toBe(true);
    expect(shareSsrfRes.diagnostics.some((d) => d.code === "instagram_auth_wall")).toBe(false);
  });

  it("rejects empty 200 and unhandled 302 /challenge/ embed responses instead of fabricating Instagram Venue", async () => {
    const emptyRes = await extractInstagramLink("https://www.instagram.com/p/EmptyEmbed1/", {
      resolveDns: PUBLIC_DNS,
      fetch: async () => makeResponse("<html><body><h1>Something went wrong</h1></body></html>"),
    });
    expect(emptyRes.ok).toBe(false);
    expect(emptyRes.venue).toBeNull();
    expect(emptyRes.diagnostics.some((d) => d.code === "instagram_embed_empty")).toBe(true);

    const challenge302Res = await extractInstagramLink("https://www.instagram.com/p/Challenge302/", {
      resolveDns: PUBLIC_DNS,
      fetch: async () =>
        makeResponse("", {
          status: 302,
          headers: { location: "https://www.instagram.com/challenge/123/" },
        }),
    });
    expect(challenge302Res.ok).toBe(false);
    expect(challenge302Res.venue).toBeNull();
    expect(challenge302Res.diagnostics.some((d) => d.code === "instagram_auth_wall")).toBe(true);
  });

  it("filters oversized/non-http photo URLs and surfaces bio_links Maps URLs in description", async () => {
    const oversizedUrl = `https://scontent.cdninstagram.com/${"a".repeat(2500)}.jpg`;
    const res = await extractInstagramLink("https://www.instagram.com/bio_maps_cafe/", {
      resolveDns: PUBLIC_DNS,
      igSessionId: "sess_bio_maps_1234",
      fetch: async () =>
        makeResponse({
          status: "ok",
          data: {
            user: {
              username: "bio_maps_cafe",
              full_name: "Café Bio Maps",
              biography: "Tunis Centre",
              bio_links: [
                { url: "tel:+216%ZZ123456" },
                { url: "https://maps.app.goo.gl/BioMapsPin99" },
              ],
              profile_pic_url_hd: oversizedUrl,
              edge_owner_to_timeline_media: {
                edges: [
                  { node: { display_url: "data:image/png;base64,iVBORw0KGgo=" } },
                  { node: { display_url: "https://scontent.cdninstagram.com/v/valid.jpg" } },
                ],
              },
            },
          },
        }),
    });

    expect(res.ok).toBe(true);
    expect(res.venue?.photos).toEqual(["https://scontent.cdninstagram.com/v/valid.jpg"]);
    expect(res.venue?.description).toContain("https://maps.app.goo.gl/BioMapsPin99");
  });

  it("redacts sidecarUrl secrets before 300-char truncation and triggers sidecar fallback on Strategy 3 302 /challenge/", async () => {
    const sidecarUrl =
      "https://svc:UltraSecretSidecarPass987@sidecar.internal.tn/v1?key=IG_SIDECAR_TOK_5544";
    let sidecarCalled = false;
    const res = await extractInstagramLink("https://www.instagram.com/challenge_walled_cafe/", {
      resolveDns: PUBLIC_DNS,
      sidecarUrl,
      fetch: async (input) => {
        const u = String(input);
        if (u.includes("sidecar.internal.tn")) {
          sidecarCalled = true;
          throw new Error(`${"A".repeat(285)} ${u} UltraSecretSidecarPass987`);
        }
        return makeResponse("", {
          status: 302,
          headers: { location: "https://www.instagram.com/challenge/12345/" },
        });
      },
    });

    expect(sidecarCalled).toBe(true);
    expect(res.ok).toBe(false);
    const serialized = JSON.stringify(res);
    expect(serialized).not.toContain("UltraSecretSidecarPass987");
    expect(serialized).not.toContain("UltraSecret");
    expect(serialized).not.toContain("IG_SIDECAR_TOK_5544");
    expect(serialized).not.toContain("svc:");
  });
});

