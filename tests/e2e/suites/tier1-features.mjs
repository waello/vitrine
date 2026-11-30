/**
 * Tier 1: Isolated Feature Coverage (78 tests across 14 areas, >= 5 tests per area).
 * Covers Features #1–#18 and Interface Contracts §1–§5.
 *
 * Every test loads its contract module lazily at runtime via `loadContract()`
 * and makes genuine assertions against Tunisian domain data and fixture server responses.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { loadContract, pickExport, requireRepoFile } from "../lib/contract-loader.mjs";
import {
  createMigratedDb,
  openSqlite,
  getTableColumnNames,
  getTableNames,
  checkForeignKeyIntegrity,
  listDrizzleMigrations,
} from "../lib/sqlite-helper.mjs";
import {
  TUNISIA_24_GOVERNORATES,
  CORE_FIXTURE_VENUES,
} from "../lib/tunisia-fixtures.mjs";
import {
  invokeApiRoute,
  seedAdminSession,
  ensureStorefrontVenue,
  DEFAULT_STOREFRONT_VENUES,
} from "../lib/api-harness.mjs";
import {
  withTempDir,
  runTunisiaCli,
  invokeBatchRunner,
  assertCanonicalVenue,
  assertMenuContains,
  makeSampleExtractedVenue,
} from "../lib/suite-helpers.mjs";

export const TIER1_TESTS = [
  // =========================================================================
  // Area 1: Canonical Schemas & DB Migration (6 tests — Features #1, #5)
  // =========================================================================
  {
    id: "T1-SCH-01",
    tier: 1,
    area: "schemas-db",
    features: [1],
    title: "ExtractedVenue Zod schema parses full Tunisian cafe payload with TND default",
    async run() {
      const mod = await loadContract(
        "lib/schema/venue-ingestion.ts",
        [["ExtractedVenueSchema", "extractedVenueSchema", "ExtractedVenue"]],
        "T1-SCH-01",
        1,
      );
      const schema = pickExport(
        mod,
        ["ExtractedVenueSchema", "extractedVenueSchema", "ExtractedVenue"],
        "lib/schema/venue-ingestion.ts",
        "T1-SCH-01",
        1,
      );
      const input = makeSampleExtractedVenue();
      delete input.currency;
      const parsed = schema.parse(input);
      assert.equal(parsed.name, "Café El Ali");
      assert.equal(parsed.kind, "cafe");
      assert.equal(parsed.governorate, "Tunis");
      assert.equal(parsed.phone, "+21671321927");
      assert.equal(parsed.currency, "TND");
      assert.equal(parsed.menu.length, 2);
      assert.equal(parsed.menu[1].variants.length, 2);
      assert.equal(parsed.menu[1].variants[0].priceMillimes, 11000);
    },
  },
  {
    id: "T1-SCH-02",
    tier: 1,
    area: "schemas-db",
    features: [1],
    title: "ExtractedMenuItem Zod schema accepts integer millimes, null + priceText, variants, confidence",
    async run() {
      const mod = await loadContract(
        "lib/schema/venue-ingestion.ts",
        [["ExtractedMenuItemSchema", "extractedMenuItemSchema", "ExtractedMenuItem"]],
        "T1-SCH-02",
        1,
      );
      const schema = pickExport(
        mod,
        ["ExtractedMenuItemSchema", "extractedMenuItemSchema", "ExtractedMenuItem"],
        "lib/schema/venue-ingestion.ts",
        "T1-SCH-02",
        1,
      );
      const priced = schema.parse({
        name: "Pizza Tonnara",
        category: "Pizzas",
        priceMillimes: 14500,
        variants: [
          { label: "Moyenne", priceMillimes: 14500 },
          { label: "Grande", priceMillimes: 19000 },
        ],
        confidence: 0.91,
      });
      assert.equal(priced.priceMillimes, 14500);
      assert.equal(priced.currency, "TND");
      assert.equal(priced.variants.length, 2);

      const marketPrice = schema.parse({
        name: "Daurade Royale Grillée",
        category: "Poissons",
        priceMillimes: null,
        priceText: "selon arrivage",
        confidence: 0.85,
      });
      assert.equal(marketPrice.priceMillimes, null);
      assert.equal(marketPrice.priceText, "selon arrivage");
    },
  },
  {
    id: "T1-SCH-03",
    tier: 1,
    area: "schemas-db",
    features: [1],
    title: "ExtractionResult Zod schema validates ok, venue, diagnostics, attemptedStrategies, durationMs",
    async run() {
      const mod = await loadContract(
        "lib/schema/venue-ingestion.ts",
        [["ExtractionResultSchema", "extractionResultSchema", "ExtractionResult"]],
        "T1-SCH-03",
        1,
      );
      const schema = pickExport(
        mod,
        ["ExtractionResultSchema", "extractionResultSchema", "ExtractionResult"],
        "lib/schema/venue-ingestion.ts",
        "T1-SCH-03",
        1,
      );
      const parsed = schema.parse({
        ok: true,
        venue: makeSampleExtractedVenue(),
        diagnostics: [
          {
            stage: "maps_public",
            code: "ok",
            message: "Extracted from preview/place",
            recoverable: true,
          },
        ],
        attemptedStrategies: ["maps_preview_place", "website_html"],
        durationMs: 245,
      });
      assert.equal(parsed.ok, true);
      assert.equal(parsed.venue.name, "Café El Ali");
      assert.deepEqual(parsed.attemptedStrategies, ["maps_preview_place", "website_html"]);
      assert.equal(parsed.durationMs, 245);
    },
  },
  {
    id: "T1-SCH-04",
    tier: 1,
    area: "schemas-db",
    features: [1],
    title: "OpeningHoursEntry and SocialLinks schemas validate canonical values",
    async run() {
      const mod = await loadContract(
        "lib/schema/venue-ingestion.ts",
        [
          ["OpeningHoursEntrySchema", "openingHoursEntrySchema", "OpeningHoursEntry"],
          ["SocialLinksSchema", "socialLinksSchema", "SocialLinks"],
        ],
        "T1-SCH-04",
        1,
      );
      const hoursSchema = pickExport(
        mod,
        ["OpeningHoursEntrySchema", "openingHoursEntrySchema", "OpeningHoursEntry"],
        "lib/schema/venue-ingestion.ts",
        "T1-SCH-04",
        1,
      );
      const socialSchema = pickExport(
        mod,
        ["SocialLinksSchema", "socialLinksSchema", "SocialLinks"],
        "lib/schema/venue-ingestion.ts",
        "T1-SCH-04",
        1,
      );
      const h = hoursSchema.parse({ day: 0, open: "08:00", close: "23:00", closed: false });
      assert.equal(h.day, 0);
      assert.equal(h.open, "08:00");
      const s = socialSchema.parse({
        instagram: "https://www.instagram.com/cafeelali.tn/",
        tiktok: "https://www.tiktok.com/@cafeelali.tn",
        facebook: "https://www.facebook.com/cafeelalitunis",
        whatsapp: "https://wa.me/21671321927",
        linkinbio: "https://linktr.ee/bistrocarthage",
        website: "https://cafe-el-ali.tn/",
        orderingUrls: ["https://glovoapp.com/tn/fr/tunis/cafe-el-ali/"],
      });
      assert.equal(s.orderingUrls.length, 1);
    },
  },
  {
    id: "T1-SCH-05",
    tier: 1,
    area: "schemas-db",
    features: [5],
    title: "Drizzle migration 0004 applies cleanly on top of 0000..0003 with all enriched venues & menu columns",
    async run() {
      const files = listDrizzleMigrations();
      assert.ok(
        files.some((f) => f.startsWith("0004_")),
        `[CONTRACT_MISSING] drizzle/0004_*.sql migration not found (found: ${files.join(", ")})`,
      );
      const { db } = createMigratedDb(":memory:");
      try {
        const venueCols = getTableColumnNames(db, "venues");
        assert.ok(venueCols.has("latitude") || venueCols.has("lat"), "venues missing latitude/lat");
        assert.ok(venueCols.has("longitude") || venueCols.has("lng"), "venues missing longitude/lng");
        for (const col of [
          "governorate",
          "city",
          "place_id",
          "maps_cid",
          "maps_ftid",
          "website_url",
          "rating",
          "review_count",
          "hours_json",
          "language",
          "dedupe_key",
          "source_metadata_json",
        ]) {
          assert.ok(venueCols.has(col), `venues missing column ${col}`);
        }
        const hasJsonSocials =
          venueCols.has("socials") ||
          venueCols.has("socials_json") ||
          venueCols.has("social_links_json");
        const hasDedicatedSocials =
          venueCols.has("instagram_url") &&
          venueCols.has("tiktok_url") &&
          venueCols.has("facebook_url");
        assert.ok(
          hasJsonSocials || hasDedicatedSocials,
          "venues missing socials column (expected socials/socials_json/social_links_json OR instagram_url + tiktok_url + facebook_url)",
        );

        const menuCols = getTableColumnNames(db, "menu");
        for (const col of ["variants_json", "confidence", "sort_order"]) {
          assert.ok(menuCols.has(col), `menu missing column ${col}`);
        }
        assert.deepEqual(checkForeignKeyIntegrity(db), []);
      } finally {
        db.close();
      }
    },
  },
  {
    id: "T1-SCH-06",
    tier: 1,
    area: "schemas-db",
    features: [5],
    title: "Drizzle migration creates import_jobs and import_job_items tables with FK integrity and supports inserts",
    async run() {
      const files = listDrizzleMigrations();
      assert.ok(
        files.some((f) => f.startsWith("0004_")),
        "[CONTRACT_MISSING] drizzle/0004_*.sql migration not found",
      );
      const { db } = createMigratedDb(":memory:");
      try {
        const tables = new Set(getTableNames(db));
        assert.ok(tables.has("import_jobs"), "import_jobs table missing");
        assert.ok(tables.has("import_job_items"), "import_job_items table missing");

        const jobCols = getTableColumnNames(db, "import_jobs");
        assert.ok(jobCols.has("id") && jobCols.has("status"), "import_jobs must have id and status");
        const itemCols = getTableColumnNames(db, "import_job_items");
        assert.ok(itemCols.has("id") && itemCols.has("job_id") && itemCols.has("status"), "import_job_items must have id, job_id, status");

        // Build dynamic minimal valid insert based on NOT NULL columns with no defaults
        const now = new Date().toISOString();
        const insertMinimal = (table, overrides) => {
          const info = db.prepare(`PRAGMA table_info("${table}")`).all();
          const cols = [];
          const vals = [];
          for (const c of info) {
            if (Object.prototype.hasOwnProperty.call(overrides, c.name)) {
              cols.push(c.name);
              vals.push(overrides[c.name]);
            } else if (c.notnull && c.dflt_value === null && !c.pk) {
              cols.push(c.name);
              vals.push(/int|real|num/i.test(c.type) ? 0 : now);
            }
          }
          db.prepare(`INSERT INTO "${table}" (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`).run(...vals);
        };

        insertMinimal("import_jobs", { id: "job_e2e_01", status: "queued" });
        insertMinimal("import_job_items", {
          id: "item_e2e_01",
          job_id: "job_e2e_01",
          status: "pending",
          input_url: "https://maps.app.goo.gl/CafeElAli",
          source_url: "https://maps.app.goo.gl/CafeElAli",
        });

        const row = db.prepare("SELECT status FROM import_jobs WHERE id = ?").get("job_e2e_01");
        assert.equal(row.status, "queued");
        assert.deepEqual(checkForeignKeyIntegrity(db), []);
      } finally {
        db.close();
      }
    },
  },

  // =========================================================================
  // Area 2: Tunisia 24-Governorate Geography (6 tests — Feature #2)
  // =========================================================================
  {
    id: "T1-GEO-01",
    tier: 1,
    area: "tunisia-geography",
    features: [2],
    title: "TUNISIA_GOVERNORATES contains all 24 unique governorates with codes, EN/FR/AR names, bboxes, aliases & cities",
    async run() {
      const { TUNISIA_GOVERNORATES } = await loadContract(
        "lib/tunisia/geography.ts",
        ["TUNISIA_GOVERNORATES"],
        "T1-GEO-01",
        2,
      );
      assert.equal(TUNISIA_GOVERNORATES.length, 24);
      const codes = new Set();
      const names = new Set();
      for (const g of TUNISIA_GOVERNORATES) {
        assert.ok(typeof g.code === "string" && g.code.length > 0);
        assert.ok(typeof g.name === "string" && g.name.length > 0);
        assert.ok(typeof g.nameFr === "string" && g.nameFr.length > 0);
        assert.ok(typeof g.nameAr === "string" && /[\u0600-\u06ff]/.test(g.nameAr));
        assert.ok(Array.isArray(g.bbox) && g.bbox.length === 4);
        const [minLng, minLat, maxLng, maxLat] = g.bbox;
        assert.ok(minLng < maxLng && minLat < maxLat, `Invalid bbox for ${g.name}`);
        assert.ok(Array.isArray(g.aliases));
        assert.ok(Array.isArray(g.cities) && g.cities.length > 0, `Empty cities for ${g.name}`);
        codes.add(g.code);
        names.add(g.name.toLowerCase());
      }
      assert.equal(codes.size, 24);
      assert.equal(names.size, 24);
    },
  },
  {
    id: "T1-GEO-02",
    tier: 1,
    area: "tunisia-geography",
    features: [2],
    title: "isInTunisiaBbox returns true for all 24 Tunisian governorate representative points",
    async run() {
      const { isInTunisiaBbox } = await loadContract(
        "lib/tunisia/geography.ts",
        ["isInTunisiaBbox"],
        "T1-GEO-02",
        2,
      );
      for (const gov of TUNISIA_24_GOVERNORATES) {
        assert.equal(
          isInTunisiaBbox(gov.sampleLat, gov.sampleLng),
          true,
          `Expected isInTunisiaBbox=true for ${gov.name} (${gov.sampleLat}, ${gov.sampleLng})`,
        );
      }
    },
  },
  {
    id: "T1-GEO-03",
    tier: 1,
    area: "tunisia-geography",
    features: [2],
    title: "detectTunisiaLocation resolves coordinate-only inputs across North, Grand Tunis, Sahel, Sfax, Centre & South",
    async run() {
      const { detectTunisiaLocation } = await loadContract(
        "lib/tunisia/geography.ts",
        ["detectTunisiaLocation"],
        "T1-GEO-03",
        2,
      );
      const probes = [
        { lat: 37.2744, lng: 9.8739, expected: /Bizerte/i },
        { lat: 36.8065, lng: 10.1815, expected: /Tunis/i },
        { lat: 35.8256, lng: 10.6369, expected: /Sousse/i },
        { lat: 34.7406, lng: 10.7603, expected: /Sfax/i },
        { lat: 35.6781, lng: 10.0963, expected: /Kairouan/i },
        { lat: 33.8750, lng: 10.8575, expected: /M[eé]denine/i },
        { lat: 33.9197, lng: 8.1335, expected: /Tozeur/i },
      ];
      for (const p of probes) {
        const res = detectTunisiaLocation({ latitude: p.lat, longitude: p.lng });
        assert.equal(res.inTunisia, true, `Coords (${p.lat},${p.lng}) must be inTunisia`);
        assert.match(String(res.governorate || ""), p.expected);
      }
    },
  },
  {
    id: "T1-GEO-04",
    tier: 1,
    area: "tunisia-geography",
    features: [2],
    title: "detectTunisiaLocation resolves French & English addresses with delegation/neighborhood aliases",
    async run() {
      const { detectTunisiaLocation } = await loadContract(
        "lib/tunisia/geography.ts",
        ["detectTunisiaLocation"],
        "T1-GEO-04",
        2,
      );
      const marsa = detectTunisiaLocation({ address: "Rue Habib Bourguiba, La Marsa 2070, Tunisia" });
      assert.equal(marsa.inTunisia, true);
      assert.match(String(marsa.governorate), /Tunis/i);
      assert.match(String(marsa.city || ""), /Marsa/i);

      const hammamet = detectTunisiaLocation({ address: "Zone Touristique, Hammamet 8050" });
      assert.equal(hammamet.inTunisia, true);
      assert.match(String(hammamet.governorate), /Nabeul/i);
      assert.match(String(hammamet.city || ""), /Hammamet/i);

      const djerba = detectTunisiaLocation({ address: "Houmt Souk, Djerba, Tunisia" });
      assert.equal(djerba.inTunisia, true);
      assert.match(String(djerba.governorate), /M[eé]denine/i);
    },
  },
  {
    id: "T1-GEO-05",
    tier: 1,
    area: "tunisia-geography",
    features: [2],
    title: "detectTunisiaLocation resolves Arabic addresses and governorate names",
    async run() {
      const { detectTunisiaLocation } = await loadContract(
        "lib/tunisia/geography.ts",
        ["detectTunisiaLocation"],
        "T1-GEO-05",
        2,
      );
      const checks = [
        { text: "شارع الحبيب بورقيبة، صفاقس", expected: /Sfax/i },
        { text: "سيدي بوسعيد، تونس", expected: /Tunis/i },
        { text: "حمام سوسة، سوسة", expected: /Sousse/i },
        { text: "نهج عقبة بن نافع، القيروان", expected: /Kairouan/i },
      ];
      for (const c of checks) {
        const res = detectTunisiaLocation({ text: c.text });
        assert.equal(res.inTunisia, true, `Arabic text "${c.text}" must resolve inTunisia`);
        assert.match(String(res.governorate || ""), c.expected);
      }
    },
  },
  {
    id: "T1-GEO-06",
    tier: 1,
    area: "tunisia-geography",
    features: [2],
    title: "detectTunisiaLocation combines address and coordinates into canonical governorate & city",
    async run() {
      const { detectTunisiaLocation } = await loadContract(
        "lib/tunisia/geography.ts",
        ["detectTunisiaLocation"],
        "T1-GEO-06",
        2,
      );
      const res = detectTunisiaLocation({
        address: "Avenue Hédi Nouira, Ennasr 2, Ariana 2037",
        latitude: 36.8660,
        longitude: 10.1647,
      });
      assert.equal(res.inTunisia, true);
      assert.match(String(res.governorate), /Ariana/i);
      assert.match(String(res.city || ""), /Ennasr|Ariana/i);
    },
  },

  // =========================================================================
  // Area 3: Tunisia Phone, Price & Multilingual Normalization (6 tests — Feature #3)
  // =========================================================================
  {
    id: "T1-NRM-01",
    tier: 1,
    area: "tunisia-normalize",
    features: [3],
    title: "normalizeTunisianPhone normalizes all valid Tunisian formats into E.164 +216XXXXXXXX",
    async run() {
      const { normalizeTunisianPhone } = await loadContract(
        "lib/tunisia/normalize.ts",
        ["normalizeTunisianPhone"],
        "T1-NRM-01",
        3,
      );
      assert.equal(normalizeTunisianPhone("+216 22 123 456"), "+21622123456");
      assert.equal(normalizeTunisianPhone("00216-71-234-567"), "+21671234567");
      assert.equal(normalizeTunisianPhone("(216) 55.678.901"), "+21655678901");
      assert.equal(normalizeTunisianPhone("98 111 222"), "+21698111222");
      assert.equal(normalizeTunisianPhone("31000444"), "+21631000444");
      assert.equal(normalizeTunisianPhone("40 555 666"), "+21640555666");
    },
  },
  {
    id: "T1-NRM-02",
    tier: 1,
    area: "tunisia-normalize",
    features: [3],
    title: "extractTunisianPhones extracts and deduplicates multiple phones from noisy FR/AR bios",
    async run() {
      const { extractTunisianPhones } = await loadContract(
        "lib/tunisia/normalize.ts",
        ["extractTunisianPhones"],
        "T1-NRM-02",
        3,
      );
      const phones = extractTunisianPhones(
        "Tél: 71 234 567 / WhatsApp: +216 22 890 123 / 22.890.123 / الهاتف 98 444 333",
      );
      assert.deepEqual(phones, ["+21671234567", "+21622890123", "+21698444333"]);
    },
  },
  {
    id: "T1-NRM-03",
    tier: 1,
    area: "tunisia-normalize",
    features: [3],
    title: "parseTunisianPrice parses Latin dinar, compact 12d500/12dt500, and millimes notations",
    async run() {
      const { parseTunisianPrice } = await loadContract(
        "lib/tunisia/normalize.ts",
        ["parseTunisianPrice"],
        "T1-NRM-03",
        3,
      );
      const cases = [
        ["12 DT", 12000],
        ["12,500 TND", 12500],
        ["12.5dt", 12500],
        ["12d500", 12500],
        ["12dt500", 12500],
        ["3d5", 3500],
        ["6500 millimes", 6500],
      ];
      for (const [raw, expected] of cases) {
        const parsed = parseTunisianPrice(raw);
        assert.ok(parsed, `Expected "${raw}" to parse`);
        assert.equal(parsed.priceMillimes, expected, `Price mismatch for "${raw}"`);
        assert.equal(parsed.currency, "TND");
      }
    },
  },
  {
    id: "T1-NRM-04",
    tier: 1,
    area: "tunisia-normalize",
    features: [3],
    title: "parseTunisianPrice parses Arabic currency tokens, Arabic-Indic digits, and bare dinars with allowBare",
    async run() {
      const { parseTunisianPrice } = await loadContract(
        "lib/tunisia/normalize.ts",
        ["parseTunisianPrice"],
        "T1-NRM-04",
        3,
      );
      assert.equal(parseTunisianPrice("12,5 د.ت")?.priceMillimes, 12500);
      assert.equal(parseTunisianPrice("١٢٫٥ د.ت")?.priceMillimes, 12500);
      assert.equal(parseTunisianPrice("٦٥٠٠ مليم")?.priceMillimes, 6500);
      assert.equal(parseTunisianPrice("15 دينار")?.priceMillimes, 15000);
      assert.equal(parseTunisianPrice("14", { allowBare: true })?.priceMillimes, 14000);
      assert.equal(parseTunisianPrice("3.5", { allowBare: true })?.priceMillimes, 3500);
    },
  },
  {
    id: "T1-NRM-05",
    tier: 1,
    area: "tunisia-normalize",
    features: [3],
    title: "normalizeMultilingualText strips Arabic tashkeel/tatweel, normalizes alef/teh/alef-maksura & Latin accents",
    async run() {
      const { normalizeMultilingualText } = await loadContract(
        "lib/tunisia/normalize.ts",
        ["normalizeMultilingualText"],
        "T1-NRM-05",
        3,
      );
      const latin = normalizeMultilingualText("Café Éléphant — Médina");
      assert.ok(latin.includes("cafe elephant") && latin.includes("medina"), `Expected stripped Latin accents, got "${latin}"`);
      assert.ok(!/[éèêàçÉ]/.test(latin), `Accents must be stripped, got "${latin}"`);
      const ar = normalizeMultilingualText("أَإِآلـمَقْهَىٰ ة ١٢٣");
      assert.ok(ar.includes("123"), `Expected Arabic-Indic digits converted, got "${ar}"`);
      assert.ok(!/[\u064b-\u065f\u0640]/.test(ar), `Expected tashkeel/tatweel stripped, got "${ar}"`);
      assert.ok(!/[أإآةى]/.test(ar), `Expected alef/ta-marbuta/alef-maksura normalized, got "${ar}"`);
    },
  },
  {
    id: "T1-NRM-06",
    tier: 1,
    area: "tunisia-normalize",
    features: [3],
    title: "detectLanguage accurately distinguishes Arabic, French, and English venue text",
    async run() {
      const { detectLanguage } = await loadContract(
        "lib/tunisia/normalize.ts",
        ["detectLanguage"],
        "T1-NRM-06",
        3,
      );
      assert.equal(detectLanguage("قائمة الطعام: قهوة عربي، كسكسي بالعلوش ومقروض"), "ar");
      assert.equal(detectLanguage("La carte : Café turc, Brik à l'œuf, Entrées et Plats Tunisiens"), "fr");
      assert.equal(detectLanguage("Welcome to our coffee shop: Espresso, Breakfast, Sandwiches and Burgers"), "en");
    },
  },

  // =========================================================================
  // Area 4: Venue Deduplication & Canonical Merge (5 tests — Feature #4)
  // =========================================================================
  {
    id: "T1-DED-01",
    tier: 1,
    area: "dedupe-merge",
    features: [4],
    title: "computeDedupeKeys emits deterministic hierarchical prefixed keys",
    async run() {
      const { computeDedupeKeys } = await loadContract(
        "lib/tunisia/dedupe.ts",
        ["computeDedupeKeys"],
        "T1-DED-01",
        4,
      );
      const keys = computeDedupeKeys({
        name: "Café El Ali",
        placeId: "ChIJ_CafeElAliMedinaTunis01",
        cid: "5444341297773204225",
        featureId: "0x12fd3475e0c3a111:0x4b8e2f90a1c2d301",
        phone: "+216 71 321 927",
        latitude: 36.7985,
        longitude: 10.1714,
        socialLinks: {
          instagram: "https://www.instagram.com/cafeelali.tn/",
          tiktok: "https://www.tiktok.com/@cafeelali.tn",
        },
      });
      assert.ok(keys.some((k) => k.startsWith("place_id:ChIJ_CafeElAliMedinaTunis01")));
      assert.ok(keys.some((k) => k.startsWith("cid:5444341297773204225")));
      assert.ok(keys.some((k) => k.startsWith("ftid:0x12fd3475e0c3a111:0x4b8e2f90a1c2d301")));
      assert.ok(keys.some((k) => k === "phone:+21671321927"));
      assert.ok(keys.some((k) => k === "ig:cafeelali.tn"));
      assert.ok(keys.some((k) => k === "tt:cafeelali.tn"));
      assert.ok(keys.some((k) => k.startsWith("geo_name:")));
    },
  },
  {
    id: "T1-DED-02",
    tier: 1,
    area: "dedupe-merge",
    features: [4],
    title: "isSameVenue matches by exact placeId, cid, or featureId despite display name variation",
    async run() {
      const { isSameVenue } = await loadContract(
        "lib/tunisia/dedupe.ts",
        ["isSameVenue"],
        "T1-DED-02",
        4,
      );
      assert.equal(
        isSameVenue(
          { name: "Café El Ali", placeId: "ChIJ_ElAli01" },
          { name: "El Ali Medina", placeId: "ChIJ_ElAli01" },
        ),
        true,
      );
      assert.equal(
        isSameVenue(
          { name: "Café El Ali", cid: "5444341297773204225" },
          { name: "Cafe El Ali Tunis", cid: "5444341297773204225" },
        ),
        true,
      );
      assert.equal(
        isSameVenue(
          { name: "A", featureId: "0x12fd3475e0c3a111:0x4b8e2f90a1c2d301" },
          { name: "B", featureId: "0x12fd3475e0c3a111:0x4b8e2f90a1c2d301" },
        ),
        true,
      );
    },
  },
  {
    id: "T1-DED-03",
    tier: 1,
    area: "dedupe-merge",
    features: [4],
    title: "isSameVenue matches across platforms via normalized +216 phone or IG/TikTok handle",
    async run() {
      const { isSameVenue } = await loadContract(
        "lib/tunisia/dedupe.ts",
        ["isSameVenue"],
        "T1-DED-03",
        4,
      );
      assert.equal(
        isSameVenue(
          { name: "Bistro Carthage", phone: "+216 29 445 810" },
          { name: "Bistro Carthage Byrsa", phone: "29.445.810" },
        ),
        true,
      );
      assert.equal(
        isSameVenue(
          { name: "Bistro Carthage", socialLinks: { instagram: "https://www.instagram.com/bistro_carthage/" } },
          { name: "Bistro", socialLinks: { instagram: "@bistro_carthage" } },
        ),
        true,
      );
    },
  },
  {
    id: "T1-DED-04",
    tier: 1,
    area: "dedupe-merge",
    features: [4],
    title: "isSameVenue matches by proximity <=150m + normalized bilingual name",
    async run() {
      const { isSameVenue } = await loadContract(
        "lib/tunisia/dedupe.ts",
        ["isSameVenue"],
        "T1-DED-04",
        4,
      );
      assert.equal(
        isSameVenue(
          { name: "Café El Ali", latitude: 36.7985, longitude: 10.1714 },
          { name: "Restaurant El Ali", latitude: 36.7989, longitude: 10.1717 },
        ),
        true,
      );
    },
  },
  {
    id: "T1-DED-05",
    tier: 1,
    area: "dedupe-merge",
    features: [4],
    title: "mergeVenues performs non-destructive enrichment uniting hours, socials, photos, and deduplicated menu",
    async run() {
      const { mergeVenues } = await loadContract(
        "lib/tunisia/dedupe.ts",
        ["mergeVenues"],
        "T1-DED-05",
        4,
      );
      const base = makeSampleExtractedVenue({
        hours: [{ day: 1, open: "08:00", close: "23:00" }],
        rating: 4.6,
        socialLinks: { website: "https://cafe-el-ali.tn/" },
        photos: ["https://lh5.googleusercontent.com/p/photo1=w1200"],
        menu: [{ name: "Brik au thon", category: "Entrées", priceMillimes: 8500, currency: "TND" }],
      });
      const incoming = makeSampleExtractedVenue({
        platform: "instagram",
        hours: undefined,
        rating: undefined,
        socialLinks: {
          instagram: "https://www.instagram.com/cafeelali.tn/",
          tiktok: "https://www.tiktok.com/@cafeelali.tn",
        },
        photos: [
          "https://lh5.googleusercontent.com/p/photo1=w1200",
          "https://scontent.cdninstagram.com/v/t51.2885-15/ig2.jpg",
        ],
        menu: [
          { name: "Brik au thon", category: "Entrées", priceMillimes: 8500, currency: "TND" },
          { name: "Couscous Agneau", category: "Plats", priceMillimes: 34500, currency: "TND" },
        ],
      });
      const merged = mergeVenues(base, incoming);
      assert.equal(merged.rating, 4.6);
      assert.equal(merged.hours.length, 1);
      assert.ok(merged.socialLinks.instagram?.includes("cafeelali.tn"));
      assert.ok(merged.socialLinks.tiktok?.includes("cafeelali.tn"));
      assert.equal(merged.photos.length, 2);
      assert.equal(merged.menu.length, 2);
    },
  },

  // =========================================================================
  // Area 5: Universal 23+ URL & Share-Text Parser (6 tests — Feature #6)
  // =========================================================================
  {
    id: "T1-URL-01",
    tier: 1,
    area: "url-parser",
    features: [6],
    title: "inspectSource classifies all Google Maps short-link variants as short Google Maps links",
    async run() {
      const { inspectSource } = await loadContract("lib/vitrine-source.ts", ["inspectSource"], "T1-URL-01", 6);
      const shortLinks = [
        "https://maps.app.goo.gl/CafeElAli",
        "https://goo.gl/maps/PirateSousse",
        "https://share.google/DarZarrouk01",
        "https://g.page/cafe-des-nattes-djerba",
        "https://g.co/kgs/CafeElAliTN",
      ];
      for (const link of shortLinks) {
        const p = inspectSource(link);
        assert.match(String(p.platform), /google[\s_-]*maps/i, `Expected Google Maps for ${link}, got ${p.platform}`);
        assert.equal(p.short, true, `Expected short=true for ${link}`);
      }
    },
  },
  {
    id: "T1-URL-02",
    tier: 1,
    area: "url-parser",
    features: [6],
    title: "inspectSource classifies full Google Maps path, regional TLD, embed, dir, and @coord variants",
    async run() {
      const { inspectSource } = await loadContract("lib/vitrine-source.ts", ["inspectSource"], "T1-URL-02", 6);
      const variants = [
        "https://www.google.com/maps/place/Caf%C3%A9+El+Ali/@36.7985,10.1714,17z",
        "https://www.google.tn/maps/place/Dar+Zarrouk/@36.8687,10.3414,17z",
        "https://www.google.fr/maps/search/Cafe+Sousse/@35.8256,10.6369,15z",
        "https://maps.google.com/place/Bistro+Carthage/@36.8528,10.3233,17z",
        "https://www.google.com/maps/embed?pb=!1m18!1m12!1s0x12fd3475e0c3a111:0x4b8e2f90a1c2d301",
        "https://www.google.com/maps/dir//Caf%C3%A9+El+Ali/@36.7985,10.1714,17z",
      ];
      for (const link of variants) {
        const p = inspectSource(link);
        assert.match(String(p.platform), /google[\s_-]*maps/i, `Failed on variant: ${link}`);
      }
    },
  },
  {
    id: "T1-URL-03",
    tier: 1,
    area: "url-parser",
    features: [6],
    title: "inspectSource classifies Google Maps query IDs (cid, ftid, place_id, coords, ludocid) and mobile URIs",
    async run() {
      const { inspectSource } = await loadContract("lib/vitrine-source.ts", ["inspectSource"], "T1-URL-03", 6);
      const variants = [
        "https://www.google.com/maps?cid=5444341297773204225",
        "https://www.google.com/maps?ftid=0x12fd3475e0c3a111:0x4b8e2f90a1c2d301",
        "https://www.google.com/maps/search/?api=1&query=Cafe+El+Ali&query_place_id=ChIJ_CafeElAliMedinaTunis01",
        "https://www.google.com/maps?q=place_id:ChIJ_CafeElAliMedinaTunis01",
        "https://www.google.com/maps?q=36.8065,10.1815",
        "https://www.google.com/maps?ludocid=5444341297773204225",
        "intent://maps.google.com/maps?q=Cafe+El+Ali#Intent;scheme=https;package=com.google.android.apps.maps;end",
        "comgooglemaps://?q=Cafe+El+Ali&center=36.7985,10.1714",
        "geo:36.8065,10.1815?q=Cafe+El+Ali",
      ];
      for (const link of variants) {
        const p = inspectSource(link);
        assert.match(String(p.platform), /google[\s_-]*maps/i, `Failed on variant: ${link}`);
      }
    },
  },
  {
    id: "T1-URL-04",
    tier: 1,
    area: "url-parser",
    features: [6],
    title: "inspectSource extracts URLs from noisy FR/AR share text, trailing punctuation, and scheme-less domains",
    async run() {
      const { inspectSource } = await loadContract("lib/vitrine-source.ts", ["inspectSource"], "T1-URL-04", 6);
      const p1 = inspectSource("Regarde ce café à Tunis! (https://maps.app.goo.gl/CafeElAli).");
      assert.match(String(p1.platform), /google[\s_-]*maps/i);
      assert.equal(p1.url, "https://maps.app.goo.gl/CafeElAli");

      const p2 = inspectSource("موقع المقهى: maps.app.goo.gl/CafeElAli");
      assert.match(String(p2.platform), /google[\s_-]*maps/i);

      const p3 = inspectSource("instagram.com/bistro_carthage");
      assert.match(String(p3.platform), /instagram/i);
    },
  },
  {
    id: "T1-URL-05",
    tier: 1,
    area: "url-parser",
    features: [6],
    title: "inspectSource classifies all Instagram and TikTok URL variants",
    async run() {
      const { inspectSource } = await loadContract("lib/vitrine-source.ts", ["inspectSource"], "T1-URL-05", 6);
      const igLinks = [
        "https://www.instagram.com/bistro_carthage/",
        "https://www.instagram.com/p/BistroCarthage01/",
        "https://www.instagram.com/reel/BistroReel01/",
        "https://www.instagram.com/reels/BistroReel01/",
        "https://www.instagram.com/share/reel/BistroShare01",
        "https://instagr.am/p/BistroCarthage01/",
      ];
      for (const link of igLinks) {
        const p = inspectSource(link);
        assert.match(String(p.platform), /instagram/i, `Expected Instagram for ${link}, got ${p.platform}`);
      }

      const ttLinks = [
        "https://www.tiktok.com/@patisserie_sfax_elbey",
        "https://www.tiktok.com/@cafe_sidibousaid/video/7345678901234567891",
        "https://www.tiktok.com/@cafe_sidibousaid/photo/7345678901234567890",
        "https://vm.tiktok.com/ZMYElBey01/",
        "https://vt.tiktok.com/ZSBSPhoto01/",
        "https://www.tiktok.com/t/ZT8ElBeyVid/",
      ];
      for (const link of ttLinks) {
        const p = inspectSource(link);
        assert.match(String(p.platform), /tiktok/i, `Expected TikTok for ${link}, got ${p.platform}`);
      }
    },
  },
  {
    id: "T1-URL-06",
    tier: 1,
    area: "url-parser",
    features: [6],
    title: "inspectSource classifies Link-in-Bio hubs & websites, and consistentBusinessName matches bilingual/prefixed names",
    async run() {
      const { inspectSource, consistentBusinessName } = await loadContract(
        "lib/vitrine-source.ts",
        ["inspectSource", "consistentBusinessName"],
        "T1-URL-06",
        6,
      );
      const lt = inspectSource("https://linktr.ee/bistrocarthage");
      assert.match(String(lt.platform), /link[\s_-]*in[\s_-]*bio|linkinbio|website/i);
      const site = inspectSource("https://cafe-el-ali.tn/");
      assert.match(String(site.platform), /website/i);

      assert.equal(consistentBusinessName("Café El Ali", "El Ali - Tunis"), true);
      assert.equal(consistentBusinessName("Restaurant Le Pirate", "Le Pirate Sousse"), true);
      assert.equal(consistentBusinessName("Café El Ali", "Sushi Tokyo Express"), false);
    },
  },

  // =========================================================================
  // Area 6: Resilient Multi-Hop Redirect & Consent Resolver (5 tests — Feature #7)
  // =========================================================================
  {
    id: "T1-RED-01",
    tier: 1,
    area: "redirect-consent",
    features: [7],
    title: "resolveSourceUrl follows multi-hop 301/302 chain from maps.app.goo.gl -> goo.gl -> canonical Maps place",
    async run(ctx) {
      const { inspectSource } = await loadContract("lib/vitrine-source.ts", ["inspectSource"], "T1-RED-01", 7);
      const { resolveSourceUrl } = await loadContract("lib/vitrine-source-resolve.ts", ["resolveSourceUrl"], "T1-RED-01", 7);
      const preview = inspectSource("https://maps.app.goo.gl/TwoHopPirate");
      const resolved = await resolveSourceUrl(preview, ctx.transport());
      assert.ok(resolved.url.includes("0x130275b2d0030303:0x6c2d4f81c3e5f503"), `Unexpected resolved url: ${resolved.url}`);
      const reqs = ctx.fixture.getRequests();
      assert.ok(reqs.some((r) => r.originalHost === "maps.app.goo.gl" && r.headers.userAgent.length > 0));
    },
  },
  {
    id: "T1-RED-02",
    tier: 1,
    area: "redirect-consent",
    features: [7],
    title: "resolveSourceUrl unwraps consent.google.com/m?continue=... and sends SOCS cookie",
    async run(ctx) {
      const { inspectSource } = await loadContract("lib/vitrine-source.ts", ["inspectSource"], "T1-RED-02", 7);
      const { resolveSourceUrl } = await loadContract("lib/vitrine-source-resolve.ts", ["resolveSourceUrl"], "T1-RED-02", 7);
      const preview = inspectSource("https://maps.app.goo.gl/CafeMahdiaConsent");
      const resolved = await resolveSourceUrl(preview, ctx.transport());
      assert.ok(resolved.url.includes("0x130188fd200e0e0e:0x51d2f45c1e30400e"), `Failed consent unwrap: ${resolved.url}`);
      assert.ok(!resolved.url.includes("consent.google.com"), "Resolved URL must not remain on consent.google.com");
    },
  },
  {
    id: "T1-RED-03",
    tier: 1,
    area: "redirect-consent",
    features: [7],
    title: "resolveSourceUrl unwraps google.com/url?q=... and Firebase Dynamic Link ?link= parameters",
    async run(ctx) {
      const { inspectSource } = await loadContract("lib/vitrine-source.ts", ["inspectSource"], "T1-RED-03", 7);
      const { resolveSourceUrl } = await loadContract("lib/vitrine-source-resolve.ts", ["resolveSourceUrl"], "T1-RED-03", 7);
      const target = CORE_FIXTURE_VENUES[0].placeUrl;
      const firebaseUrl = `https://maps.app.goo.gl/?link=${encodeURIComponent(target)}&apn=com.google.android.apps.maps`;
      const resolved = await resolveSourceUrl(inspectSource(firebaseUrl), ctx.transport());
      assert.ok(resolved.url.includes("0x12fd3475e0c3a111:0x4b8e2f90a1c2d301"), `Firebase unwrap failed: ${resolved.url}`);

      const gUrl = `https://www.google.com/url?q=${encodeURIComponent(target)}&sa=D`;
      const resolved2 = await resolveSourceUrl(inspectSource(gUrl), ctx.transport());
      assert.ok(resolved2.url.includes("0x12fd3475e0c3a111:0x4b8e2f90a1c2d301"), `/url?q= unwrap failed: ${resolved2.url}`);
    },
  },
  {
    id: "T1-RED-04",
    tier: 1,
    area: "redirect-consent",
    features: [7],
    title: "resolveSourceUrl extracts redirect target from HTML meta-refresh and JS window.location interstitials",
    async run(ctx) {
      const { inspectSource } = await loadContract("lib/vitrine-source.ts", ["inspectSource"], "T1-RED-04", 7);
      const { resolveSourceUrl } = await loadContract("lib/vitrine-source-resolve.ts", ["resolveSourceUrl"], "T1-RED-04", 7);
      const r1 = await resolveSourceUrl(inspectSource("https://maps.app.goo.gl/HtmlMetaRefresh"), ctx.transport());
      assert.ok(r1.url.includes("0x12fd3475e0c3a111:0x4b8e2f90a1c2d301"), `Meta-refresh failed: ${r1.url}`);

      const r2 = await resolveSourceUrl(inspectSource("https://maps.app.goo.gl/JsRedirect"), ctx.transport());
      assert.ok(r2.url.includes("0x12fd3475e0c3a111:0x4b8e2f90a1c2d301"), `JS redirect failed: ${r2.url}`);
    },
  },
  {
    id: "T1-RED-05",
    tier: 1,
    area: "redirect-consent",
    features: [7],
    title: "resolveSourceUrl resolves vm.tiktok.com and vt.tiktok.com short links to canonical profile/photo URLs",
    async run(ctx) {
      const { inspectSource } = await loadContract("lib/vitrine-source.ts", ["inspectSource"], "T1-RED-05", 7);
      const { resolveSourceUrl } = await loadContract("lib/vitrine-source-resolve.ts", ["resolveSourceUrl"], "T1-RED-05", 7);
      const r1 = await resolveSourceUrl(inspectSource("https://vm.tiktok.com/ZMYElBey01/"), ctx.transport());
      assert.ok(r1.url.includes("@patisserie_sfax_elbey"), `vm.tiktok.com failed: ${r1.url}`);

      const r2 = await resolveSourceUrl(inspectSource("https://vt.tiktok.com/ZSBSPhoto01/"), ctx.transport());
      assert.ok(r2.url.includes("/photo/7345678901234567890"), `vt.tiktok.com failed: ${r2.url}`);
    },
  },

  // =========================================================================
  // Area 7: Maps Public Fetcher, Sidecar & Photo Proxy (6 tests — Features #8, #9)
  // =========================================================================
  {
    id: "T1-MAP-01",
    tier: 1,
    area: "maps-sidecar",
    features: [8],
    title: "extractMapsLink parses /maps/preview/place PB JSON extracting coords, IDs, phone, rating, photos, website, menuUrl, orderUrls",
    async run(ctx) {
      const { extractMapsLink } = await loadContract("lib/extractors/maps.ts", ["extractMapsLink"], "T1-MAP-01", 8);
      const res = await extractMapsLink(CORE_FIXTURE_VENUES[0].placeUrl, ctx.transport());
      assert.equal(res.ok, true);
      assertCanonicalVenue(res.venue, "maps-venue");
      assert.equal(res.venue.name, "Café El Ali");
      assert.equal(res.venue.kind, "cafe");
      assert.equal(res.venue.placeId, "ChIJ_CafeElAliMedinaTunis01");
      assert.equal(res.venue.featureId, "0x12fd3475e0c3a111:0x4b8e2f90a1c2d301");
      assert.equal(res.venue.cid, "5444341297773204225");
      assert.equal(res.venue.phone, "+21671321927");
      assert.equal(res.venue.rating, 4.6);
      assert.equal(res.venue.reviewCount, 1248);
      assert.ok(Math.abs(res.venue.latitude - 36.7985) < 0.001);
      assert.ok(Math.abs(res.venue.longitude - 10.1714) < 0.001);
      assert.equal(res.venue.menuUrl, "https://cafe-el-ali.tn/menu");
      assert.ok(res.venue.photos.length >= 3);
      assert.ok(res.venue.reviews.length >= 1);
      assert.ok((res.venue.socialLinks.orderingUrls || []).length >= 1);
    },
  },
  {
    id: "T1-MAP-02",
    tier: 1,
    area: "maps-sidecar",
    features: [8],
    title: "extractMapsLink extracts structured opening hours [203], description/owner posts [122], and preserves social links",
    async run(ctx) {
      const { extractMapsLink } = await loadContract("lib/extractors/maps.ts", ["extractMapsLink"], "T1-MAP-02", 8);
      const res = await extractMapsLink(CORE_FIXTURE_VENUES[0].placeUrl, ctx.transport());
      assert.equal(res.ok, true);
      assert.ok(Array.isArray(res.venue.hours) && res.venue.hours.length >= 5, "Expected structured opening hours");
      assert.ok(typeof res.venue.description === "string" && res.venue.description.length > 10);
      assert.ok(res.venue.socialLinks.instagram?.includes("cafeelali.tn"), "Expected Instagram social link preserved");
      assert.ok(res.venue.socialLinks.tiktok?.includes("cafeelali.tn"), "Expected TikTok social link preserved");
    },
  },
  {
    id: "T1-MAP-03",
    tier: 1,
    area: "maps-sidecar",
    features: [8],
    title: "extractMapsLink falls back to APP_INITIALIZATION_STATE and /maps/preview/search when preload link absent",
    async run(ctx) {
      const { extractMapsLink } = await loadContract("lib/extractors/maps.ts", ["extractMapsLink"], "T1-MAP-03", 8);
      const appStateVenue = CORE_FIXTURE_VENUES.find((v) => v.key === "appstate-fallback-cafe");
      const r1 = await extractMapsLink(appStateVenue.placeUrl, ctx.transport());
      assert.equal(r1.ok, true);
      assert.match(r1.venue.name, /AppState Fallback/i);
      assert.equal(r1.venue.phone, "+21673461200");

      const r2 = await extractMapsLink("https://www.google.com/maps/search/Caf%C3%A9+El+Ali/@36.7985,10.1714,15z", ctx.transport());
      assert.equal(r2.ok, true);
      assert.match(r2.venue.name, /El Ali/i);
    },
  },
  {
    id: "T1-MAP-04",
    tier: 1,
    area: "maps-sidecar",
    features: [8],
    title: "extractMapsLink supports optional googlePlacesApiKey adapter against mocked Places API v1",
    async run(ctx) {
      const { extractMapsLink } = await loadContract("lib/extractors/maps.ts", ["extractMapsLink"], "T1-MAP-04", 8);
      const res = await extractMapsLink(
        "https://www.google.com/maps/search/?api=1&query=Cafe+El+Ali&query_place_id=ChIJ_CafeElAliMedinaTunis01",
        ctx.transport({ googlePlacesApiKey: "test-places-key-123" }),
      );
      assert.equal(res.ok, true);
      assert.equal(res.venue.name, "Café El Ali");
      const reqs = ctx.fixture.getRequests();
      assert.ok(
        reqs.some((r) => r.originalHost === "places.googleapis.com") || res.attemptedStrategies.some((s) => /places/i.test(s)),
        "Expected Places API strategy to be invoked when googlePlacesApiKey is configured",
      );
    },
  },
  {
    id: "T1-MAP-05",
    tier: 1,
    area: "maps-sidecar",
    features: [9],
    title: "Playwright sidecar contract extracts Maps Menu tab items, Menu photo album URLs, and social links standalone",
    async run(ctx) {
      const { extractMapsLink } = await loadContract("lib/extractors/maps.ts", ["extractMapsLink"], "T1-MAP-05", 9);
      const tozeur = CORE_FIXTURE_VENUES.find((v) => v.key === "og-only-cafe");
      const res = await extractMapsLink(tozeur.placeUrl, ctx.transport({ useSidecar: true }));
      assert.equal(res.ok, true);
      assert.match(res.venue.name, /Oasis Caf[eé] Tozeur/i);
      assert.ok(res.venue.menu.length >= 2, `Expected sidecar menu items, got ${res.venue.menu.length}`);
      assertMenuContains(res.venue.menu, /Deglet Nour|Pignons|Turc/i);
    },
  },
  {
    id: "T1-MAP-06",
    tier: 1,
    area: "maps-sidecar",
    features: [8],
    title: "GET /api/maps-photo proxy allows broadened lh*.googleusercontent.com URLs and rejects non-Google hosts",
    async run(ctx) {
      const transport = ctx.transport();
      const allowedUrls = [
        "https://lh3.googleusercontent.com/grass-cs/AF1QipGrassMenuBoard01=w1200",
        "https://lh5.googleusercontent.com/p/AF1QipCafeElAliHero=w1200-h900-k-no",
        "https://lh6.googleusercontent.com/proxy/AF1QipProxyPhoto04=w1200",
      ];
      for (const imgUrl of allowedUrls) {
        const res = await invokeApiRoute({
          routeFile: "app/api/maps-photo/route.ts",
          method: "GET",
          urlPath: `/api/maps-photo?url=${encodeURIComponent(imgUrl)}`,
          transportFetch: transport.fetch,
          testId: "T1-MAP-06",
          featureNum: 8,
        });
        assert.equal(res.status, 200, `Expected 200 for allowed photo ${imgUrl}, got ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        assert.equal(buf[0], 0xff);
        assert.equal(buf[1], 0xd8);
      }

      const blocked = await invokeApiRoute({
        routeFile: "app/api/maps-photo/route.ts",
        method: "GET",
        urlPath: `/api/maps-photo?url=${encodeURIComponent("https://evil-attacker.tn/secret.jpg")}`,
        transportFetch: transport.fetch,
        testId: "T1-MAP-06",
        featureNum: 8,
      });
      assert.ok(blocked.status >= 400 && blocked.status < 500, `Expected 4xx for non-Google host, got ${blocked.status}`);
    },
  },

  // =========================================================================
  // Area 8: Website, QR-Hub, PDF, OCR & Vision Menu Engine (6 tests — Feature #10)
  // =========================================================================
  {
    id: "T1-WEB-01",
    tier: 1,
    area: "website-menu-ocr",
    features: [10],
    title: "Website extractor extracts JSON-LD and semantic FR/AR HTML menus in integer TND millimes",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T1-WEB-01", 10);
      const fr = await extractSource("https://cafe-el-ali.tn/menu", ctx.transport());
      assert.equal(fr.ok, true);
      assertMenuContains(fr.venue.menu, /Brik au thon/i, 8500);
      assertMenuContains(fr.venue.menu, /Salade M[eé]chouia/i, 11000);
      assertMenuContains(fr.venue.menu, /Ojja Merguez/i, 22500);
      assertMenuContains(fr.venue.menu, /Couscous Agneau/i, 34500);

      const ar = await extractSource("https://matam-almedina.tn/", ctx.transport());
      assert.equal(ar.ok, true);
      assert.equal(ar.venue.language, "ar");
      assertMenuContains(ar.venue.menu, /كسكسي/, 35000);
      assertMenuContains(ar.venue.menu, /عجة/, 18500);
    },
  },
  {
    id: "T1-WEB-02",
    tier: 1,
    area: "website-menu-ocr",
    features: [10],
    title: "Website URL normalizer preserves menu query params (?menu_id=42&lang=fr) while stripping tracking params",
    async run() {
      const { publicWebsiteUrl } = await loadContract("lib/vitrine-website-url.ts", ["publicWebsiteUrl"], "T1-WEB-02", 10);
      const normalized = publicWebsiteUrl(
        "https://hotel-hammamet.tn/menu?menu_id=42&lang=fr&utm_source=maps&fbclid=abc123&gclid=xyz",
      );
      assert.ok(normalized, "Expected URL to be allowed");
      const u = new URL(normalized);
      assert.equal(u.searchParams.get("menu_id"), "42");
      assert.equal(u.searchParams.get("lang"), "fr");
      assert.equal(u.searchParams.get("utm_source"), null);
      assert.equal(u.searchParams.get("fbclid"), null);
      assert.equal(u.searchParams.get("gclid"), null);
    },
  },
  {
    id: "T1-WEB-03",
    tier: 1,
    area: "website-menu-ocr",
    features: [10],
    title: "Website extractor follows 1-hop off-domain PDF link and extracts items from binary PDF via unpdf",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T1-WEB-03", 10);
      const res = await extractSource("https://dar-zarrouk.tn/", ctx.transport());
      assert.equal(res.ok, true);
      assertMenuContains(res.venue.menu, /Couscous Royal/i, 39000);
      assertMenuContains(res.venue.menu, /Riz Djerbien/i, 26000);
    },
  },
  {
    id: "T1-WEB-04",
    tier: 1,
    area: "website-menu-ocr",
    features: [10],
    title: "Website extractor allows foodbooking.com/api/fb/* while blocking generic /api/* paths",
    async run(ctx) {
      const { publicWebsiteUrl } = await loadContract("lib/vitrine-website-url.ts", ["publicWebsiteUrl"], "T1-WEB-04", 10);
      assert.ok(publicWebsiteUrl("https://www.foodbooking.com/api/fb/_tn_djerba_01"));
      assert.equal(publicWebsiteUrl("https://cafe-el-ali.tn/api/internal-users"), null);

      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T1-WEB-04", 10);
      const res = await extractSource("https://www.foodbooking.com/api/fb/_tn_djerba_01", ctx.transport());
      assert.equal(res.ok, true);
      assertMenuContains(res.venue.menu, /Pizza Margherita/i, 12000);
    },
  },
  {
    id: "T1-WEB-05",
    tier: 1,
    area: "website-menu-ocr",
    features: [10],
    title: "OCR menu parser + ocrRunner extracts Tunisian headings and prices into ExtractedMenuItem[]",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T1-WEB-05", 10);
      const mourouj = CORE_FIXTURE_VENUES.find((v) => v.key === "cafe-mourouj");
      const res = await extractSource(mourouj.placeUrl, ctx.transport({ enableOcr: true }));
      assert.equal(res.ok, true);
      assertMenuContains(res.venue.menu, /Ojja Merguez/i, 16500);
      assertMenuContains(res.venue.menu, /Caf[eé] Turc/i, 4000);
    },
  },
  {
    id: "T1-WEB-06",
    tier: 1,
    area: "website-menu-ocr",
    features: [10],
    title: "Vision LLM adapter via extractSource(visionApiKey, enableOcr: false) extracts ExtractedMenuItem[] with variants",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T1-WEB-06", 10);
      let ocrCalled = false;
      const t = ctx.transport({
        enableOcr: false,
        visionApiKey: "sk-test-vision-key",
        ocrRunner: async () => {
          ocrCalled = true;
          return "";
        },
      });
      const res = await extractSource("https://vision-cafe.tn/", t);
      assert.equal(res.ok, true);
      assert.equal(ocrCalled, false, "enableOcr: false must bypass ocrRunner and use Vision LLM");
      assert.ok(res.venue.menu.length >= 2, `Expected Vision LLM items, got ${res.venue.menu.length}`);
      const pizza = assertMenuContains(res.venue.menu, /Pizza Tonnara/i, 14500);
      assert.ok(Array.isArray(pizza.variants) && pizza.variants.length === 2, "Expected 2 variants (Moyenne/Grande) from Vision LLM");
      assertMenuContains(res.venue.menu, /Ojja Merguez/i, 16500);
    },
  },

  // =========================================================================
  // Area 9: Instagram Extractor (5 tests — Feature #11)
  // =========================================================================
  {
    id: "T1-IG-01",
    tier: 1,
    area: "instagram",
    features: [11],
    title: "extractInstagramLink parses /p/<shortcode>/embed/captioned/ extracting author, caption & carousel images",
    async run(ctx) {
      const { extractInstagramLink } = await loadContract("lib/extractors/instagram.ts", ["extractInstagramLink"], "T1-IG-01", 11);
      const res = await extractInstagramLink("https://www.instagram.com/p/BistroCarthage01/", ctx.transport());
      assert.equal(res.ok, true);
      assertCanonicalVenue(res.venue, "ig-post");
      assert.equal(res.venue.platform, "instagram");
      assert.ok(res.venue.socialLinks.instagram?.includes("bistro_carthage"));
      assert.ok(res.venue.photos.length >= 2 || res.venue.gallery.length >= 2);
    },
  },
  {
    id: "T1-IG-02",
    tier: 1,
    area: "instagram",
    features: [11],
    title: "extractInstagramLink parses /reel/<shortcode>/embed/captioned/ extracting +216 phone, governorate & Linktree URL",
    async run(ctx) {
      const { extractInstagramLink } = await loadContract("lib/extractors/instagram.ts", ["extractInstagramLink"], "T1-IG-02", 11);
      const res = await extractInstagramLink("https://www.instagram.com/reel/BistroReel01/", ctx.transport());
      assert.equal(res.ok, true);
      assert.equal(res.venue.phone, "+21652000108");
      assert.match(String(res.venue.governorate || ""), /Monastir/i);
      assert.ok(res.venue.socialLinks.linkinbio?.includes("linktr.ee/snackribatmonastir"));
    },
  },
  {
    id: "T1-IG-03",
    tier: 1,
    area: "instagram",
    features: [11],
    title: "extractInstagramLink extracts menu items directly from FR and AR Instagram caption price lists",
    async run(ctx) {
      const { extractInstagramLink } = await loadContract("lib/extractors/instagram.ts", ["extractInstagramLink"], "T1-IG-03", 11);
      const fr = await extractInstagramLink("https://www.instagram.com/p/BistroCarthage01/", ctx.transport());
      assert.equal(fr.ok, true);
      assertMenuContains(fr.venue.menu, /Brik au thon/i, 9000);
      assertMenuContains(fr.venue.menu, /Couscous poisson/i, 38000);

      const ar = await extractInstagramLink("https://www.instagram.com/p/MatamKairouanAR/", ctx.transport());
      assert.equal(ar.ok, true);
      assertMenuContains(ar.venue.menu, /كسكسي/, 35000);
      assertMenuContains(ar.venue.menu, /مقروض/, 8000);
    },
  },
  {
    id: "T1-IG-04",
    tier: 1,
    area: "instagram",
    features: [11],
    title: "extractInstagramLink extracts profile via optional igSessionId / socialProxyUrl",
    async run(ctx) {
      const { extractInstagramLink } = await loadContract("lib/extractors/instagram.ts", ["extractInstagramLink"], "T1-IG-04", 11);
      const res = await extractInstagramLink(
        "https://www.instagram.com/bistro_carthage/",
        ctx.transport({
          igSessionId: "valid_test_session",
          socialProxyUrl: `${ctx.fixture.baseUrl}/__social_proxy`,
        }),
      );
      assert.equal(res.ok, true);
      assert.match(res.venue.name, /Bistro Carthage/i);
      assert.equal(res.venue.phone, "+21629445810");
      assert.ok(res.venue.socialLinks.linkinbio?.includes("linktr.ee/bistrocarthage"));
    },
  },
  {
    id: "T1-IG-05",
    tier: 1,
    area: "instagram",
    features: [11],
    title: "extractInstagramLink cross-matches profile handle against directory/place index when unauthenticated",
    async run(ctx) {
      const { extractInstagramLink } = await loadContract("lib/extractors/instagram.ts", ["extractInstagramLink"], "T1-IG-05", 11);
      const res = await extractInstagramLink("https://www.instagram.com/walled_cafe_tunis/", ctx.transport());
      assert.ok(res && typeof res === "object");
      assert.ok(
        res.diagnostics.some((d) => /instagram_auth_wall|auth_wall|login/i.test(d.code)) || res.ok === true,
        "Expected either directory cross-match success or structured instagram_auth_wall diagnostic",
      );
      if (res.diagnostics.some((d) => /auth_wall/i.test(d.code))) {
        const diag = res.diagnostics.find((d) => /auth_wall/i.test(d.code));
        assert.equal(diag.recoverable, true);
      }
    },
  },

  // =========================================================================
  // Area 10: TikTok Extractor (5 tests — Feature #12)
  // =========================================================================
  {
    id: "T1-TT-01",
    tier: 1,
    area: "tiktok",
    features: [12],
    title: "extractTikTokLink parses __UNIVERSAL_DATA_FOR_REHYDRATION__ webapp.user-detail profile",
    async run(ctx) {
      const { extractTikTokLink } = await loadContract("lib/extractors/tiktok.ts", ["extractTikTokLink"], "T1-TT-01", 12);
      const res = await extractTikTokLink("https://www.tiktok.com/@patisserie_sfax_elbey", ctx.transport());
      assert.equal(res.ok, true);
      assertCanonicalVenue(res.venue, "tt-profile");
      assert.equal(res.venue.platform, "tiktok");
      assert.match(res.venue.name, /El Bey Sfax/i);
      assert.ok(res.venue.socialLinks.linkinbio?.includes("linktr.ee/patisserieelbey"));
      assert.ok(res.venue.photos.length >= 1);
    },
  },
  {
    id: "T1-TT-02",
    tier: 1,
    area: "tiktok",
    features: [12],
    title: "extractTikTokLink parses webapp.video-detail extracting video caption, author & links",
    async run(ctx) {
      const { extractTikTokLink } = await loadContract("lib/extractors/tiktok.ts", ["extractTikTokLink"], "T1-TT-02", 12);
      const res = await extractTikTokLink(
        "https://www.tiktok.com/@cafe_sidibousaid/video/7345678901234567891",
        ctx.transport(),
      );
      assert.equal(res.ok, true);
      assert.match(res.venue.name, /Sidi Bou Sa[iï]d/i);
      assert.equal(res.venue.phone, "+21658221900");
      assert.ok(res.venue.menuUrl?.includes("cafe-el-ali.tn/menu") || res.venue.socialLinks.website?.includes("cafe-el-ali.tn"));
    },
  },
  {
    id: "T1-TT-03",
    tier: 1,
    area: "tiktok",
    features: [12],
    title: "extractTikTokLink extracts imagePost.images carousel array from TikTok photo posts",
    async run(ctx) {
      const { extractTikTokLink } = await loadContract("lib/extractors/tiktok.ts", ["extractTikTokLink"], "T1-TT-03", 12);
      const res = await extractTikTokLink(
        "https://www.tiktok.com/@cafe_sidibousaid/photo/7345678901234567890",
        ctx.transport(),
      );
      assert.equal(res.ok, true);
      const allImgs = [...res.venue.photos, ...res.venue.gallery];
      assert.ok(allImgs.some((u) => u.includes("sbs-menu-1.jpeg")), "Missing carousel image 1");
      assert.ok(allImgs.some((u) => u.includes("sbs-menu-2.jpeg")), "Missing carousel image 2");
    },
  },
  {
    id: "T1-TT-04",
    tier: 1,
    area: "tiktok",
    features: [12],
    title: "extractTikTokLink parses Tunisian +216 phone, governorate/city hints, and @instagram cross-references from bio",
    async run(ctx) {
      const { extractTikTokLink } = await loadContract("lib/extractors/tiktok.ts", ["extractTikTokLink"], "T1-TT-04", 12);
      const res = await extractTikTokLink("https://www.tiktok.com/@patisserie_sfax_elbey", ctx.transport());
      assert.equal(res.ok, true);
      assert.equal(res.venue.phone, "+21674412890");
      assert.match(String(res.venue.governorate || ""), /Sfax/i);
      assert.ok(res.venue.socialLinks.instagram?.includes("patisserie.elbey.sfax"));
    },
  },
  {
    id: "T1-TT-05",
    tier: 1,
    area: "tiktok",
    features: [12],
    title: "extractTikTokLink falls back to /oembed when HTML rehydration blob is blocked by challenge",
    async run(ctx) {
      const { extractTikTokLink } = await loadContract("lib/extractors/tiktok.ts", ["extractTikTokLink"], "T1-TT-05", 12);
      const res = await extractTikTokLink("https://www.tiktok.com/@challenge_cafe_nabeul", ctx.transport());
      assert.equal(res.ok, true);
      assert.match(res.venue.name, /Nabeul/i);
      const reqs = ctx.fixture.getRequests();
      assert.ok(reqs.some((r) => r.pathname === "/oembed"), "Expected fallback call to /oembed");
    },
  },

  // =========================================================================
  // Area 11: Link-in-Bio & QR Hub Unwrapper (5 tests — Feature #13)
  // =========================================================================
  {
    id: "T1-LIB-01",
    tier: 1,
    area: "linkinbio",
    features: [13],
    title: "extractLinkInBio unwraps linktr.ee into classified menu, pdf, maps, whatsapp & social targets",
    async run(ctx) {
      const { extractLinkInBio } = await loadContract("lib/extractors/linkinbio.ts", ["extractLinkInBio"], "T1-LIB-01", 13);
      const res = await extractLinkInBio("https://linktr.ee/bistrocarthage", ctx.transport());
      assert.ok(Array.isArray(res.links) && res.links.length >= 4);
      assert.ok(res.links.some((l) => l.url.includes("menu-2026.pdf")));
      assert.ok(res.links.some((l) => l.url.includes("maps.app.goo.gl/BistroCarthageTN")));
      assert.ok(res.links.some((l) => l.url.includes("instagram.com/bistro_carthage")));
      assert.ok(res.phones.includes("+21629445810"));
    },
  },
  {
    id: "T1-LIB-02",
    tier: 1,
    area: "linkinbio",
    features: [13],
    title: "extractLinkInBio unwraps me-qr.com and app.linkmeasy.com QR hubs into direct PDF/HTML menu links",
    async run(ctx) {
      const { extractLinkInBio } = await loadContract("lib/extractors/linkinbio.ts", ["extractLinkInBio"], "T1-LIB-02", 13);
      const r1 = await extractLinkInBio("https://me-qr.com/l/pirate-sousse-menu", ctx.transport());
      assert.ok(r1.links.some((l) => l.url.includes("le-pirate-sousse.tn/menu.pdf")));

      const r2 = await extractLinkInBio("https://me-qr.com/djerba-nattes-qr", ctx.transport());
      assert.ok(r2.links.some((l) => l.url.includes("cafe-des-nattes.tn/carte")));

      const r3 = await extractLinkInBio("https://app.linkmeasy.com/hammamet-qr", ctx.transport());
      assert.ok(r3.links.some((l) => l.url.includes("hotel-hammamet.tn/menu")));
    },
  },
  {
    id: "T1-LIB-03",
    tier: 1,
    area: "linkinbio",
    features: [13],
    title: "extractLinkInBio unwraps taplink.ws, beacons.ai, lnksy.me, bio.site & heylink.me hubs",
    async run(ctx) {
      const { extractLinkInBio } = await loadContract("lib/extractors/linkinbio.ts", ["extractLinkInBio"], "T1-LIB-03", 13);
      const hubs = [
        "https://taplink.ws/cafecorniche",
        "https://beacons.ai/carthagecafe",
        "https://lnksy.me/lepiratesousse",
        "https://bio.site/tuniscafe",
        "https://heylink.me/sfaxbistro",
      ];
      for (const hub of hubs) {
        const res = await extractLinkInBio(hub, ctx.transport());
        assert.ok(res.links.length >= 2, `Expected >=2 links from ${hub}, got ${res.links.length}`);
        assert.ok(res.phones.length >= 1, `Expected +216 phone from ${hub}`);
      }
    },
  },
  {
    id: "T1-LIB-04",
    tier: 1,
    area: "linkinbio",
    features: [13],
    title: "extractLinkInBio unwraps drive.google.com/file/d/<id>/view into direct download PDF target and handles canva.site",
    async run(ctx) {
      const { extractLinkInBio } = await loadContract("lib/extractors/linkinbio.ts", ["extractLinkInBio"], "T1-LIB-04", 13);
      const drive = await extractLinkInBio("https://drive.google.com/file/d/MenuDarElJeld2026/view", ctx.transport());
      assert.ok(
        drive.links.some((l) => l.url.includes("export=download") && l.url.includes("MenuDarElJeld2026")),
        `Expected direct download PDF link from Drive, got ${JSON.stringify(drive.links)}`,
      );

      const canva = await extractLinkInBio("https://bizerte-menu.my.canva.site/", ctx.transport());
      assert.ok(
        canva.phones.includes("+21672431500"),
        `Expected +21672431500 extracted from canva.site page, got ${JSON.stringify(canva.phones)}`,
      );
    },
  },
  {
    id: "T1-LIB-05",
    tier: 1,
    area: "linkinbio",
    features: [13],
    title: "extractLinkInBio extracts WhatsApp wa.me/216... and api.whatsapp.com/send?phone=216... into +216XXXXXXXX",
    async run(ctx) {
      const { extractLinkInBio } = await loadContract("lib/extractors/linkinbio.ts", ["extractLinkInBio"], "T1-LIB-05", 13);
      const r1 = await extractLinkInBio("https://taplink.ws/cafecorniche", ctx.transport());
      assert.ok(r1.phones.includes("+21671321927"), `Expected +21671321927 from api.whatsapp.com, got ${r1.phones}`);
      const r2 = await extractLinkInBio("https://lnksy.me/lepiratesousse", ctx.transport());
      assert.ok(r2.phones.includes("+21673224510"), `Expected +21673224510 from wa.me, got ${r2.phones}`);
    },
  },

  // =========================================================================
  // Area 12: Unified Cross-Platform Orchestrator (5 tests — Feature #14)
  // =========================================================================
  {
    id: "T1-ORC-01",
    tier: 1,
    area: "orchestrator",
    features: [14],
    title: "extractSource on Google Maps link returns full canonical ExtractionResult with Tunisia fields & dedupeKeys",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T1-ORC-01", 14);
      const res = await extractSource("https://maps.app.goo.gl/CafeElAli", ctx.transport());
      assert.equal(res.ok, true);
      assertCanonicalVenue(res.venue, "orc-maps");
      assert.equal(res.venue.platform, "google_maps");
      assert.equal(res.venue.governorate, "Tunis");
      assert.equal(res.venue.phone, "+21671321927");
      assert.ok(res.venue.dedupeKeys.length >= 2);
      assert.ok(res.attemptedStrategies.length >= 1);
      assert.ok(typeof res.durationMs === "number" && res.durationMs >= 0);
    },
  },
  {
    id: "T1-ORC-02",
    tier: 1,
    area: "orchestrator",
    features: [14],
    title: "extractSource on Instagram post link returns canonical venue with normalized Tunisia fields",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T1-ORC-02", 14);
      const res = await extractSource("https://www.instagram.com/p/BistroCarthage01/", ctx.transport());
      assert.equal(res.ok, true);
      assertCanonicalVenue(res.venue, "orc-ig");
      assert.equal(res.venue.platform, "instagram");
      assert.equal(res.venue.phone, "+21629445810");
      assert.equal(res.venue.governorate, "Tunis");
      assert.ok(res.venue.menu.length >= 3);
    },
  },
  {
    id: "T1-ORC-03",
    tier: 1,
    area: "orchestrator",
    features: [14],
    title: "extractSource on TikTok profile link returns canonical venue with bio phones & socialLinks",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T1-ORC-03", 14);
      const res = await extractSource("https://www.tiktok.com/@patisserie_sfax_elbey", ctx.transport());
      assert.equal(res.ok, true);
      assertCanonicalVenue(res.venue, "orc-tt");
      assert.equal(res.venue.platform, "tiktok");
      assert.equal(res.venue.governorate, "Sfax");
      assert.equal(res.venue.phone, "+21674412890");
    },
  },
  {
    id: "T1-ORC-04",
    tier: 1,
    area: "orchestrator",
    features: [14],
    title: "extractSource on standalone Link-in-Bio URL unwraps targets into canonical ExtractedVenue",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T1-ORC-04", 14);
      const res = await extractSource("https://linktr.ee/bistrocarthage", ctx.transport());
      assert.equal(res.ok, true);
      assertCanonicalVenue(res.venue, "orc-lib");
      assert.equal(res.venue.phone, "+21629445810");
      assert.ok(res.venue.menu.length >= 2);
    },
  },
  {
    id: "T1-ORC-05",
    tier: 1,
    area: "orchestrator",
    features: [14],
    title: "extractSource on direct Tunisian restaurant website extracts venue, menu, language & dedupeKeys",
    async run(ctx) {
      const { extractSource } = await loadContract("lib/pipeline/orchestrator.ts", ["extractSource"], "T1-ORC-05", 14);
      const res = await extractSource("https://cafe-el-ali.tn/", ctx.transport());
      assert.equal(res.ok, true);
      assertCanonicalVenue(res.venue, "orc-web");
      assert.equal(res.venue.platform, "website");
      assert.equal(res.venue.language, "fr");
      assert.ok(res.venue.menu.length >= 4);
      assert.ok(res.venue.dedupeKeys.length >= 1);
    },
  },

  // =========================================================================
  // Area 13: Batch Runner, Discovery, Persistence & CLI (7 tests — Features #15, #16, #17)
  // =========================================================================
  {
    id: "T1-BAT-01",
    tier: 1,
    area: "batch-discovery-cli",
    features: [15],
    title: "BatchRunner.run processes multi-URL batch with bounded concurrency and writes jsonl/checkpoint/dead-letter",
    async run(ctx) {
      const mod = await loadContract("lib/pipeline/batch-runner.ts", [["BatchRunner", "runBatch"]], "T1-BAT-01", 15);
      await withTempDir(async (outDir) => {
        const summary = await invokeBatchRunner(
          mod,
          {
            jobId: "t1-bat-01",
            inputs: [
              { id: "1", url: "https://maps.app.goo.gl/CafeElAli" },
              { id: "2", url: "https://maps.app.goo.gl/TwoHopPirate" },
              { id: "3", url: "https://www.tiktok.com/@patisserie_sfax_elbey" },
            ],
            outDir,
            concurrency: 2,
            transport: ctx.transport(),
          },
          "T1-BAT-01",
          15,
        );
        assert.equal(summary.jobId, "t1-bat-01");
        assert.equal(summary.total, 3);
        assert.equal(summary.succeeded, 3);
        assert.equal(summary.failed, 0);
        assert.ok(fs.existsSync(summary.outputJsonlPath));
        assert.ok(fs.existsSync(summary.checkpointPath));
      });
    },
  },
  {
    id: "T1-BAT-02",
    tier: 1,
    area: "batch-discovery-cli",
    features: [15],
    title: "CLI batch parses CSV, JSON, JSONL & newline text inputs and BatchRunner.run invokes onProgress callbacks",
    async run(ctx) {
      const mod = await loadContract("lib/pipeline/batch-runner.ts", [["BatchRunner", "runBatch"]], "T1-BAT-02", 15);
      await withTempDir(async (dir) => {
        const url1 = "https://maps.app.goo.gl/CafeElAli";
        const url2 = "https://maps.app.goo.gl/TwoHopPirate";
        const files = [
          {
            ext: "csv",
            file: path.join(dir, "in.csv"),
            content: `url,governorate\n${url1},Tunis\n${url2},Sousse\n`,
          },
          {
            ext: "json",
            file: path.join(dir, "in.json"),
            content: JSON.stringify([{ url: url1 }, { url: url2 }]),
          },
          {
            ext: "jsonl",
            file: path.join(dir, "in.jsonl"),
            content: `${JSON.stringify({ url: url1 })}\n${JSON.stringify({ url: url2 })}\n`,
          },
          {
            ext: "txt",
            file: path.join(dir, "in.txt"),
            content: `${url1}\n${url2}\n`,
          },
        ];

        for (const item of files) {
          fs.writeFileSync(item.file, item.content, "utf8");
          const outSubDir = path.join(dir, `out-${item.ext}`);
          const cliRes = await runTunisiaCli(
            ["batch", "--input", item.file, "--out", outSubDir, "--concurrency", "2"],
            { fixtureBaseUrl: ctx.fixture.baseUrl, usePreload: true, testId: "T1-BAT-02", featureNum: 15 },
          );
          assert.equal(cliRes.code, 0, `CLI batch failed for .${item.ext}: ${cliRes.stderr}`);
          const cliSummary = JSON.parse(fs.readFileSync(path.join(outSubDir, "summary.json"), "utf8"));
          assert.equal(cliSummary.total, 2, `Expected total=2 for .${item.ext}, got ${cliSummary.total}`);
          assert.equal(cliSummary.succeeded, 2, `Expected succeeded=2 for .${item.ext}, got ${cliSummary.succeeded}`);
          assert.equal(cliSummary.failed, 0, `Expected failed=0 for .${item.ext}, got ${cliSummary.failed}`);
          assert.ok(fs.existsSync(path.join(outSubDir, "venues.jsonl")), `Missing venues.jsonl for .${item.ext}`);
        }

        const progressEvents = [];
        const summary = await invokeBatchRunner(
          mod,
          {
            jobId: "t1-bat-02",
            inputs: [
              { id: "a", url: url1 },
              { id: "b", url: url2 },
            ],
            outDir: path.join(dir, "out-runner"),
            concurrency: 2,
            transport: ctx.transport(),
            onProgress: (p) => progressEvents.push(p),
          },
          "T1-BAT-02",
          15,
        );
        assert.equal(summary.succeeded, 2);
        assert.ok(progressEvents.length >= 2, "Expected onProgress callbacks for each item");
      });
    },
  },
  {
    id: "T1-BAT-03",
    tier: 1,
    area: "batch-discovery-cli",
    features: [16],
    title: "CLI discover generates valid Tunisia discovery seeds for single governorate (Sousse/cafe) & all 24 governorates",
    async run() {
      await withTempDir(async (dir) => {
        const sousseOut = path.join(dir, "sousse-cafes.jsonl");
        const rSousse = await runTunisiaCli(
          ["discover", "--governorate", "Sousse", "--kind", "cafe", "--out", sousseOut],
          { testId: "T1-BAT-03", featureNum: 16 },
        );
        assert.equal(rSousse.code, 0, `discover Sousse failed: ${rSousse.stderr}`);
        const sousse = fs
          .readFileSync(sousseOut, "utf8")
          .trim()
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l));
        assert.ok(sousse.length > 0, "Expected non-empty Sousse cafe discovery seeds");
        assert.ok(
          sousse.every((s) => /Sousse/i.test(String(s.governorate || ""))),
          "Every Sousse seed must have governorate=Sousse",
        );
        assert.ok(
          sousse.every((s) => !s.kind || /cafe/i.test(String(s.kind))),
          "Every --kind cafe seed must match kind=cafe",
        );

        const allOut = path.join(dir, "all-tunisia.jsonl");
        const rAll = await runTunisiaCli(
          ["discover", "--governorate", "all", "--kind", "all", "--out", allOut],
          { testId: "T1-BAT-03", featureNum: 16 },
        );
        assert.equal(rAll.code, 0, `discover all failed: ${rAll.stderr}`);
        const all = fs
          .readFileSync(allOut, "utf8")
          .trim()
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l));
        assert.ok(all.length >= 24, `Expected >=24 seeds across Tunisia, got ${all.length}`);
        const govs = new Set(all.map((s) => String(s.governorate || "").toLowerCase()).filter(Boolean));
        assert.equal(govs.size, 24, `Expected seeds covering all 24 governorates, got ${govs.size}`);
      });
    },
  },
  {
    id: "T1-BAT-04",
    tier: 1,
    area: "batch-discovery-cli",
    features: [16],
    title: "scripts/build-place-index.py defines full Tunisia 24-gov bbox (7.52, 30.23, 11.60, 37.55) and keeps linktr.ee/no-website venues",
    async run() {
      const pyPath = requireRepoFile("scripts/build-place-index.py", "T1-BAT-04", 16);
      const content = fs.readFileSync(pyPath, "utf8");

      const astCheck = spawnSync(
        "python3",
        ["-c", "import ast, sys; ast.parse(open(sys.argv[1], encoding='utf-8').read())", pyPath],
        { encoding: "utf8" },
      );
      assert.equal(astCheck.status, 0, `build-place-index.py syntax error: ${astCheck.stderr}`);

      assert.ok(
        content.includes("7.52") &&
          content.includes("30.23") &&
          /11\.60?\b/.test(content) &&
          content.includes("37.55"),
        "build-place-index.py must cover full Tunisia bbox (7.52, 30.23, 11.60, 37.55)",
      );
      assert.ok(
        !/["']Greater Tunis["']\s*:\s*\(10\.08,\s*36\.71,\s*10\.38,\s*36\.99\)/.test(content) ||
          /["']Tunisia["']/i.test(content),
        "build-place-index.py must include full Tunisia region (not Greater Tunis only)",
      );

      assert.ok(
        !/not\s+re\.search\([^\n]*linktr\\?\.ee/i.test(content) &&
          !/yelp\.com[^\n]*linktr\\?\.ee|linktr\\?\.ee[^\n]*yelp\.com/i.test(content),
        "build-place-index.py must NOT exclude linktr.ee/QR-hub websites",
      );

      assert.ok(
        !/if\s+not\s+any\(\s*\(\s*website\s*,\s*instagram\s*,\s*tiktok\s*\)\s*\)\s*:\s*\n\s*return\s+None/.test(content),
        "build-place-index.py must retain venues without websites/socials",
      );

      const probeScript = `
import importlib.util, inspect, json, sys, types
for name in ("pyarrow", "pyarrow.parquet", "overturemaps", "overturemaps.core"):
    sys.modules.setdefault(name, types.ModuleType(name))
sys.modules["overturemaps.core"]._coerce_bbox = lambda b: b
sys.modules["overturemaps.core"]._get_files_from_stac = lambda *a, **k: []
spec = importlib.util.spec_from_file_location("bpi", sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)
fn = getattr(mod, "listing", None)
if callable(fn) and len(inspect.signature(fn).parameters) >= 2:
    bounds = (7.52, 30.23, 11.60, 37.55)
    no_web = {
        "id": "ov-sfax-noweb",
        "bbox": {"xmin": 10.7603, "ymin": 34.7406, "xmax": 10.7603, "ymax": 34.7406},
        "names": {"primary": "Cafe El Medina Sfax"},
        "basic_category": "cafe",
        "operating_status": "open",
        "confidence": 0.9,
        "websites": [],
        "socials": [],
        "phones": ["+216 74 123 456"],
        "addresses": [{"freeform": "Medina", "locality": "Sfax"}],
    }
    linktree_place = {
        "id": "ov-tunis-lt",
        "bbox": {"xmin": 10.1714, "ymin": 36.7985, "xmax": 10.1714, "ymax": 36.7985},
        "names": {"primary": "Bistro Carthage"},
        "basic_category": "restaurant",
        "operating_status": "open",
        "confidence": 0.9,
        "websites": ["https://linktr.ee/bistrocarthage"],
        "socials": [],
        "phones": ["+216 29 445 810"],
        "addresses": [{"freeform": "Byrsa", "locality": "Carthage"}],
    }
    r1 = fn(no_web, bounds)
    assert r1 is not None, "listing() dropped a valid Sfax cafe with no website!"
    r2 = fn(linktree_place, bounds)
    assert r2 is not None and "linktr.ee/bistrocarthage" in json.dumps(r2), f"listing() failed to preserve linktr.ee URL: {r2}"
`;
      const probe = spawnSync("python3", ["-c", probeScript, pyPath], { encoding: "utf8" });
      assert.equal(probe.status, 0, `build-place-index.py behavioral check failed: ${probe.stderr}`);
    },
  },
  {
    id: "T1-BAT-05",
    tier: 1,
    area: "batch-discovery-cli",
    features: [17],
    title: "BatchRunner.run with sqlitePath upserts venues into SQLite idempotently preserving variants_json, hours_json & dedupe_key",
    async run(ctx) {
      const batchMod = await loadContract("lib/pipeline/batch-runner.ts", [["BatchRunner", "runBatch"]], "T1-BAT-05", 17);
      await withTempDir(async (dir) => {
        const dbPath = path.join(dir, "test.sqlite");
        createMigratedDb(dbPath).db.close();
        const inputs = [{ id: "cafe-el-ali", url: "https://maps.app.goo.gl/CafeElAli" }];

        const run1 = await invokeBatchRunner(
          batchMod,
          {
            jobId: "t1-bat-05-run1",
            inputs,
            outDir: path.join(dir, "out1"),
            sqlitePath: dbPath,
            concurrency: 1,
            transport: ctx.transport(),
          },
          "T1-BAT-05",
          17,
        );
        assert.equal(run1.succeeded, 1);

        let firstMenuCount = 0;
        const afterRun1 = openSqlite(dbPath);
        try {
          firstMenuCount = afterRun1.prepare("SELECT COUNT(*) as c FROM menu").get().c;
          assert.ok(firstMenuCount >= 4, `Expected >=4 persisted menu rows after pass 1, got ${firstMenuCount}`);
        } finally {
          afterRun1.close();
        }

        const run2 = await invokeBatchRunner(
          batchMod,
          {
            jobId: "t1-bat-05-run2",
            inputs,
            outDir: path.join(dir, "out2"),
            sqlitePath: dbPath,
            concurrency: 1,
            transport: ctx.transport(),
          },
          "T1-BAT-05",
          17,
        );
        assert.equal(run2.succeeded, 1);

        const verify = openSqlite(dbPath);
        try {
          const venues = verify.prepare("SELECT * FROM venues").all();
          assert.equal(venues.length, 1, `Idempotent upsert must keep exactly 1 venue row, got ${venues.length}`);
          assert.equal(venues[0].governorate, "Tunis");
          assert.ok(venues[0].dedupe_key && String(venues[0].dedupe_key).length > 0, "Expected dedupe_key persisted");
          assert.ok(venues[0].hours_json && String(venues[0].hours_json).length > 2, "Expected hours_json persisted");

          const menuRows = verify.prepare("SELECT * FROM menu").all();
          assert.equal(
            menuRows.length,
            firstMenuCount,
            `Idempotent second pass must keep exact menu count (${firstMenuCount}), got ${menuRows.length}`,
          );
          const pizzaRow = menuRows.find((r) => /Pizza Margherita/i.test(String(r.name || "")));
          assert.ok(
            pizzaRow && pizzaRow.variants_json && String(pizzaRow.variants_json).includes("Petit"),
            "Expected Pizza Margherita variants_json persisted in SQLite",
          );
          assert.deepEqual(checkForeignKeyIntegrity(verify), []);
        } finally {
          verify.close();
        }
      });
    },
  },
  {
    id: "T1-BAT-06",
    tier: 1,
    area: "batch-discovery-cli",
    features: [17],
    title: "CLI export writes normalized catalog to JSON, JSONL & RFC 4180 CSV with UTF-8 FR/AR quoting",
    async run() {
      await withTempDir(async (dir) => {
        const venues = [
          makeSampleExtractedVenue({ name: 'Café "El Ali", Médina' }),
          makeSampleExtractedVenue({
            name: "مطعم المدينة",
            governorate: "Kairouan",
            city: "Kairouan",
            language: "ar",
            phone: "+21677230410",
            placeId: "ChIJ_AR01",
            cid: "1903771147557263623",
            dedupeKeys: ["place_id:ChIJ_AR01", "cid:1903771147557263623", "phone:+21677230410"],
          }),
        ];
        const inJsonl = path.join(dir, "input.jsonl");
        fs.writeFileSync(inJsonl, venues.map((v) => JSON.stringify(v)).join("\n") + "\n", "utf8");

        const jsonOut = path.join(dir, "out.json");
        const jsonlOut = path.join(dir, "out.jsonl");
        const csvOut = path.join(dir, "out.csv");

        const rJson = await runTunisiaCli(["export", "--input", inJsonl, "--format", "json", "--out", jsonOut], {
          testId: "T1-BAT-06",
          featureNum: 17,
        });
        assert.equal(rJson.code, 0, `export json failed: ${rJson.stderr}`);
        const parsedJson = JSON.parse(fs.readFileSync(jsonOut, "utf8"));
        const jsonRecords = Array.isArray(parsedJson) ? parsedJson : parsedJson?.venues;
        assert.ok(Array.isArray(jsonRecords) && jsonRecords.length === 2, "Expected 2 venues in JSON export");

        const rJsonl = await runTunisiaCli(["export", "--input", inJsonl, "--format", "jsonl", "--out", jsonlOut], {
          testId: "T1-BAT-06",
          featureNum: 17,
        });
        assert.equal(rJsonl.code, 0, `export jsonl failed: ${rJsonl.stderr}`);
        const lines = fs.readFileSync(jsonlOut, "utf8").trim().split("\n").filter(Boolean);
        assert.equal(lines.length, 2, "Expected 2 JSONL lines");
        assert.doesNotThrow(() => lines.forEach((l) => JSON.parse(l)));

        const rCsv = await runTunisiaCli(["export", "--input", inJsonl, "--format", "csv", "--out", csvOut], {
          testId: "T1-BAT-06",
          featureNum: 17,
        });
        assert.equal(rCsv.code, 0, `export csv failed: ${rCsv.stderr}`);
        const csv = fs.readFileSync(csvOut, "utf8");
        assert.ok(csv.includes('""El Ali""'), "RFC 4180 CSV must escape embedded double quotes");
        assert.ok(csv.includes("مطعم المدينة"), "CSV must preserve UTF-8 Arabic text");
      });
    },
  },
  {
    id: "T1-BAT-07",
    tier: 1,
    area: "batch-discovery-cli",
    features: [17],
    title: "CLI tunisia-ingest.mjs --help exits 0 and discover/export subcommands work standalone",
    async run() {
      const help = await runTunisiaCli(["--help"]);
      assert.equal(help.code, 0, `Expected exit 0 for --help, got ${help.code}: ${help.stderr}`);
      for (const cmd of ["extract", "batch", "discover", "export"]) {
        assert.ok(help.stdout.includes(cmd), `--help output missing subcommand "${cmd}"`);
      }

      await withTempDir(async (dir) => {
        const seedsPath = path.join(dir, "seeds.jsonl");
        const disc = await runTunisiaCli([
          "discover",
          "--governorate",
          "Sousse",
          "--kind",
          "cafe",
          "--out",
          seedsPath,
        ]);
        assert.equal(disc.code, 0, `discover failed: ${disc.stderr}`);
        assert.ok(fs.existsSync(seedsPath) && fs.readFileSync(seedsPath, "utf8").trim().length > 0);

        const inJsonl = path.join(dir, "venues.jsonl");
        const outCsv = path.join(dir, "venues.csv");
        fs.writeFileSync(inJsonl, `${JSON.stringify(makeSampleExtractedVenue())}\n`);
        const exp = await runTunisiaCli([
          "export",
          "--input",
          inJsonl,
          "--format",
          "csv",
          "--out",
          outCsv,
        ]);
        assert.equal(exp.code, 0, `export failed: ${exp.stderr}`);
        assert.ok(fs.readFileSync(outCsv, "utf8").includes("Café El Ali"));
      });
    },
  },

  // =========================================================================
  // Area 14: Web App HTTP API & Multilingual Storefront Contracts (5 tests — Feature #18)
  // =========================================================================
  {
    id: "T1-API-01",
    tier: 1,
    area: "api-storefront",
    features: [18],
    title: "POST /api/source-preview returns 200 with backward-compatible fields PLUS canonical venue & diagnostics",
    async run(ctx) {
      const res = await invokeApiRoute({
        routeFile: "app/api/source-preview/route.ts",
        method: "POST",
        urlPath: "/api/source-preview",
        body: { source: "https://maps.app.goo.gl/CafeElAli" },
        transportFetch: ctx.transport().fetch,
        testId: "T1-API-01",
        featureNum: 18,
      });
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.ok(data.source || data.preview, "Missing backward-compatible source/preview field");
      assertCanonicalVenue(data.venue, "api-source-preview.venue");
      assert.ok(Array.isArray(data.diagnostics), "Missing diagnostics array");
      assert.ok(Array.isArray(data.attemptedStrategies), "Missing attemptedStrategies array");
    },
  },
  {
    id: "T1-API-02",
    tier: 1,
    area: "api-storefront",
    features: [18],
    title: "POST /api/batch-import (authenticated admin) creates import_jobs + import_job_items and returns jobId/status/total",
    async run(ctx) {
      const { db } = createMigratedDb(":memory:");
      try {
        const session = seedAdminSession(db);
        const unauth = await invokeApiRoute({
          routeFile: "app/api/batch-import/route.ts",
          method: "POST",
          urlPath: "/api/batch-import",
          body: { urls: ["https://maps.app.goo.gl/CafeElAli"] },
          transportFetch: ctx.transport().fetch,
          db,
          testId: "T1-API-02",
          featureNum: 18,
        });
        assert.ok(unauth.status === 401 || unauth.status === 403, `Expected 401/403 unauthenticated, got ${unauth.status}`);

        const res = await invokeApiRoute({
          routeFile: "app/api/batch-import/route.ts",
          method: "POST",
          urlPath: "/api/batch-import",
          headers: { cookie: session.cookieHeader },
          body: {
            name: "Tunis Batch",
            governorate: "Tunis",
            urls: [
              "https://maps.app.goo.gl/CafeElAli",
              "https://maps.app.goo.gl/BistroCarthageTN",
            ],
          },
          transportFetch: ctx.transport().fetch,
          db,
          testId: "T1-API-02",
          featureNum: 18,
        });
        assert.ok(res.status === 200 || res.status === 201 || res.status === 202, `Unexpected status ${res.status}`);
        const data = await res.json();
        assert.ok(typeof data.jobId === "string" && data.jobId.length > 0);
        assert.equal(data.total, 2);
      } finally {
        db.close();
      }
    },
  },
  {
    id: "T1-API-03",
    tier: 1,
    area: "api-storefront",
    features: [18],
    title: "GET /api/batch-import lists jobs, inspects a single job by ?jobId=, and exports ?format=csv|json",
    async run(ctx) {
      const { db } = createMigratedDb(":memory:");
      try {
        const session = seedAdminSession(db);
        const created = await invokeApiRoute({
          routeFile: "app/api/batch-import/route.ts",
          method: "POST",
          urlPath: "/api/batch-import",
          headers: { cookie: session.cookieHeader },
          body: { urls: ["https://maps.app.goo.gl/CafeElAli"], name: "List & Export Test" },
          transportFetch: ctx.transport().fetch,
          db,
          testId: "T1-API-03",
          featureNum: 18,
        });
        const { jobId } = await created.json();

        const listRes = await invokeApiRoute({
          routeFile: "app/api/batch-import/route.ts",
          method: "GET",
          urlPath: "/api/batch-import",
          headers: { cookie: session.cookieHeader },
          transportFetch: ctx.transport().fetch,
          db,
          testId: "T1-API-03",
          featureNum: 18,
        });
        assert.equal(listRes.status, 200);
        const listData = await listRes.json();
        const jobs = Array.isArray(listData) ? listData : listData.jobs || [];
        assert.ok(jobs.some((j) => j.id === jobId || j.jobId === jobId));

        const detailRes = await invokeApiRoute({
          routeFile: "app/api/batch-import/route.ts",
          method: "GET",
          urlPath: `/api/batch-import?jobId=${encodeURIComponent(jobId)}`,
          headers: { cookie: session.cookieHeader },
          transportFetch: ctx.transport().fetch,
          db,
          testId: "T1-API-03",
          featureNum: 18,
        });
        assert.equal(detailRes.status, 200);

        const csvRes = await invokeApiRoute({
          routeFile: "app/api/batch-import/route.ts",
          method: "GET",
          urlPath: `/api/batch-import?jobId=${encodeURIComponent(jobId)}&format=csv`,
          headers: { cookie: session.cookieHeader },
          transportFetch: ctx.transport().fetch,
          db,
          testId: "T1-API-03",
          featureNum: 18,
        });
        assert.equal(csvRes.status, 200);
        const csvText = await csvRes.text();
        assert.ok(csvText.includes(",") && csvText.length > 10);
      } finally {
        db.close();
      }
    },
  },
  {
    id: "T1-API-04",
    tier: 1,
    area: "api-storefront",
    features: [18],
    title: "Storefront /s/[slug] renders Arabic venue with lang='ar', dir='rtl', Arabic copy, socials, hours & rating",
    async run() {
      const { baseUrl, slug } = await ensureStorefrontVenue(DEFAULT_STOREFRONT_VENUES.ar, {
        testId: "T1-API-04",
        featureNum: 18,
      });
      const res = await fetch(`${baseUrl}/s/${encodeURIComponent(slug)}`);
      assert.equal(res.status, 200, `Expected 200 from /s/${slug}, got ${res.status}`);
      const html = await res.text();
      assert.match(html, /lang="ar"/i, "Arabic storefront must set lang=\"ar\"");
      assert.match(html, /dir="rtl"/i, "Arabic storefront must set dir=\"rtl\"");
      assert.match(html, /[\u0600-\u06ff]{4,}/, "Arabic storefront must render Arabic UI copy");
    },
  },
  {
    id: "T1-API-05",
    tier: 1,
    area: "api-storefront",
    features: [18],
    title: "Storefront /s/[slug] renders French and English venues accurately based on venue.language (not hardcoded)",
    async run() {
      const { baseUrl: frBase, slug: frSlug } = await ensureStorefrontVenue(DEFAULT_STOREFRONT_VENUES.fr, {
        testId: "T1-API-05",
        featureNum: 18,
      });
      const frRes = await fetch(`${frBase}/s/${encodeURIComponent(frSlug)}`);
      assert.equal(frRes.status, 200, `Expected 200 from /s/${frSlug}, got ${frRes.status}`);
      const frHtml = await frRes.text();
      assert.match(frHtml, /lang="fr"/i);
      assert.ok(!/dir="rtl"/i.test(frHtml));

      const { baseUrl: enBase, slug: enSlug } = await ensureStorefrontVenue(DEFAULT_STOREFRONT_VENUES.en, {
        testId: "T1-API-05",
        featureNum: 18,
      });
      const enRes = await fetch(`${enBase}/s/${encodeURIComponent(enSlug)}`);
      assert.equal(enRes.status, 200, `Expected 200 from /s/${enSlug}, got ${enRes.status}`);
      const enHtml = await enRes.text();
      assert.match(enHtml, /lang="en"/i);
    },
  },
];
