import { describe, expect, it } from "vitest";
import {
  convertGoogleDriveToDownloadUrl,
  extractLinkInBio,
  extractWhatsAppPhone,
  isLinkInBioUrl,
} from "../../lib/extractors/linkinbio";
import type { TransportOptions } from "../../lib/schema/venue-ingestion";

const PUBLIC_DNS = async () => ["197.14.10.20"];

function htmlResp(html: string, status = 200, headers?: Record<string, string>): Response {
  return new Response(html, {
    status,
    headers: { "content-type": "text/html; charset=utf-8", ...(headers ?? {}) },
  });
}

describe("M3 Link-in-Bio & QR Hub Unwrapper (Feature #13)", () => {
  it("unwraps Linktree __NEXT_DATA__ with menu PDF, Maps, WhatsApp, and social links", async () => {
    const nextData = {
      props: {
        pageProps: {
          account: {
            pageTitle: "Dar El Medina",
            description: "Cuisine tunisienne au cœur de la Médina de Tunis • +216 71 560 912",
            username: "darelmedina",
          },
          links: [
            { title: "Notre Carte PDF", url: "https://cdn-menus.tn/dar-el-medina.pdf?utm_source=linktree" },
            { title: "Localisation Maps", url: "https://maps.app.goo.gl/DarMedinaPin" },
            { title: "Commander sur WhatsApp", url: "https://wa.me/21698445566" },
            { title: "Site Officiel", url: "https://darelmedina.tn/?lang=fr&fbclid=xyz" },
          ],
          socialLinks: [
            { type: "INSTAGRAM", url: "https://www.instagram.com/darelmedina_tn/" },
          ],
        },
      },
    };

    const html = `<!doctype html><html><body>
      <script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextData)}</script>
    </body></html>`;

    const res = await extractLinkInBio("https://linktr.ee/darelmedina", {
      resolveDns: PUBLIC_DNS,
      fetch: async () => htmlResp(html),
    });

    expect(res.title).toBe("Dar El Medina");
    expect(res.phones).toContain("+21671560912");
    expect(res.phones).toContain("+21698445566");
    expect(res.links.find((l) => l.kind === "pdf")?.url).toBe("https://cdn-menus.tn/dar-el-medina.pdf");
    expect(res.links.find((l) => l.kind === "maps")?.url).toBe("https://maps.app.goo.gl/DarMedinaPin");
    expect(res.links.find((l) => l.kind === "whatsapp")?.url).toBe("https://wa.me/21698445566");
    expect(res.links.find((l) => l.kind === "website")?.url).toBe("https://darelmedina.tn/?lang=fr");
    expect(res.links.find((l) => l.kind === "instagram")?.url).toBe("https://www.instagram.com/darelmedina_tn/");
  });

  it("handles me-qr.com 302 redirect preserving functional query params while stripping utm_* and also iframe PDF embeds", async () => {
    const resRedirect = await extractLinkInBio("https://me-qr.com/l/hammamet-qr", {
      resolveDns: PUBLIC_DNS,
      fetch: async () =>
        htmlResp("", 302, {
          location: "https://hotel-hammamet.tn/menu?lang=fr&cat=plats&utm_source=maps&fbclid=abc",
        }),
    });

    expect(resRedirect.links.length).toBe(1);
    expect(resRedirect.links[0].kind).toBe("menu");
    expect(resRedirect.links[0].url).toBe("https://hotel-hammamet.tn/menu?lang=fr&cat=plats");

    const resIframe = await extractLinkInBio("https://me-qr.com/entry/pdf-view", {
      resolveDns: PUBLIC_DNS,
      fetch: async () =>
        htmlResp(`<html><body><h1>Menu Le Golfe</h1><iframe src="https://files.legolfe.tn/carte-ete.pdf"></iframe></body></html>`),
    });
    expect(resIframe.links.find((l) => l.kind === "pdf")?.url).toBe(
      "https://files.legolfe.tn/carte-ete.pdf",
    );
  });

  it("rewrites Google Drive /file/d/<id>/view to direct download URL and parses Canva inline menus + WhatsApp API links", async () => {
    expect(
      convertGoogleDriveToDownloadUrl(
        "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view?usp=sharing",
      ),
    ).toBe("https://drive.google.com/uc?export=download&id=1AbCdEfGhIjKlMnOpQrStUvWxYz");

    expect(
      extractWhatsAppPhone("https://api.whatsapp.com/send?phone=21652112233&text=Bonjour"),
    ).toBe("+21652112233");
    expect(isLinkInBioUrl("https://myresto.my.canva.site/menu")).toBe(true);

    const canvaHtml = `<!doctype html><html><head><title>La Goulette Fish</title></head><body>
      <h1>La Goulette Fish</h1>
      <p>Avenue Franklin Roosevelt, La Goulette, Tunis</p>
      <p>Brik au thon 8.5 DT</p>
      <p>Dorade grillée — Selon arrivage</p>
      <a href="https://api.whatsapp.com/send?phone=21652112233">WhatsApp</a>
      <a href="tel:+21671735000">Appeler</a>
    </body></html>`;

    const canvaRes = await extractLinkInBio("https://lagoulette.my.canva.site/", {
      resolveDns: PUBLIC_DNS,
      fetch: async () => htmlResp(canvaHtml),
    });

    expect(canvaRes.phones).toContain("+21652112233");
    expect(canvaRes.phones).toContain("+21671735000");
    expect(canvaRes.addressHints.some((a) => /goulette/i.test(a))).toBe(true);
    expect(canvaRes.menuItems?.length).toBeGreaterThanOrEqual(2);
    expect(canvaRes.menuItems?.find((i) => /brik/i.test(i.name))?.priceMillimes).toBe(8500);
    expect(canvaRes.menuItems?.find((i) => /dorade/i.test(i.name))?.priceMillimes).toBeNull();
  });

  it("detects mutual Link-in-Bio cycles (linktr.ee <-> taplink.ws) cleanly and enforces SSRF checks on redirects", async () => {
    const fetched: string[] = [];
    const cycleTransport: TransportOptions = {
      resolveDns: PUBLIC_DNS,
      fetch: async (input) => {
        const url = String(input);
        fetched.push(url);
        if (url.includes("linktr.ee/cycle-a")) {
          return htmlResp(`<a href="https://taplink.ws/cycle-b">Hub B</a>`);
        }
        if (url.includes("taplink.ws/cycle-b")) {
          return htmlResp(`<a href="https://linktr.ee/cycle-a">Hub A</a>`);
        }
        return htmlResp("", 404);
      },
    };

    const cycleRes = await extractLinkInBio("https://linktr.ee/cycle-a", cycleTransport);
    expect(fetched.length).toBe(2);
    expect(cycleRes.diagnostics.some((d) => d.code === "cycle_detected")).toBe(true);

    // Redirect-to-SSRF must be blocked before fetching IMDS
    const ssrfUrls: string[] = [];
    const ssrfRes = await extractLinkInBio("https://me-qr.com/l/evil-ssrf", {
      resolveDns: PUBLIC_DNS,
      fetch: async (input) => {
        ssrfUrls.push(String(input));
        return htmlResp("", 302, {
          location: "http://169.254.169.254/latest/meta-data/",
        });
      },
    });
    expect(ssrfUrls.length).toBe(1);
    expect(ssrfUrls.some((u) => u.includes("169.254.169.254"))).toBe(false);
    expect(ssrfRes.links).toEqual([]);
    expect(ssrfRes.diagnostics.some((d) => d.code === "ssrf_blocked")).toBe(true);
  });

  it("survives malformed %-encoded tel: links without throwing URIError and preserves valid menu/PDF links", async () => {
    expect(extractWhatsAppPhone("tel:+216%ZZ123456")).toBeNull();
    expect(extractWhatsAppPhone("tel:+21671222333%")).toBeNull();
    expect(extractWhatsAppPhone("tel:+216%2071%20222%20333")).toBe("+21671222333");

    const html = `<html><body>
      <a href="tel:+216%ZZ123456">Bad Tel</a>
      <a href="https://cafe-tunis.tn/menu">Notre Menu</a>
      <a href="https://drive.google.com/file/d/1DriveId123456789/view?usp=sharing">Menu PDF</a>
    </body></html>`;

    const res = await extractLinkInBio("https://linktr.ee/malformed-tel-hub", {
      resolveDns: PUBLIC_DNS,
      fetch: async () => htmlResp(html),
    });

    expect(res.diagnostics.some((d) => d.code === "unexpected_error")).toBe(false);
    expect(res.links.some((l) => l.url === "https://cafe-tunis.tn/menu" && l.kind === "menu")).toBe(true);
    expect(
      res.links.some(
        (l) =>
          l.url === "https://drive.google.com/uc?export=download&id=1DriveId123456789" &&
          l.kind === "pdf",
      ),
    ).toBe(true);
  });

  it("preserves Google Drive PDF download rewrite on 302 redirect from me-qr.com and never emits blank diagnostic messages", async () => {
    const driveRedirectRes = await extractLinkInBio("https://me-qr.com/l/menu-drive", {
      resolveDns: PUBLIC_DNS,
      fetch: async () =>
        htmlResp("", 302, {
          location: "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view?usp=sharing",
        }),
    });

    expect(driveRedirectRes.links).toEqual([
      {
        url: "https://drive.google.com/uc?export=download&id=1AbCdEfGhIjKlMnOpQrStUvWxYz",
        label: "Google Drive PDF",
        kind: "pdf",
      },
    ]);

    // Whitespace-only fetch error must produce a non-empty diagnostic message
    const wsErrRes = await extractLinkInBio("https://linktr.ee/ws-error", {
      resolveDns: PUBLIC_DNS,
      fetch: async () => {
        throw new Error("   ");
      },
    });
    expect(wsErrRes.diagnostics.length).toBeGreaterThanOrEqual(1);
    for (const d of wsErrRes.diagnostics) {
      expect(d.message.trim().length).toBeGreaterThan(0);
    }
  });

  it("redacts visionApiKey and socialProxyUrl credentials/query tokens in direct extractLinkInBio diagnostics even on long errors", async () => {
    const res = await extractLinkInBio("https://linktr.ee/secret-err-hub", {
      resolveDns: PUBLIC_DNS,
      visionApiKey: "LibVisionSecret123",
      socialProxyUrl:
        "https://proxyu:LibProxy%40Pass456@proxy.internal.tn/go?api_key=LibProxyKey789",
      fetch: async () => {
        throw new Error(
          `${"Z".repeat(275)} LibVisionSecret123 LibProxy@Pass456 LibProxyKey789`,
        );
      },
    });

    expect(res.diagnostics.length).toBeGreaterThanOrEqual(1);
    const serialized = JSON.stringify(res.diagnostics);
    expect(serialized).not.toContain("LibVisionSecret123");
    expect(serialized).not.toContain("LibVision");
    expect(serialized).not.toContain("LibProxy@Pass456");
    expect(serialized).not.toContain("LibProxy%40Pass456");
    expect(serialized).not.toContain("LibProxyKey789");
    expect(serialized).toContain("[REDACTED]");
  });
});

