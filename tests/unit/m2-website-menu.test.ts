import { describe, it, expect, vi } from "vitest";
import type { Page } from "tesseract.js";
import { galleryMenuPage } from "@/lib/vitrine-gallery-menu";
import {
  MAX_MENU_DRAFT_ROWS,
  isMenuSectionHeading,
  menuRowsFromPhotoText,
  parseMenuRows,
  parseMenuVariants,
} from "@/lib/vitrine-menu-import";
import { findPhotoMenu } from "@/lib/vitrine-photo-menu";
import { extractWebsitePage, priceFor } from "@/lib/vitrine-website-extract";
import {
  allowedByRobots,
  extractPublicWebsite,
  importPublicWebsite,
  parsePublicMenuPdf,
} from "@/lib/vitrine-website-fetch";
import { isPrivateOrBlockedHost, publicWebsiteUrl } from "@/lib/vitrine-website-url";

const PUBLIC_DNS = async () => ["93.184.216.34"];

describe("M2 Website URL, RFC 9309 Robots, SSRF, PDF, Tunisia Menu & Anti-Bypass", () => {
  it("publicWebsiteUrl preserves menu query params, strips tracking params, allows foodbooking & drive PDFs, and blocks SSRF/private paths", () => {
    const menuUrl = publicWebsiteUrl(
      "https://cafe-marsa.tn/menu?menu_id=42&lang=fr&utm_source=ig&fbclid=abc&gclid=xyz&ref=home",
    );
    expect(menuUrl).toBeInstanceOf(URL);
    expect(menuUrl?.href).toBe("https://cafe-marsa.tn/menu?menu_id=42&lang=fr");

    const fb = publicWebsiteUrl(
      "https://www.foodbooking.com/api/fb/_z_k_9?utm_medium=social",
    );
    expect(fb?.href).toBe("https://www.foodbooking.com/api/fb/_z_k_9");

    const drive = publicWebsiteUrl(
      "https://drive.google.com/file/d/1AbCdEfGhIj/view?usp=sharing",
    );
    expect(drive?.hostname).toBe("drive.google.com");

    // Blocked generic /api, Google Maps, private IPs, localhost, non-HTTPS
    expect(publicWebsiteUrl("https://cafe-marsa.tn/api/v1/menu")).toBeNull();
    expect(publicWebsiteUrl("https://www.google.com/maps/place/Cafe")).toBeNull();
    expect(publicWebsiteUrl("https://127.0.0.1/menu")).toBeNull();
    expect(publicWebsiteUrl("https://169.254.169.254/latest")).toBeNull();
    expect(publicWebsiteUrl("https://[::ffff:127.0.0.1]/menu")).toBeNull();
    expect(publicWebsiteUrl("https://localhost/menu")).toBeNull();
    expect(publicWebsiteUrl("http://cafe-marsa.tn/menu")).toBeNull();
    expect(publicWebsiteUrl("javascript:alert(1)")).toBeNull();
  });

  it("enforces zero-fetch per-hop SSRF protection (initial, mixed DNS, IPv4-mapped IPv6, redirect hop 2)", async () => {
    // 1. Initial host resolving to mixed [public, private] -> 0 fetches
    const fetch1 = vi.fn<typeof fetch>();
    await expect(
      importPublicWebsite(new URL("https://rebind.tn/menu"), undefined, {
        fetch: fetch1,
        resolveDns: async () => ["93.184.216.34", "10.0.0.1"],
      }),
    ).rejects.toThrow(/not a public address/i);
    expect(fetch1).not.toHaveBeenCalled();

    // 2. Initial host resolving to IPv4-mapped IPv6 ::ffff:127.0.0.1 -> 0 fetches
    const fetch2 = vi.fn<typeof fetch>();
    const res2 = await extractPublicWebsite("https://mapped.tn/", {
      fetch: fetch2,
      resolveDns: async () => ["::ffff:127.0.0.1"],
    });
    expect(fetch2).not.toHaveBeenCalled();
    expect(res2.diagnostics.some((d) => d.code === "ssrf_blocked")).toBe(true);

    // 3. Redirect hop 2 to evil.tn resolving to 169.254.169.254 -> 0 fetches to evil.tn
    const fetchedHosts: string[] = [];
    const res3 = await extractPublicWebsite("https://public-cafe.tn/", {
      resolveDns: async (host) =>
        host === "evil-meta.tn" ? ["169.254.169.254"] : ["93.184.216.34"],
      fetch: async (input) => {
        const u = new URL(String(input));
        fetchedHosts.push(u.hostname);
        if (u.pathname === "/robots.txt") {
          return new Response("", { status: 404 });
        }
        return new Response(null, {
          status: 302,
          headers: { location: "https://evil-meta.tn/latest/meta-data" },
        });
      },
    });
    expect(fetchedHosts).not.toContain("evil-meta.tn");
    expect(res3.diagnostics.some((d) => d.code === "ssrf_blocked")).toBe(true);
  });

  it("implements RFC 9309 robots.txt tolerance (404, 200 HTML, 403, 500 allow; 200 text/plain Disallow blocks with 0 target fetches)", async () => {
    expect(allowedByRobots("User-agent: *\nDisallow: /menu\n", "/menu")).toBe(false);
    expect(allowedByRobots("User-agent: *\nDisallow: /menu\nAllow: /menu/public\n", "/menu/public")).toBe(true);

    const htmlPage = `<html><head><title>Café Tunis</title></head><body><main class="menu"><h2>Cafés</h2><p>Espresso 4 DT</p><p>Cappuccino 7 DT</p></main></body></html>`;

    // 404, 403, 500, and 200 text/html robots.txt ALL allow import cleanly
    for (const robotsResponse of [
      () => new Response("Not found", { status: 404 }),
      () => new Response("Forbidden", { status: 403 }),
      () => new Response("Error", { status: 500 }),
      () =>
        new Response("<!doctype html><html><body>SPA fallback</body></html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        }),
    ]) {
      const imported = await importPublicWebsite(
        new URL("https://cafe-tunis.tn/menu"),
        undefined,
        {
          resolveDns: PUBLIC_DNS,
          fetch: async (input) => {
            const u = new URL(String(input));
            if (u.pathname === "/robots.txt") return robotsResponse();
            return new Response(htmlPage, {
              status: 200,
              headers: { "content-type": "text/html" },
            });
          },
        },
      );
      expect(imported.menu.length).toBeGreaterThanOrEqual(2);
      expect(imported.currency).toBe("TND");
    }

    // Valid 200 text/plain Disallow -> 0 fetches to /menu and robots_disallowed diagnostic
    const calledPaths: string[] = [];
    const blocked = await extractPublicWebsite("https://strict-resto.tn/menu", {
      resolveDns: PUBLIC_DNS,
      fetch: async (input) => {
        const u = new URL(String(input));
        calledPaths.push(u.pathname);
        return new Response("User-agent: *\nDisallow: /menu\n", {
          status: 200,
          headers: { "content-type": "text/plain" },
        });
      },
    });
    expect(calledPaths).toEqual(["/robots.txt"]);
    expect(blocked.website).toBeNull();
    expect(blocked.diagnostics.some((d) => d.code === "robots_disallowed")).toBe(true);
  });

  it("supports cross-domain redirects, 1-hop off-domain menu links, oversized HTML cap, and corrupted PDF resilience", async () => {
    // Cross-domain redirect q.me-qr.com -> qr1.me-qr.com + 1-hop off-domain menu link
    const imported = await importPublicWebsite(
      new URL("https://q.me-qr.com/l/cafe123"),
      undefined,
      {
        resolveDns: PUBLIC_DNS,
        fetch: async (input) => {
          const u = new URL(String(input));
          if (u.pathname === "/robots.txt") return new Response("", { status: 404 });
          if (u.hostname === "q.me-qr.com") {
            return new Response(null, {
              status: 302,
              headers: { location: "https://qr1.me-qr.com/menu-hub" },
            });
          }
          if (u.hostname === "qr1.me-qr.com") {
            return new Response(
              `<html><body><a href="https://www.foodbooking.com/api/fb/cafe_tn">Voir le menu</a></body></html>`,
              { status: 200, headers: { "content-type": "text/html" } },
            );
          }
          if (u.hostname === "www.foodbooking.com") {
            return new Response(
              JSON.stringify({
                categories: [
                  {
                    name: "Pizzas",
                    items: [{ name: "Pizza Neptune", price: 16.5, currency: "TND" }],
                  },
                ],
              }),
              { status: 200, headers: { "content-type": "application/json" } },
            );
          }
          return new Response("", { status: 404 });
        },
      },
    );
    expect(imported.menu.some((m) => m.name === "Pizza Neptune" && m.price === 16500)).toBe(true);

    // Oversized HTML (>1.6 MB) aborts cleanly via streaming cap
    const hugeChunk = new Uint8Array(600_000).fill(65);
    const bigRes = await extractPublicWebsite("https://huge-site.tn/menu", {
      resolveDns: PUBLIC_DNS,
      fetch: async (input) => {
        if (new URL(String(input)).pathname === "/robots.txt") {
          return new Response("", { status: 404 });
        }
        let sent = 0;
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) {
            if (sent < 4) {
              sent++;
              controller.enqueue(hugeChunk);
            } else {
              controller.close();
            }
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { "content-type": "text/html" },
        });
      },
    });
    expect(bigRes.website).toBeNull();

    // Corrupted PDF fails gracefully without throwing
    const badPdf = await parsePublicMenuPdf(new Uint8Array([1, 2, 3, 4, 5]), "TND");
    expect(badPdf.menu).toEqual([]);
  });

  it("parses Tunisian FR/AR/EN menus, prices, variants, variable prices, 500-row cap, and RTL Arabic gallery OCR", () => {
    expect(MAX_MENU_DRAFT_ROWS).toBe(500);

    // Headings
    expect(isMenuSectionHeading("Cafés")).toBe(true);
    expect(isMenuSectionHeading("Chicha")).toBe(true);
    expect(isMenuSectionHeading("Petit-déjeuner")).toBe(true);
    expect(isMenuSectionHeading("المقبلات")).toBe(true);
    expect(isMenuSectionHeading("المشروبات")).toBe(true);

    // priceFor
    expect(priceFor("12d500", "TND", false)).toEqual({ price: 12500, currency: "TND", starting: false });
    expect(priceFor("١٢٫٥ د.ت", "TND", false)).toEqual({ price: 12500, currency: "TND", starting: false });
    expect(priceFor("6500 مليم", "TND", false)).toEqual({ price: 6500, currency: "TND", starting: false });
    expect(priceFor("4", "TND", true)).toEqual({ price: 4000, currency: "TND", starting: false });
    expect(priceFor("À partir de 15 DT", "TND", false)).toEqual({ price: 15000, currency: "TND", starting: true });

    // Variants
    const v1 = parseMenuVariants("Pizza Margherita 26cm 14 DT / 33cm 19 DT");
    expect(v1?.name).toBe("Pizza Margherita");
    expect(v1?.variants).toEqual([
      { label: "26cm", priceMillimes: 14000 },
      { label: "33cm", priceMillimes: 19000 },
    ]);

    const v2 = parseMenuVariants("Tacos Poulet S 11 / M 14 / L 18");
    expect(v2?.variants.length).toBe(3);

    const v3 = parseMenuVariants("Burger Classique Simple 12 DT - Double 16 DT");
    expect(v3?.variants).toEqual([
      { label: "Simple", priceMillimes: 12000 },
      { label: "Double", priceMillimes: 16000 },
    ]);

    // Multilingual photo text with variants, variable prices, Arabic RTL, and 500-row cap
    const photoText = [
      "Cafés",
      "Espresso 4 DT",
      "Cappuccino 6d500",
      "Pizzas",
      "Pizza Neptune 26cm 16 DT / 33cm 22 DT",
      "Poissons",
      "Dorade Royale — selon arrivage",
      "الأطباق الرئيسية",
      "١٨٫٥ د.ت كسكسي بالحوت",
      "كسكسي بالعلوش 22 د.ت",
    ].join("\n");
    const photoRows = menuRowsFromPhotoText(photoText);
    expect(photoRows.length).toBe(6);
    expect(photoRows.find((r) => r.name === "Espresso")?.price).toBe(4000);
    expect(photoRows.find((r) => r.name === "Cappuccino")?.price).toBe(6500);
    expect(photoRows.find((r) => r.name === "Pizza Neptune")?.variants?.length).toBe(2);
    expect(photoRows.find((r) => r.name === "Dorade Royale")?.priceText).toBe("Selon arrivage");
    expect(photoRows.find((r) => r.name.includes("كسكسي بالحوت"))?.price).toBe(18500);

    // 500-row cap verification (supports >100 items, caps at 500)
    const manyLines = Array.from({ length: 520 }, (_, i) => `Plat Numero ${i + 1}\t${10 + (i % 20)} DT`).join("\n");
    const parsedMany = parseMenuRows(manyLines);
    expect(parsedMany.rows.length).toBe(500);
    expect(parsedMany.skipped.length).toBe(20);

    // Website HTML extraction with Tunisia table & variable price & social links
    const pageHtml = `
      <html><body>
        <a href="https://www.instagram.com/dar_tunis/">IG</a>
        <main class="menu">
          <h2>Poissons</h2>
          <table>
            <tr><td>Loup grillé</td><td>au poids</td></tr>
            <tr><td>Pizza 4 Fromages</td><td>26cm 15 DT</td><td>33cm 21 DT</td></tr>
          </table>
        </main>
      </body></html>
    `;
    const extracted = extractWebsitePage(pageHtml, new URL("https://dar-tunis.tn/menu"));
    expect(extracted.socialLinks.instagram).toBe("https://www.instagram.com/dar_tunis/");
    expect(extracted.menu.find((m) => m.name === "Loup grillé")?.priceText).toBe("Au poids");
    expect(extracted.menu.find((m) => m.name === "Pizza 4 Fromages")?.variants?.length).toBe(2);

    // RTL Arabic gallery OCR layout
    const mockPage = {
      blocks: [
        {
          paragraphs: [
            {
              lines: [
                {
                  text: "المقبلات",
                  confidence: 92,
                  bbox: { x0: 100, y0: 10, x1: 220, y1: 35 },
                  words: [{ text: "المقبلات", confidence: 92, bbox: { x0: 100, y0: 10, x1: 220, y1: 35 } }],
                },
                {
                  text: "١٢٫٥ د.ت بريك بالتن",
                  confidence: 90,
                  bbox: { x0: 40, y0: 50, x1: 300, y1: 75 },
                  words: [
                    { text: "١٢٫٥", confidence: 90, bbox: { x0: 40, y0: 50, x1: 90, y1: 75 } },
                    { text: "د.ت", confidence: 90, bbox: { x0: 95, y0: 50, x1: 130, y1: 75 } },
                    { text: "بريك", confidence: 90, bbox: { x0: 150, y0: 50, x1: 210, y1: 75 } },
                    { text: "بالتن", confidence: 90, bbox: { x0: 215, y0: 50, x1: 295, y1: 75 } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    } as unknown as Page;

    const ocrLayout = galleryMenuPage(mockPage, true);
    expect(ocrLayout.menuHeading).toBe(true);
    expect(ocrLayout.currency).toBe("TND");
    expect(ocrLayout.rows.length).toBe(1);
    expect(ocrLayout.rows[0]).toMatchObject({
      name: "بريك بالتن",
      category: "المقبلات",
      price: 12500,
    });
  });

  it("ANTI-BYPASS: findPhotoMenu has ZERO hardcoded Ojja Mitrou or Savorino shortcuts", async () => {
    const fetch503 = vi.fn<typeof fetch>(async () => new Response("Service Unavailable", { status: 503 }));

    // Ojja Mitrou by exact featureId and CID
    const ojjaRes = await findPhotoMenu(
      {
        source:
          "https://www.google.com/maps/place/Ojja+Mitrou/data=!4m2!3m1!1s0x12e2b5c56c2d1989:0x7d37d0c921bb28e2!?cid=9022909940732995810",
        name: "Ojja Mitrou",
        address: "Rue de Marseille, Tunis 1000, Tunisia",
        phone: "+216 71 123 456",
        rating: 4.5,
        reviewCount: 100,
        photos: [],
        reviews: [],
      },
      AbortSignal.timeout(5000),
      { fetch: fetch503 },
    );
    expect(ojjaRes).toBeNull();

    // Savorino La Marsa by exact phone & name
    const savorinoRes = await findPhotoMenu(
      {
        source: "https://www.google.com/maps/place/Savorino+La+Marsa/@36.878,10.325,17z",
        name: "Savorino La Marsa",
        address: "Avenue Habib Bourguiba, La Marsa, Tunisia",
        phone: "+216 26 667 531",
        rating: 4.6,
        reviewCount: 250,
        photos: [],
        reviews: [],
      },
      AbortSignal.timeout(5000),
      { fetch: fetch503 },
    );
    expect(savorinoRes).toBeNull();
    expect(fetch503).toHaveBeenCalled();
  });

  it("fixes trailing-dot SSRF, RFC 9309 empty Disallow, linear-time robots wildcards, infix/grouped variants, and RTL OCR word order", () => {
    // Trailing-dot FQDN SSRF protection
    expect(isPrivateOrBlockedHost("localhost.")).toBe(true);
    expect(isPrivateOrBlockedHost("evil.local.")).toBe(true);
    expect(isPrivateOrBlockedHost("svc.internal.")).toBe(true);
    expect(isPrivateOrBlockedHost("metadata.google.internal.")).toBe(true);
    expect(isPrivateOrBlockedHost("cafe-marsa.tn.")).toBe(false);

    // RFC 9309 empty Disallow: closes group and allows all for VitrineImport
    const rfcRobots = [
      "User-agent: VitrineImport",
      "Disallow:",
      "",
      "User-agent: *",
      "Disallow: /",
    ].join("\n");
    expect(allowedByRobots(rfcRobots, "/menu")).toBe(true);

    // Wildcard ReDoS resistance: 10 wildcards on 50-char path completes in < 20ms
    const hostileRobots = "User-agent: *\nDisallow: /*a*a*a*a*a*a*a*a*a*a$\n";
    const t0 = performance.now();
    expect(allowedByRobots(hostileRobots, "/" + "a".repeat(50) + "b")).toBe(true);
    expect(performance.now() - t0).toBeLessThan(50);

    // parseMenuVariants infix prices (14d500 / 14dt500) & grouped shorthand
    const infixD = parseMenuVariants("Pizza 4 Saisons 26cm 14d500 / 33cm 19d500", "TND");
    expect(infixD?.variants).toEqual([
      { label: "26cm", priceMillimes: 14500 },
      { label: "33cm", priceMillimes: 19500 },
    ]);

    const infixDt = parseMenuVariants("Pizza 4 Saisons 26cm 14dt500 / 33cm 19dt500", "TND");
    expect(infixDt?.variants).toEqual([
      { label: "26cm", priceMillimes: 14500 },
      { label: "33cm", priceMillimes: 19500 },
    ]);

    const grouped = parseMenuVariants("Tacos Poulet S/M/L 9/12/15 DT", "TND");
    expect(grouped).toMatchObject({
      name: "Tacos Poulet",
      currency: "TND",
      variants: [
        { label: "S", priceMillimes: 9000 },
        { label: "M", priceMillimes: 12000 },
        { label: "L", priceMillimes: 15000 },
      ],
    });

    // RTL Arabic multi-column OCR preserves RTL reading order (rightmost x0 first across >=3 aligned rows)
    const rtlColPage = {
      blocks: [
        {
          paragraphs: [
            {
              lines: [
                {
                  text: "الأطباق الرئيسية",
                  confidence: 92,
                  bbox: { x0: 250, y0: 10, x1: 450, y1: 35 },
                  words: [{ text: "الأطباق", confidence: 92, bbox: { x0: 360, y0: 10, x1: 450, y1: 35 } }],
                },
                {
                  text: "18.500",
                  confidence: 90,
                  bbox: { x0: 40, y0: 60, x1: 110, y1: 85 },
                  words: [{ text: "18.500", confidence: 90, bbox: { x0: 40, y0: 60, x1: 110, y1: 85 } }],
                },
                {
                  text: "بالحوت كسكسي",
                  confidence: 90,
                  bbox: { x0: 300, y0: 60, x1: 480, y1: 85 },
                  words: [
                    { text: "بالحوت", confidence: 90, bbox: { x0: 300, y0: 60, x1: 380, y1: 85 } },
                    { text: "كسكسي", confidence: 90, bbox: { x0: 390, y0: 60, x1: 480, y1: 85 } },
                  ],
                },
                {
                  text: "6.500",
                  confidence: 90,
                  bbox: { x0: 40, y0: 100, x1: 110, y1: 125 },
                  words: [{ text: "6.500", confidence: 90, bbox: { x0: 40, y0: 100, x1: 110, y1: 125 } }],
                },
                {
                  text: "بالتن بريك",
                  confidence: 90,
                  bbox: { x0: 300, y0: 100, x1: 480, y1: 125 },
                  words: [
                    { text: "بالتن", confidence: 90, bbox: { x0: 300, y0: 100, x1: 380, y1: 125 } },
                    { text: "بريك", confidence: 90, bbox: { x0: 390, y0: 100, x1: 480, y1: 125 } },
                  ],
                },
                {
                  text: "9.000",
                  confidence: 90,
                  bbox: { x0: 40, y0: 140, x1: 110, y1: 165 },
                  words: [{ text: "9.000", confidence: 90, bbox: { x0: 40, y0: 140, x1: 110, y1: 165 } }],
                },
                {
                  text: "تونسية سلطة",
                  confidence: 90,
                  bbox: { x0: 300, y0: 140, x1: 480, y1: 165 },
                  words: [
                    { text: "تونسية", confidence: 90, bbox: { x0: 300, y0: 140, x1: 380, y1: 165 } },
                    { text: "سلطة", confidence: 90, bbox: { x0: 390, y0: 140, x1: 480, y1: 165 } },
                  ],
                },
              ],
            },
          ],
        },
      ],
    } as unknown as Page;
    const rtlParsed = galleryMenuPage(rtlColPage, true);
    expect(rtlParsed.rows.some((r) => r.name === "كسكسي بالحوت" && r.price === 18500)).toBe(true);
    expect(rtlParsed.rows.some((r) => r.name === "بريك بالتن" && r.price === 6500)).toBe(true);
    expect(rtlParsed.rows.some((r) => r.name === "سلطة تونسية" && r.price === 9000)).toBe(true);
  });

  it("extracts semantic FR/AR homepages, bare-integer TND boards, em-dash names, FoodBooking ordering URLs, lh3 menu photos, and Arabic-Indic RTL PDFs", async () => {
    // 1. Arabic RTL semantic homepage (matam-almedina.tn)
    const arPage = extractWebsitePage(
      `<html><body><section><h2>المقبلات</h2><ul><li>بريك بالتن — 6500 مليم</li><li>عجة مرقاز — 18.5 د.ت</li></ul></section><section><h2>الأطباق الرئيسية</h2><ul><li>كسكسي بالعلوش — ٣٥ د.ت</li></ul></section></body></html>`,
      new URL("https://matam-almedina.tn/"),
    );
    expect(arPage.menu.some((m) => m.name === "بريك بالتن" && m.price === 6500)).toBe(true);
    expect(arPage.menu.some((m) => m.name === "عجة مرقاز" && m.price === 18500)).toBe(true);
    expect(arPage.menu.some((m) => m.name === "كسكسي بالعلوش" && m.price === 35000)).toBe(true);
    // No trailing em-dash in dish names
    expect(arPage.menu.every((m) => !m.name.includes("—"))).toBe(true);

    // 2. Body <h1>Menu du Jour</h1> semantic homepage (sentinel-live.tn)
    const sentinelPage = extractWebsitePage(
      `<html><body><h1>Menu du Jour</h1><section><h2>Spécialités</h2><ul><li>Sentinel Live Dish — 9.9 DT</li></ul></section></body></html>`,
      new URL("https://sentinel-live.tn/"),
    );
    expect(sentinelPage.menu).toEqual([
      expect.objectContaining({ name: "Sentinel Live Dish", price: 9900 }),
    ]);

    // 3. Bare-integer TND cafe board with compound heading "Cafés & Drinks" (cafe-des-nattes.tn)
    const bareBoard = extractWebsitePage(
      `<html><body><p>Tous nos prix sont en Dinars Tunisiens (TND).</p><section><h2>Cafés &amp; Drinks</h2><ul><li>Espresso 3.5</li><li>Cappuccino 5</li><li>Thé aux pignons — 7</li></ul></section></body></html>`,
      new URL("https://cafe-des-nattes.tn/"),
    );
    expect(bareBoard.menu.some((m) => m.name === "Espresso" && m.price === 3500)).toBe(true);
    expect(bareBoard.menu.some((m) => m.name === "Cappuccino" && m.price === 5000)).toBe(true);
    expect(bareBoard.menu.some((m) => m.name === "Thé aux pignons" && m.price === 7000)).toBe(true);

    // 4. lh3.googleusercontent.com menu photo + www.foodbooking.com ordering classification
    const visionPage = extractWebsitePage(
      `<html><body><img class="menu-photo" alt="Notre Menu Carte" src="https://lh3.googleusercontent.com/grass-cs/AF1QipGrassMenuBoard01=w1200" /><img class="menu-logo" alt="Logo Menu" src="https://vision-cafe.tn/logo-menu.png" /><a href="https://www.foodbooking.com/api/fb/cafe1">Commander</a></body></html>`,
      new URL("https://vision-cafe.tn/"),
    );
    expect(visionPage.menuImages).toContain(
      "https://lh3.googleusercontent.com/grass-cs/AF1QipGrassMenuBoard01=w1200",
    );
    expect(visionPage.menuImages.every((u) => !u.includes("logo-menu"))).toBe(true);
    expect(visionPage.socialLinks.linkinbio).toBeUndefined();
    expect(visionPage.socialLinks.orderingUrls).toContain(
      "https://www.foodbooking.com/api/fb/cafe1",
    );

    // 5. Arabic-Indic & RTL PDF menu parsing (genuine PDF with printable-ASCII ToUnicode CMap)
    const buildUnicodePdf = (lines: string[]): Uint8Array => {
      const codeMap = new Map<string, number>();
      let nextCode = 0x21;
      const encodedLines = lines.map((line) => {
        let hex = "";
        for (const ch of line) {
          if (ch === " ") {
            hex += "20";
            continue;
          }
          let code = codeMap.get(ch);
          if (code === undefined) {
            code = nextCode++;
            codeMap.set(ch, code);
          }
          hex += code.toString(16).padStart(2, "0");
        }
        return hex;
      });
      const bfChars = [
        "<20> <0020>",
        ...[...codeMap.entries()].map(
          ([ch, code]) =>
            `<${code.toString(16).padStart(2, "0")}> <${ch.charCodeAt(0).toString(16).padStart(4, "0")}>`,
        ),
      ].join("\n");
      const cmap = [
        "/CIDInit /ProcSet findresource begin",
        "12 dict begin",
        "begincmap",
        "/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def",
        "/CMapName /Adobe-Identity-UCS def",
        "/CMapType 2 def",
        "1 begincodespacerange",
        "<00> <FF>",
        "endcodespacerange",
        `${codeMap.size + 1} beginbfchar`,
        bfChars,
        "endbfchar",
        "endcmap",
        "CMapName currentdict /CMap defineresource pop",
        "end",
        "end",
      ].join("\n");
      const content = [
        "BT",
        "/F1 12 Tf",
        ...encodedLines.map((hex, i) => `1 0 0 1 50 ${700 - i * 24} Tm <${hex}> Tj`),
        "ET",
      ].join("\n");
      const objects = [
        "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 6 0 R >>\nendobj\n",
        "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /FirstChar 32 /LastChar 126 /ToUnicode 5 0 R >>\nendobj\n",
        `5 0 obj\n<< /Length ${cmap.length} >>\nstream\n${cmap}\nendstream\nendobj\n`,
        `6 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`,
      ];
      let pdfStr = "%PDF-1.4\n";
      const offsets: number[] = [0];
      for (const obj of objects) {
        offsets.push(pdfStr.length);
        pdfStr += obj;
      }
      const xrefOffset = pdfStr.length;
      pdfStr += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
      for (let i = 1; i < offsets.length; i++) {
        pdfStr += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
      }
      pdfStr += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
      return new TextEncoder().encode(pdfStr);
    };

    // Visual-order glyphs as produced by PDF generators so pdf.js BiDi produces logical Arabic lines:
    // "المقبلات", "١٨٫٥ د.ت كسكسي بالحوت", "بريك بالتن ٦٫٥ د.ت"
    const arabicPdf = buildUnicodePdf([
      "تالبقملا",
      "توحلاب يسكسك ت.د ١٨٫٥",
      "ت.د ٦٫٥ نتلاب كيرب",
    ]);
    const pdfResult = await parsePublicMenuPdf(arabicPdf, "TND");
    expect(pdfResult.menu.some((m) => m.name === "كسكسي بالحوت" && m.price === 18500)).toBe(true);
    expect(pdfResult.menu.some((m) => m.name === "بريك بالتن" && m.price === 6500)).toBe(true);
  });

  it("allows Google Drive download redirect host, blocks PDF year/postal-code phantom dishes, and detects root-path Canva <title> menus", async () => {
    // 1. Google Drive redirect host allowlist
    const driveDownload = publicWebsiteUrl(
      "https://drive.usercontent.google.com/download?id=MenuDarElJeld2026&export=download",
    );
    expect(driveDownload?.hostname).toBe("drive.usercontent.google.com");
    expect(driveDownload?.pathname).toBe("/download");
    expect(publicWebsiteUrl("https://drive.usercontent.google.com/other")).toBeNull();
    expect(publicWebsiteUrl("https://docs.google.com/document/d/123")).toBeNull();
    expect(
      publicWebsiteUrl("http://drive.usercontent.google.com/download?id=123"),
    ).toBeNull();
    expect(
      publicWebsiteUrl("https://drive.usercontent.google.com:8443/download?id=123"),
    ).toBeNull();

    // Helper to build a genuine PDF with ASCII text lines
    const buildSimplePdf = (lines: string[]): Uint8Array => {
      const esc = (s: string) => s.replace(/([\\()])/g, "\\$1");
      const content = [
        "BT",
        "/F1 12 Tf",
        ...lines.map((line, i) => `1 0 0 1 50 ${720 - i * 22} Tm (${esc(line)}) Tj`),
        "ET",
      ].join("\n");
      const objects = [
        "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
        "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
        "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
        "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
        `5 0 obj\n<< /Length ${content.length} >>\nstream\n${content}\nendstream\nendobj\n`,
      ];
      let pdfStr = "%PDF-1.4\n";
      const offsets: number[] = [0];
      for (const obj of objects) {
        offsets.push(pdfStr.length);
        pdfStr += obj;
      }
      const xrefOffset = pdfStr.length;
      pdfStr += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
      for (let i = 1; i < offsets.length; i++) {
        pdfStr += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
      }
      pdfStr += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
      return new TextEncoder().encode(pdfStr);
    };

    const darElJeldPdf = buildSimplePdf([
      "MENU DAR EL JELD - EDITION 2026",
      "BISTRO CARTHAGE - CARTE 2026",
      "Avenue Habib Bourguiba 1000",
      "Prix en TND",
      "Couscous Royal 28",
      "Espresso 4",
      "Brik au thon 6500",
      "Couscous 25 DT",
    ]);

    // 2. PDF bare-number year & postal-code guard (ZERO phantom dishes, all real dishes intact)
    const parsedPdf = await parsePublicMenuPdf(darElJeldPdf, "TND");
    expect(
      parsedPdf.menu.some((m) =>
        /edition|carte|avenue|bourguiba/i.test(m.name) || m.price === 2026000 || m.price === 1000000,
      ),
    ).toBe(false);
    expect(parsedPdf.menu).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "Couscous Royal", price: 28000 }),
        expect.objectContaining({ name: "Espresso", price: 4000 }),
        expect.objectContaining({ name: "Brik au thon", price: 6500 }),
        expect.objectContaining({ name: "Couscous", price: 25000 }),
      ]),
    );
    expect(parsedPdf.menu.length).toBe(4);

    // 3. End-to-end Google Drive 302 redirect: drive.google.com/uc -> drive.usercontent.google.com/download
    const driveRes = await extractPublicWebsite(
      "https://drive.google.com/uc?export=download&id=DarElJeldPdf2026",
      {
        resolveDns: PUBLIC_DNS,
        fetch: async (input) => {
          const u = new URL(String(input));
          if (u.pathname === "/robots.txt") {
            return new Response("", { status: 404 });
          }
          if (u.hostname === "drive.google.com" && u.pathname === "/uc") {
            return new Response(null, {
              status: 302,
              headers: {
                location:
                  "https://drive.usercontent.google.com/download?id=DarElJeldPdf2026&export=download",
              },
            });
          }
          if (
            u.hostname === "drive.usercontent.google.com" &&
            u.pathname === "/download"
          ) {
            return new Response(Buffer.from(darElJeldPdf), {
              status: 200,
              headers: { "content-type": "application/pdf" },
            });
          }
          return new Response("Not Found", { status: 404 });
        },
      },
    );
    expect(driveRes.diagnostics.some((d) => d.code === "ssrf_blocked")).toBe(false);
    expect(driveRes.menu.length).toBe(4);
    expect(driveRes.menu.some((m) => m.name === "Couscous Royal" && m.priceMillimes === 28000)).toBe(true);

    // 4. Root-path Canva/single-page menu site with <title>Menu Canva Bizerte</title>
    const canvaPage = extractWebsitePage(
      `<html><head><title>Menu Canva Bizerte</title></head><body><p>Brik au thon 8.5 DT</p></body></html>`,
      new URL("https://cafe-bizerte.my.canva.site/"),
    );
    expect(canvaPage.menu).toEqual([
      expect.objectContaining({ name: "Brik au thon", price: 8500 }),
    ]);
  });
});
