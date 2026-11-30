import { describe, it, expect, vi } from "vitest";
import { inspectSource } from "@/lib/vitrine-source";
import {
  assertSafePublicUrl,
  resolveSourceUrl,
  resolveSourceUrlWithDiagnostics,
} from "@/lib/vitrine-source-resolve";

const PUBLIC_DNS = async () => ["93.184.216.34"];

describe("M2 Redirect, Consent & SSRF Resolver (lib/vitrine-source-resolve.ts)", () => {
  it("resolves multi-hop short link with Google-only SOCS cookie and browser UA", async () => {
    const requests: Array<{ url: string; cookie: string | null; ua: string | null }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = new Headers(init?.headers);
      requests.push({
        url,
        cookie: headers.get("cookie"),
        ua: headers.get("user-agent"),
      });

      if (url === "https://maps.app.goo.gl/HopOne123") {
        return new Response(null, {
          status: 302,
          headers: {
            location:
              "https://consent.google.com/m?continue=https%3A%2F%2Fwww.google.com%2Fmaps%2Fplace%2FCafe%2BSafsaf%2F%4036.878%2C10.325%2C17z",
          },
        });
      }
      return new Response("Not found", { status: 404 });
    };

    const preview = inspectSource("https://maps.app.goo.gl/HopOne123");
    const resolved = await resolveSourceUrl(preview, {
      fetch: mockFetch,
      resolveDns: PUBLIC_DNS,
    });

    expect(resolved.platform).toBe("Google Maps");
    expect(resolved.short).toBe(false);
    expect(resolved.name).toBe("Cafe Safsaf");
    expect(requests.length).toBe(1);
    expect(requests[0].cookie).toContain("SOCS=");
    expect(requests[0].ua).toContain("Mozilla/5.0");
  });

  it("does NOT send Google SOCS cookie to non-Google hosts like TikTok or Instagram", async () => {
    let tiktokCookie: string | null = "unset";
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const headers = new Headers(init?.headers);
      if (url.includes("vm.tiktok.com")) {
        tiktokCookie = headers.get("cookie");
        return new Response(null, {
          status: 302,
          headers: {
            location: "https://www.tiktok.com/@cafe_sousse/video/7350000000000000001",
          },
        });
      }
      return new Response(null, { status: 404 });
    };

    const preview = inspectSource("https://vm.tiktok.com/ZM6Test123/");
    const resolved = await resolveSourceUrl(preview, {
      fetch: mockFetch,
      resolveDns: PUBLIC_DNS,
    });

    expect(tiktokCookie).toBeNull();
    expect(resolved.platform).toBe("TikTok");
    expect(resolved.short).toBe(false);
    expect(resolved.handle).toBe("cafe_sousse");
    expect(resolved.videoId).toBe("7350000000000000001");
  });

  it("unwraps Firebase Dynamic Link and google.com/url wrappers synchronously with 0 fetches", async () => {
    const mockFetch = vi.fn<typeof fetch>();
    const firebase = inspectSource(
      "https://maps.app.goo.gl/?link=https%3A%2F%2Fwww.google.com%2Fmaps%2Fplace%2FEl%2BAli%2F%4036.798%2C10.171%2C17z",
    );
    const resolved = await resolveSourceUrl(firebase, {
      fetch: mockFetch,
      resolveDns: PUBLIC_DNS,
    });

    expect(mockFetch).not.toHaveBeenCalled();
    expect(resolved.short).toBe(false);
    expect(resolved.name).toBe("El Ali");
  });

  it("supports HTML meta-refresh, JS window.location, and canonical fallbacks", async () => {
    // 1. Meta refresh
    const metaRes = await resolveSourceUrl(
      inspectSource("https://share.google/MetaTest1"),
      {
        resolveDns: PUBLIC_DNS,
        fetch: async () =>
          new Response(
            `<html><head><meta http-equiv="refresh" content="0; url=https://www.google.com/maps/place/Meta+Cafe/@36.8,10.2,17z"></head></html>`,
            { status: 200, headers: { "content-type": "text/html" } },
          ),
      },
    );
    expect(metaRes.short).toBe(false);
    expect(metaRes.name).toBe("Meta Cafe");

    // 2. JS location.replace
    const jsRes = await resolveSourceUrl(
      inspectSource("https://share.google/JsTest2"),
      {
        resolveDns: PUBLIC_DNS,
        fetch: async () =>
          new Response(
            `<script>window.location.replace("https:\\/\\/www.google.com\\/maps\\/place\\/Js+Bistro\\/@36.8,10.2,17z");</script>`,
            { status: 200, headers: { "content-type": "text/html" } },
          ),
      },
    );
    expect(jsRes.short).toBe(false);
    expect(jsRes.name).toBe("Js Bistro");

    // 3. Canonical link
    const canonRes = await resolveSourceUrl(
      inspectSource("https://www.instagram.com/share/reel/ShareTok123"),
      {
        resolveDns: PUBLIC_DNS,
        fetch: async () =>
          new Response(
            `<link rel="canonical" href="https://www.instagram.com/reel/CxYz9988776/">`,
            { status: 200, headers: { "content-type": "text/html" } },
          ),
      },
    );
    expect(canonRes.platform).toBe("Instagram");
    expect(canonRes.short).toBe(false);
    expect(canonRes.shortcode).toBe("CxYz9988776");
  });

  it("stops immediately on redirect loops and caps chains at 8 hops", async () => {
    let loopCalls = 0;
    const loopRes = await resolveSourceUrlWithDiagnostics(
      inspectSource("https://maps.app.goo.gl/LoopA"),
      {
        resolveDns: PUBLIC_DNS,
        fetch: async (input) => {
          loopCalls++;
          const url = String(input);
          return new Response(null, {
            status: 302,
            headers: {
              location: url.includes("LoopA")
                ? "https://maps.app.goo.gl/LoopB"
                : "https://maps.app.goo.gl/LoopA",
            },
          });
        },
      },
    );
    expect(loopCalls).toBe(2);
    expect(loopRes.diagnostics.some((d) => d.code === "redirect_loop")).toBe(true);

    let chainCalls = 0;
    const longRes = await resolveSourceUrlWithDiagnostics(
      inspectSource("https://maps.app.goo.gl/Chain0"),
      {
        resolveDns: PUBLIC_DNS,
        fetch: async () => {
          chainCalls++;
          return new Response(null, {
            status: 302,
            headers: { location: `https://maps.app.goo.gl/Chain${chainCalls}` },
          });
        },
      },
    );
    expect(chainCalls).toBeLessThanOrEqual(8);
    expect(longRes.diagnostics.some((d) => d.code === "max_redirects_exceeded")).toBe(true);
  });

  it("enforces zero-fetch SSRF protection on literal IPs, IPv4-mapped IPv6, mixed DNS, and dangerous schemes", async () => {
    // Direct assertSafePublicUrl checks
    expect((await assertSafePublicUrl(new URL("https://127.0.0.1/maps"))).ok).toBe(false);
    expect((await assertSafePublicUrl(new URL("https://169.254.169.254/latest"))).ok).toBe(false);
    expect((await assertSafePublicUrl(new URL("https://[::1]/maps"))).ok).toBe(false);
    expect((await assertSafePublicUrl(new URL("https://[::ffff:127.0.0.1]/maps"))).ok).toBe(false);
    expect((await assertSafePublicUrl(new URL("https://localhost/maps"))).ok).toBe(false);
    expect((await assertSafePublicUrl(new URL("https://metadata.google.internal/"))).ok).toBe(false);

    // Mixed DNS [public, private] must block with 0 fetches
    const mixedFetch = vi.fn<typeof fetch>();
    const mixedRes = await resolveSourceUrlWithDiagnostics(
      inspectSource("https://maps.app.goo.gl/MixedDns1"),
      {
        fetch: mixedFetch,
        resolveDns: async () => ["93.184.216.34", "10.0.0.5"],
      },
    );
    expect(mixedFetch).not.toHaveBeenCalled();
    expect(mixedRes.diagnostics.some((d) => d.code === "ssrf_blocked")).toBe(true);

    // Redirect hop 2 to dangerous scheme (javascript:) or private IP -> 0 fetches to blocked hop
    const fetchedUrls: string[] = [];
    const evilRedirectRes = await resolveSourceUrlWithDiagnostics(
      inspectSource("https://maps.app.goo.gl/EvilHop1"),
      {
        resolveDns: async (host) =>
          host === "evil.internal.tn" ? ["169.254.169.254"] : ["93.184.216.34"],
        fetch: async (input) => {
          fetchedUrls.push(String(input));
          return new Response(null, {
            status: 302,
            headers: { location: "https://evil.internal.tn/secret" },
          });
        },
      },
    );
    expect(fetchedUrls).toEqual(["https://maps.app.goo.gl/EvilHop1"]);
    expect(evilRedirectRes.diagnostics.some((d) => d.code === "ssrf_blocked")).toBe(true);

    const jsSchemeRes = await resolveSourceUrlWithDiagnostics(
      inspectSource("https://maps.app.goo.gl/JsScheme1"),
      {
        resolveDns: PUBLIC_DNS,
        fetch: async () =>
          new Response(null, {
            status: 302,
            headers: { location: "javascript:alert(1)" },
          }),
      },
    );
    expect(jsSchemeRes.diagnostics.some((d) => d.code === "ssrf_blocked")).toBe(true);
  });

  it("degrades gracefully when HTTP 302 has missing or malformed Location header", async () => {
    const preview = inspectSource("https://maps.app.goo.gl/NoLoc123");
    const res = await resolveSourceUrlWithDiagnostics(preview, {
      resolveDns: PUBLIC_DNS,
      fetch: async () => new Response(null, { status: 302 }),
    });
    expect(res.preview.url).toBe(preview.url);
    expect(res.diagnostics.some((d) => d.code === "missing_redirect_location")).toBe(true);
  });

  it("blocks trailing-dot FQDN SSRF targets, emits consent_loop accurately, and parses pathological meta/link HTML in linear time", async () => {
    // Trailing-dot FQDN SSRF protection
    for (const badHost of [
      "https://localhost./admin",
      "https://evil.local./secret",
      "https://svc.internal./v1",
      "https://metadata.google.internal./computeMetadata/v1/",
    ]) {
      const check = await assertSafePublicUrl(new URL(badHost), {
        fetch: vi.fn<typeof fetch>(),
      });
      expect(check.ok).toBe(false);
    }

    const fetchedTrailing: string[] = [];
    const trailingRes = await resolveSourceUrlWithDiagnostics(
      inspectSource("https://maps.app.goo.gl/TrailingDot1"),
      {
        fetch: async (input) => {
          fetchedTrailing.push(String(input));
          return new Response(null, {
            status: 302,
            headers: {
              location: "https://metadata.google.internal./computeMetadata/v1/",
            },
          });
        },
      },
    );
    expect(fetchedTrailing).toEqual(["https://maps.app.goo.gl/TrailingDot1"]);
    expect(trailingRes.diagnostics.some((d) => d.code === "ssrf_blocked")).toBe(true);

    // Exact consent_loop classification when consent bounces back to original URL
    const consentLoopRes = await resolveSourceUrlWithDiagnostics(
      inspectSource("https://maps.app.goo.gl/ConsentBounce1"),
      {
        resolveDns: PUBLIC_DNS,
        fetch: async () =>
          new Response(null, {
            status: 302,
            headers: {
              location:
                "https://consent.google.com/m?continue=https%3A%2F%2Fmaps.app.goo.gl%2FConsentBounce1",
            },
          }),
      },
    );
    expect(consentLoopRes.diagnostics.some((d) => d.code === "consent_loop")).toBe(true);

    // Linear-time scaling on pathological unclosed <meta>/<link> HTML (no cubic ReDoS)
    const evilMetaHtml =
      '<meta http-equiv="refresh" '.repeat(1200) +
      '<link rel="canonical" '.repeat(1200);
    const t0 = performance.now();
    await resolveSourceUrlWithDiagnostics(
      inspectSource("https://maps.app.goo.gl/MetaReDoS1"),
      {
        resolveDns: PUBLIC_DNS,
        fetch: async () =>
          new Response(evilMetaHtml, {
            status: 200,
            headers: { "content-type": "text/html" },
          }),
      },
    );
    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(200);
  });
});
