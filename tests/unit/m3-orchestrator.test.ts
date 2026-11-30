import { describe, expect, it } from "vitest";
import { extractSource } from "../../lib/pipeline/orchestrator";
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

describe("M3 Unified Cross-Platform Enrichment Orchestrator (Feature #14)", () => {
  it("fails closed with 0 fetch calls on SSRF, private IPs, dangerous schemes, and DNS rebinding", async () => {
    const blockedInputs = [
      "http://127.0.0.1/admin",
      "http://169.254.169.254/latest/meta-data/",
      "http://10.0.0.5/menu",
      "http://[::1]/menu",
      "http://[::ffff:127.0.0.1]/menu",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "https://localhost/menu",
      "https://internal.local/menu",
    ];

    for (const bad of blockedInputs) {
      let calls = 0;
      const res = await extractSource(bad, {
        resolveDns: PUBLIC_DNS,
        fetch: async () => {
          calls++;
          return htmlResp("ok");
        },
      });
      expect(res.ok).toBe(false);
      expect(res.venue).toBeNull();
      expect(calls).toBe(0);
      expect(res.diagnostics.length).toBeGreaterThanOrEqual(1);
    }

    // DNS rebinding with mixed [public, private] IPs
    let rebindCalls = 0;
    const rebindRes = await extractSource("https://rebind-cafe.tn/", {
      resolveDns: async () => ["197.14.10.20", "10.0.0.5"],
      fetch: async () => {
        rebindCalls++;
        return htmlResp("ok");
      },
    });
    expect(rebindRes.ok).toBe(false);
    expect(rebindCalls).toBe(0);
    expect(rebindRes.diagnostics.some((d) => d.code === "dns_rebind_blocked")).toBe(true);
  });

  it("blocks redirect-to-SSRF, strict robots.txt Disallow: /, oversized >1.6MB HTML, corrupted PDF, and enforces timeoutMs", async () => {
    // 1. Redirect-to-SSRF
    const ssrfUrls: string[] = [];
    const ssrfRes = await extractSource("https://cafe-redirect-ssrf.tn/menu", {
      resolveDns: PUBLIC_DNS,
      fetch: async (input) => {
        const u = String(input);
        ssrfUrls.push(u);
        if (u.endsWith("/robots.txt")) return htmlResp("", 404);
        return htmlResp("", 302, {
          location: "http://169.254.169.254/latest/meta-data/",
        });
      },
    });
    expect(ssrfRes.ok).toBe(false);
    expect(ssrfUrls.some((u) => u.includes("169.254.169.254"))).toBe(false);
    expect(ssrfRes.diagnostics.some((d) => d.code === "ssrf_blocked")).toBe(true);

    // 2. Strict robots.txt Disallow: /
    const robotsUrls: string[] = [];
    const robotsRes = await extractSource("https://strict-robots-cafe.tn/menu", {
      resolveDns: PUBLIC_DNS,
      fetch: async (input) => {
        const u = String(input);
        robotsUrls.push(u);
        if (u.endsWith("/robots.txt")) {
          return new Response("User-agent: *\nDisallow: /\n", {
            status: 200,
            headers: { "content-type": "text/plain" },
          });
        }
        return htmlResp("<h1>Should Never Be Fetched</h1>");
      },
    });
    expect(robotsRes.ok).toBe(false);
    expect(robotsUrls).toEqual(["https://strict-robots-cafe.tn/robots.txt"]);
    expect(robotsRes.diagnostics.some((d) => /robots/i.test(d.code))).toBe(true);

    // 3. Oversized HTML (>1.6 MB)
    const oversizedRes = await extractSource("https://huge-cafe.tn/", {
      resolveDns: PUBLIC_DNS,
      fetch: async (input) => {
        if (String(input).endsWith("/robots.txt")) return htmlResp("", 404);
        return htmlResp("<html><body>" + "x".repeat(1_800_000) + "</body></html>");
      },
    });
    expect(oversizedRes.ok).toBe(false);
    expect(oversizedRes.diagnostics.some((d) => d.code === "response_too_large")).toBe(true);

    // 4. Corrupted PDF
    const badPdfRes = await extractSource("https://corrupt-menu.tn/carte.pdf", {
      resolveDns: PUBLIC_DNS,
      fetch: async (input) => {
        if (String(input).endsWith("/robots.txt")) return htmlResp("", 404);
        return new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x00, 0xff]), {
          status: 200,
          headers: { "content-type": "application/pdf" },
        });
      },
    });
    expect(badPdfRes.venue?.menu?.length ?? 0).toBe(0);
    expect(badPdfRes.diagnostics.some((d) => d.code === "pdf_parse_failed")).toBe(true);

    // 5. Strict timeoutMs aborts stalled upstream promptly
    const started = Date.now();
    const timeoutRes = await extractSource("https://slow-cafe.tn/", {
      resolveDns: PUBLIC_DNS,
      timeoutMs: 250,
      fetch: async (input, init) => {
        if (String(input).endsWith("/robots.txt")) return htmlResp("", 404);
        return new Promise<Response>((_, reject) => {
          const timer = setTimeout(() => reject(new Error("late")), 4000);
          init?.signal?.addEventListener("abort", () => {
            clearTimeout(timer);
            const err = new Error("Aborted");
            err.name = "TimeoutError";
            reject(err);
          });
        });
      },
    });
    const elapsed = Date.now() - started;
    expect(timeoutRes.ok).toBe(false);
    expect(elapsed).toBeLessThan(2000);
    expect(timeoutRes.diagnostics.some((d) => /timeout|abort/i.test(d.code))).toBe(true);
  });

  it("honors enableOcr: false by skipping ocrRunner and calling Vision LLM with variants preserved", async () => {
    let ocrCalled = false;
    let visionCalled = false;

    const websiteHtml = `<!doctype html><html lang="fr"><head><title>Pizzeria Carthage</title></head><body>
      <h1>Pizzeria Carthage</h1>
      <p>Carthage, Tunis • +216 71 775 300</p>
      <img class="menu-photo" alt="Menu carte" src="https://pizzeria-carthage.tn/images/menu-board.jpg" />
    </body></html>`;

    const transport: TransportOptions = {
      resolveDns: PUBLIC_DNS,
      enableOcr: false,
      ocrRunner: async () => {
        ocrCalled = true;
        return "SHOULD NOT BE CALLED 10 DT";
      },
      visionApiKey: "sk-test-vision-key-123456",
      fetch: async (input) => {
        const url = String(input);
        if (url.endsWith("/robots.txt")) return htmlResp("", 404);
        if (url === "https://pizzeria-carthage.tn/") return htmlResp(websiteHtml);
        if (url.includes("/images/menu-board.jpg")) {
          // Valid JPEG magic header bytes
          return new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), {
            status: 200,
            headers: { "content-type": "image/jpeg" },
          });
        }
        if (url.includes("/v1/chat/completions")) {
          visionCalled = true;
          return jsonResp({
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
                    ],
                  }),
                },
              },
            ],
          });
        }
        return htmlResp("", 404);
      },
    };

    const res = await extractSource("https://pizzeria-carthage.tn/", transport);

    expect(res.ok).toBe(true);
    expect(ocrCalled).toBe(false);
    expect(visionCalled).toBe(true);
    expect(res.venue?.menu.length).toBe(1);
    expect(res.venue?.menu[0].name).toBe("Pizza Margherita");
    expect(res.venue?.menu[0].variants?.length).toBe(2);
    expect(JSON.stringify(res)).not.toContain("sk-test-vision-key-123456");
  });

  it("chains TikTok photo carousel -> OCR when enableOcr: true and filters pure OCR noise", async () => {
    const ttPayload = {
      __DEFAULT_SCOPE__: {
        "webapp.video-detail": {
          statusCode: 0,
          itemInfo: {
            itemStruct: {
              desc: "Notre nouvelle carte à Djerba! 📞 +216 75 650 100",
              author: {
                uniqueId: "djerba_lounge",
                nickname: "Djerba Lounge",
              },
              imagePost: {
                images: [
                  { imageURL: { urlList: ["https://p16-sign.tiktokcdn.com/menu-page-1.jpg"] } },
                ],
              },
            },
          },
        },
      },
    };

    const resWithMenu = await extractSource(
      "https://www.tiktok.com/@djerba_lounge/photo/7400011223344556677",
      {
        resolveDns: PUBLIC_DNS,
        enableOcr: true,
        ocrRunner: async () => "ENTRÉES\nBrik au thon 9 DT\nCouscous au poisson 32 DT",
        fetch: async () =>
          htmlResp(
            `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify(ttPayload)}</script>`,
          ),
      },
    );

    expect(resWithMenu.ok).toBe(true);
    expect(resWithMenu.venue?.governorate).toBe("Médenine");
    expect(resWithMenu.venue?.menu.length).toBe(2);
    expect(resWithMenu.venue?.menu[0].priceMillimes).toBe(9000);

    // Pure OCR noise must yield 0 items
    const resNoise = await extractSource(
      "https://www.tiktok.com/@djerba_lounge/photo/7400011223344556677",
      {
        resolveDns: PUBLIC_DNS,
        enableOcr: true,
        ocrRunner: async () => "||| ... 12345 @@@ ### ---",
        fetch: async () =>
          htmlResp(
            `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify(ttPayload)}</script>`,
          ),
      },
    );
    expect(resNoise.ok).toBe(true);
    expect(resNoise.venue?.menu.length).toBe(0);
  });

  it("chains Instagram post -> Linktree -> website menu while preventing cross-platform cycles", async () => {
    const igExtra = {
      shortcode_media: {
        owner: { username: "cycle_bistro_tn", full_name: "Cycle Bistro Lac" },
        location: { name: "Les Berges du Lac, Tunis" },
        display_url: "https://scontent.cdninstagram.com/v/cycle.jpg",
        edge_media_to_caption: {
          edges: [
            {
              node: {
                text: "Découvrez notre carte complète 👉 https://linktr.ee/cyclebistro 📞 71 960 222",
              },
            },
          ],
        },
      },
    };

    const linktreeData = {
      props: {
        pageProps: {
          account: { pageTitle: "Cycle Bistro Lac" },
          links: [
            { title: "Menu", url: "https://cyclebistro.tn/menu?lang=fr&utm_source=ig" },
            { title: "Instagram", url: "https://www.instagram.com/cycle_bistro_tn/" },
            { title: "Back to Linktree", url: "https://linktr.ee/cyclebistro" },
          ],
        },
      },
    };

    const menuHtml = `<!doctype html><html lang="fr"><head><title>Cycle Bistro Lac - Menu</title></head><body>
      <h1>Cycle Bistro Lac</h1>
      <h2>Plats</h2>
      <div class="menu-item"><h3>Filet de loup grillé</h3><span>42 DT</span></div>
      <div class="menu-item"><h3>Ojja crevettes</h3><span>24 DT</span></div>
    </body></html>`;

    const fetched: string[] = [];
    const res = await extractSource("https://www.instagram.com/p/CycleIg01/", {
      resolveDns: PUBLIC_DNS,
      fetch: async (input) => {
        const url = String(input);
        fetched.push(url);
        if (url.includes("/p/CycleIg01/embed/captioned/")) {
          return htmlResp(
            `<script>window.__additionalDataLoaded('extra', ${JSON.stringify(igExtra)});</script>`,
          );
        }
        if (url.startsWith("https://linktr.ee/cyclebistro")) {
          return htmlResp(
            `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(linktreeData)}</script>`,
          );
        }
        if (url.endsWith("/robots.txt")) return htmlResp("", 404);
        if (url.startsWith("https://cyclebistro.tn/menu")) {
          return htmlResp(menuHtml);
        }
        return htmlResp("", 404);
      },
    });

    expect(res.ok).toBe(true);
    expect(fetched.length).toBeLessThanOrEqual(8);
    expect(res.venue?.platform).toBe("instagram");
    expect(res.venue?.name).toBe("Cycle Bistro Lac");
    expect(res.venue?.governorate).toBe("Tunis");
    expect(res.venue?.phone).toBe("+21671960222");
    expect(res.venue?.menu.length).toBe(2);
    expect(res.venue?.menu.find((m) => /loup/i.test(m.name))?.priceMillimes).toBe(42000);
    // Verify utm_source was stripped and lang=fr preserved
    expect(fetched.some((u) => u === "https://cyclebistro.tn/menu?lang=fr")).toBe(true);
  });

  it("extracts FoodBooking JSON menu API and enforces 500-item menu cap with HTTP 404/429/503 diagnostics", async () => {
    const foodbookingItems = Array.from({ length: 520 }, (_, i) => ({
      name: `Plat Tunisien ${i + 1}`,
      price: `${10 + (i % 20)} DT`,
      category: "Plats",
    }));

    const fbRes = await extractSource("https://www.foodbooking.com/api/fb/_demo_resto", {
      resolveDns: PUBLIC_DNS,
      fetch: async (input) => {
        if (String(input).endsWith("/robots.txt")) return htmlResp("", 404);
        return jsonResp({ categories: [{ name: "Plats", items: foodbookingItems }] });
      },
    });
    expect(fbRes.ok).toBe(true);
    expect(fbRes.venue?.menu.length).toBe(500);

    // HTTP 404, 429, 503 diagnostics
    for (const [status, pattern] of [
      [404, /404|not_found|not found/i],
      [429, /429|rate/i],
      [503, /503/i],
    ] as const) {
      const errRes = await extractSource(`https://status-${status}-cafe.tn/`, {
        resolveDns: PUBLIC_DNS,
        fetch: async (input) => {
          if (String(input).endsWith("/robots.txt")) return htmlResp("", 404);
          return htmlResp("error", status);
        },
      });
      expect(errRes.ok).toBe(false);
      expect(
        errRes.diagnostics.some((d) => pattern.test(d.code) || pattern.test(d.message)),
      ).toBe(true);
    }
  });

  it("chains Link-in-Bio (me-qr.com) 302 redirect -> menu page preserving query params and stripping utm_source", async () => {
    const requestedUrls: string[] = [];
    const menuHtml = `<!doctype html><html lang="fr"><head><title>Hôtel Hammamet Restaurant</title></head><body>
      <h1>Hôtel Hammamet Restaurant</h1>
      <p>Zone Touristique, Hammamet, Nabeul • +216 72 280 500</p>
      <h2>Plats</h2>
      <div class="menu-item"><h3>Couscous Royal</h3><span>36 DT</span></div>
      <div class="menu-item"><h3>Dorade Grillée</h3><span>Selon arrivage</span></div>
    </body></html>`;

    const res = await extractSource("https://me-qr.com/l/hammamet-plats", {
      resolveDns: PUBLIC_DNS,
      fetch: async (input) => {
        const u = String(input);
        requestedUrls.push(u);
        if (u.startsWith("https://me-qr.com/l/hammamet-plats")) {
          return htmlResp("", 302, {
            location: "https://hotel-hammamet.tn/menu?lang=fr&cat=plats&utm_source=maps",
          });
        }
        if (u.endsWith("/robots.txt")) return htmlResp("", 404);
        if (u === "https://hotel-hammamet.tn/menu?lang=fr&cat=plats") {
          return htmlResp(menuHtml);
        }
        return htmlResp("", 404);
      },
    });

    expect(res.ok).toBe(true);
    expect(res.venue?.platform).toBe("linkinbio");
    expect(res.venue?.name).toBe("Hôtel Hammamet Restaurant");
    expect(res.venue?.governorate).toBe("Nabeul");
    expect(res.venue?.phone).toBe("+21672280500");
    expect(requestedUrls).toContain("https://hotel-hammamet.tn/menu?lang=fr&cat=plats");
    expect(requestedUrls.some((u) => u.includes("utm_source"))).toBe(false);
    expect(res.venue?.menu.length).toBe(2);
    expect(res.venue?.menu.find((m) => /dorade/i.test(m.name))?.priceMillimes).toBeNull();
    expect(res.venue?.menu.find((m) => /dorade/i.test(m.name))?.priceText).toMatch(/selon arrivage/i);
  });

  it("preserves explicit <html lang='ar'> language detection and tolerates HTML 200 /robots.txt", async () => {
    const arHtml = `<!doctype html><html lang="ar" dir="rtl"><head><title>مطعم الياسمين</title></head><body>
      <h1>مطعم الياسمين</h1>
      <p>شارع الحبيب بورقيبة، تونس • +216 71 240 111</p>
      <h2>الأطباق</h2>
      <div class="menu-item"><h3>كسكسي بالعلوش</h3><span>35 د.ت</span></div>
      <div class="menu-item"><h3>بريك بالتن</h3><span>8.5 د.ت</span></div>
    </body></html>`;

    const res = await extractSource("https://yasmine-resto.tn/", {
      resolveDns: PUBLIC_DNS,
      fetch: async (input) => {
        const u = String(input);
        if (u.endsWith("/robots.txt")) {
          // Misconfigured SPA returning 200 text/html for /robots.txt must be tolerated
          return htmlResp("<!doctype html><html><body>SPA fallback</body></html>", 200);
        }
        return htmlResp(arHtml);
      },
    });

    expect(res.ok).toBe(true);
    expect(res.venue?.language).toBe("ar");
    expect(res.venue?.governorate).toBe("Tunis");
    expect(res.venue?.phone).toBe("+21671240111");
    expect(res.venue?.menu.length).toBe(2);
    expect(res.diagnostics.some((d) => d.code === "robots_html_ignored")).toBe(true);
  });

  it("extracts Google Drive /file/d/.../view and direct /uc?... PDFs rapidly without spin-looping", async () => {
    // Minimal valid uncompressed PDF 1.4 containing Tunisian menu lines
    const buildMinimalPdf = (lines: string[]): string => {
      const content = [
        "BT",
        "/F1 12 Tf",
        ...lines.map((line, i) => `1 0 0 1 50 ${750 - i * 20} Tm (${line}) Tj`),
        "ET",
      ].join("\n");
      const objs = [
        "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
        "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
        "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj",
        `4 0 obj << /Length ${content.length} >> stream\n${content}\nendstream endobj`,
        "5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj",
      ];
      let body = "%PDF-1.4\n";
      const offsets: number[] = [0];
      for (const obj of objs) {
        offsets.push(body.length);
        body += `${obj}\n`;
      }
      const xrefPos = body.length;
      body += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
      for (let i = 1; i <= objs.length; i++) {
        body += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
      }
      body += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
      return body;
    };

    const pdfBody = buildMinimalPdf([
      "ENTREES",
      "Brik au thon 8.5 DT",
      "Salade Mechouia 9 DT",
      "PLATS",
      "Couscous Agneau 35 DT",
      "Ojja Crevettes 24 DT",
    ]);

    const driveFetch: TransportOptions["fetch"] = async (input) => {
      const u = String(input);
      if (u.endsWith("/robots.txt")) return htmlResp("", 404);
      if (u.includes("drive.google.com/file/d/MenuTestDrive2026/view")) {
        return htmlResp("<html><head><title>Menu Dar Test - Google Drive</title></head><body></body></html>");
      }
      if (u.includes("drive.google.com/uc?export=download&id=MenuTestDrive2026")) {
        return htmlResp("", 302, {
          location: "https://drive.usercontent.google.com/download?id=MenuTestDrive2026&export=download",
        });
      }
      if (u.includes("drive.usercontent.google.com/download?id=MenuTestDrive2026")) {
        return new Response(pdfBody, {
          status: 200,
          headers: { "content-type": "application/pdf" },
        });
      }
      return htmlResp("", 404);
    };

    // 1. /file/d/.../view -> /uc -> drive.usercontent.google.com -> PDF
    const started1 = Date.now();
    const res1 = await extractSource(
      "https://drive.google.com/file/d/MenuTestDrive2026/view?usp=sharing",
      { resolveDns: PUBLIC_DNS, fetch: driveFetch },
    );
    expect(Date.now() - started1).toBeLessThan(3000);
    expect(res1.ok).toBe(true);
    expect(res1.venue?.menu.length).toBeGreaterThanOrEqual(4);
    expect(res1.venue?.menu.find((m) => /couscous/i.test(m.name))?.priceMillimes).toBe(35000);

    // 2. Direct /uc?export=download&id=... must NOT be skipped by visitedUrls
    const started2 = Date.now();
    const res2 = await extractSource(
      "https://drive.google.com/uc?export=download&id=MenuTestDrive2026",
      { resolveDns: PUBLIC_DNS, fetch: driveFetch },
    );
    expect(Date.now() - started2).toBeLessThan(3000);
    expect(res2.ok).toBe(true);
    expect(res2.venue?.menu.length).toBeGreaterThanOrEqual(4);
  });

  it("redacts socialProxyUrl credentials and query tokens in orchestrator diagnostics", async () => {
    const proxyUrl =
      "https://ops:SUPER_PASS_999@proxy.example.tn/fetch?api_key=SUPER_SECRET_PROXY_TOKEN_777";
    const res = await extractSource("https://www.instagram.com/walled_cafe_tunis/", {
      resolveDns: PUBLIC_DNS,
      socialProxyUrl: proxyUrl,
      fetch: async (input) => {
        const u = String(input);
        if (u.includes("proxy.example.tn")) {
          throw new Error(`Proxy failed for ${u}`);
        }
        return htmlResp("", 302, {
          location: "https://www.instagram.com/accounts/login/?next=/walled_cafe_tunis/",
        });
      },
    });

    const serialized = JSON.stringify(res);
    expect(serialized).not.toContain("SUPER_PASS_999");
    expect(serialized).not.toContain("SUPER_SECRET_PROXY_TOKEN_777");
    expect(serialized).not.toContain(proxyUrl);
  });

  it("upgrades handle-only Instagram seed name & kind from Google Maps enrichment and normalizes JSON 'DT' currency alias", async () => {
    // 1. Handle-only Instagram seed -> Maps enrichment upgrades both name & kind
    const igExtra = {
      shortcode_media: {
        owner: { username: "sultan_marsa_tn" },
        display_url: "https://scontent.cdninstagram.com/v/sultan.jpg",
        edge_media_to_caption: {
          edges: [
            {
              node: {
                text: "Retrouvez-nous ici: https://www.google.com/maps/place/Cafe+Le+Sultan/@36.878,10.324,17z/data=!3m1!4b1!4m6!3m5!1s0x12e2b5:0x1234567890abcdef!8m2!3d36.878!4d10.324",
              },
            },
          ],
        },
      },
    };

    const mapsHtml = `<!doctype html><html><head>
      <meta property="og:title" content="Café Le Sultan · La Marsa" />
      <meta property="og:description" content="★★★★☆ · Coffee shop · Avenue Habib Bourguiba, La Marsa, Tunis · +216 71 740 555" />
      <meta property="og:image" content="https://lh5.googleusercontent.com/p/sultan-menu.jpg" />
    </head><body></body></html>`;

    const resMapsUpgrade = await extractSource("https://www.instagram.com/p/HandleUpgrade1/", {
      resolveDns: PUBLIC_DNS,
      fetch: async (input) => {
        const u = String(input);
        if (u.includes("/p/HandleUpgrade1/embed/captioned/")) {
          return htmlResp(
            `<script>window.__additionalDataLoaded('extra', ${JSON.stringify(igExtra)});</script>`,
          );
        }
        if (u.includes("google.com/maps")) {
          return htmlResp(mapsHtml);
        }
        return htmlResp("", 404);
      },
    });

    expect(resMapsUpgrade.ok).toBe(true);
    expect(resMapsUpgrade.venue?.name).toBe("Café Le Sultan");
    expect(resMapsUpgrade.venue?.kind).toBe("cafe");

    // 2. JSON menu API returning 2-char currency alias "DT" normalizes to "TND"
    const dtJsonRes = await extractSource("https://www.foodbooking.com/api/fb/_dt_alias_cafe", {
      resolveDns: PUBLIC_DNS,
      fetch: async (input) => {
        if (String(input).endsWith("/robots.txt")) return htmlResp("", 404);
        return jsonResp({
          categories: [
            {
              name: "Boissons",
              items: [
                { name: "Café Crème", price: 4.5, currency: "DT" },
                { name: "Thé aux Pignons", price: "8.00", currency: "د.ت" },
              ],
            },
          ],
        });
      },
    });

    expect(dtJsonRes.ok).toBe(true);
    expect(dtJsonRes.venue?.currency).toBe("TND");
    expect(dtJsonRes.venue?.menu.length).toBe(2);
    expect(dtJsonRes.venue?.menu[0].currency).toBe("TND");
    expect(dtJsonRes.venue?.menu[0].priceMillimes).toBe(4500);
  });

  it("treats application/octet-stream Drive and Content-Disposition .pdf downloads as PDFs and redacts secrets before slicing long fetch errors", async () => {
    const content = [
      "BT",
      "/F1 12 Tf",
      "1 0 0 1 50 750 Tm (Brik Crevettes 11 DT) Tj",
      "1 0 0 1 50 730 Tm (Couscous Poisson 32 DT) Tj",
      "ET",
    ].join("\n");
    const objs = [
      "1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj",
      "2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj",
      "3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj",
      `4 0 obj << /Length ${content.length} >> stream\n${content}\nendstream endobj`,
      "5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj",
    ];
    let pdfBody = "%PDF-1.4\n";
    const offsets: number[] = [0];
    for (const obj of objs) {
      offsets.push(pdfBody.length);
      pdfBody += `${obj}\n`;
    }
    const xrefPos = pdfBody.length;
    pdfBody += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= objs.length; i++) {
      pdfBody += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
    }
    pdfBody += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;

    const octetPdfRes = await extractSource(
      "https://drive.google.com/uc?export=download&id=OctetStreamMenu2026",
      {
        resolveDns: PUBLIC_DNS,
        fetch: async (input) => {
          if (String(input).endsWith("/robots.txt")) return htmlResp("", 404);
          return new Response(pdfBody, {
            status: 200,
            headers: {
              "content-type": "application/octet-stream",
              "content-disposition": 'attachment; filename="carte-menu.pdf"',
            },
          });
        },
      },
    );

    expect(octetPdfRes.ok).toBe(true);
    expect(octetPdfRes.venue?.menu.length).toBeGreaterThanOrEqual(2);
    expect(octetPdfRes.venue?.menu.some((m) => /couscous poisson/i.test(m.name))).toBe(true);

    // Long website fetch error with secret straddling char 300 must not leak prefix
    const secretErrRes = await extractSource("https://broken-secret-cafe.tn/", {
      resolveDns: PUBLIC_DNS,
      visionApiKey: "ORCH_LONG_SECRET_KEY_998877",
      fetch: async (input) => {
        if (String(input).endsWith("/robots.txt")) return htmlResp("", 404);
        throw new Error(`${"Q".repeat(288)} ORCH_LONG_SECRET_KEY_998877`);
      },
    });

    const serialized = JSON.stringify(secretErrRes);
    expect(serialized).not.toContain("ORCH_LONG_SECRET_KEY_998877");
    expect(serialized).not.toContain("ORCH_LONG_");
  });
});

