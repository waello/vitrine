import { describe, expect, it } from "vitest";
import { extractTikTokLink } from "../../lib/extractors/tiktok";
import {
  parseTikTokOEmbedPayload,
  readTikTokProfile,
  sanitizeTikTokLabel,
} from "../../lib/vitrine-tiktok";
import { inspectSource } from "../../lib/vitrine-source";
import type { TransportOptions } from "../../lib/schema/venue-ingestion";

const PUBLIC_DNS = async () => ["197.14.10.20"];

function htmlResp(html: string, status = 200, headers?: Record<string, string>): Response {
  return new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", ...(headers ?? {}) },
  });
}

function jsonResp(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("M3 TikTok Extractor & Browser-Safe Adapter (Feature #12)", () => {
  it("extracts profile __UNIVERSAL_DATA_FOR_REHYDRATION__ with bioLink, ins_id, phone, and Tunisia geo", async () => {
    const payload = {
      __DEFAULT_SCOPE__: {
        "webapp.user-detail": {
          statusCode: 0,
          userInfo: {
            user: {
              uniqueId: "cafe_sidibousaid",
              nickname: "Café Sidi Bou",
              signature: "Vue mer Sidi Bou Saïd, Tunis ☕ 📞 +216 22 334 455",
              avatarLarger: "https://p16-sign.tiktokcdn.com/avatar.jpg",
              bioLink: { link: "https://linktr.ee/cafesidibou" },
              ins_id: "cafe_sidibou_ig",
            },
            stats: { followerCount: 18400 },
          },
        },
      },
    };

    const html = `<!doctype html><html><body>
      <script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify(payload)}</script>
    </body></html>`;

    const res = await extractTikTokLink("https://www.tiktok.com/@cafe_sidibousaid", {
      resolveDns: PUBLIC_DNS,
      fetch: async () => htmlResp(html),
    });

    expect(res.ok).toBe(true);
    expect(res.venue?.platform).toBe("tiktok");
    expect(res.venue?.name).toBe("Café Sidi Bou");
    expect(res.venue?.kind).toBe("cafe");
    expect(res.venue?.phone).toBe("+21622334455");
    expect(res.venue?.governorate).toBe("Tunis");
    expect(res.venue?.city).toBe("Sidi Bou Saïd");
    expect(res.venue?.socialLinks.tiktok).toBe("https://www.tiktok.com/@cafe_sidibousaid");
    expect(res.venue?.socialLinks.instagram).toBe("https://www.instagram.com/cafe_sidibou_ig/");
    expect(res.venue?.socialLinks.linkinbio).toBe("https://linktr.ee/cafesidibou");
    expect(res.venue?.dedupeKeys).toContain("tt:cafe_sidibousaid");
    expect(res.venue?.dedupeKeys).toContain("ig:cafe_sidibou_ig");
  });

  it("resolves vm.tiktok.com short link and extracts photo-carousel slides + pipe-separated caption menu", async () => {
    const videoPayload = {
      __DEFAULT_SCOPE__: {
        "webapp.video-detail": {
          statusCode: 0,
          itemInfo: {
            itemStruct: {
              desc: "Espresso 3.5 DT | Thé aux pignons 8 DT | Bambalouni 4 DT • IG: @bambalouni_sousse 📞 55 123 456 Sousse",
              author: {
                uniqueId: "bambalouni_sousse",
                nickname: "Bambalouni Sousse",
                avatarLarger: "https://p16-sign.tiktokcdn.com/author.jpg",
                signature: "Corniche Sousse",
              },
              imagePost: {
                images: [
                  { imageURL: { urlList: ["https://p16-sign.tiktokcdn.com/slide-1.jpg"] } },
                  { imageURL: { urlList: ["https://p16-sign.tiktokcdn.com/slide-2.jpg"] } },
                  { imageURL: { urlList: ["https://p16-sign.tiktokcdn.com/slide-3.jpg"] } },
                ],
              },
            },
          },
        },
      },
    };

    const transport: TransportOptions = {
      resolveDns: PUBLIC_DNS,
      fetch: async (input) => {
        const url = String(input);
        if (url.startsWith("https://vm.tiktok.com/ZMTest99")) {
          return htmlResp("", 302, {
            location: "https://www.tiktok.com/@bambalouni_sousse/photo/7399912345678901234",
          });
        }
        return htmlResp(
          `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify(videoPayload)}</script>`,
        );
      },
    };

    const res = await extractTikTokLink("https://vm.tiktok.com/ZMTest99/", transport);
    expect(res.ok).toBe(true);
    expect(res.venue?.governorate).toBe("Sousse");
    expect(res.venue?.phone).toBe("+21655123456");
    expect(res.venue?.socialLinks.instagram).toBe("https://www.instagram.com/bambalouni_sousse/");
    expect(res.venue?.gallery).toEqual([
      "https://p16-sign.tiktokcdn.com/slide-1.jpg",
      "https://p16-sign.tiktokcdn.com/slide-2.jpg",
      "https://p16-sign.tiktokcdn.com/slide-3.jpg",
    ]);
    expect(res.venue?.menu.length).toBe(3);
    expect(res.venue?.menu.map((m) => m.priceMillimes)).toEqual([3500, 8000, 4000]);
  });

  it("detects anti-bot challenge, degrades cleanly when sidecar /render-page returns 404, and recovers via /oembed", async () => {
    const calledUrls: string[] = [];

    const transport: TransportOptions = {
      resolveDns: PUBLIC_DNS,
      sidecarUrl: "http://127.0.0.1:8788",
      fetch: async (input) => {
        const url = String(input);
        calledUrls.push(url);
        if (url.includes("/render-page")) {
          return jsonResp({ error: "Not Found" }, 404);
        }
        if (url.includes("/oembed")) {
          return jsonResp({
            provider_name: "TikTok",
            author_name: "Pizzeria Bizerte",
            author_unique_id: "pizzeria_bizerte",
            author_url: "https://www.tiktok.com/@pizzeria_bizerte",
            title: "Meilleures pizzas à Bizerte 🍕 📞 +216 72 431 200 IG @pizzeria_bizerte_tn",
            thumbnail_url: "https://p16-sign.tiktokcdn.com/thumb.jpg",
          });
        }
        return htmlResp(
          "<html><head><title>Verify to continue</title></head><body class='captcha-verify'>Captcha</body></html>",
        );
      },
    };

    const res = await extractTikTokLink(
      "https://www.tiktok.com/@pizzeria_bizerte/video/7400012345678901234",
      transport,
    );

    expect(res.ok).toBe(true);
    expect(calledUrls.some((u) => u.includes("/oembed"))).toBe(true);
    expect(res.diagnostics.some((d) => d.code === "tiktok_challenge")).toBe(true);
    expect(res.venue?.name).toBe("Pizzeria Bizerte");
    expect(res.venue?.governorate).toBe("Bizerte");
    expect(res.venue?.phone).toBe("+21672431200");
    expect(res.venue?.socialLinks.instagram).toBe("https://www.instagram.com/pizzeria_bizerte_tn/");
  });

  it("keeps lib/vitrine-tiktok.ts pure ES2017 helpers and readTikTokProfile backward-compatible", async () => {
    expect(sanitizeTikTokLabel("Café\u200B\u0007  Tunis\ufeff")).toBe("Café Tunis");
    expect(parseTikTokOEmbedPayload({ author_name: "Test" })?.author_name).toBe("Test");
    expect(parseTikTokOEmbedPayload({})).toBeNull();

    // Non-TikTok source returns null without making any network call
    const mapsPreview = inspectSource("https://www.google.com/maps/@36.8,10.18,15z");
    expect(await readTikTokProfile(mapsPreview)).toBeNull();
  });

  it("blocks final-hop SSRF redirect (5th hop -> 169.254.169.254) and dangerous schemes before reaching /oembed", async () => {
    const fetched: string[] = [];
    let hop = 0;
    const res = await extractTikTokLink("https://www.tiktok.com/@hop0", {
      resolveDns: PUBLIC_DNS,
      fetch: async (input) => {
        const u = String(input);
        fetched.push(u);
        hop++;
        if (hop < 5) {
          return htmlResp("", 302, { location: `https://www.tiktok.com/@hop${hop}` });
        }
        return htmlResp("", 302, {
          location: "http://169.254.169.254/latest/meta-data/",
        });
      },
    });

    expect(res.ok).toBe(false);
    expect(res.venue).toBeNull();
    expect(fetched.some((u) => u.includes("/oembed"))).toBe(false);
    expect(fetched.some((u) => u.includes("169.254.169.254"))).toBe(false);
    expect(res.diagnostics.some((d) => d.code === "ssrf_blocked")).toBe(true);

    // Dangerous scheme redirect (javascript:) must also fail closed
    const jsRes = await extractTikTokLink("https://www.tiktok.com/@js_redirect", {
      resolveDns: PUBLIC_DNS,
      fetch: async () => htmlResp("", 302, { location: "javascript:alert(1)" }),
    });
    expect(jsRes.ok).toBe(false);
    expect(jsRes.diagnostics.some((d) => d.code === "ssrf_blocked")).toBe(true);
  });

  it("emits dns_rebind_blocked if /oembed DNS rebinds and never throws ZodError on whitespace-only fetch errors", async () => {
    // 1. Whitespace-only Error message must not throw ZodError
    const wsRes = await extractTikTokLink("https://www.tiktok.com/@ws_error_cafe", {
      resolveDns: PUBLIC_DNS,
      fetch: async () => {
        throw new Error("    ");
      },
    });
    expect(wsRes.ok).toBe(false);
    expect(wsRes.diagnostics.length).toBeGreaterThanOrEqual(1);
    for (const d of wsRes.diagnostics) {
      expect(d.message.trim().length).toBeGreaterThan(0);
    }

    // 2. DNS rebind right before /oembed fetch
    let dnsCalls = 0;
    const oembedRebindRes = await extractTikTokLink("https://www.tiktok.com/@oembed_rebind", {
      resolveDns: async () => {
        dnsCalls++;
        // Call 1: initialSafety, Call 2: Strategy 1 hop 0, Call 3: oembedSafety
        return dnsCalls <= 2 ? ["197.14.10.20"] : ["127.0.0.1"];
      },
      fetch: async () => htmlResp("<html><title>Verify to continue</title></html>", 403),
    });
    expect(oembedRebindRes.ok).toBe(false);
    expect(oembedRebindRes.diagnostics.some((d) => d.code === "dns_rebind_blocked")).toBe(true);
  });

  it("extracts imagePost.images in SIGI_STATE fallback and matches uppercase </SCRIPT> closing tag", async () => {
    const sigiPayload = {
      UserModule: {
        users: {
          sigi_cafe: {
            uniqueId: "sigi_cafe",
            nickname: "Café SIGI Tunis",
            signature: "Tunis • +216 71 300 400",
            avatarLarger: "https://p16-sign.tiktokcdn.com/sigi-avatar.jpg",
          },
        },
      },
      ItemModule: {
        "7401": {
          desc: "Menu photo carousel",
          imagePost: {
            images: [
              { imageURL: { urlList: ["https://p16-sign.tiktokcdn.com/sigi-slide-1.jpg"] } },
              { displayImage: { urlList: ["https://p16-sign.tiktokcdn.com/sigi-slide-2.jpg"] } },
            ],
          },
        },
      },
    };
    const html = `<html><body><script id="SIGI_STATE">${JSON.stringify(sigiPayload)}</SCRIPT></body></html>`;
    const res = await extractTikTokLink("https://www.tiktok.com/@sigi_cafe/photo/7401", {
      resolveDns: PUBLIC_DNS,
      fetch: async () => htmlResp(html),
    });

    expect(res.ok).toBe(true);
    expect(res.venue?.name).toBe("Café SIGI Tunis");
    expect(res.venue?.gallery).toEqual([
      "https://p16-sign.tiktokcdn.com/sigi-slide-1.jpg",
      "https://p16-sign.tiktokcdn.com/sigi-slide-2.jpg",
    ]);
  });

  it("redacts sidecarUrl credentials, decoded percent-encoded password, query token, and long error prefixes across both res.diagnostics and res.venue.diagnostics", async () => {
    const sidecarUrl =
      "https://ttuser:p%40ssSecret99@sidecar.internal.tn/api?token=TT_QUERY_TOK_8877";
    const res = await extractTikTokLink("https://www.tiktok.com/@cafe_tunis_secret", {
      resolveDns: PUBLIC_DNS,
      sidecarUrl,
      fetch: async (input) => {
        const u = String(input);
        if (u.includes("sidecar.internal.tn")) {
          throw new Error(
            `${"Y".repeat(285)} auth failed for p@ssSecret99 at ${u}`,
          );
        }
        if (u.includes("/oembed")) {
          return jsonResp({
            title: "Café Secret Tunis • Espresso 4 DT",
            author_name: "Café Secret Tunis",
            author_url: "https://www.tiktok.com/@cafe_tunis_secret",
            author_unique_id: "cafe_tunis_secret",
            thumbnail_url: "https://p16-sign.tiktokcdn.com/oembed-thumb.jpg",
          });
        }
        return htmlResp("Verify to continue", 403);
      },
    });

    expect(res.ok).toBe(true);
    expect(res.venue).not.toBeNull();
    expect(res.venue?.diagnostics.length).toBeGreaterThanOrEqual(2);
    const serialized = JSON.stringify(res);
    expect(serialized).not.toContain("p%40ssSecret99");
    expect(serialized).not.toContain("p@ssSecret99");
    expect(serialized).not.toContain("p@ssS");
    expect(serialized).not.toContain("TT_QUERY_TOK_8877");
    expect(serialized).not.toContain("ttuser");
    expect(serialized).not.toContain("sidecar.internal.tn/api?token=");
  });

  it("extracts rehydration JSON cleanly without UTF-16 index drift when Turkish İ (\\u0130) appears in <title> and JSON nickname", async () => {
    const payload = {
      __DEFAULT_SCOPE__: {
        "webapp.user-detail": {
          userInfo: {
            user: {
              uniqueId: "istanbul_kebab_tunis",
              nickname: "İstanbul Kebab Tunis",
              signature: "Lac 2, Tunis • İskender Kebab 22 DT • +216 55 112 233",
              avatarLarger: "https://p16-sign.tiktokcdn.com/istanbul.jpg",
            },
          },
        },
      },
    };
    const html = `<!doctype html><html><head><title>İstanbul Kebab Tunis (@istanbul_kebab_tunis)</title><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify(payload)}</script></head><body></body></html>`;
    const res = await extractTikTokLink("https://www.tiktok.com/@istanbul_kebab_tunis", {
      resolveDns: PUBLIC_DNS,
      fetch: async (input) => {
        if (String(input).includes("/oembed")) return htmlResp("", 404);
        return htmlResp(html);
      },
    });

    expect(res.ok).toBe(true);
    expect(res.venue?.name).toBe("İstanbul Kebab Tunis");
    expect(res.venue?.phone).toBe("+21655112233");
    expect(res.venue?.menu.some((m) => /kebab/i.test(m.name))).toBe(true);
  });
});

