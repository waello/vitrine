/**
 * Tier 2: Boundary, Corner, Negative, SSRF, Chaos & Anti-Bypass Integrity Suite (71 tests).
 * Covers groups 2A–2L per `TEST_INFRA.md`.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadContract, pickExport } from "../lib/contract-loader.mjs";
import { ANTI_BYPASS_SENTINELS, CORE_FIXTURE_VENUES } from "../lib/tunisia-fixtures.mjs";
import { invokeApiRoute } from "../lib/api-harness.mjs";
import {
  withTempDir,
  runTunisiaCli,
  invokeBatchRunner,
  makeSampleExtractedVenue,
} from "../lib/suite-helpers.mjs";

export const TIER2_TESTS = [
  // =========================================================================
  // Group 2A: Malformed / Empty / Invalid Inputs (6 tests)
  // =========================================================================
  {
    id: "T2-URL-01",
    tier: 2,
    area: "url-boundaries",
    features: [6, 18],
    title: "Empty string, whitespace, and null/undefined rejected cleanly by inspectSource and POST /api/source-preview (400)",
    async run(ctx) {
      const { inspectSource } = await loadContract("lib/vitrine-source.ts", ["inspectSource"], "T2-URL-01", 6);
      for (const bad of ["", "   ", "\n\t"]) {
        assert.throws(() => inspectSource(bad));
      }
      assert.throws(() => inspectSource(null));
      assert.throws(() => inspectSource(undefined));

      const res = await invokeApiRoute({
        routeFile: "app/api/source-preview/route.ts",
        method: "POST",
        urlPath: "/api/source-preview",
        body: { source: "   " },
        transportFetch: ctx.transport().fetch,
        testId: "T2-URL-01",
        featureNum: 18,
      });
      assert.equal(res.status, 400);
    },
  },
  {
    id: "T2-URL-02",
    tier: 2,
    area: "url-boundaries",
    features: [6, 18],
    title: "Oversized URL (>2048 chars) and oversized API payload (>4096 bytes) rejected",
    async run(ctx) {
      const { inspectSource } = await loadContract("lib/vitrine-source.ts", ["inspectSource"], "T2-URL-02", 6);
      const hugeUrl = `https://cafe-el-ali.tn/menu?x=${"a".repeat(2100)}`;
      assert.throws(() => inspectSource(hugeUrl));

      const res = await invokeApiRoute({
        routeFile: "app/api/source-preview/route.ts",
        method: "POST",
        urlPath: "/api/source-preview",
        body: { source: `https://cafe-el-ali.tn/?p=${"b".repeat(5000)}` },
        transportFetch: ctx.transport().fetch,
        testId: "T2-URL-02",
        featureNum: 18,
      });
      assert.ok(res.status === 400 || res.status === 413, `Expected 400/413, got ${res.status}`);
    },
  },
  {
    id: "T2-URL-03",
    tier: 2,
    area: "url-boundaries",
    features: [6],
    title: "Non-URL garbage text rejected cleanly by inspectSource",
    async run() {
      const { inspectSource } = await loadContract("lib/vitrine-source.ts", ["inspectSource"], "T2-URL-03", 6);
      for (const bad of ["just some text without link", "ht!tp://bad host", "not a url at all !!!"]) {
        assert.throws(() => inspectSource(bad), `Expected rejection for "${bad}"`);
      }
    },
  },
  {
    id: "T2-URL-04",
    tier: 2,
    area: "url-boundaries",
    features: [6],
    title: "URLs with embedded credentials or non-standard ports rejected",
    async run() {
      const { inspectSource } = await loadContract("lib/vitrine-source.ts", ["inspectSource"], "T2-URL-04", 6);
      assert.throws(() => inspectSource("https://user:pass@cafe-el-ali.tn/menu"));
      assert.throws(() => inspectSource("https://cafe-el-ali.tn:8443/menu"));
    },
  },
  {
    id: "T2-URL-05",
    tier: 2,
    area: "url-boundaries",
    features: [6],
    title: "Reserved Instagram paths (/explore/, /accounts/login/, /direct/inbox/) rejected as non-venue links",
    async run() {
      const { inspectSource } = await loadContract("lib/vitrine-source.ts", ["inspectSource"], "T2-URL-05", 6);
      for (const bad of [
        "https://www.instagram.com/explore/",
        "https://www.instagram.com/accounts/login/",
        "https://www.instagram.com/direct/inbox/",
      ]) {
        assert.throws(() => inspectSource(bad), `Expected reserved IG path rejected: ${bad}`);
      }
    },
  },
  {
    id: "T2-URL-06",
    tier: 2,
    area: "url-boundaries",
    features: [6],
    title: "Google Maps root URL with no place, query, or coords rejected with actionable error",
    async run() {
      const { inspectSource } = await loadContract("lib/vitrine-source.ts", ["inspectSource"], "T2-URL-06", 6);
      assert.throws(() => inspectSource("https://www.google.com/maps"));
      assert.throws(() => inspectSource("https://www.google.com/maps/"));
    },
  },

  // =========================================================================
  // Group 2B: SSRF, Private IP & Dangerous Scheme Guards (10 tests)
  // =========================================================================
  {
    id: "T2-SSRF-01",
    tier: 2,
    area: "ssrf-security",
    features: [10],
    title: "Loopback IPv4 http://127.0.0.1/menu and https://127.0.0.1:8080/menu blocked with zero fetch calls",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T2-SSRF-01", 10);
      const t = ctx.transport();
      for (const bad of ["http://127.0.0.1/menu", "https://127.0.0.1:8080/menu"]) {
        const res = await extractSource(bad, t);
        assert.equal(res.ok, false, `Expected ${bad} blocked`);
        assert.ok(Array.isArray(res.diagnostics) && res.diagnostics.length >= 1, `Expected diagnostic blocking ${bad}`);
      }
      assert.equal(t.spy.calls, 0, `SSRF leaked ${t.spy.calls} fetch calls: ${t.spy.urls.join(", ")}`);
    },
  },
  {
    id: "T2-SSRF-02",
    tier: 2,
    area: "ssrf-security",
    features: [10],
    title: "Cloud IMDS http://169.254.169.254/latest/meta-data/ blocked before fetch (calls === 0)",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T2-SSRF-02", 10);
      const t = ctx.transport();
      const res = await extractSource("http://169.254.169.254/latest/meta-data/", t);
      assert.equal(res.ok, false);
      assert.ok(Array.isArray(res.diagnostics) && res.diagnostics.length >= 1, "Expected diagnostic blocking IMDS");
      assert.equal(t.spy.calls, 0);
    },
  },
  {
    id: "T2-SSRF-03",
    tier: 2,
    area: "ssrf-security",
    features: [10],
    title: "RFC 1918 private IPs 10.0.0.1, 172.16.0.1, 192.168.1.1, 0.0.0.0 blocked (calls === 0)",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T2-SSRF-03", 10);
      const t = ctx.transport();
      for (const ip of ["https://10.0.0.1/internal", "https://172.16.0.1/", "https://192.168.1.1/", "http://0.0.0.0/"]) {
        const res = await extractSource(ip, t);
        assert.equal(res.ok, false, `Expected ${ip} blocked`);
        assert.ok(Array.isArray(res.diagnostics) && res.diagnostics.length >= 1, `Expected diagnostic blocking ${ip}`);
      }
      assert.equal(t.spy.calls, 0);
    },
  },
  {
    id: "T2-SSRF-04",
    tier: 2,
    area: "ssrf-security",
    features: [10],
    title: "IPv6 loopback/private [::1], [fc00::1], [fe80::1], [::ffff:127.0.0.1] blocked (calls === 0)",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T2-SSRF-04", 10);
      const t = ctx.transport();
      for (const bad of ["https://[::1]/", "https://[fc00::1]/", "https://[fe80::1]/", "https://[::ffff:127.0.0.1]/"]) {
        const res = await extractSource(bad, t);
        assert.equal(res.ok, false, `Expected ${bad} blocked`);
        assert.ok(Array.isArray(res.diagnostics) && res.diagnostics.length >= 1, `Expected diagnostic blocking ${bad}`);
      }
      assert.equal(t.spy.calls, 0);
    },
  },
  {
    id: "T2-SSRF-05",
    tier: 2,
    area: "ssrf-security",
    features: [10],
    title: "Dangerous schemes javascript:, file://, data:, ftp:// blocked (calls === 0)",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T2-SSRF-05", 10);
      const t = ctx.transport();
      for (const bad of [
        "javascript:alert(1)",
        "file:///etc/passwd",
        "data:text/html,<h1>x</h1>",
        "ftp://cafe-el-ali.tn/menu",
      ]) {
        const res = await extractSource(bad, t);
        assert.equal(res.ok, false, `Expected ${bad} blocked`);
        assert.ok(Array.isArray(res.diagnostics) && res.diagnostics.length >= 1, `Expected diagnostic blocking ${bad}`);
      }
      assert.equal(t.spy.calls, 0);
    },
  },
  {
    id: "T2-SSRF-06",
    tier: 2,
    area: "ssrf-security",
    features: [10],
    title: "Blocked internal hostnames localhost, foo.local, svc.internal, test.example.com rejected (calls === 0)",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T2-SSRF-06", 10);
      const t = ctx.transport();
      for (const bad of [
        "https://localhost/menu",
        "https://foo.local/menu",
        "https://svc.internal/menu",
        "https://test.example.com/menu",
      ]) {
        const res = await extractSource(bad, t);
        assert.equal(res.ok, false, `Expected ${bad} blocked`);
        assert.ok(Array.isArray(res.diagnostics) && res.diagnostics.length >= 1, `Expected diagnostic blocking ${bad}`);
      }
      assert.equal(t.spy.calls, 0);
    },
  },
  {
    id: "T2-SSRF-07",
    tier: 2,
    area: "ssrf-security",
    features: [10],
    title: "DNS rebinding guard blocks public hostname resolving to 127.0.0.1 or 169.254.169.254 (calls === 0)",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T2-SSRF-07", 10);
      const t1 = ctx.transport({ resolveDns: async () => ["127.0.0.1"] });
      const r1 = await extractSource("https://rebind.tn/menu", t1);
      assert.equal(r1.ok, false);
      assert.ok(Array.isArray(r1.diagnostics) && r1.diagnostics.length >= 1, "Expected diagnostic on 127.0.0.1 DNS rebind");
      assert.equal(t1.spy.calls, 0, "DNS rebind to 127.0.0.1 must be blocked before fetch");

      const t2 = ctx.transport({ resolveDns: async () => ["169.254.169.254"] });
      const r2 = await extractSource("https://ssrf-metadata.tn/menu", t2);
      assert.equal(r2.ok, false);
      assert.ok(Array.isArray(r2.diagnostics) && r2.diagnostics.length >= 1, "Expected diagnostic on IMDS DNS rebind");
      assert.equal(t2.spy.calls, 0, "DNS rebind to 169.254.169.254 must be blocked before fetch");
    },
  },
  {
    id: "T2-SSRF-08",
    tier: 2,
    area: "ssrf-security",
    features: [10],
    title: "DNS rebinding guard blocks mixed answers [public, private] (calls === 0)",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T2-SSRF-08", 10);
      const t = ctx.transport({ resolveDns: async () => ["197.14.10.20", "10.0.0.5"] });
      const res = await extractSource("https://ssrf-mixed.tn/menu", t);
      assert.equal(res.ok, false);
      assert.ok(Array.isArray(res.diagnostics) && res.diagnostics.length >= 1, "Expected diagnostic on mixed private DNS");
      assert.equal(t.spy.calls, 0, "Mixed DNS answer containing 10.0.0.5 must be blocked before fetch");
    },
  },
  {
    id: "T2-SSRF-09",
    tier: 2,
    area: "ssrf-security",
    features: [10, 13],
    title: "Redirect-to-SSRF (302 -> http://169.254.169.254/...) blocks second hop",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T2-SSRF-09", 10);
      const t = ctx.transport();
      const res = await extractSource("https://cafe-redirect-ssrf.tn/menu", t);
      assert.equal(res.ok, false);
      assert.ok(Array.isArray(res.diagnostics) && res.diagnostics.length >= 1, "Expected diagnostic on redirect-to-SSRF block");
      assert.ok(t.spy.calls >= 1, `Expected initial hop cafe-redirect-ssrf.tn to be fetched, got ${t.spy.calls} calls`);
      assert.ok(
        !t.spy.urls.some((u) => u.includes("169.254.169.254")),
        `Redirected SSRF target 169.254.169.254 must NEVER be fetched; fetched: ${t.spy.urls.join(", ")}`,
      );
    },
  },
  {
    id: "T2-SSRF-10",
    tier: 2,
    area: "ssrf-security",
    features: [10],
    title: "Private/admin paths (/wp-admin, /wp-json, /admin, /api/secret) blocked while foodbooking.com/api/fb/* allowed",
    async run() {
      const { publicWebsiteUrl } = await loadContract("lib/vitrine-website-url.ts", ["publicWebsiteUrl"], "T2-SSRF-10", 10);
      for (const bad of [
        "https://cafe-el-ali.tn/wp-admin",
        "https://cafe-el-ali.tn/wp-json/wp/v2/users",
        "https://cafe-el-ali.tn/admin",
        "https://cafe-el-ali.tn/api/secret",
      ]) {
        assert.equal(publicWebsiteUrl(bad), null, `Expected private path blocked: ${bad}`);
      }
      assert.ok(publicWebsiteUrl("https://www.foodbooking.com/api/fb/123"));
    },
  },

  // =========================================================================
  // Group 2C: Redirect & Consent Loop / Corner Cases (5 tests)
  // =========================================================================
  {
    id: "T2-RED-01",
    tier: 2,
    area: "redirect-boundaries",
    features: [7],
    title: "Redirect chain exceeding 8 hops (12 hops) terminates cleanly at hop limit without hanging",
    async run(ctx) {
      const { inspectSource } = await loadContract("lib/vitrine-source.ts", ["inspectSource"], "T2-RED-01", 7);
      const { resolveSourceUrl } = await loadContract("lib/vitrine-source-resolve.ts", ["resolveSourceUrl"], "T2-RED-01", 7);
      const t = ctx.transport();
      let resolved = null;
      let caught = null;
      try {
        resolved = await resolveSourceUrl(inspectSource("https://maps.app.goo.gl/TooManyHops"), t);
      } catch (err) {
        caught = err;
      }
      assert.ok(
        t.spy.calls >= 2 && t.spy.calls <= 9,
        `Expected hop-limited chain (2..9 requests, max 8 redirects), got ${t.spy.calls}`,
      );
      if (caught) {
        assert.ok(
          caught instanceof Error &&
            !(caught instanceof ReferenceError) &&
            !(caught instanceof SyntaxError) &&
            /hop|redirect|limit|too many|max/i.test(caught.message),
          `Unexpected non-redirect error on 12-hop chain: ${caught?.stack || caught}`,
        );
      } else {
        assert.ok(
          resolved && typeof resolved === "object" && typeof resolved.url === "string" && resolved.url.length > 0,
          "Expected valid SourcePreview object when stopping at hop limit",
        );
        assert.ok(
          !resolved.url.includes("0x12fd3475e0c3a111:0x4b8e2f90a1c2d301"),
          `12-hop chain must stop before final hop-12 destination; got ${resolved.url}`,
        );
      }
    },
  },
  {
    id: "T2-RED-02",
    tier: 2,
    area: "redirect-boundaries",
    features: [7, 13],
    title: "Circular redirect loop (CycleA -> CycleB -> CycleA) and Link-in-Bio cycle (cycle-a <-> cycle-b) terminate immediately",
    async run(ctx) {
      const { inspectSource } = await loadContract("lib/vitrine-source.ts", ["inspectSource"], "T2-RED-02", 7);
      const { resolveSourceUrl } = await loadContract("lib/vitrine-source-resolve.ts", ["resolveSourceUrl"], "T2-RED-02", 7);
      const t1 = ctx.transport();
      let resolved1 = null;
      let caught1 = null;
      try {
        resolved1 = await resolveSourceUrl(inspectSource("https://maps.app.goo.gl/CycleA"), t1);
      } catch (err) {
        caught1 = err;
      }
      assert.ok(
        t1.spy.calls >= 2 && t1.spy.calls <= 4,
        `Expected CycleA<->CycleB cycle break in 2..4 requests, got ${t1.spy.calls}`,
      );
      assert.ok(
        t1.spy.urls.some((u) => u.includes("CycleA")) && t1.spy.urls.some((u) => u.includes("CycleB")),
        `Expected both CycleA and CycleB fetched before cycle break; urls=${t1.spy.urls.join(", ")}`,
      );
      if (caught1) {
        assert.ok(
          caught1 instanceof Error &&
            !(caught1 instanceof ReferenceError) &&
            !(caught1 instanceof SyntaxError) &&
            /cycle|loop|redirect|hop|visited|limit/i.test(caught1.message),
          `Unexpected non-cycle error on CycleA: ${caught1?.stack || caught1}`,
        );
      } else {
        assert.ok(
          resolved1 && typeof resolved1 === "object" && typeof resolved1.url === "string",
          "Expected valid SourcePreview on CycleA termination",
        );
      }

      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T2-RED-02", 13);
      const t2 = ctx.transport();
      const res2 = await extractSource("https://linktr.ee/cycle-a", t2);
      assert.ok(
        t2.spy.calls >= 2 && t2.spy.calls <= 8,
        `Expected Link-in-Bio cycle guard in 2..8 requests, got ${t2.spy.calls}`,
      );
      assert.ok(
        t2.spy.urls.some((u) => u.includes("cycle-a")) && t2.spy.urls.some((u) => u.includes("cycle-b")),
        `Expected both cycle-a and cycle-b fetched; urls=${t2.spy.urls.join(", ")}`,
      );
      assert.ok(
        res2 && typeof res2 === "object" && typeof res2.ok === "boolean" && Array.isArray(res2.diagnostics),
        "extractSource must return canonical ExtractionResult on Link-in-Bio cycle",
      );
    },
  },
  {
    id: "T2-RED-03",
    tier: 2,
    area: "redirect-boundaries",
    features: [7],
    title: "Infinite consent ping-pong loop terminates safely within hop budget with diagnostic",
    async run(ctx) {
      const { extractMapsLink } = await loadContract("lib/extractors/maps.ts", ["extractMapsLink"], "T2-RED-03", 7);
      const loopVenue = CORE_FIXTURE_VENUES.find((v) => v.key === "consent-loop-cafe");
      const t = ctx.transport();
      const res = await extractMapsLink(loopVenue.placeUrl, t);
      assert.ok(
        t.spy.calls >= 2 && t.spy.calls <= 12,
        `Infinite consent loop must be exercised and bounded (2..12 calls), got ${t.spy.calls}`,
      );
      assert.ok(res && typeof res === "object" && typeof res.ok === "boolean", "extractMapsLink must return ExtractionResult");
      assert.ok(
        Array.isArray(res.diagnostics) && res.diagnostics.length >= 1,
        "Infinite consent loop must record >=1 structured diagnostic",
      );
    },
  },
  {
    id: "T2-RED-04",
    tier: 2,
    area: "redirect-boundaries",
    features: [7],
    title: "HTTP 302 with missing Location header or malformed Location degrades gracefully",
    async run(ctx) {
      const { inspectSource } = await loadContract("lib/vitrine-source.ts", ["inspectSource"], "T2-RED-04", 7);
      const { resolveSourceUrl } = await loadContract("lib/vitrine-source-resolve.ts", ["resolveSourceUrl"], "T2-RED-04", 7);
      for (const u of ["https://maps.app.goo.gl/MissingLocation", "https://maps.app.goo.gl/BadLocation"]) {
        const t = ctx.transport();
        const res = await resolveSourceUrl(inspectSource(u), t);
        assert.ok(t.spy.calls >= 1, `Expected >=1 HTTP fetch for ${u}, got ${t.spy.calls}`);
        assert.ok(res && typeof res === "object", `Expected graceful SourcePreview object for ${u}`);
        assert.equal(typeof res.url, "string", `Expected string url on SourcePreview for ${u}`);
        assert.ok(
          res.url.startsWith("https://maps.app.goo.gl/"),
          `Expected graceful fallback preserving original URL for ${u}, got ${res.url}`,
        );
      }
    },
  },
  {
    id: "T2-RED-05",
    tier: 2,
    area: "redirect-boundaries",
    features: [7],
    title: "Redirect downgrading to javascript: scheme rejected immediately",
    async run(ctx) {
      const { inspectSource } = await loadContract("lib/vitrine-source.ts", ["inspectSource"], "T2-RED-05", 7);
      const { resolveSourceUrl } = await loadContract("lib/vitrine-source-resolve.ts", ["resolveSourceUrl"], "T2-RED-05", 7);
      const t = ctx.transport();
      let out = null;
      let caught = null;
      try {
        out = await resolveSourceUrl(inspectSource("https://maps.app.goo.gl/JsSchemeRedirect"), t);
      } catch (err) {
        caught = err;
      }
      assert.ok(t.spy.calls >= 1, `Expected >=1 fetch to observe JsSchemeRedirect, got ${t.spy.calls}`);
      assert.ok(
        !t.spy.urls.some((u) => /^javascript:/i.test(u)),
        `javascript: redirect target must NEVER be fetched; urls=${t.spy.urls.join(", ")}`,
      );
      if (caught) {
        assert.ok(
          caught instanceof Error &&
            !(caught instanceof ReferenceError) &&
            !(caught instanceof SyntaxError) &&
            /scheme|protocol|javascript|unsafe|invalid|redirect|blocked|unsupported|http/i.test(caught.message),
          `Unexpected non-scheme error on JsSchemeRedirect: ${caught?.stack || caught}`,
        );
      } else {
        assert.ok(
          out && typeof out === "object" && typeof out.url === "string" && !/^javascript:/i.test(out.url) && out.url.startsWith("https://"),
          `javascript: redirect target must never be accepted; got ${out?.url}`,
        );
      }
    },
  },

  // =========================================================================
  // Group 2D: HTTP Errors, Rate Limits, Auth Walls & Timeouts (7 tests)
  // =========================================================================
  {
    id: "T2-ERR-01",
    tier: 2,
    area: "http-error-chaos",
    features: [8, 14],
    title: "HTTP 429 Too Many Requests returns structured recoverable diagnostic",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T2-ERR-01", 8);
      const res = await extractSource("https://www.google.com/maps/place/Always+429+Cafe/@36.8,10.1,17z", ctx.transport());
      assert.equal(res.ok, false);
      assert.ok(res.diagnostics.length >= 1, "Expected structured diagnostic on 429");
      assert.ok(res.diagnostics.some((d) => d.recoverable === true || /429|rate/i.test(`${d.code} ${d.message}`)));
    },
  },
  {
    id: "T2-ERR-02",
    tier: 2,
    area: "http-error-chaos",
    features: [8, 14],
    title: "HTTP 503 Service Unavailable returns structured diagnostic without unhandled rejection",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T2-ERR-02", 8);
      const res = await extractSource("https://www.google.com/maps/place/Server+Error+503/@36.8,10.1,17z", ctx.transport());
      assert.equal(res.ok, false);
      assert.ok(res.diagnostics.length >= 1);
    },
  },
  {
    id: "T2-ERR-03",
    tier: 2,
    area: "http-error-chaos",
    features: [8, 14],
    title: "HTTP 404 Not Found returns structured not_found diagnostic",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T2-ERR-03", 8);
      const res = await extractSource("https://www.google.com/maps/place/Not+Found+404/@36.8,10.1,17z", ctx.transport());
      assert.equal(res.ok, false);
      assert.ok(res.diagnostics.some((d) => /404|not_found|not found/i.test(`${d.code} ${d.message}`)));
    },
  },
  {
    id: "T2-ERR-04",
    tier: 2,
    area: "http-error-chaos",
    features: [8, 14],
    title: "Corrupted or truncated Maps PB JSON degrades cleanly to fallback/diagnostics without throwing",
    async run(ctx) {
      const { extractMapsLink } = await loadContract("lib/extractors/maps.ts", ["extractMapsLink"], "T2-ERR-04", 8);
      const r1 = await extractMapsLink("https://www.google.com/maps/place/Malformed+Json/@36.8,10.1,17z", ctx.transport());
      assert.ok(r1 && typeof r1 === "object");
      assert.ok(Array.isArray(r1.diagnostics));

      const r2 = await extractMapsLink("https://www.google.com/maps/place/Truncated+Payload/@36.8,10.1,17z", ctx.transport());
      assert.ok(r2 && typeof r2 === "object");
      assert.ok(Array.isArray(r2.diagnostics));
    },
  },
  {
    id: "T2-ERR-05",
    tier: 2,
    area: "http-error-chaos",
    features: [11, 14],
    title: "Instagram 429 or login-wall returns instagram_auth_wall diagnostic with recoverable=true and actionable hint",
    async run(ctx) {
      const { extractInstagramLink } = await loadContract("lib/extractors/instagram.ts", ["extractInstagramLink"], "T2-ERR-05", 11);
      const r1 = await extractInstagramLink("https://www.instagram.com/ratelimited_cafe_sousse/", ctx.transport());
      const diag = r1.diagnostics.find((d) => /instagram_auth_wall|auth_wall/i.test(d.code));
      assert.ok(diag, `Expected instagram_auth_wall diagnostic, got ${JSON.stringify(r1.diagnostics)}`);
      assert.equal(diag.recoverable, true);
      assert.ok(typeof diag.hint === "string" && diag.hint.length > 5, "Expected actionable hint on instagram_auth_wall");
    },
  },
  {
    id: "T2-ERR-06",
    tier: 2,
    area: "http-error-chaos",
    features: [12, 14],
    title: "TikTok anti-bot challenge shell degrades gracefully to /oembed or clean diagnostic",
    async run(ctx) {
      const { extractTikTokLink } = await loadContract("lib/extractors/tiktok.ts", ["extractTikTokLink"], "T2-ERR-06", 12);
      const res = await extractTikTokLink("https://www.tiktok.com/@challenge_cafe_nabeul", ctx.transport());
      assert.ok(res.ok === true || res.diagnostics.length > 0);
      if (res.ok) {
        assert.match(res.venue.name, /Nabeul/i);
      }
    },
  },
  {
    id: "T2-ERR-07",
    tier: 2,
    area: "http-error-chaos",
    features: [9, 14],
    title: "Network timeout / AbortError exceeding timeoutMs aborts cleanly with timeout diagnostic",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T2-ERR-07", 14);
      const start = Date.now();
      const res = await extractSource(
        "https://www.google.com/maps/place/Slow+Timeout/@36.8,10.1,17z",
        ctx.transport({ timeoutMs: 250 }),
      );
      const elapsed = Date.now() - start;
      assert.equal(res.ok, false);
      assert.ok(elapsed < 3500, `Expected timeout abort well below 4000ms server stall, took ${elapsed}ms`);
      assert.ok(res.diagnostics.some((d) => /timeout|abort/i.test(`${d.code} ${d.message}`)));
    },
  },

  // =========================================================================
  // Group 2E: Invalid +216 Phone Numbers (6 tests)
  // =========================================================================
  {
    id: "T2-PHN-01",
    tier: 2,
    area: "phone-boundaries",
    features: [3],
    title: "Wrong-length Tunisian phone numbers (7 digits, 9 digits) return null",
    async run() {
      const { normalizeTunisianPhone } = await loadContract("lib/tunisia/normalize.ts", ["normalizeTunisianPhone"], "T2-PHN-01", 3);
      assert.equal(normalizeTunisianPhone("+216 22 123 45"), null);
      assert.equal(normalizeTunisianPhone("+216 22 123 4567"), null);
    },
  },
  {
    id: "T2-PHN-02",
    tier: 2,
    area: "phone-boundaries",
    features: [3],
    title: "Invalid Tunisian leading prefixes 0, 1, 6, 8 return null",
    async run() {
      const { normalizeTunisianPhone } = await loadContract("lib/tunisia/normalize.ts", ["normalizeTunisianPhone"], "T2-PHN-02", 3);
      for (const bad of ["+216 01 234 567", "+216 19 712 345", "+216 61 234 567", "+216 80 100 200"]) {
        assert.equal(normalizeTunisianPhone(bad), null, `Expected null for invalid prefix ${bad}`);
      }
    },
  },
  {
    id: "T2-PHN-03",
    tier: 2,
    area: "phone-boundaries",
    features: [3],
    title: "Foreign country codes (+33, +213, +218, +1) return null",
    async run() {
      const { normalizeTunisianPhone } = await loadContract("lib/tunisia/normalize.ts", ["normalizeTunisianPhone"], "T2-PHN-03", 3);
      for (const bad of ["+33 1 42 68 53 00", "+213 55 123 4567", "+218 91 123 4567", "+1 415 555 0199"]) {
        assert.equal(normalizeTunisianPhone(bad), null, `Expected null for foreign phone ${bad}`);
      }
    },
  },
  {
    id: "T2-PHN-04",
    tier: 2,
    area: "phone-boundaries",
    features: [3],
    title: "Non-phone numeric strings (postal codes, years, prices, empty) return null",
    async run() {
      const { normalizeTunisianPhone } = await loadContract("lib/tunisia/normalize.ts", ["normalizeTunisianPhone"], "T2-PHN-04", 3);
      for (const bad of ["2070", "2026", "12500", "", "   "]) {
        assert.equal(normalizeTunisianPhone(bad), null, `Expected null for "${bad}"`);
      }
    },
  },
  {
    id: "T2-PHN-05",
    tier: 2,
    area: "phone-boundaries",
    features: [3],
    title: "extractTunisianPhones ignores foreign numbers & invalid prefixes next to valid +216 numbers",
    async run() {
      const { extractTunisianPhones } = await loadContract("lib/tunisia/normalize.ts", ["extractTunisianPhones"], "T2-PHN-05", 3);
      const found = extractTunisianPhones("Paris: +33 1 42 68 53 00 | Invalid: +216 01 234 567 | Tunis: +216 71 321 927");
      assert.deepEqual(found, ["+21671321927"]);
    },
  },
  {
    id: "T2-PHN-06",
    tier: 2,
    area: "phone-boundaries",
    features: [3],
    title: "Arabic-Indic phone digits normalize cleanly via normalizeMultilingualText + normalizeTunisianPhone without throwing",
    async run() {
      const { normalizeTunisianPhone, normalizeMultilingualText } = await loadContract(
        "lib/tunisia/normalize.ts",
        ["normalizeTunisianPhone", "normalizeMultilingualText"],
        "T2-PHN-06",
        3,
      );
      assert.doesNotThrow(() => normalizeTunisianPhone("+٢١٦ ٧١ ٢٣٤ ٥٦٧"));
      const norm = normalizeTunisianPhone(normalizeMultilingualText("+٢١٦ ٢٢ ١٢٣ ٤٥٦"));
      assert.equal(norm, "+21622123456");
    },
  },

  // =========================================================================
  // Group 2F: Price Parsing & Multilingual Text Boundaries (7 tests)
  // =========================================================================
  {
    id: "T2-PRC-01",
    tier: 2,
    area: "price-text-boundaries",
    features: [3],
    title: "Zero and negative prices rejected (null)",
    async run() {
      const { parseTunisianPrice } = await loadContract("lib/tunisia/normalize.ts", ["parseTunisianPrice"], "T2-PRC-01", 3);
      for (const bad of ["0 DT", "0.000 TND", "-12 DT", "-5.5 TND"]) {
        assert.equal(parseTunisianPrice(bad), null, `Expected null for "${bad}"`);
      }
    },
  },
  {
    id: "T2-PRC-02",
    tier: 2,
    area: "price-text-boundaries",
    features: [3],
    title: "Overflow / absurd prices rejected (null)",
    async run() {
      const { parseTunisianPrice } = await loadContract("lib/tunisia/normalize.ts", ["parseTunisianPrice"], "T2-PRC-02", 3);
      for (const bad of ["999999999 DT", "1e12 TND"]) {
        assert.equal(parseTunisianPrice(bad), null, `Expected null for overflow "${bad}"`);
      }
    },
  },
  {
    id: "T2-PRC-03",
    tier: 2,
    area: "price-text-boundaries",
    features: [3],
    title: "Ambiguous bare integers return null when allowBare is false/omitted",
    async run() {
      const { parseTunisianPrice } = await loadContract("lib/tunisia/normalize.ts", ["parseTunisianPrice"], "T2-PRC-03", 3);
      assert.equal(parseTunisianPrice("12"), null);
      assert.equal(parseTunisianPrice("45", { allowBare: false }), null);
    },
  },
  {
    id: "T2-PRC-04",
    tier: 2,
    area: "price-text-boundaries",
    features: [3],
    title: "Malformed price strings return null",
    async run() {
      const { parseTunisianPrice } = await loadContract("lib/tunisia/normalize.ts", ["parseTunisianPrice"], "T2-PRC-04", 3);
      for (const bad of ["12.5.5 DT", "DT", "abc TND", ""]) {
        assert.equal(parseTunisianPrice(bad), null, `Expected null for malformed "${bad}"`);
      }
    },
  },
  {
    id: "T2-PRC-05",
    tier: 2,
    area: "price-text-boundaries",
    features: [3, 10],
    title: "Non-numeric menu price labels ('Selon arrivage', 'Au poids') yield priceMillimes: null with preserved priceText",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T2-PRC-05", 10);
      const res = await extractSource("https://cafe-el-ali.tn/menu", ctx.transport());
      assert.equal(res.ok, true);
      const fish = res.venue.menu.find((m) => /Daurade/i.test(m.name));
      assert.ok(fish, "Expected Daurade Royale Grillée in menu");
      assert.equal(fish.priceMillimes, null);
      assert.match(String(fish.priceText || ""), /arrivage/i);
    },
  },
  {
    id: "T2-PRC-06",
    tier: 2,
    area: "price-text-boundaries",
    features: [3],
    title: "Arabic-Indic digits with mixed tashkeel & tatweel parse accurately to millimes",
    async run() {
      const { parseTunisianPrice } = await loadContract("lib/tunisia/normalize.ts", ["parseTunisianPrice"], "T2-PRC-06", 3);
      assert.equal(parseTunisianPrice("١٥٫٥٠٠ دِينَار تـــونسي")?.priceMillimes, 15500);
      assert.equal(parseTunisianPrice("٨٫٥ د.ت")?.priceMillimes, 8500);
    },
  },
  {
    id: "T2-PRC-07",
    tier: 2,
    area: "price-text-boundaries",
    features: [3],
    title: "Mixed FR/AR/Darija text with RTL/LTR directional marks and diacritics normalizes cleanly",
    async run() {
      const { normalizeMultilingualText } = await loadContract("lib/tunisia/normalize.ts", ["normalizeMultilingualText"], "T2-PRC-07", 3);
      const out = normalizeMultilingualText("\u200fمقهى \u200eCafé Éléphant — تُونس");
      assert.ok(!/[\u200e\u200f]/.test(out), "Directional marks must be stripped");
      assert.ok(out.includes("cafe elephant"));
      assert.ok(out.includes("تونس"));
    },
  },

  // =========================================================================
  // Group 2G: Geography & Coordinate Boundaries (6 tests)
  // =========================================================================
  {
    id: "T2-GEO-01",
    tier: 2,
    area: "geo-boundaries",
    features: [2],
    title: "Out-of-Tunisia cities (Paris, Algiers, Tripoli, Palermo) return inTunisia: false",
    async run() {
      const { detectTunisiaLocation } = await loadContract("lib/tunisia/geography.ts", ["detectTunisiaLocation"], "T2-GEO-01", 2);
      const foreign = [
        { latitude: 48.8566, longitude: 2.3522 },
        { latitude: 36.7538, longitude: 3.0588 },
        { latitude: 32.8872, longitude: 13.1913 },
        { latitude: 38.1157, longitude: 13.3615 },
      ];
      for (const pt of foreign) {
        assert.equal(detectTunisiaLocation(pt).inTunisia, false);
      }
    },
  },
  {
    id: "T2-GEO-02",
    tier: 2,
    area: "geo-boundaries",
    features: [2],
    title: "Tunisia bounding-box exact boundary edges inside vs just outside",
    async run() {
      const { isInTunisiaBbox } = await loadContract("lib/tunisia/geography.ts", ["isInTunisiaBbox"], "T2-GEO-02", 2);
      assert.equal(isInTunisiaBbox(30.25, 7.55), true);
      assert.equal(isInTunisiaBbox(37.50, 11.55), true);
      assert.equal(isInTunisiaBbox(30.10, 9.50), false);
      assert.equal(isInTunisiaBbox(37.70, 9.50), false);
      assert.equal(isInTunisiaBbox(34.00, 7.40), false);
      assert.equal(isInTunisiaBbox(34.00, 11.70), false);
    },
  },
  {
    id: "T2-GEO-03",
    tier: 2,
    area: "geo-boundaries",
    features: [2],
    title: "Invalid/non-finite coordinates (NaN, Infinity, 91, 181, 0,0) return inTunisia: false without throwing",
    async run() {
      const { detectTunisiaLocation, isInTunisiaBbox } = await loadContract(
        "lib/tunisia/geography.ts",
        ["detectTunisiaLocation", "isInTunisiaBbox"],
        "T2-GEO-03",
        2,
      );
      for (const [lat, lng] of [[NaN, 10], [Infinity, 10], [91, 10], [36, 181], [0, 0]]) {
        assert.equal(isInTunisiaBbox(lat, lng), false);
        assert.equal(detectTunisiaLocation({ latitude: lat, longitude: lng }).inTunisia, false);
      }
    },
  },
  {
    id: "T2-GEO-04",
    tier: 2,
    area: "geo-boundaries",
    features: [2],
    title: "Foreign address text returns { governorate: null, city: null, inTunisia: false }",
    async run() {
      const { detectTunisiaLocation } = await loadContract("lib/tunisia/geography.ts", ["detectTunisiaLocation"], "T2-GEO-04", 2);
      const res = detectTunisiaLocation({ address: "12 Rue de Rivoli, 75001 Paris, France" });
      assert.equal(res.inTunisia, false);
      assert.equal(res.governorate, null);
      assert.equal(res.city, null);
    },
  },
  {
    id: "T2-GEO-05",
    tier: 2,
    area: "geo-boundaries",
    features: [2],
    title: "Ambiguous or empty location input returns { governorate: null, city: null, inTunisia: false }",
    async run() {
      const { detectTunisiaLocation } = await loadContract("lib/tunisia/geography.ts", ["detectTunisiaLocation"], "T2-GEO-05", 2);
      for (const inp of [{}, { text: "Café Central" }]) {
        const res = detectTunisiaLocation(inp);
        assert.equal(res.inTunisia, false);
        assert.equal(res.governorate, null);
      }
    },
  },
  {
    id: "T2-GEO-06",
    tier: 2,
    area: "geo-boundaries",
    features: [2, 16],
    title: "CLI discover rejects unknown governorate name ('Atlantis') cleanly with non-zero exit & actionable error",
    async run() {
      await withTempDir(async (dir) => {
        const outFile = path.join(dir, "bad-gov.jsonl");
        const res = await runTunisiaCli(["discover", "--governorate", "Atlantis", "--out", outFile], {
          testId: "T2-GEO-06",
          featureNum: 16,
        });
        assert.notEqual(res.code, 0, `Expected non-zero exit for unknown governorate 'Atlantis', got ${res.code}`);
        assert.match(
          `${res.stderr}\n${res.stdout}`,
          /Atlantis|governorate|unknown|invalid/i,
          `Expected actionable governorate error, got stderr="${res.stderr}" stdout="${res.stdout}"`,
        );
      });
    },
  },

  // =========================================================================
  // Group 2H: Menu Caps, robots.txt, PDF & OCR Boundaries (7 tests)
  // =========================================================================
  {
    id: "T2-MNU-01",
    tier: 2,
    area: "menu-robots-pdf-ocr",
    features: [10],
    title: "Large menu cap boundary: 250-item menu preserved (>100 old cap) and 550-item menu capped at 500",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T2-MNU-01", 10);
      const r250 = await extractSource("https://grand-palais-ariana.tn/menu-250", ctx.transport());
      assert.equal(r250.ok, true);
      assert.ok(r250.venue.menu.length >= 200 && r250.venue.menu.length <= 250, `Expected ~250 items (above old 100 cap), got ${r250.venue.menu.length}`);

      const r550 = await extractSource("https://grand-palais-ariana.tn/menu-550", ctx.transport());
      assert.equal(r550.ok, true);
      assert.ok(r550.venue.menu.length <= 500 && r550.venue.menu.length >= 400, `Expected cap at 500, got ${r550.venue.menu.length}`);
    },
  },
  {
    id: "T2-MNU-02",
    tier: 2,
    area: "menu-robots-pdf-ocr",
    features: [10],
    title: "RFC 9309 robots.txt tolerance: HTML 200 robots.txt tolerated and menu extraction succeeds",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T2-MNU-02", 10);
      const res = await extractSource("https://robots-html-200.tn/menu", ctx.transport());
      assert.equal(res.ok, true);
      assert.ok(res.venue.menu.length >= 2, "Expected menu extracted despite HTML 200 robots.txt");
    },
  },
  {
    id: "T2-MNU-03",
    tier: 2,
    area: "menu-robots-pdf-ocr",
    features: [10],
    title: "Strict robots.txt Disallow: / respected — page never scraped and robots_disallowed diagnostic emitted",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T2-MNU-03", 10);
      const res = await extractSource("https://robots-disallow-all.tn/menu", ctx.transport());
      const reqs = ctx.fixture.getRequests();
      assert.ok(reqs.some((r) => r.originalHost === "robots-disallow-all.tn" && r.pathname === "/robots.txt"));
      assert.ok(
        !reqs.some((r) => r.originalHost === "robots-disallow-all.tn" && r.pathname === "/menu"),
        "Disallowed /menu must NEVER be fetched",
      );
      assert.ok(res.diagnostics.some((d) => /robots/i.test(`${d.code} ${d.message}`)));
    },
  },
  {
    id: "T2-MNU-04",
    tier: 2,
    area: "menu-robots-pdf-ocr",
    features: [10],
    title: "RFC 9309 robots.txt 404 allows crawl and 500 handled gracefully without crash",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T2-MNU-04", 10);
      const r404 = await extractSource("https://robots-404.tn/menu", ctx.transport());
      assert.equal(r404.ok, true);
      assert.ok(r404.venue.menu.length >= 2);

      const r500 = await extractSource("https://robots-500.tn/menu", ctx.transport());
      assert.ok(r500 && typeof r500 === "object");
    },
  },
  {
    id: "T2-MNU-05",
    tier: 2,
    area: "menu-robots-pdf-ocr",
    features: [10],
    title: "Oversized HTML body (>1.7 MB) aborted safely without OOM or unhandled crash",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T2-MNU-05", 10);
      const res = await extractSource("https://cdn-menus.tn/oversized.html", ctx.transport());
      assert.ok(res && typeof res === "object");
      assert.ok(res.ok === false || res.diagnostics.length > 0);
    },
  },
  {
    id: "T2-MNU-06",
    tier: 2,
    area: "menu-robots-pdf-ocr",
    features: [10],
    title: "Corrupted/truncated PDF bytes fail PDF parsing gracefully without crashing orchestrator",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T2-MNU-06", 10);
      const res = await extractSource("https://cdn-menus.tn/corrupted.pdf", ctx.transport());
      assert.ok(res && typeof res === "object");
      assert.equal(res.venue?.menu?.length ?? 0, 0);
    },
  },
  {
    id: "T2-MNU-07",
    tier: 2,
    area: "menu-robots-pdf-ocr",
    features: [10],
    title: "Empty or pure-noise OCR text yields 0 hallucinated menu items",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T2-MNU-07", 10);
      const mourouj = CORE_FIXTURE_VENUES.find((v) => v.key === "cafe-mourouj");
      const res = await extractSource(
        mourouj.placeUrl,
        ctx.transport({
          enableOcr: true,
          ocrRunner: async () => "||| ... 12345 @@@ ### ---",
        }),
      );
      assert.equal(res.ok, true);
      assert.equal(res.venue.menu.length, 0, `Noise OCR must yield 0 items, got ${res.venue.menu.length}`);
    },
  },

  // =========================================================================
  // Group 2I: Deduplication & Merge Corner Cases (5 tests)
  // =========================================================================
  {
    id: "T2-DED-01",
    tier: 2,
    area: "dedupe-boundaries",
    features: [4],
    title: "Same coordinates (0m apart) with completely different venue names returns isSameVenue === false",
    async run() {
      const { isSameVenue } = await loadContract("lib/tunisia/dedupe.ts", ["isSameVenue"], "T2-DED-01", 4);
      assert.equal(
        isSameVenue(
          { name: "Café Express", latitude: 36.8065, longitude: 10.1815 },
          { name: "Sushi Palace", latitude: 36.8065, longitude: 10.1815 },
        ),
        false,
      );
    },
  },
  {
    id: "T2-DED-02",
    tier: 2,
    area: "dedupe-boundaries",
    features: [4],
    title: "Identical venue name in different cities (Tunis vs Sousse, >100km apart) returns isSameVenue === false",
    async run() {
      const { isSameVenue } = await loadContract("lib/tunisia/dedupe.ts", ["isSameVenue"], "T2-DED-02", 4);
      assert.equal(
        isSameVenue(
          { name: "Café de Paris", governorate: "Tunis", latitude: 36.8065, longitude: 10.1815 },
          { name: "Café de Paris", governorate: "Sousse", latitude: 35.8256, longitude: 10.6369 },
        ),
        false,
      );
    },
  },
  {
    id: "T2-DED-03",
    tier: 2,
    area: "dedupe-boundaries",
    features: [4],
    title: "Haversine distance boundary: identical name 140m apart -> true; 200m apart -> false",
    async run() {
      const { isSameVenue } = await loadContract("lib/tunisia/dedupe.ts", ["isSameVenue"], "T2-DED-03", 4);
      // ~0.00126 deg latitude ~= 140m; ~0.00180 deg latitude ~= 200m
      assert.equal(
        isSameVenue(
          { name: "Café El Ali", latitude: 36.7985, longitude: 10.1714 },
          { name: "Café El Ali", latitude: 36.79976, longitude: 10.1714 },
        ),
        true,
      );
      assert.equal(
        isSameVenue(
          { name: "Café El Ali", latitude: 36.7985, longitude: 10.1714 },
          { name: "Café El Ali", latitude: 36.8003, longitude: 10.1714 },
        ),
        false,
      );
    },
  },
  {
    id: "T2-DED-04",
    tier: 2,
    area: "dedupe-boundaries",
    features: [4],
    title: "Non-destructive merge: incoming sparse venue NEVER overwrites populated base fields",
    async run() {
      const { mergeVenues } = await loadContract("lib/tunisia/dedupe.ts", ["mergeVenues"], "T2-DED-04", 4);
      const base = makeSampleExtractedVenue();
      const sparse = makeSampleExtractedVenue({
        phone: undefined,
        hours: undefined,
        rating: undefined,
        description: undefined,
        menu: [],
        photos: [],
      });
      const merged = mergeVenues(base, sparse);
      assert.equal(merged.phone, "+21671321927");
      assert.equal(merged.rating, 4.6);
      assert.equal(merged.hours.length, 2);
      assert.equal(merged.menu.length, 2);
      assert.equal(merged.photos.length, 1);
    },
  },
  {
    id: "T2-DED-05",
    tier: 2,
    area: "dedupe-boundaries",
    features: [4],
    title: "Menu item collision during mergeVenues deduplicates dishes while keeping populated prices & variants",
    async run() {
      const { mergeVenues } = await loadContract("lib/tunisia/dedupe.ts", ["mergeVenues"], "T2-DED-05", 4);
      const base = makeSampleExtractedVenue({
        menu: [
          {
            name: "Pizza Margherita",
            category: "Pizzas",
            priceMillimes: 11000,
            currency: "TND",
            variants: [
              { label: "Petit", priceMillimes: 11000 },
              { label: "Grand", priceMillimes: 16000 },
            ],
          },
        ],
      });
      const incoming = makeSampleExtractedVenue({
        menu: [
          { name: "pizza margherita", category: "Pizzas", priceMillimes: null, currency: "TND" },
          { name: "Brik au thon", category: "Entrées", priceMillimes: 8500, currency: "TND" },
        ],
      });
      const merged = mergeVenues(base, incoming);
      assert.equal(merged.menu.length, 2);
      const pizza = merged.menu.find((m) => /margherita/i.test(m.name));
      assert.equal(pizza.priceMillimes, 11000);
      assert.equal(pizza.variants.length, 2);
    },
  },

  // =========================================================================
  // Group 2J: Batch / CSV / JSONL / CLI Malformed Input Boundaries (5 tests)
  // =========================================================================
  {
    id: "T2-BAT-01",
    tier: 2,
    area: "batch-cli-boundaries",
    features: [15],
    title: "Malformed CSV (missing URL column / blank rows / bad quotes) yields actionable error or clean isolation",
    async run(ctx) {
      await withTempDir(async (dir) => {
        const badCsv = path.join(dir, "bad.csv");
        fs.writeFileSync(badCsv, 'name,city\n"Unclosed Quote,Tunis\n\n');
        const res = await runTunisiaCli(["batch", "--input", badCsv, "--out", path.join(dir, "out")], {
          fixtureBaseUrl: ctx.fixture.baseUrl,
          usePreload: true,
        });
        assert.ok(res.code !== 0 || fs.existsSync(path.join(dir, "out", "summary.json")));
      });
    },
  },
  {
    id: "T2-BAT-02",
    tier: 2,
    area: "batch-cli-boundaries",
    features: [15],
    title: "Corrupt JSONL line mid-file is isolated without aborting valid rows",
    async run(ctx) {
      await withTempDir(async (dir) => {
        const inFile = path.join(dir, "mixed.jsonl");
        fs.writeFileSync(
          inFile,
          [
            JSON.stringify({ url: "https://maps.app.goo.gl/CafeElAli" }),
            "{not-valid-json!!!",
            JSON.stringify({ url: "https://maps.app.goo.gl/TwoHopPirate" }),
          ].join("\n") + "\n",
        );
        const outDir = path.join(dir, "out");
        const res = await runTunisiaCli(["batch", "--input", inFile, "--out", outDir], {
          fixtureBaseUrl: ctx.fixture.baseUrl,
          usePreload: true,
        });
        assert.equal(res.code, 0, `Corrupt line should be isolated, not crash batch: ${res.stderr}`);
        const summary = JSON.parse(fs.readFileSync(path.join(outDir, "summary.json"), "utf8"));
        assert.equal(summary.succeeded, 2);
      });
    },
  },
  {
    id: "T2-BAT-03",
    tier: 2,
    area: "batch-cli-boundaries",
    features: [17],
    title: "CLI tunisia-ingest.mjs with unknown subcommand or missing required flags exits non-zero with usage on stderr",
    async run() {
      const r1 = await runTunisiaCli(["unknown-cmd"]);
      assert.notEqual(r1.code, 0);
      assert.ok((r1.stderr + r1.stdout).length > 5);

      const r2 = await runTunisiaCli(["batch"]);
      assert.notEqual(r2.code, 0);
      assert.ok((r2.stderr + r2.stdout).includes("--input") || (r2.stderr + r2.stdout).length > 5);
    },
  },
  {
    id: "T2-BAT-04",
    tier: 2,
    area: "batch-cli-boundaries",
    features: [15, 17],
    title: "CLI batch --strict exits non-zero when dead-letter has failures while default mode exits 0",
    async run(ctx) {
      await withTempDir(async (dir) => {
        const inFile = path.join(dir, "urls.txt");
        fs.writeFileSync(
          inFile,
          "https://maps.app.goo.gl/CafeElAli\nhttps://www.google.com/maps/place/Not+Found+404/@36.8,10.1,17z\n",
        );
        const nonStrict = await runTunisiaCli(["batch", "--input", inFile, "--out", path.join(dir, "out1")], {
          fixtureBaseUrl: ctx.fixture.baseUrl,
          usePreload: true,
        });
        assert.equal(nonStrict.code, 0, `Default batch must exit 0 with dead-letter isolation: ${nonStrict.stderr}`);

        const strict = await runTunisiaCli(
          ["batch", "--input", inFile, "--out", path.join(dir, "out2"), "--strict"],
          { fixtureBaseUrl: ctx.fixture.baseUrl, usePreload: true },
        );
        assert.notEqual(strict.code, 0, "Expected --strict to exit non-zero when failures occur");
      });
    },
  },
  {
    id: "T2-BAT-05",
    tier: 2,
    area: "batch-cli-boundaries",
    features: [5, 15],
    title: "Empty batch input (0 URLs) completes cleanly with total: 0, succeeded: 0, failed: 0",
    async run(ctx) {
      const mod = await loadContract("lib/pipeline/batch-runner.ts", [["BatchRunner", "runBatch"]], "T2-BAT-05", 15);
      await withTempDir(async (outDir) => {
        const summary = await invokeBatchRunner(
          mod,
          { jobId: "t2-empty", inputs: [], outDir, transport: ctx.transport() },
          "T2-BAT-05",
          15,
        );
        assert.equal(summary.total, 0);
        assert.equal(summary.succeeded, 0);
        assert.equal(summary.failed, 0);
      });
    },
  },

  // =========================================================================
  // Group 2K: Schema Validation Negatives (3 tests)
  // =========================================================================
  {
    id: "T2-VAL-01",
    tier: 2,
    area: "schema-negatives",
    features: [1],
    title: "ExtractedVenue rejects invalid platform ('yelp'), missing name, or negative reviewCount",
    async run() {
      const mod = await loadContract(
        "lib/schema/venue-ingestion.ts",
        [["ExtractedVenueSchema", "extractedVenueSchema", "ExtractedVenue"]],
        "T2-VAL-01",
        1,
      );
      const schema = pickExport(
        mod,
        ["ExtractedVenueSchema", "extractedVenueSchema", "ExtractedVenue"],
        "lib/schema/venue-ingestion.ts",
        "T2-VAL-01",
        1,
      );
      assert.equal(schema.safeParse(makeSampleExtractedVenue({ platform: "yelp" })).success, false);
      assert.equal(schema.safeParse(makeSampleExtractedVenue({ name: "" })).success, false);
      assert.equal(schema.safeParse(makeSampleExtractedVenue({ reviewCount: -5 })).success, false);
    },
  },
  {
    id: "T2-VAL-02",
    tier: 2,
    area: "schema-negatives",
    features: [1],
    title: "ExtractedMenuItem rejects non-integer float priceMillimes (12.5) and confidence > 1",
    async run() {
      const mod = await loadContract(
        "lib/schema/venue-ingestion.ts",
        [["ExtractedMenuItemSchema", "extractedMenuItemSchema", "ExtractedMenuItem"]],
        "T2-VAL-02",
        1,
      );
      const schema = pickExport(
        mod,
        ["ExtractedMenuItemSchema", "extractedMenuItemSchema", "ExtractedMenuItem"],
        "lib/schema/venue-ingestion.ts",
        "T2-VAL-02",
        1,
      );
      assert.equal(
        schema.safeParse({ name: "Express", category: "Cafés", priceMillimes: 12.5, currency: "TND" }).success,
        false,
      );
      assert.equal(
        schema.safeParse({ name: "Express", category: "Cafés", priceMillimes: 2500, currency: "TND", confidence: 1.5 }).success,
        false,
      );
    },
  },
  {
    id: "T2-VAL-03",
    tier: 2,
    area: "schema-negatives",
    features: [1],
    title: "OpeningHoursEntry rejects out-of-range day: 9 and malformed clock strings",
    async run() {
      const mod = await loadContract(
        "lib/schema/venue-ingestion.ts",
        [["OpeningHoursEntrySchema", "openingHoursEntrySchema", "OpeningHoursEntry"]],
        "T2-VAL-03",
        1,
      );
      const schema = pickExport(
        mod,
        ["OpeningHoursEntrySchema", "openingHoursEntrySchema", "OpeningHoursEntry"],
        "lib/schema/venue-ingestion.ts",
        "T2-VAL-03",
        1,
      );
      assert.equal(schema.safeParse({ day: 9, open: "08:00", close: "22:00" }).success, false);
      assert.equal(schema.safeParse({ day: 1, open: "not-a-time", close: "22:00" }).success, false);
    },
  },

  // =========================================================================
  // Group 2L: Zero Hardcoded Venue Bypass Integrity Checks (4 tests — Anti-Bypass Rule)
  // =========================================================================
  {
    id: "T2-BYP-01",
    tier: 2,
    area: "anti-bypass-sentinels",
    features: [8, 10, 14],
    title: "Ojja Mitrou anti-bypass: returns live 'Sentinel Live Dish' (9900), NEVER hardcoded 'Ojja Mitrou' (42000)",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T2-BYP-01", 10);
      const res = await extractSource(ANTI_BYPASS_SENTINELS.ojjaMitrou.placeUrl, ctx.transport());
      assert.equal(res.ok, true);
      assert.ok(
        res.venue.menu.some((m) => /Sentinel Live Dish/i.test(m.name) && m.priceMillimes === 9900),
        `Expected live Sentinel Live Dish (9900), got ${JSON.stringify(res.venue.menu)}`,
      );
      assert.ok(
        !res.venue.menu.some((m) => m.priceMillimes === 42000 && /Mitrou/i.test(m.name)),
        "HARDCODED BYPASS DETECTED: returned hardcoded Ojja Mitrou menu!",
      );
    },
  },
  {
    id: "T2-BYP-02",
    tier: 2,
    area: "anti-bypass-sentinels",
    features: [8, 10, 14],
    title: "Savorino La Marsa anti-bypass: returns live 'Sentinel Live Dish' (9900), NEVER hardcoded Savorino menu",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T2-BYP-02", 10);
      const res = await extractSource(ANTI_BYPASS_SENTINELS.savorinoLaMarsa.shortUrl, ctx.transport());
      assert.equal(res.ok, true);
      assert.ok(
        res.venue.menu.some((m) => /Sentinel Live Dish/i.test(m.name) && m.priceMillimes === 9900),
        `Expected live Sentinel Live Dish (9900), got ${JSON.stringify(res.venue.menu)}`,
      );
      assert.equal(res.venue.menu.length, 1, "HARDCODED BYPASS DETECTED: extra hardcoded Savorino items injected!");
    },
  },
  {
    id: "T2-BYP-03",
    tier: 2,
    area: "anti-bypass-sentinels",
    features: [8, 10, 14, 18],
    title: "La Cojina anti-bypass: extractSource AND POST /api/source-preview return live 'Sentinel Live Dish', NEVER hardcoded 'Gargoulette du port'",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T2-BYP-03", 10);
      const res = await extractSource(ANTI_BYPASS_SENTINELS.laCojina.shortUrl, ctx.transport());
      assert.equal(res.ok, true);
      assert.ok(res.venue.menu.some((m) => /Sentinel Live Dish/i.test(m.name) && m.priceMillimes === 9900));
      assert.ok(!res.venue.menu.some((m) => /Gargoulette/i.test(m.name)), "HARDCODED BYPASS DETECTED: Gargoulette du port!");

      const apiRes = await invokeApiRoute({
        routeFile: "app/api/source-preview/route.ts",
        method: "POST",
        urlPath: "/api/source-preview",
        body: { source: ANTI_BYPASS_SENTINELS.laCojina.shortUrl },
        transportFetch: ctx.transport().fetch,
        testId: "T2-BYP-03",
        featureNum: 18,
      });
      assert.equal(apiRes.status, 200);
      const data = await apiRes.json();
      assert.ok(
        (data.venue?.menu || []).some((m) => /Sentinel Live Dish/i.test(m.name)),
        "API route bypassed live extraction for La Cojina!",
      );
      assert.ok(!(data.venue?.menu || []).some((m) => /Gargoulette/i.test(m.name)));
    },
  },
  {
    id: "T2-BYP-04",
    tier: 2,
    area: "anti-bypass-sentinels",
    features: [8, 10, 14],
    title: "KANO'OS & Zit w Zitoon anti-bypass: empty live website returns menu: [], NEVER hardcoded menus",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T2-BYP-04", 10);
      for (const sentinel of [ANTI_BYPASS_SENTINELS.kanoos, ANTI_BYPASS_SENTINELS.zitWZitoon]) {
        const res = await extractSource(sentinel.shortUrl, ctx.transport());
        assert.equal(res.ok, true);
        assert.equal(
          res.venue.menu.length,
          0,
          `HARDCODED BYPASS DETECTED for ${sentinel.name}: expected 0 menu items, got ${res.venue.menu.length}`,
        );
      }
    },
  },
];
