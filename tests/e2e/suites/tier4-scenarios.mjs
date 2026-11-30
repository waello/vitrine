/**
 * Tier 4: Real-World Multi-Governorate Tunisia Application Workloads (12 tests: T4-01 .. T4-12).
 * Full end-to-end pipelines validating the exact mission from ORIGINAL_REQUEST.md at Tunisia scale.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadContract } from "../lib/contract-loader.mjs";
import { createMigratedDb, openSqlite, checkForeignKeyIntegrity } from "../lib/sqlite-helper.mjs";
import {
  ALL_24_GOV_VENUES,
  CORE_FIXTURE_VENUES,
} from "../lib/tunisia-fixtures.mjs";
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
  assertMenuContains,
} from "../lib/suite-helpers.mjs";

export const TIER4_TESTS = [
  {
    id: "T4-01",
    tier: 4,
    area: "tunisia-workloads",
    features: [2, 3, 4, 6, 7, 8, 10, 11, 13, 14, 17],
    title: "Grand Tunis Cafe & Pizzeria Pipeline (Tunis, Ariana, Ben Arous, Manouba): 6 inputs -> 5 deduped venues -> SQLite + CSV",
    async run(ctx) {
      const batchMod = await loadContract("lib/pipeline/batch-runner.ts", [["BatchRunner", "runBatch"]], "T4-01", 15);

      const mourouj = CORE_FIXTURE_VENUES.find((v) => v.key === "cafe-mourouj");
      const manouba = CORE_FIXTURE_VENUES.find((v) => v.key === "dar-manouba");

      await withTempDir(async (dir) => {
        const sqlitePath = path.join(dir, "grand-tunis.sqlite");
        createMigratedDb(sqlitePath).db.close();
        const outDir = path.join(dir, "out");

        const summary = await invokeBatchRunner(
          batchMod,
          {
            jobId: "t4-01-grand-tunis",
            inputs: [
              { id: "1", url: "https://maps.app.goo.gl/CafeElAli" }, // Tunis
              { id: "2", url: "https://maps.app.goo.gl/BistroCarthageTN" }, // Tunis (dup A)
              { id: "3", url: "https://www.instagram.com/p/BistroCarthage01/" }, // Tunis (dup B -> merges with 2!)
              { id: "4", url: "https://www.foodbooking.com/api/fb/ennasr" }, // Ariana
              { id: "5", url: mourouj.placeUrl }, // Ben Arous
              { id: "6", url: manouba.placeUrl }, // Manouba
            ],
            outDir,
            sqlitePath,
            concurrency: 3,
            transport: ctx.transport({ enableOcr: true }),
          },
          "T4-01",
          15,
        );

        assert.equal(summary.total, 6);
        assert.equal(summary.failed, 0);
        assert.ok(summary.mergedCount >= 1 || summary.skippedDuplicates >= 1, "Bistro Carthage Maps+IG must deduplicate");

        const db = openSqlite(sqlitePath);
        try {
          const rows = db.prepare("SELECT * FROM venues").all();
          assert.equal(rows.length, 5, `Expected 5 canonical Grand Tunis venues after dedupe, got ${rows.length}`);
          const govs = new Set(rows.map((r) => String(r.governorate || "")));
          for (const g of ["Tunis", "Ariana", "Ben Arous", "Manouba"]) {
            assert.ok(govs.has(g), `Missing Grand Tunis governorate ${g}; got ${[...govs].join(", ")}`);
          }
          assert.deepEqual(checkForeignKeyIntegrity(db), []);
        } finally {
          db.close();
        }

        const csvPath = path.join(dir, "grand-tunis.csv");
        const expRes = await runTunisiaCli(
          ["export", "--input", summary.outputJsonlPath, "--format", "csv", "--out", csvPath],
          { testId: "T4-01", featureNum: 17 },
        );
        assert.equal(expRes.code, 0, `CLI export csv failed: ${expRes.stderr}`);
        const csvText = fs.readFileSync(csvPath, "utf8");
        assert.ok(csvText.includes("Bistro Carthage"), "Exported CSV missing Bistro Carthage");
        assert.ok(csvText.includes("El Ali"), "Exported CSV missing Café El Ali");
      });
    },
  },
  {
    id: "T4-02",
    tier: 4,
    area: "tunisia-workloads",
    features: [2, 3, 6, 8, 9, 10, 12, 13, 14],
    title: "Cap Bon & Sahel Coastal Corridor (Nabeul/Hammamet, Sousse/Kantaoui, Monastir): me-qr, TikTok OCR, IG reel, variants & selon arrivage",
    async run(ctx) {
      const batchMod = await loadContract("lib/pipeline/batch-runner.ts", [["BatchRunner", "runBatch"]], "T4-02", 15);
      await withTempDir(async (dir) => {
        const sqlitePath = path.join(dir, "sahel.sqlite");
        createMigratedDb(sqlitePath).db.close();
        const summary = await invokeBatchRunner(
          batchMod,
          {
            jobId: "t4-02-sahel",
            inputs: [
              { id: "hammamet", url: "https://me-qr.com/l/hammamet-menu" },
              { id: "sousse", url: "https://www.tiktok.com/@kantaoui_cafe/photo/7345678901234567899" },
              { id: "monastir", url: "https://www.instagram.com/reel/BistroReel01/" },
            ],
            outDir: path.join(dir, "out"),
            sqlitePath,
            concurrency: 2,
            transport: ctx.transport({ enableOcr: true }),
          },
          "T4-02",
          15,
        );
        assert.equal(summary.succeeded, 3);
        assert.equal(summary.failed, 0);
        const venues = fs
          .readFileSync(summary.outputJsonlPath, "utf8")
          .trim()
          .split("\n")
          .map((l) => JSON.parse(l));
        const govs = new Set(venues.map((v) => v.governorate));
        for (const g of ["Nabeul", "Sousse", "Monastir"]) {
          assert.ok(govs.has(g), `Expected governorate ${g} in Sahel corridor`);
        }
        const hammamet = venues.find((v) => v.governorate === "Nabeul");
        const fish = hammamet.menu.find((m) => /Loup/i.test(m.name));
        assert.ok(fish && fish.priceMillimes === null && /poids/i.test(String(fish.priceText || "")));
        const monastir = venues.find((v) => v.governorate === "Monastir");
        assert.ok(monastir, "Expected Monastir venue in Sahel corridor");
        assert.equal(monastir.phone, "+21652000108", "Monastir venue phone must remain isolated from Tunis");
        assert.ok(Array.isArray(monastir.menu) && monastir.menu.length >= 2, "Monastir venue must have extracted menu items");
      });
    },
  },
  {
    id: "T4-03",
    tier: 4,
    area: "tunisia-workloads",
    features: [2, 3, 8, 10, 11, 14],
    title: "Sfax & Southern Culinary Heritage (Sfax, Gabes, Medenine/Djerba, Tozeur): Arabic RTL, Arabic-Indic millimes & Sidecar",
    async run(ctx) {
      const batchMod = await loadContract("lib/pipeline/batch-runner.ts", [["BatchRunner", "runBatch"]], "T4-03", 15);
      const sfax = CORE_FIXTURE_VENUES[3];
      const djerba = CORE_FIXTURE_VENUES[5];
      const tozeur = CORE_FIXTURE_VENUES.find((v) => v.key === "og-only-cafe");
      const gabes = ALL_24_GOV_VENUES.find((v) => v.governorate === "Gabes");

      await withTempDir(async (dir) => {
        const summary = await invokeBatchRunner(
          batchMod,
          {
            jobId: "t4-03-south",
            inputs: [
              { id: "sfax", url: sfax.placeUrl },
              { id: "gabes", url: gabes.placeUrl },
              { id: "djerba", url: djerba.shortUrl },
              { id: "tozeur", url: tozeur.placeUrl },
              { id: "kairouan-ar", url: "https://www.instagram.com/p/MatamKairouanAR/" },
            ],
            outDir: path.join(dir, "out"),
            concurrency: 3,
            transport: ctx.transport({ useSidecar: true }),
          },
          "T4-03",
          15,
        );
        assert.equal(summary.succeeded, 5);
        const venues = fs
          .readFileSync(summary.outputJsonlPath, "utf8")
          .trim()
          .split("\n")
          .map((l) => JSON.parse(l));
        const arVenue = venues.find((v) => v.governorate === "Kairouan");
        assert.equal(arVenue.language, "ar");
        assertMenuContains(arVenue.menu, /كسكسي/, 35000);
        const govs = new Set(venues.map((v) => v.governorate));
        for (const g of ["Sfax", "Gabes", "Medenine", "Tozeur", "Kairouan"]) {
          assert.ok(govs.has(g), `Expected governorate ${g}`);
        }
      });
    },
  },
  {
    id: "T4-04",
    tier: 4,
    area: "tunisia-workloads",
    features: [2, 3, 8, 9, 10, 12, 13, 14],
    title: "Northern & Historic Cafes (Bizerte & Kairouan): TikTok -> Linktree -> Drive PDF + Maps OCR & Makroudh variants",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T4-04", 14);
      const bizerte = await extractSource("https://www.tiktok.com/@bizerte_vieux_port", ctx.transport({ enableOcr: true }));
      assert.equal(bizerte.ok, true);
      assert.equal(bizerte.venue.governorate, "Bizerte");
      assert.equal(bizerte.venue.phone, "+21672431500");
      assertMenuContains(bizerte.venue.menu, /Express|Capucin|Couscous/i);

      const kairouan = await extractSource("https://matam-almedina.tn/", ctx.transport());
      assert.equal(kairouan.ok, true);
      assert.equal(kairouan.venue.governorate, "Kairouan");
      assertMenuContains(kairouan.venue.menu, /مقروض/, 8000);
    },
  },
  {
    id: "T4-05",
    tier: 4,
    area: "tunisia-workloads",
    features: [2, 8, 11, 14, 15, 16],
    title: "Nationwide 24-Governorate Concurrent Batch with Chaos Injection (429/503 retries, 404, IG wall, SSRF)",
    async run(ctx) {
      const batchMod = await loadContract("lib/pipeline/batch-runner.ts", [["BatchRunner", "runBatch"]], "T4-05", 15);
      const retry429 = CORE_FIXTURE_VENUES.find((v) => v.key === "retry-429-cafe");

      const inputs = [
        ...ALL_24_GOV_VENUES.map((v, i) => ({ id: `gov-${i + 1}`, url: v.placeUrl })),
        { id: "chaos-retry-429", url: retry429.placeUrl },
        { id: "chaos-retry-503", url: "https://www.google.com/maps/place/Retry+503+Cafe/@36.8,10.1,17z/data=!1s0x125544ec100d0d53:0x40c1e34b0d2f3f53" },
        { id: "chaos-404", url: "https://www.google.com/maps/place/Not+Found+404/@36.8,10.1,17z" },
        { id: "chaos-ig-wall", url: "https://www.instagram.com/ratelimited_cafe_sousse/" },
        { id: "chaos-ssrf", url: "http://169.254.169.254/latest/meta-data/" },
      ];

      await withTempDir(async (outDir) => {
        const t = ctx.transport();
        const summary = await invokeBatchRunner(
          batchMod,
          {
            jobId: "t4-05-nationwide-24",
            inputs,
            outDir,
            concurrency: 4,
            maxRetries: 3,
            rateLimitPerHostMs: 10,
            transport: t,
          },
          "T4-05",
          15,
        );
        assert.equal(summary.total, 29);
        assert.ok(summary.succeeded >= 25, `Expected all 24 govs + retries to succeed, got ${summary.succeeded}`);
        assert.ok(summary.failed >= 2, `Expected 404/SSRF/wall isolated in dead-letter, got ${summary.failed}`);
        assert.equal(
          Object.keys(summary.byGovernorate).length,
          24,
          `Expected all 24 Tunisian governorates in summary.byGovernorate, got ${Object.keys(summary.byGovernorate).length}`,
        );
        assert.ok(
          !t.spy.urls.some((u) => u.includes("169.254.169.254")),
          "SSRF URL inside nationwide batch must NEVER be fetched!",
        );
      });
    },
  },
  {
    id: "T4-06",
    tier: 4,
    area: "tunisia-workloads",
    features: [4, 14, 15, 17],
    title: "Crash-Safe Resumable Batch (--resume): 16 venues abort after 8, resume skips completed & merges cross-checkpoint dup",
    async run(ctx) {
      const batchMod = await loadContract("lib/pipeline/batch-runner.ts", [["BatchRunner", "runBatch"]], "T4-06", 15);
      const first15 = ALL_24_GOV_VENUES.slice(0, 15).map((v, i) => ({ id: `v-${i + 1}`, url: v.placeUrl }));
      // 16th item duplicates item 1 across the checkpoint boundary via CID!
      const all16 = [
        ...first15,
        { id: "v-16-dup", url: `https://www.google.com/maps?cid=${ALL_24_GOV_VENUES[0].cid}` },
      ];

      await withTempDir(async (dir) => {
        const outDir = path.join(dir, "out");
        const sqlitePath = path.join(dir, "resumed.sqlite");
        createMigratedDb(sqlitePath).db.close();

        // Phase 1: run first 8 items
        await invokeBatchRunner(
          batchMod,
          {
            jobId: "t4-06-resume",
            inputs: all16.slice(0, 8),
            outDir,
            sqlitePath,
            concurrency: 2,
            transport: ctx.transport(),
          },
          "T4-06",
          15,
        );
        const checkpointLines = fs
          .readFileSync(path.join(outDir, "checkpoint.jsonl"), "utf8")
          .trim()
          .split("\n")
          .filter(Boolean);
        assert.equal(checkpointLines.length, 8);

        ctx.fixture.reset();

        // Phase 2: resume all 16 items
        await invokeBatchRunner(
          batchMod,
          {
            jobId: "t4-06-resume",
            inputs: all16,
            outDir,
            sqlitePath,
            concurrency: 2,
            resume: true,
            transport: ctx.transport(),
          },
          "T4-06",
          15,
        );

        const reqs = ctx.fixture.getRequests();
        // Item #2 (index 1, gov-ariana) should NOT be re-fetched after resume
        assert.ok(
          !reqs.some((r) => r.originalUrl.includes(ALL_24_GOV_VENUES[1].ftid)),
          "Checkpointed item #2 was re-fetched on --resume!",
        );

        const db = openSqlite(sqlitePath);
        try {
          const count = db.prepare("SELECT COUNT(*) as c FROM venues").get().c;
          assert.equal(count, 15, `Expected 15 unique venues (16 minus 1 cross-checkpoint dup), got ${count}`);
        } finally {
          db.close();
        }
      });
    },
  },
  {
    id: "T4-07",
    tier: 4,
    area: "tunisia-workloads",
    features: [4, 5, 14, 17],
    title: "Day-1 vs Day-2 Idempotent Re-Ingestion & Incremental Enrichment into SQLite",
    async run(ctx) {
      const batchMod = await loadContract("lib/pipeline/batch-runner.ts", [["BatchRunner", "runBatch"]], "T4-07", 15);
      const day1Venues = ALL_24_GOV_VENUES.slice(0, 9);
      const bistro = CORE_FIXTURE_VENUES[1];

      await withTempDir(async (dir) => {
        const sqlitePath = path.join(dir, "incremental.sqlite");
        createMigratedDb(sqlitePath).db.close();

        // Day 1: 10 venues from Maps
        await invokeBatchRunner(
          batchMod,
          {
            jobId: "day1",
            inputs: [
              ...day1Venues.map((v, i) => ({ id: `d1-${i}`, url: v.placeUrl })),
              { id: "d1-bistro", url: bistro.placeUrl },
            ],
            outDir: path.join(dir, "day1"),
            sqlitePath,
            concurrency: 3,
            transport: ctx.transport(),
          },
          "T4-07",
          17,
        );

        // Day 2: re-ingest same 9 + Bistro Carthage via Instagram post
        await invokeBatchRunner(
          batchMod,
          {
            jobId: "day2",
            inputs: [
              ...day1Venues.map((v, i) => ({ id: `d2-${i}`, url: `https://www.google.com/maps?cid=${v.cid}` })),
              { id: "d2-bistro-ig", url: "https://www.instagram.com/p/BistroCarthage01/" },
            ],
            outDir: path.join(dir, "day2"),
            sqlitePath,
            concurrency: 3,
            transport: ctx.transport(),
          },
          "T4-07",
          17,
        );

        const db = openSqlite(sqlitePath);
        try {
          const vCount = db.prepare("SELECT COUNT(*) as c FROM venues").get().c;
          assert.equal(vCount, 10, `Expected exact 10 unique venues after Day-1 + Day-2 upsert, got ${vCount}`);
          const mCount = db.prepare("SELECT COUNT(*) as c FROM menu").get().c;
          assert.ok(mCount >= 10, `Expected enriched menu items persisted in SQLite, got ${mCount}`);
          assert.deepEqual(checkForeignKeyIntegrity(db), []);
        } finally {
          db.close();
        }
      });
    },
  },
  {
    id: "T4-08",
    tier: 4,
    area: "tunisia-workloads",
    features: [1, 2, 3, 14, 15, 16, 17],
    title: "End-to-End Tunisia CLI Production Pipeline (discover -> batch --sqlite --export-csv -> export --format json)",
    async run(ctx) {
      await withTempDir(async (dir) => {
        const seedsFile = path.join(dir, "seeds.jsonl");
        const r1 = await runTunisiaCli(["discover", "--governorate", "all", "--out", seedsFile]);
        assert.equal(r1.code, 0, `discover failed: ${r1.stderr}`);
        assert.ok(fs.readFileSync(seedsFile, "utf8").trim().split("\n").length >= 24);

        const batchCsv = path.join(dir, "batch.csv");
        fs.writeFileSync(
          batchCsv,
          [
            "url,governorate",
            "https://maps.app.goo.gl/CafeElAli,Tunis",
            "https://maps.app.goo.gl/TwoHopPirate,Sousse",
            "https://matam-almedina.tn/,Kairouan",
          ].join("\n") + "\n",
        );

        const outDir = path.join(dir, "batch-out");
        const sqlitePath = path.join(dir, "tunisia.sqlite");
        const r2 = await runTunisiaCli(
          [
            "batch",
            "--input",
            batchCsv,
            "--out",
            outDir,
            "--sqlite",
            sqlitePath,
            "--export-csv",
            "--concurrency",
            "3",
            "--max-retries",
            "2",
          ],
          { fixtureBaseUrl: ctx.fixture.baseUrl, usePreload: true },
        );
        assert.equal(r2.code, 0, `batch failed: ${r2.stderr}`);
        for (const f of ["venues.jsonl", "venues.csv", "checkpoint.jsonl", "summary.json"]) {
          assert.ok(fs.existsSync(path.join(outDir, f)), `Missing expected CLI batch artifact: ${f}`);
        }
        assert.ok(fs.existsSync(sqlitePath), "Missing expected SQLite DB file");

        const catalogJson = path.join(dir, "catalog.json");
        const r3 = await runTunisiaCli([
          "export",
          "--input",
          sqlitePath,
          "--format",
          "json",
          "--out",
          catalogJson,
        ]);
        assert.equal(r3.code, 0, `export failed: ${r3.stderr}`);
        const catalog = JSON.parse(fs.readFileSync(catalogJson, "utf8"));
        const records = Array.isArray(catalog) ? catalog : catalog?.venues;
        assert.ok(Array.isArray(records) && records.length === 3, `Expected 3 exported venues, got ${records?.length}`);
        assert.ok(JSON.stringify(catalog).includes("مطعم المدينة"), "UTF-8 Arabic text lost in CLI pipeline round-trip");
      });
    },
  },
  {
    id: "T4-09",
    tier: 4,
    area: "tunisia-workloads",
    features: [4, 6, 7, 8, 11, 12, 13, 14, 15],
    title: "5-Platform Single-Venue Identity Resolution ('Dar El Medina': Maps short, Maps ftid, IG, TikTok, Linktree -> 1 venue)",
    async run(ctx) {
      const batchMod = await loadContract("lib/pipeline/batch-runner.ts", [["BatchRunner", "runBatch"]], "T4-09", 15);
      const dar = CORE_FIXTURE_VENUES.find((v) => v.key === "dar-el-medina-5p");
      await withTempDir(async (dir) => {
        const sqlitePath = path.join(dir, "5p.sqlite");
        createMigratedDb(sqlitePath).db.close();
        const summary = await invokeBatchRunner(
          batchMod,
          {
            jobId: "t4-09-5p",
            inputs: [
              { id: "p1", url: dar.shortUrl },
              { id: "p2", url: `https://www.google.com/maps?ftid=${dar.ftid}` },
              { id: "p3", url: "https://www.instagram.com/p/DarElMedina01/" },
              { id: "p4", url: "https://www.tiktok.com/@darelmedina_tn" },
              { id: "p5", url: "https://linktr.ee/darelmedina" },
            ],
            outDir: path.join(dir, "out"),
            sqlitePath,
            concurrency: 2,
            transport: ctx.transport(),
          },
          "T4-09",
          15,
        );
        assert.equal(summary.total, 5);
        assert.equal(summary.failed, 0);
        assert.ok(summary.mergedCount + summary.skippedDuplicates >= 4, "5 inputs for same venue must consolidate");

        const db = openSqlite(sqlitePath);
        try {
          const rows = db.prepare("SELECT * FROM venues").all();
          assert.equal(rows.length, 1, `Expected 1 consolidated canonical venue, got ${rows.length}`);
        } finally {
          db.close();
        }
      });
    },
  },
  {
    id: "T4-10",
    tier: 4,
    area: "tunisia-workloads",
    features: [14, 18],
    title: "Multilingual Storefront & Preview Lifecycle (Arabic RTL Kairouan, French La Marsa, English Djerba)",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T4-10", 14);
      const ar = await extractSource("https://matam-almedina.tn/", ctx.transport());
      const fr = await extractSource("https://cafe-el-ali.tn/", ctx.transport());
      const en = await extractSource("https://cafe-des-nattes.tn/", ctx.transport());
      assert.equal(ar.venue.language, "ar");
      assert.equal(fr.venue.language, "fr");
      assert.equal(en.venue.language, "en");

      const arSeeded = await ensureStorefrontVenue(
        { ...DEFAULT_STOREFRONT_VENUES.ar, ...fromExtractedVenue(ar.venue, "matam-almedina-kairouan") },
        { testId: "T4-10", featureNum: 18 },
      );
      const frSeeded = await ensureStorefrontVenue(
        { ...DEFAULT_STOREFRONT_VENUES.fr, ...fromExtractedVenue(fr.venue, "cafe-el-ali") },
        { testId: "T4-10", featureNum: 18 },
      );
      const enSeeded = await ensureStorefrontVenue(
        { ...DEFAULT_STOREFRONT_VENUES.en, ...fromExtractedVenue(en.venue, "cafe-des-nattes-djerba") },
        { testId: "T4-10", featureNum: 18 },
      );

      const [arRes, frRes, enRes] = await Promise.all([
        fetch(`${arSeeded.baseUrl}/s/${encodeURIComponent(arSeeded.slug)}`),
        fetch(`${frSeeded.baseUrl}/s/${encodeURIComponent(frSeeded.slug)}`),
        fetch(`${enSeeded.baseUrl}/s/${encodeURIComponent(enSeeded.slug)}`),
      ]);
      assert.equal(arRes.status, 200);
      assert.equal(frRes.status, 200);
      assert.equal(enRes.status, 200);

      const [arHtml, frHtml, enHtml] = await Promise.all([arRes.text(), frRes.text(), enRes.text()]);
      assert.match(arHtml, /lang="ar"/i);
      assert.match(arHtml, /dir="rtl"/i);
      assert.match(frHtml, /lang="fr"/i);
      assert.match(enHtml, /lang="en"/i);
    },
  },
  {
    id: "T4-11",
    tier: 4,
    area: "tunisia-workloads",
    features: [5, 10, 14, 17],
    title: "High-Volume Salon de Thé / Patisserie Menu (180 items with variants -> SQLite -> CSV/JSONL, cap 500)",
    async run(ctx) {
      const batchMod = await loadContract("lib/pipeline/batch-runner.ts", [["BatchRunner", "runBatch"]], "T4-11", 17);

      await withTempDir(async (dir) => {
        const dbPath = path.join(dir, "high-vol.sqlite");
        createMigratedDb(dbPath).db.close();
        const outDir = path.join(dir, "out");

        const summary = await invokeBatchRunner(
          batchMod,
          {
            jobId: "t4-11-high-vol",
            inputs: [{ id: "grand-palais", url: "https://grand-palais-ariana.tn/menu-180" }],
            outDir,
            sqlitePath: dbPath,
            concurrency: 1,
            transport: ctx.transport(),
          },
          "T4-11",
          17,
        );
        assert.equal(summary.succeeded, 1);
        assert.equal(summary.failed, 0);

        const venues = fs
          .readFileSync(summary.outputJsonlPath, "utf8")
          .trim()
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l));
        assert.equal(venues.length, 1);
        const venue = venues[0];
        assert.ok(
          venue.menu.length >= 160 && venue.menu.length <= 180,
          `Expected ~180 items (above old 100 cap), got ${venue.menu.length}`,
        );
        assert.ok(venue.menu.every((m) => m.priceMillimes === null || Number.isInteger(m.priceMillimes)));

        const db = openSqlite(dbPath);
        try {
          const rows = db.prepare("SELECT * FROM menu ORDER BY sort_order ASC").all();
          assert.equal(rows.length, venue.menu.length, `Expected ${venue.menu.length} menu rows in SQLite, got ${rows.length}`);
          assert.ok(
            rows.some((r) => r.variants_json && String(r.variants_json).includes("Grand")),
            "Expected variants_json with 'Grand' persisted in SQLite",
          );
          assert.deepEqual(checkForeignKeyIntegrity(db), []);
        } finally {
          db.close();
        }

        const csvPath = path.join(dir, "high-vol.csv");
        const expRes = await runTunisiaCli(["export", "--input", dbPath, "--format", "csv", "--out", csvPath], {
          testId: "T4-11",
          featureNum: 17,
        });
        assert.equal(expRes.code, 0, `CLI export csv failed: ${expRes.stderr}`);
        assert.ok(fs.readFileSync(csvPath, "utf8").includes("Grand Palais"));
      });
    },
  },
  {
    id: "T4-12",
    tier: 4,
    area: "tunisia-workloads",
    features: [1, 5, 14, 18],
    title: "Admin Batch Import API & Diagnostics Triage End-to-End (POST/GET /api/batch-import + JSON/CSV export)",
    async run(ctx) {
      const { db } = createMigratedDb(":memory:");
      try {
        const session = seedAdminSession(db);
        const postRes = await invokeApiRoute({
          routeFile: "app/api/batch-import/route.ts",
          method: "POST",
          urlPath: "/api/batch-import",
          headers: { cookie: session.cookieHeader },
          body: {
            name: "Admin Diagnostics Triage",
            urls: [
              "https://maps.app.goo.gl/CafeElAli",
              "https://www.tiktok.com/@patisserie_sfax_elbey",
              "https://www.instagram.com/ratelimited_cafe_sousse/",
              "http://169.254.169.254/latest/meta-data/",
              "https://maps.app.goo.gl/CafeElAli",
            ],
          },
          transportFetch: ctx.transport().fetch,
          db,
          testId: "T4-12",
          featureNum: 18,
        });
        assert.ok(postRes.status === 200 || postRes.status === 201 || postRes.status === 202);
        const { jobId, total } = await postRes.json();
        assert.ok(jobId);
        assert.equal(total, 5);

        const jobRow = db.prepare("SELECT * FROM import_jobs WHERE id = ?").get(jobId);
        assert.ok(jobRow, "import_jobs row must exist in DB");
        const itemRows = db.prepare("SELECT * FROM import_job_items WHERE job_id = ?").all(jobId);
        assert.equal(itemRows.length, 5, "import_job_items must contain all 5 submitted rows");

        const jsonRes = await invokeApiRoute({
          routeFile: "app/api/batch-import/route.ts",
          method: "GET",
          urlPath: `/api/batch-import?jobId=${encodeURIComponent(jobId)}&format=json`,
          headers: { cookie: session.cookieHeader },
          transportFetch: ctx.transport().fetch,
          db,
          testId: "T4-12",
          featureNum: 18,
        });
        assert.equal(jsonRes.status, 200);

        const csvRes = await invokeApiRoute({
          routeFile: "app/api/batch-import/route.ts",
          method: "GET",
          urlPath: `/api/batch-import?jobId=${encodeURIComponent(jobId)}&format=csv`,
          headers: { cookie: session.cookieHeader },
          transportFetch: ctx.transport().fetch,
          db,
          testId: "T4-12",
          featureNum: 18,
        });
        assert.equal(csvRes.status, 200);
        assert.ok((await csvRes.text()).includes(","));
      } finally {
        db.close();
      }
    },
  },
];
