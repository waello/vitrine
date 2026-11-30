#!/usr/bin/env node
/**
 * Vitrine Opaque-Box E2E Test Runner (Tiers 1–4 + --self-check).
 * Pure Node 22 built-ins ONLY. Zero third-party dependencies.
 *
 * Usage:
 *   node tests/e2e/run-e2e.mjs --help
 *   node tests/e2e/run-e2e.mjs --self-check
 *   node tests/e2e/run-e2e.mjs --tier 1|2|3|4 [--filter <substring>]
 *   node tests/e2e/run-e2e.mjs [--filter <substring>]
 */

import "./lib/ts-loader.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  REPO_ROOT,
  createD1Adapter,
  setMockD1Database,
  setMockRequestContext,
} from "./lib/ts-loader.mjs";
import { startFixtureServer, createFixtureTransport } from "./fixture-server.mjs";
import { verifyPdfStructure, verifyJpegStructure } from "./lib/pdf-builder.mjs";
import { createMigratedDb, checkForeignKeyIntegrity } from "./lib/sqlite-helper.mjs";
import {
  ALL_FIXTURE_VENUES,
  ALL_24_GOV_VENUES,
  ANTI_BYPASS_SENTINELS,
  CORE_FIXTURE_VENUES,
  verifyFtidCidPair,
} from "./lib/tunisia-fixtures.mjs";
import { seedAdminSession, shutdownStorefrontServer } from "./lib/api-harness.mjs";
import { TIER1_TESTS } from "./suites/tier1-features.mjs";
import { TIER2_TESTS } from "./suites/tier2-boundaries.mjs";
import { TIER3_TESTS } from "./suites/tier3-combinations.mjs";
import { TIER4_TESTS } from "./suites/tier4-scenarios.mjs";

const ALL_SUITES = {
  1: { name: "Tier 1 — Feature Coverage", tests: TIER1_TESTS },
  2: { name: "Tier 2 — Boundary, Corner, Negative & Anti-Bypass", tests: TIER2_TESTS },
  3: { name: "Tier 3 — Cross-Feature Combinations", tests: TIER3_TESTS },
  4: { name: "Tier 4 — Real-World Tunisia Application Scenarios", tests: TIER4_TESTS },
};

function printHelp() {
  console.log(`Vitrine Opaque-Box E2E Test Runner (Node 22 Zero-Dep)

Usage:
  node tests/e2e/run-e2e.mjs [options]

Options:
  --self-check         Verify suite syntax, fixture server routes, PDF/JPEG bytes,
                       ts-loader, SQLite migrations, and coverage thresholds.
  --tier <1|2|3|4>     Run a single E2E tier (default: run Tiers 1 -> 2 -> 3 -> 4).
  --filter <pattern>   Optional substring filter on test ID or title.
  --help, -h           Show this help message and exit 0.

Exit Codes:
  0  Only when >=1 test executes and 100% pass (failed === 0 && skipped === 0).
  1  Any failure, 0-match --filter, missing contract ([CONTRACT_MISSING]), or invalid CLI flag.
`);
}

function parseArgs(argv) {
  const opts = { help: false, selfCheck: false, tier: null, filter: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--self-check") {
      opts.selfCheck = true;
    } else if (arg === "--tier") {
      const val = Number(argv[++i]);
      if (![1, 2, 3, 4].includes(val)) {
        throw new Error(`Invalid --tier value "${argv[i]}". Expected 1, 2, 3, or 4.`);
      }
      opts.tier = val;
    } else if (arg.startsWith("--tier=")) {
      const val = Number(arg.slice("--tier=".length));
      if (![1, 2, 3, 4].includes(val)) {
        throw new Error(`Invalid --tier value "${val}". Expected 1, 2, 3, or 4.`);
      }
      opts.tier = val;
    } else if (arg === "--filter") {
      opts.filter = argv[++i] || "";
    } else if (arg.startsWith("--filter=")) {
      opts.filter = arg.slice("--filter=".length);
    } else {
      throw new Error(`Unknown option "${arg}". Run with --help for usage.`);
    }
  }
  return opts;
}

function validateRegistry() {
  const all = [...TIER1_TESTS, ...TIER2_TESTS, ...TIER3_TESTS, ...TIER4_TESTS];
  const seenIds = new Set();
  const coveredFeatures = new Set();
  const tier1Areas = new Map();

  for (const t of all) {
    assert.ok(typeof t.id === "string" && t.id.length > 0, "Test missing id");
    assert.ok(!seenIds.has(t.id), `Duplicate test id detected: ${t.id}`);
    seenIds.add(t.id);
    assert.ok([1, 2, 3, 4].includes(t.tier), `Invalid tier on ${t.id}`);
    assert.ok(typeof t.area === "string" && t.area.length > 0, `Missing area on ${t.id}`);
    assert.ok(Array.isArray(t.features) && t.features.length > 0, `Missing features on ${t.id}`);
    assert.ok(typeof t.title === "string" && t.title.length > 5, `Missing title on ${t.id}`);
    assert.equal(typeof t.run, "function", `Test ${t.id} missing run() function`);
    const fnSrc = t.run.toString();
    assert.ok(fnSrc.length > 60, `Test ${t.id} run() looks suspiciously trivial (${fnSrc.length} chars)`);
    assert.ok(!/assert\.ok\(\s*true\s*\)/.test(fnSrc), `Vacuous assert.ok(true) forbidden in ${t.id}`);
    assert.ok(!/assert\.(?:strictEqual|equal)\(\s*1\s*,\s*1\s*\)/.test(fnSrc), `Vacuous assert.equal(1, 1) forbidden in ${t.id}`);
    assert.ok(!/\.\s*catch\s*\(/.test(fnSrc), `Error-swallowing .catch(...) forbidden in ${t.id}`);
    assert.ok(!/\bcatch\s*\{/.test(fnSrc), `Bare catch { ... } without error validation forbidden in ${t.id}`);
    assert.ok(!/\bcatch\s*\([^)]*\)\s*\{\s*\}/.test(fnSrc), `Empty catch block forbidden in ${t.id}`);

    for (const f of t.features) coveredFeatures.add(f);
    if (t.tier === 1) {
      tier1Areas.set(t.area, (tier1Areas.get(t.area) || 0) + 1);
    }
  }

  assert.ok(TIER1_TESTS.length >= 60, `Tier 1 below minimum 60: ${TIER1_TESTS.length}`);
  assert.ok(TIER2_TESTS.length >= 60, `Tier 2 below minimum 60: ${TIER2_TESTS.length}`);
  assert.ok(TIER3_TESTS.length >= 22, `Tier 3 below minimum 22: ${TIER3_TESTS.length}`);
  assert.ok(TIER4_TESTS.length >= 10, `Tier 4 below minimum 10: ${TIER4_TESTS.length}`);
  assert.ok(all.length >= 152, `Total tests below minimum 152: ${all.length}`);

  for (const [area, count] of tier1Areas.entries()) {
    assert.ok(count >= 5, `Tier 1 area "${area}" has only ${count} tests (minimum 5 required)`);
  }
  for (let f = 1; f <= 18; f++) {
    assert.ok(coveredFeatures.has(f), `Feature #${f} has zero mapped E2E tests!`);
  }

  return {
    tier1: TIER1_TESTS.length,
    tier1AreaCount: tier1Areas.size,
    tier2: TIER2_TESTS.length,
    tier3: TIER3_TESTS.length,
    tier4: TIER4_TESTS.length,
    total: all.length,
    featuresCovered: coveredFeatures.size,
  };
}

async function runSelfCheck() {
  console.log("=== Vitrine E2E --self-check ===");

  // 1. Validate test registry & thresholds
  const reg = validateRegistry();
  console.log(
    `[OK] Registry validated: Tier1=${reg.tier1} (${reg.tier1AreaCount} areas >=5 each), Tier2=${reg.tier2}, Tier3=${reg.tier3}, Tier4=${reg.tier4}, Total=${reg.total}, Features=${reg.featuresCovered}/18`,
  );

  // 2. Verify ftid <-> cid math invariant, 24-gov coverage & host isolation across all fixture venues
  for (const v of ALL_FIXTURE_VENUES) {
    assert.equal(verifyFtidCidPair(v.ftid, v.cid), true, `ftid<->cid invariant broken for ${v.name}`);
  }
  assert.equal(new Set(ALL_24_GOV_VENUES.map((v) => v.governorate)).size, 24);
  const govHosts = new Set(ALL_24_GOV_VENUES.map((v) => new URL(v.website).hostname.toLowerCase()));
  assert.equal(govHosts.size, 24, `Expected 24 distinct website hosts on ALL_24_GOV_VENUES, got ${govHosts.size}`);
  assert.ok(!govHosts.has("cafe-el-ali.tn"), "ALL_24_GOV_VENUES must not share cafe-el-ali.tn");
  for (const isolatedKey of ["retry-429-cafe", "cafe-mahdia-port", "dar-manouba", "dar-el-medina-5p"]) {
    const v = CORE_FIXTURE_VENUES.find((x) => x.key === isolatedKey);
    assert.ok(v, `Missing core fixture ${isolatedKey}`);
    const combined = `${v.website || ""} ${v.menuUrl || ""}`;
    assert.ok(!combined.includes("cafe-el-ali.tn"), `${isolatedKey} must not reference cafe-el-ali.tn`);
    assert.ok(!combined.includes("hotel-hammamet.tn"), `${isolatedKey} must not reference hotel-hammamet.tn`);
  }
  console.log(
    `[OK] Fixture catalog verified: ${ALL_FIXTURE_VENUES.length} venues, 24/24 governorates (24 distinct website hosts), 100% ftid<->cid BigInt invariant`,
  );

  // 3. Verify ts-loader resolves & executes lib/vitrine-source.ts, linkedom, and app/api/source-preview/route.ts
  const srcMod = await import(pathToFileURL(path.join(REPO_ROOT, "lib", "vitrine-source.ts")).href);
  assert.equal(typeof srcMod.inspectSource, "function");
  const samplePreview = srcMod.inspectSource("https://maps.app.goo.gl/CafeElAli");
  assert.equal(samplePreview.platform, "Google Maps");
  assert.equal(samplePreview.short, true);
  const linkedomEntry = path.join(REPO_ROOT, "node_modules", "linkedom", "esm", "index.js");
  if (fs.existsSync(linkedomEntry)) {
    const linkedom = await import(pathToFileURL(linkedomEntry).href);
    assert.equal(typeof linkedom.parseHTML, "function", "linkedom.parseHTML must load cleanly under ts-loader");
    assert.equal(linkedom.parseHTML("<h1>Vitrine</h1>").document.querySelector("h1")?.textContent, "Vitrine");
    const previewRoute = await import(
      pathToFileURL(path.join(REPO_ROOT, "app", "api", "source-preview", "route.ts")).href,
    );
    assert.equal(typeof previewRoute.POST, "function", "app/api/source-preview/route.ts POST must load under ts-loader");
  }
  console.log("[OK] Pure Node 22 ts-loader verified against lib/vitrine-source.ts, linkedom & app/api/source-preview/route.ts");

  // 4. Verify node:sqlite Drizzle migrations, D1 boolean bind coercion, seedAdminSession & getVitrineUser
  const { db, applied } = createMigratedDb(":memory:");
  try {
    assert.ok(applied.length >= 4, `Expected >=4 existing drizzle migrations, got ${applied.length}`);
    assert.deepEqual(checkForeignKeyIntegrity(db), []);

    const d1 = createD1Adapter(db);
    const boolRow = await d1.prepare("SELECT ? AS t, ? AS f").bind(true, false).first();
    assert.deepEqual(boolRow, { t: 1, f: 0 }, "D1 adapter must coerce booleans true->1, false->0");

    const session = seedAdminSession(db);
    assert.match(session.token, /^[a-f0-9]{64}$/, "seedAdminSession must generate 64-hex token");
    assert.ok(
      session.cookieHeader.includes(`__Host-vitrine_session=${session.token}`),
      "seedAdminSession cookieHeader must include __Host-vitrine_session",
    );
    const sessRow = db.prepare("SELECT expires_at FROM account_sessions LIMIT 1").get();
    assert.ok(sessRow && Number(sessRow.expires_at) > Date.now(), "Seeded admin session must have future integer ms expiry");
    assert.deepEqual(checkForeignKeyIntegrity(db), []);

    const authPath = path.join(REPO_ROOT, "app", "vitrine-auth.ts");
    if (fs.existsSync(authPath)) {
      setMockD1Database(db);
      const prevCtx = setMockRequestContext(
        new Request("https://vitrine.e2e.local/api/batch-import", {
          headers: { cookie: session.cookieHeader },
        }),
      );
      try {
        const authMod = await import(pathToFileURL(authPath).href);
        const user = await authMod.getVitrineUser();
        assert.equal(user?.role, "admin", "getVitrineUser() must authenticate seeded admin session");
        assert.equal(user?.email, "admin@vitrine.tn");
      } finally {
        setMockRequestContext(prevCtx);
        setMockD1Database(null);
      }
    }
    console.log(
      `[OK] node:sqlite + D1 + auth verified: ${applied.length} Drizzle migrations (${applied.join(", ")}), D1 boolean bind, seedAdminSession -> getVitrineUser()`,
    );
  } finally {
    db.close();
  }

  // 5. Boot fixture server & empirically probe every route category
  const fixture = await startFixtureServer();
  try {
    const t = createFixtureTransport(fixture.baseUrl);
    const probe = (url, init = {}) => t.fetch(url, { redirect: "manual", ...init });

    // Control & Telemetry
    const health = await fetch(`${fixture.baseUrl}/__health`);
    assert.equal(health.status, 200);
    assert.equal((await health.json()).ok, true);

    // Sidecar (both /__sidecar/* AND host-routed maps-import.invalid/* + Request body forwarding)
    assert.equal((await fetch(`${fixture.baseUrl}/__sidecar/health`)).status, 200);
    const scLookup = await fetch(`${fixture.baseUrl}/__sidecar/lookup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: CORE_FIXTURE_VENUES[0].placeUrl }),
    });
    assert.equal(scLookup.status, 200);
    assert.ok((await scLookup.json()).listing.menuItems.length >= 2);
    assert.equal((await fetch(`${fixture.baseUrl}/__sidecar/storefront`)).status, 200);

    const ogOnly = CORE_FIXTURE_VENUES.find((v) => v.key === "og-only-cafe");
    assert.equal((await probe("https://maps-import.invalid/health")).status, 200);
    const invalidSidecarRes = await probe("https://maps-import.invalid/lookup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: ogOnly.placeUrl }),
    });
    assert.equal(invalidSidecarRes.status, 200, "maps-import.invalid/lookup must return 200");
    const invalidSidecarJson = await invalidSidecarRes.json();
    assert.ok(invalidSidecarJson.listing.menuItems.length >= 2);
    assert.equal(invalidSidecarJson.listing.featureId, ogOnly.ftid);
    assert.ok(Object.keys(invalidSidecarJson.socialLinks || {}).length >= 1, "og-only-cafe sidecar must include non-empty socialLinks");
    assert.ok(!JSON.stringify(invalidSidecarJson.socialLinks).includes("cafeelali"), "og-only-cafe socialLinks must not leak cafeelali");

    const reqObjRes = await t.fetch(
      new Request("https://maps-import.invalid/lookup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ url: ogOnly.placeUrl }),
      }),
    );
    assert.equal(reqObjRes.status, 200);
    assert.match((await reqObjRes.json()).listing.name, /Oasis Caf[eé] Tozeur/i, "Request object body must be forwarded cleanly");

    // Social Proxy, Multi-Provider Vision LLM (OpenAI, Anthropic, Gemini), Places API
    assert.equal((await fetch(`${fixture.baseUrl}/__social_proxy?url=https://www.instagram.com/bistro_carthage/`)).status, 200);
    const visRes = await fetch(`${fixture.baseUrl}/__vision/v1/chat/completions`, { method: "POST", body: "{}" });
    assert.equal(visRes.status, 200);
    assert.ok(JSON.parse((await visRes.json()).choices[0].message.content).items.length >= 2);

    const anthRes = await probe("https://api.anthropic.com/v1/messages", { method: "POST", body: "{}" });
    assert.equal(anthRes.status, 200);
    assert.ok(JSON.parse((await anthRes.json()).content[0].text).items.length >= 2);

    const gemRes = await probe("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent", {
      method: "POST",
      body: "{}",
    });
    assert.equal(gemRes.status, 200);
    assert.ok(JSON.parse((await gemRes.json()).candidates[0].content.parts[0].text).items.length >= 2);

    const placesRes = await probe("https://places.googleapis.com/v1/places/ChIJ_CafeElAliMedinaTunis01");
    assert.equal(placesRes.status, 200);

    // Dual-mode /__host/ routing & fail-closed 404
    const hostPrefixed = await fetch(`${fixture.baseUrl}/__host/cafe-el-ali.tn/menu`);
    assert.equal(hostPrefixed.status, 200);
    assert.ok((await hostPrefixed.text()).includes("Brik au thon"));
    const miss = await probe("https://unknown-unregistered-host.tn/nope");
    assert.equal(miss.status, 404);
    assert.equal(miss.headers.get("x-fixture-miss"), "true");

    // Google Maps short links, consent wall, PB JSON indices, search, AppState, OG, stateful 429
    assert.equal((await probe("https://maps.app.goo.gl/CafeElAli")).status, 302);
    assert.equal((await probe("https://goo.gl/maps/PirateSousse")).status, 302);
    assert.equal((await probe("https://share.google/DarZarrouk01")).status, 302);
    assert.equal((await probe("https://g.page/cafe-des-nattes-djerba")).status, 302);
    assert.equal((await probe("https://g.co/kgs/CafeElAliTN")).status, 302);
    assert.equal((await probe("https://maps.app.goo.gl/HtmlMetaRefresh")).status, 200);
    assert.equal((await probe("https://maps.app.goo.gl/JsRedirect")).status, 200);
    assert.equal((await probe("https://maps.app.goo.gl/SsrfRedirect")).headers.get("location"), "http://169.254.169.254/latest/meta-data/");

    // Consent wall checks: CafeMahdiaConsent 302 -> consent.google.com + SOCS bypass + consent-loop PB 302
    const mahdiaShort = await probe("https://maps.app.goo.gl/CafeMahdiaConsent");
    assert.equal(mahdiaShort.status, 302);
    const mahdiaLoc = mahdiaShort.headers.get("location") || "";
    assert.ok(
      mahdiaLoc.startsWith("https://consent.google.com/m?continue="),
      `CafeMahdiaConsent must redirect to consent.google.com, got ${mahdiaLoc}`,
    );
    assert.ok(decodeURIComponent(mahdiaLoc).includes("0x130188fd200e0e0e:0x51d2f45c1e30400e"));

    const mahdia = CORE_FIXTURE_VENUES.find((v) => v.key === "cafe-mahdia-port");
    assert.equal((await probe(mahdia.placeUrl)).status, 302);
    assert.equal((await probe(mahdia.placeUrl, { headers: { cookie: "SOCS=CAESHAgBEhJnd3NfMjAyNjExMzAtMF9SQzE" } })).status, 200);

    const consentLoop = CORE_FIXTURE_VENUES.find((v) => v.key === "consent-loop-cafe");
    const consentLoopPb = await probe(`https://www.google.com/maps/preview/place?pb=!1s${consentLoop.ftid}`);
    assert.equal(consentLoopPb.status, 302, "consent-loop-cafe PB route must redirect to consent.google.com");
    assert.ok((consentLoopPb.headers.get("location") || "").startsWith("https://consent.google.com/m?continue="));

    // Isolated 24-gov website route verification
    const gov0Site = await probe(ALL_24_GOV_VENUES[0].website);
    assert.equal(gov0Site.status, 200);
    const gov0SiteHtml = await gov0Site.text();
    assert.ok(gov0SiteHtml.includes(ALL_24_GOV_VENUES[0].name));
    assert.ok(!gov0SiteHtml.includes("cafeelali") && !gov0SiteHtml.includes("5444341297773204225"));
    const gov0Menu = await probe(ALL_24_GOV_VENUES[0].menuUrl);
    assert.equal(gov0Menu.status, 200);
    assert.ok((await gov0Menu.text()).includes("Brik au thon"));

    // PB JSON indices check
    const pbRes = await probe(`https://www.google.com/maps/preview/place?pb=!1s${CORE_FIXTURE_VENUES[0].ftid}`);
    assert.equal(pbRes.status, 200);
    const pbText = await pbRes.text();
    assert.ok(pbText.startsWith(")]}'\n"), "Maps PB response must start with )]}'\\n");
    const place = JSON.parse(pbText.slice(5))[6];
    for (const idx of [2, 4, 7, 9, 10, 11, 13, 32, 34, 37, 38, 39, 51, 72, 75, 78, 122, 154, 175, 178, 190, 203]) {
      assert.ok(place[idx] !== null && place[idx] !== undefined, `Maps PB missing verified index [${idx}]`);
    }
    assert.equal((await probe("https://www.google.com/maps/preview/search?pb=!1s0x12fd3475e0c3a111:0x4b8e2f90a1c2d301")).status, 200);

    // Stateful 429 -> 429 -> 200 + POST /__reset verification
    const retry429 = CORE_FIXTURE_VENUES.find((v) => v.key === "retry-429-cafe");
    assert.equal((await probe(retry429.placeUrl)).status, 429);
    assert.equal((await probe(retry429.placeUrl)).status, 429);
    assert.equal((await probe(retry429.placeUrl)).status, 200);
    assert.equal((await fetch(`${fixture.baseUrl}/__reset`, { method: "POST" })).status, 200);
    assert.equal((await probe(retry429.placeUrl)).status, 429);

    // Instagram routes
    const igEmbed = await probe("https://www.instagram.com/p/BistroCarthage01/embed/captioned/");
    assert.equal(igEmbed.status, 200);
    const igHtml = await igEmbed.text();
    assert.ok(igHtml.includes("UsernameText") && igHtml.includes("window.__additionalDataLoaded"));
    assert.equal((await probe("https://www.instagram.com/walled_cafe_tunis/")).status, 302);
    assert.equal((await probe("https://www.instagram.com/ratelimited_cafe_sousse/")).status, 429);
    assert.equal(
      (
        await probe("https://www.instagram.com/api/v1/users/web_profile_info/?username=bistro_carthage", {
          headers: { cookie: "sessionid=valid_test_session" },
        })
      ).status,
      200,
    );

    // TikTok routes
    assert.equal((await probe("https://vm.tiktok.com/ZMYElBey01/")).status, 301);
    const ttProf = await probe("https://www.tiktok.com/@patisserie_sfax_elbey");
    assert.equal(ttProf.status, 200);
    assert.ok((await ttProf.text()).includes("__UNIVERSAL_DATA_FOR_REHYDRATION__"));
    const ttCarousel = await probe("https://www.tiktok.com/@cafe_sidibousaid/photo/7345678901234567890");
    assert.ok((await ttCarousel.text()).includes("imagePost"));
    assert.equal((await probe("https://www.tiktok.com/oembed?url=https://www.tiktok.com/@challenge_cafe_nabeul")).status, 200);

    // Link-in-Bio (including isolated Monastir hub), Google Drive PDF & JPEG byte integrity
    const lt = await probe("https://linktr.ee/bistrocarthage");
    assert.equal(lt.status, 200);
    assert.ok((await lt.text()).includes("__NEXT_DATA__"));
    const ltMonastir = await probe("https://linktr.ee/snackribatmonastir");
    assert.equal(ltMonastir.status, 200);
    const ltMonastirHtml = await ltMonastir.text();
    assert.ok(ltMonastirHtml.includes("snack-ribat-monastir.tn/menu") && !ltMonastirHtml.includes("bistrocarthage"));
    assert.equal((await probe("https://me-qr.com/l/pirate-sousse-menu")).status, 302);
    const pdfRes = await probe("https://drive.usercontent.google.com/download?id=MenuDarElJeld2026&export=download");
    assert.equal(pdfRes.status, 200);
    const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
    const pdfCheck = verifyPdfStructure(pdfBuf);
    assert.equal(pdfCheck.ok, true, `Invalid PDF structure: ${pdfCheck.reason}`);

    const imgRes = await probe("https://lh5.googleusercontent.com/p/AF1QipCafeElAliHero=w1200");
    assert.equal(imgRes.status, 200);
    assert.equal(verifyJpegStructure(Buffer.from(await imgRes.arrayBuffer())), true);

    // RFC 9309 robots.txt matrix
    assert.equal((await probe("https://robots-html-200.tn/robots.txt")).headers.get("content-type")?.includes("text/html"), true);
    assert.equal((await probe("https://robots-404.tn/robots.txt")).status, 404);
    assert.equal((await probe("https://robots-500.tn/robots.txt")).status, 500);
    assert.ok((await (await probe("https://robots-disallow-all.tn/robots.txt")).text()).includes("Disallow: /"));
    assert.equal((await probe("https://robots-redirect-canonical.tn/robots.txt")).status, 301);

    // Anti-bypass sentinel routes
    for (const s of Object.values(ANTI_BYPASS_SENTINELS)) {
      const sPb = await probe(`https://www.google.com/maps/preview/place?pb=!1s${s.ftid}`);
      assert.equal(sPb.status, 200, `Sentinel PB route failed for ${s.name}`);
    }
    const sentLive = await (await probe("https://sentinel-live.tn/menu")).text();
    assert.ok(sentLive.includes("Sentinel Live Dish"));

    console.log(
      "[OK] Fixture server empirically verified across all route groups, maps-import.invalid, multi-provider Vision, consent wall, isolated gov-*.tn, PDF 1.4, JPEG, PB indices, robots.txt & sentinels",
    );
  } finally {
    await fixture.close();
  }

  console.log("=== --self-check PASSED (exit 0) ===");
}

async function runTiers(selectedTiers, filter) {
  const fixture = await startFixtureServer();
  let totalPassed = 0;
  let totalFailed = 0;
  let totalSkipped = 0;
  let totalExpected = 0;
  const failures = [];

  try {
    for (const tierNum of selectedTiers) {
      const suite = ALL_SUITES[tierNum];
      const tests = filter
        ? suite.tests.filter(
            (t) =>
              t.id.toLowerCase().includes(filter.toLowerCase()) ||
              t.title.toLowerCase().includes(filter.toLowerCase()),
          )
        : suite.tests;

      totalExpected += tests.length;
      console.log(`\n=== ${suite.name} (${tests.length} tests) ===`);
      let tierPassed = 0;
      let tierFailed = 0;

      for (const tc of tests) {
        fixture.reset();
        const ctx = {
          fixture,
          transport: (overrides = {}) => createFixtureTransport(fixture.baseUrl, overrides),
        };
        const t0 = performance.now();
        try {
          await tc.run(ctx);
          const ms = Math.round(performance.now() - t0);
          tierPassed += 1;
          totalPassed += 1;
          console.log(`  PASS ${tc.id} (${ms}ms) — ${tc.title}`);
        } catch (err) {
          const ms = Math.round(performance.now() - t0);
          tierFailed += 1;
          totalFailed += 1;
          const msg = err?.message || String(err);
          failures.push({ id: tc.id, tier: tierNum, title: tc.title, message: msg });
          console.error(`  FAIL ${tc.id} (${ms}ms) — ${tc.title}`);
          console.error(`       ${msg}`);
        }
      }
      console.log(`--- ${suite.name}: ${tierPassed} passed, ${tierFailed} failed ---`);
    }
  } finally {
    await fixture.close();
    await shutdownStorefrontServer();
  }

  console.log(
    `\n=== E2E SUMMARY: total=${totalExpected}, passed=${totalPassed}, failed=${totalFailed}, skipped=${totalSkipped} ===`,
  );

  if (totalExpected === 0) {
    console.error(
      `\n[E2E_RUNNER_ERROR] Zero tests matched${filter ? ` --filter "${filter}"` : ""} across tier(s) [${selectedTiers.join(", ")}]. Refusing to exit 0 on empty run.`,
    );
    process.exitCode = 1;
    return;
  }

  if (totalFailed > 0 || totalSkipped > 0 || totalPassed !== totalExpected) {
    console.error(`\nFailed tests (${failures.length}):`);
    for (const f of failures.slice(0, 25)) {
      console.error(`  - [${f.id}] ${f.message}`);
    }
    if (failures.length > 25) {
      console.error(`  ... and ${failures.length - 25} more.`);
    }
    process.exitCode = 1;
    return;
  }

  process.exitCode = 0;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    process.exit(0);
  }
  if (opts.selfCheck) {
    await runSelfCheck();
    process.exit(0);
  }
  const tiers = opts.tier ? [opts.tier] : [1, 2, 3, 4];
  await runTiers(tiers, opts.filter);
}

main().catch((err) => {
  console.error(`[E2E_RUNNER_ERROR] ${err?.stack || err}`);
  process.exit(1);
});
