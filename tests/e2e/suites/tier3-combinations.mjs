/**
 * Tier 3: Cross-Feature Pairwise & Multi-Stage Combinations (26 tests: T3-01 .. T3-26).
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadContract, pickExport } from "../lib/contract-loader.mjs";
import { createMigratedDb, openSqlite, checkForeignKeyIntegrity } from "../lib/sqlite-helper.mjs";
import { CORE_FIXTURE_VENUES } from "../lib/tunisia-fixtures.mjs";
import {
  invokeApiRoute,
  seedAdminSession,
  ensureStorefrontVenue,
  DEFAULT_STOREFRONT_VENUES,
  fromExtractedVenue,
} from "../lib/api-harness.mjs";
import {
  withTempDir,
  runTunisiaCli,
  invokeBatchRunner,
  assertCanonicalVenue,
  assertMenuContains,
} from "../lib/suite-helpers.mjs";

export const TIER3_TESTS = [
  {
    id: "T3-01",
    tier: 3,
    area: "cross-feature",
    features: [2, 7, 8, 10, 14],
    title: "Maps short link -> Consent hop -> PB JSON -> Restaurant Website -> HTML Menu -> Tunisia Geo/Phone",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T3-01", 14);
      const res = await extractSource("https://maps.app.goo.gl/CafeMahdiaConsent", ctx.transport());
      assert.equal(res.ok, true);
      assertCanonicalVenue(res.venue, "t3-01");
      assert.match(res.venue.name, /Mahdia Port/i);
      assert.equal(res.venue.governorate, "Mahdia");
      assert.equal(res.venue.phone, "+21673691300");
      assertMenuContains(res.venue.menu, /Brik au thon/i, 8500);
    },
  },
  {
    id: "T3-02",
    tier: 3,
    area: "cross-feature",
    features: [8, 10, 13, 14],
    title: "Maps ?cid= -> Linktree bio -> Binary PDF menu (unpdf) in integer millimes",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T3-02", 14);
      const bistro = CORE_FIXTURE_VENUES[1];
      const res = await extractSource(`https://www.google.com/maps?cid=${bistro.cid}`, ctx.transport());
      assert.equal(res.ok, true);
      assert.equal(res.venue.name, "Bistro Carthage");
      assertMenuContains(res.venue.menu, /Couscous Poisson/i, 38000);
      assertMenuContains(res.venue.menu, /Ojja Fruits de Mer/i, 32000);
    },
  },
  {
    id: "T3-03",
    tier: 3,
    area: "cross-feature",
    features: [8, 10, 13, 14],
    title: "Maps Place -> me-qr.com QR hub -> Query-param menu URL (stripping utm_source)",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T3-03", 14);
      const res = await extractSource("https://me-qr.com/l/hammamet-menu", ctx.transport());
      assert.equal(res.ok, true);
      assertMenuContains(res.venue.menu, /Ojja Crevettes/i, 26000);
      assertMenuContains(res.venue.menu, /Couscous Poisson/i, 36000);
      const reqs = ctx.fixture.getRequests();
      const menuReq = reqs.find((r) => r.originalHost === "hotel-hammamet.tn" && r.pathname === "/menu");
      assert.ok(menuReq, "Expected request to hotel-hammamet.tn/menu");
      assert.ok(menuReq.search.includes("lang=fr") && menuReq.search.includes("cat=plats"));
      assert.ok(!menuReq.search.includes("utm_source"), "utm_source tracking param should be stripped");
    },
  },
  {
    id: "T3-04",
    tier: 3,
    area: "cross-feature",
    features: [8, 10, 14],
    title: "Cross-domain website 301 redirect -> SSRF DNS verification -> Menu extraction",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T3-04", 14);
      const res = await extractSource("https://old-dar-sousse.tn/", ctx.transport());
      assert.equal(res.ok, true);
      assertMenuContains(res.venue.menu, /Calamar Grill/i, 28000);
      assertMenuContains(res.venue.menu, /Couscous M[eé]rou/i, 42000);
    },
  },
  {
    id: "T3-05",
    tier: 3,
    area: "cross-feature",
    features: [8, 10, 14],
    title: "Maps Place (no website) -> Prioritized Menu photo gallery -> ocrRunner -> Tunisian Menu",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T3-05", 14);
      const mourouj = CORE_FIXTURE_VENUES.find((v) => v.key === "cafe-mourouj");
      const res = await extractSource(mourouj.placeUrl, ctx.transport({ enableOcr: true }));
      assert.equal(res.ok, true);
      assert.equal(res.venue.governorate, "Ben Arous");
      assertMenuContains(res.venue.menu, /Caf[eé] Turc/i, 4000);
      assertMenuContains(res.venue.menu, /Brik/i, 8500);
      assertMenuContains(res.venue.menu, /Ojja/i, 16500);
    },
  },
  {
    id: "T3-06",
    tier: 3,
    area: "cross-feature",
    features: [8, 9, 14],
    title: "Maps Place -> Decoupled Playwright sidecar -> Structured Menu tab + Social links",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T3-06", 14);
      const tozeur = CORE_FIXTURE_VENUES.find((v) => v.key === "og-only-cafe");
      const res = await extractSource(tozeur.placeUrl, ctx.transport({ useSidecar: true }));
      assert.equal(res.ok, true);
      assert.equal(res.venue.governorate, "Tozeur");
      assert.ok(res.venue.menu.length >= 2);
      assert.ok(res.venue.socialLinks.instagram || res.venue.socialLinks.tiktok || res.venue.menu.length >= 3);
    },
  },
  {
    id: "T3-07",
    tier: 3,
    area: "cross-feature",
    features: [2, 6, 8, 14],
    title: "Noisy French/Arabic share text -> Universal parser -> Resolver -> Maps fetcher -> Governorate/City",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T3-07", 14);
      const res = await extractSource(
        "Regarde ce super restaurant à Sousse! (https://maps.app.goo.gl/kantaoui).",
        ctx.transport(),
      );
      assert.equal(res.ok, true);
      assert.equal(res.venue.governorate, "Sousse");
      assert.equal(res.venue.phone, "+21673224510");
    },
  },
  {
    id: "T3-08",
    tier: 3,
    area: "cross-feature",
    features: [3, 11, 13, 14],
    title: "Instagram /p/ embed -> Caption +216 phone + Linktree bio link -> PDF/Website Menu",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T3-08", 14);
      const res = await extractSource("https://www.instagram.com/p/BistroCarthage01/", ctx.transport());
      assert.equal(res.ok, true);
      assert.equal(res.venue.phone, "+21629445810");
      assert.equal(res.venue.governorate, "Tunis");
      assert.ok(res.venue.menu.length >= 4);
      assertMenuContains(res.venue.menu, /Couscous poisson/i, 38000);
    },
  },
  {
    id: "T3-09",
    tier: 3,
    area: "cross-feature",
    features: [3, 11, 14],
    title: "Instagram /reel/ embed -> Arabic/Darija caption prices (١٢٫٥ د.ت, 7d500) + Carousel OCR fallback",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T3-09", 14);
      const res = await extractSource(
        "https://www.instagram.com/reel/BistroReel01/",
        ctx.transport({ enableOcr: true }),
      );
      assert.equal(res.ok, true);
      assert.equal(res.venue.phone, "+21652000108");
      assert.ok(res.venue.menu.some((m) => m.priceMillimes === 12500 || m.priceMillimes === 7500 || m.priceMillimes === 6500));
    },
  },
  {
    id: "T3-10",
    tier: 3,
    area: "cross-feature",
    features: [11, 14],
    title: "Instagram profile -> 429 Auth Wall -> Directory fallback + recoverable instagram_auth_wall diagnostic",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T3-10", 14);
      const res = await extractSource("https://www.instagram.com/ratelimited_cafe_sousse/", ctx.transport());
      assert.ok(res.diagnostics.some((d) => /instagram_auth_wall|auth_wall/i.test(d.code)));
      const diag = res.diagnostics.find((d) => /instagram_auth_wall|auth_wall/i.test(d.code));
      assert.equal(diag.recoverable, true);
    },
  },
  {
    id: "T3-11",
    tier: 3,
    area: "cross-feature",
    features: [12, 13, 14],
    title: "TikTok profile @handle -> __UNIVERSAL_DATA_FOR_REHYDRATION__ -> bioLink (Linktree) -> Cross-platform Menu",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T3-11", 14);
      const res = await extractSource("https://www.tiktok.com/@patisserie_sfax_elbey", ctx.transport());
      assert.equal(res.ok, true);
      assert.equal(res.venue.governorate, "Sfax");
      assert.equal(res.venue.phone, "+21674412890");
      assertMenuContains(res.venue.menu, /Baklawa|Makroudh|Bambalouni/i);
    },
  },
  {
    id: "T3-12",
    tier: 3,
    area: "cross-feature",
    features: [6, 7, 12, 14],
    title: "TikTok short link (vt.tiktok.com) -> Redirect -> Photo Carousel (/photo/) -> imagePost OCR -> TND Menu",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T3-12", 14);
      const res = await extractSource("https://vt.tiktok.com/ZSBSPhoto01/", ctx.transport({ enableOcr: true }));
      assert.equal(res.ok, true);
      assert.equal(res.venue.phone, "+21658221900");
      assert.ok(res.venue.menu.length >= 2);
      assertMenuContains(res.venue.menu, /Express|Pignons|Bambalouni/i);
    },
  },
  {
    id: "T3-13",
    tier: 3,
    area: "cross-feature",
    features: [2, 12, 14],
    title: "TikTok profile challenge -> oEmbed fallback + Tunisia phone & governorate extraction",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T3-13", 14);
      const res = await extractSource("https://www.tiktok.com/@challenge_cafe_nabeul", ctx.transport());
      assert.equal(res.ok, true);
      assert.equal(res.venue.governorate, "Nabeul");
      assert.equal(res.venue.phone, "+21672285900");
    },
  },
  {
    id: "T3-14",
    tier: 3,
    area: "cross-feature",
    features: [13, 14],
    title: "Link-in-Bio (taplink.ws / lnksy.me) -> Maps link + WhatsApp +216 + PDF/Website menu enrichment",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T3-14", 14);
      const res = await extractSource("https://lnksy.me/lepiratesousse", ctx.transport());
      assert.equal(res.ok, true);
      assert.equal(res.venue.governorate, "Sousse");
      assert.equal(res.venue.phone, "+21673224510");
      assert.ok(res.venue.menu.length >= 2);
    },
  },
  {
    id: "T3-15",
    tier: 3,
    area: "cross-feature",
    features: [10, 13, 14],
    title: "Google Drive share link -> Direct PDF stream -> unpdf -> Menu with size variants (Moyenne/Grande)",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T3-15", 14);
      const res = await extractSource(
        "https://drive.google.com/file/d/MenuDarElJeld2026/view",
        ctx.transport(),
      );
      assert.equal(res.ok, true);
      assert.ok(res.venue.menu.length >= 4);
      assertMenuContains(res.venue.menu, /Couscous Agneau/i, 35000);
      const pizza = res.venue.menu.find((m) => /Pizza Margherita/i.test(m.name));
      assert.ok(pizza, "Expected Pizza Margherita from Drive PDF");
    },
  },
  {
    id: "T3-16",
    tier: 3,
    area: "cross-feature",
    features: [11, 13, 14],
    title: "Cross-platform cycle protection (IG -> Linktree -> back to IG/Maps) bounds hops and returns valid venue",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T3-16", 14);
      const t = ctx.transport();
      const res = await extractSource("https://www.instagram.com/p/CycleIg01/", t);
      assert.equal(res.ok, true);
      assert.ok(t.spy.calls <= 20, `Cycle protection failed to bound requests: ${t.spy.calls} calls`);
    },
  },
  {
    id: "T3-17",
    tier: 3,
    area: "cross-feature",
    features: [4, 8, 11, 12, 14],
    title: "3-Platform dedupe & merge (Maps + IG + TikTok) consolidates Dar El Medina into 1 canonical venue",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T3-17", 14);
      const { isSameVenue, mergeVenues } = await loadContract("lib/tunisia/dedupe.ts", ["isSameVenue", "mergeVenues"], "T3-17", 4);
      const rMaps = await extractSource("https://maps.app.goo.gl/DarElMedina5P", ctx.transport());
      const rIg = await extractSource("https://www.instagram.com/p/DarElMedina01/", ctx.transport());
      const rTt = await extractSource("https://www.tiktok.com/@darelmedina_tn", ctx.transport());
      assert.equal(rMaps.ok, true);
      assert.equal(rIg.ok, true);
      assert.equal(rTt.ok, true);
      assert.equal(isSameVenue(rMaps.venue, rIg.venue), true);
      assert.equal(isSameVenue(rMaps.venue, rTt.venue), true);
      const merged = mergeVenues(mergeVenues(rMaps.venue, rIg.venue), rTt.venue);
      assert.equal(merged.phone, "+21671555212");
      assert.ok(merged.socialLinks.instagram?.includes("darelmedina_tn"));
      assert.ok(merged.socialLinks.tiktok?.includes("darelmedina_tn"));
      assert.ok(merged.rating >= 4.5);
    },
  },
  {
    id: "T3-18",
    tier: 3,
    area: "cross-feature",
    features: [4, 14],
    title: "2-Platform bilingual geo+name dedupe & merge (Arabic Maps + French Website)",
    async run() {
      const { isSameVenue, mergeVenues } = await loadContract("lib/tunisia/dedupe.ts", ["isSameVenue", "mergeVenues"], "T3-18", 4);
      const arMaps = {
        name: "مقهى باب بحر",
        kind: "cafe",
        sourceUrl: "https://www.google.com/maps?cid=111",
        canonicalUrl: "https://www.google.com/maps?cid=111",
        platform: "google_maps",
        latitude: 34.7406,
        longitude: 10.7603,
        phone: "+21674000109",
        governorate: "Sfax",
        language: "ar",
        currency: "TND",
        photos: ["https://lh5.googleusercontent.com/p/sfax1=w1200"],
        gallery: [],
        reviews: [],
        socialLinks: {},
        menu: [],
        dedupeKeys: ["phone:+21674000109"],
        diagnostics: [],
      };
      const frWeb = {
        ...arMaps,
        name: "Café Bab Bhar",
        platform: "website",
        latitude: 34.7409,
        longitude: 10.7605,
        language: "fr",
        menu: [{ name: "Café Turc", category: "Cafés", priceMillimes: 4000, currency: "TND" }],
      };
      assert.equal(isSameVenue(arMaps, frWeb), true);
      const merged = mergeVenues(arMaps, frWeb);
      assert.equal(merged.menu.length, 1);
      assert.equal(merged.governorate, "Sfax");
    },
  },
  {
    id: "T3-19",
    tier: 3,
    area: "cross-feature",
    features: [3, 10, 14],
    title: "Website -> Broken HTML robots.txt (RFC 9309) -> Query-param menu -> Bilingual detectLanguage",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T3-19", 14);
      const res = await extractSource("https://robots-html-200.tn/", ctx.transport());
      assert.equal(res.ok, true);
      assert.equal(res.venue.language, "fr");
      assert.ok(res.venue.menu.length >= 2);
    },
  },
  {
    id: "T3-20",
    tier: 3,
    area: "cross-feature",
    features: [10, 14],
    title: "Website -> foodbooking.com/api/fb/* allowlist -> Structured menu extraction",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T3-20", 14);
      const res = await extractSource("https://www.foodbooking.com/api/fb/ennasr", ctx.transport());
      assert.equal(res.ok, true);
      assertMenuContains(res.venue.menu, /Pizza Margherita/i, 12000);
      assertMenuContains(res.venue.menu, /Pizza Fruits de Mer/i, 23500);
    },
  },
  {
    id: "T3-21",
    tier: 3,
    area: "cross-feature",
    features: [10, 14],
    title: "Orchestrator -> Vision LLM adapter fallback when website has only menu photo and OCR disabled",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T3-21", 14);
      const res = await extractSource(
        "https://vision-cafe.tn/",
        ctx.transport({
          enableOcr: false,
          visionApiKey: "sk-test-vision-key",
        }),
      );
      assert.equal(res.ok, true);
      assert.equal(res.venue.governorate, "Tunis");
      assert.equal(res.venue.phone, "+21671111222");
      assertMenuContains(res.venue.menu, /Pizza Tonnara|Ojja Merguez/i);
    },
  },
  {
    id: "T3-22",
    tier: 3,
    area: "cross-feature",
    features: [15, 16],
    title: "Discovery (Sousse) + BatchRunner: per-host rate limit + 429 retry recovery + 404 dead-letter isolation",
    async run(ctx) {
      const batchMod = await loadContract("lib/pipeline/batch-runner.ts", [["BatchRunner", "runBatch"]], "T3-22", 15);
      await withTempDir(async (outDir) => {
        const retry429 = CORE_FIXTURE_VENUES.find((v) => v.key === "retry-429-cafe");
        const summary = await invokeBatchRunner(
          batchMod,
          {
            jobId: "t3-22",
            inputs: [
              { id: "1", url: "https://maps.app.goo.gl/TwoHopPirate" },
              { id: "2", url: retry429.placeUrl },
              { id: "3", url: "https://www.google.com/maps/place/Not+Found+404/@36.8,10.1,17z" },
            ],
            outDir,
            concurrency: 2,
            maxRetries: 3,
            rateLimitPerHostMs: 25,
            transport: ctx.transport(),
          },
          "T3-22",
          15,
        );
        assert.equal(summary.total, 3);
        assert.equal(summary.succeeded, 2, `Expected retry-429 to recover -> 2 succeeded, got ${summary.succeeded}`);
        assert.equal(summary.failed, 1, `Expected 404 isolated in dead-letter -> 1 failed, got ${summary.failed}`);
        assert.ok(fs.existsSync(summary.deadLetterPath));
        const dlLines = fs.readFileSync(summary.deadLetterPath, "utf8").trim().split("\n").filter(Boolean);
        assert.equal(dlLines.length, 1);
      });
    },
  },
  {
    id: "T3-23",
    tier: 3,
    area: "cross-feature",
    features: [15],
    title: "BatchRunner -> Simulated mid-run crash -> --resume checkpoint continuation skips completed items",
    async run(ctx) {
      const batchMod = await loadContract("lib/pipeline/batch-runner.ts", [["BatchRunner", "runBatch"]], "T3-23", 15);
      await withTempDir(async (outDir) => {
        const inputs = [
          { id: "v1", url: "https://maps.app.goo.gl/CafeElAli" },
          { id: "v2", url: "https://maps.app.goo.gl/TwoHopPirate" },
          { id: "v3", url: "https://www.tiktok.com/@patisserie_sfax_elbey" },
          { id: "v4", url: "https://share.google/DarZarrouk01" },
        ];
        // Run first 2 items into outDir to simulate crash after half completion
        await invokeBatchRunner(
          batchMod,
          { jobId: "t3-23", inputs: inputs.slice(0, 2), outDir, concurrency: 1, transport: ctx.transport() },
          "T3-23",
          15,
        );
        ctx.fixture.reset();

        // Resume full 4-item list
        const resumed = await invokeBatchRunner(
          batchMod,
          { jobId: "t3-23", inputs, outDir, concurrency: 1, resume: true, transport: ctx.transport() },
          "T3-23",
          15,
        );
        const reqs = ctx.fixture.getRequests();
        assert.ok(
          !reqs.some((r) => r.originalHost === "maps.app.goo.gl" && r.pathname === "/CafeElAli"),
          "Resumed batch MUST NOT re-fetch already checkpointed v1",
        );
        assert.ok(resumed.succeeded >= 2);
      });
    },
  },
  {
    id: "T3-24",
    tier: 3,
    area: "cross-feature",
    features: [5, 17],
    title: "BatchRunner -> SQLite persistence (0004) -> Idempotent re-run -> CSV & JSONL export",
    async run(ctx) {
      const batchMod = await loadContract("lib/pipeline/batch-runner.ts", [["BatchRunner", "runBatch"]], "T3-24", 15);
      await withTempDir(async (dir) => {
        const sqlitePath = path.join(dir, "t3-24.sqlite");
        createMigratedDb(sqlitePath).db.close();
        const inputs = [
          { id: "1", url: "https://maps.app.goo.gl/CafeElAli" },
          { id: "2", url: "https://maps.app.goo.gl/TwoHopPirate" },
        ];
        const summary1 = await invokeBatchRunner(
          batchMod,
          { jobId: "t3-24-run1", inputs, outDir: path.join(dir, "out1"), sqlitePath, transport: ctx.transport() },
          "T3-24",
          17,
        );
        await invokeBatchRunner(
          batchMod,
          { jobId: "t3-24-run2", inputs, outDir: path.join(dir, "out2"), sqlitePath, transport: ctx.transport() },
          "T3-24",
          17,
        );

        const verify = openSqlite(sqlitePath);
        try {
          const count = verify.prepare("SELECT COUNT(*) as c FROM venues").get().c;
          assert.equal(count, 2, `Idempotent re-run must keep exact 2 venues, got ${count}`);
          assert.deepEqual(checkForeignKeyIntegrity(verify), []);
        } finally {
          verify.close();
        }

        assert.ok(fs.existsSync(summary1.outputJsonlPath), "Expected JSONL output from BatchRunner");
        const csvOut = path.join(dir, "t3-24.csv");
        const expRes = await runTunisiaCli(["export", "--input", sqlitePath, "--format", "csv", "--out", csvOut], {
          testId: "T3-24",
          featureNum: 17,
        });
        assert.equal(expRes.code, 0, `CLI export csv from SQLite failed: ${expRes.stderr}`);
        assert.ok(fs.readFileSync(csvOut, "utf8").includes("El Ali"));
      });
    },
  },
  {
    id: "T3-25",
    tier: 3,
    area: "cross-feature",
    features: [1, 17],
    title: "CLI `node scripts/tunisia-ingest.mjs extract` -> Output JSON validated against ExtractedVenue Zod schema",
    async run(ctx) {
      const schemaMod = await loadContract(
        "lib/schema/venue-ingestion.ts",
        [["ExtractionResultSchema", "extractionResultSchema", "ExtractionResult"]],
        "T3-25",
        1,
      );
      const schema = pickExport(
        schemaMod,
        ["ExtractionResultSchema", "extractionResultSchema", "ExtractionResult"],
        "lib/schema/venue-ingestion.ts",
        "T3-25",
        1,
      );
      const res = await runTunisiaCli(["extract", "https://maps.app.goo.gl/CafeElAli"], {
        fixtureBaseUrl: ctx.fixture.baseUrl,
        usePreload: true,
      });
      assert.equal(res.code, 0, `CLI extract failed: ${res.stderr}`);
      const parsed = schema.parse(JSON.parse(res.stdout));
      assert.equal(parsed.ok, true);
      assert.equal(parsed.venue.name, "Café El Ali");
      assert.equal(parsed.venue.governorate, "Tunis");
    },
  },
  {
    id: "T3-26",
    tier: 3,
    area: "cross-feature",
    features: [5, 18],
    title: "Web API (POST /api/source-preview + POST/GET /api/batch-import) -> Enriched DB -> Storefront /s/[slug]",
    async run(ctx) {
      const { db } = createMigratedDb(":memory:");
      let previewJson;
      try {
        const session = seedAdminSession(db);
        const previewRes = await invokeApiRoute({
          routeFile: "app/api/source-preview/route.ts",
          method: "POST",
          urlPath: "/api/source-preview",
          body: { source: "https://matam-almedina.tn/" },
          transportFetch: ctx.transport().fetch,
          db,
          testId: "T3-26",
          featureNum: 18,
        });
        assert.equal(previewRes.status, 200);
        previewJson = await previewRes.json();
        assert.equal(previewJson.venue.language, "ar");

        const batchRes = await invokeApiRoute({
          routeFile: "app/api/batch-import/route.ts",
          method: "POST",
          urlPath: "/api/batch-import",
          headers: { cookie: session.cookieHeader },
          body: { urls: ["https://matam-almedina.tn/"], governorate: "Kairouan" },
          transportFetch: ctx.transport().fetch,
          db,
          testId: "T3-26",
          featureNum: 18,
        });
        assert.ok(batchRes.status === 200 || batchRes.status === 201 || batchRes.status === 202);
      } finally {
        db.close();
      }
      const { baseUrl, slug } = await ensureStorefrontVenue(
        {
          ...DEFAULT_STOREFRONT_VENUES.ar,
          ...fromExtractedVenue(previewJson.venue, "matam-almedina-kairouan"),
        },
        { testId: "T3-26", featureNum: 18 },
      );
      const sfRes = await fetch(`${baseUrl}/s/${encodeURIComponent(slug)}`);
      assert.equal(sfRes.status, 200, `Expected 200 from /s/${slug}, got ${sfRes.status}`);
      assert.match(await sfRes.text(), /dir="rtl"/i);
    },
  },
];
