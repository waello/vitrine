import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildSlugStem,
  createImportJob,
  escapeCsvField,
  exportVenuesToCsv,
  exportVenuesToJson,
  exportVenuesToJsonl,
  openSqlitePersistence,
  readVenuesFromDb,
  readVenuesFromSource,
  readVenuesFromSqlite,
  updateImportJob,
  upsertImportJobItem,
  upsertVenue,
  upsertVenuesBatch,
} from "../../lib/pipeline/persistence";
import type { ExtractedVenue } from "../../lib/schema/venue-ingestion";
import { computeDedupeKeys } from "../../lib/tunisia/dedupe";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function sampleVenue(overrides: Partial<ExtractedVenue> = {}): ExtractedVenue {
  const base: ExtractedVenue = {
    name: 'Café "El Ali", Médina',
    kind: "cafe",
    sourceUrl: "https://maps.google.com/?cid=111222",
    canonicalUrl: "https://maps.google.com/?cid=111222",
    platform: "google_maps",
    placeId: "ChIJElAli001",
    cid: "111222",
    featureId: "0x12fd34:0x1b27e",
    description: "Vue panoramique sur la Médina de Tunis",
    address: "45 bis Rue Jemaâ Zitouna, Tunis",
    governorate: "Tunis",
    city: "Tunis",
    latitude: 36.7972,
    longitude: 10.1711,
    phone: "+21671321927",
    rating: 4.6,
    reviewCount: 412,
    language: "fr",
    currency: "TND",
    hours: [
      { day: 1, open: "08:00", close: "23:00" },
      { day: 2, open: "08:00", close: "23:00" },
    ],
    photos: ["https://lh3.googleusercontent.com/el-ali-1"],
    gallery: ["https://lh3.googleusercontent.com/el-ali-2"],
    reviews: ["Excellent thé aux pignons!"],
    socialLinks: {
      website: "https://elali.tn",
      instagram: "https://www.instagram.com/cafeelali/",
    },
    menuUrl: "https://elali.tn/menu",
    menu: [
      {
        name: "Pizza Margherita",
        category: "Pizzas",
        priceMillimes: 12000,
        currency: "TND",
        variants: [
          { label: "Petit", priceMillimes: 12000 },
          { label: "Grand", priceMillimes: 18500 },
        ],
        confidence: 0.95,
      },
      {
        name: "Loup Grillé",
        category: "Poissons",
        priceMillimes: null,
        priceText: "au poids",
        currency: "TND",
        confidence: 0.88,
      },
    ],
    dedupeKeys: [],
    diagnostics: [],
    ...overrides,
  };
  base.dedupeKeys = computeDedupeKeys(base);
  return base;
}

describe("M4 Persistence — SQLite auto-migration, idempotent upsert & FK integrity", () => {
  it("auto-bootstraps fresh SQLite DB, upserts idempotently across signals, preserves null prices/variants/sort_order & FK integrity", async () => {
    const dir = makeTempDir("vitrine-m4-db-");
    const dbPath = join(dir, "fresh.sqlite");

    const handle = await openSqlitePersistence(dbPath);
    try {
      const v1 = sampleVenue();
      const first = await upsertVenue(handle.db, v1);
      expect(first.action).toBe("inserted");
      expect(first.menuCount).toBe(2);

      // Re-upsert same venue from Instagram with additional menu item & TikTok link
      const igIncoming = sampleVenue({
        platform: "instagram",
        sourceUrl: "https://www.instagram.com/p/ElAliPost1/",
        canonicalUrl: "https://www.instagram.com/p/ElAliPost1/",
        placeId: undefined,
        cid: undefined,
        featureId: undefined,
        socialLinks: {
          instagram: "https://www.instagram.com/cafeelali/",
          tiktok: "https://www.tiktok.com/@cafeelali",
        },
        photos: ["data:image/png;base64,AAAA_DO_NOT_STORE"],
        menu: [
          {
            name: "Thé aux Pignons",
            category: "Boissons",
            priceMillimes: 6500,
            currency: "TND",
          },
        ],
      });

      const second = await upsertVenue(handle.db, igIncoming);
      expect(second.action).toBe("merged");
      expect(second.venueId).toBe(first.venueId);
      expect(second.slug).toBe(first.slug);
      expect(second.menuCount).toBe(3);

      // Round-trip read preserves null priceMillimes, priceText, variants, remote photo (not data URI)
      const loaded = await readVenuesFromDb(handle.db);
      expect(loaded).toHaveLength(1);
      expect(loaded[0].socialLinks.tiktok).toBe("https://www.tiktok.com/@cafeelali");
      expect(loaded[0].photos[0]).toBe("https://lh3.googleusercontent.com/el-ali-1");
      const loup = loaded[0].menu.find((m) => m.name === "Loup Grillé");
      expect(loup?.priceMillimes).toBeNull();
      expect(loup?.priceText).toBe("au poids");
      const pizza = loaded[0].menu.find((m) => m.name === "Pizza Margherita");
      expect(pizza?.variants).toEqual([
        { label: "Petit", priceMillimes: 12000 },
        { label: "Grand", priceMillimes: 18500 },
      ]);
    } finally {
      handle.close();
    }

    // Verify raw SQLite rows, sort_order, menu.price NOT NULL coercion, and PRAGMA foreign_key_check
    const rawDb = new DatabaseSync(dbPath);
    try {
      const venues = rawDb.prepare("SELECT * FROM venues").all() as Array<Record<string, unknown>>;
      expect(venues).toHaveLength(1);
      expect(venues[0].governorate).toBe("Tunis");
      expect(venues[0].photo).toBe("https://lh3.googleusercontent.com/el-ali-1");
      expect(String(venues[0].hours_json)).toContain("08:00");

      const menuRows = rawDb
        .prepare("SELECT name, price, variants_json, sort_order FROM menu ORDER BY sort_order ASC")
        .all() as Array<{ name: string; price: number; variants_json: string | null; sort_order: number }>;
      expect(menuRows).toHaveLength(3);
      expect(menuRows.map((r) => r.sort_order)).toEqual([0, 1, 2]);
      expect(menuRows[1].name).toBe("Loup Grillé");
      expect(menuRows[1].price).toBe(0);
      expect(menuRows[0].variants_json).toContain("Petit");

      const fk = rawDb.prepare("PRAGMA foreign_key_check").all();
      expect(fk).toEqual([]);
    } finally {
      rawDb.close();
    }
  });

  it("avoids dar-olive demo slug, handles Arabic-only names & respects >500m multi-branch dedupe guard", async () => {
    const dir = makeTempDir("vitrine-m4-slugs-");
    const dbPath = join(dir, "slugs.sqlite");
    const handle = await openSqlitePersistence(dbPath);

    try {
      const demoCollision = sampleVenue({
        name: "Dar Olive",
        placeId: "ChIJDarOliveReal",
        cid: undefined,
        featureId: undefined,
        phone: "+21671555001",
      });
      const arabicOnly = sampleVenue({
        name: "مطعم المدينة",
        language: "ar",
        governorate: "Kairouan",
        city: "Kairouan",
        latitude: 35.6781,
        longitude: 10.0963,
        placeId: "ChIJKairouan01",
        cid: undefined,
        featureId: undefined,
        phone: "+21677222333",
        socialLinks: {},
      });
      // Multi-branch cafe sharing same phone >500m away must NOT merge!
      const branchA = sampleVenue({
        name: "Cosmitto Lac 1",
        placeId: undefined,
        cid: undefined,
        featureId: undefined,
        latitude: 36.835,
        longitude: 10.23,
        phone: "+21671900900",
        socialLinks: {},
      });
      const branchB = sampleVenue({
        name: "Cosmitto La Marsa",
        placeId: undefined,
        cid: undefined,
        featureId: undefined,
        latitude: 36.878,
        longitude: 10.325,
        phone: "+21671900900",
        socialLinks: {},
      });

      const results = await upsertVenuesBatch(handle.db, [
        demoCollision,
        arabicOnly,
        branchA,
        branchB,
      ]);

      expect(results[0].slug).not.toBe("dar-olive");
      expect(results[0].slug).toMatch(/^dar-olive-[a-f0-9]{8}$/);
      expect(results[1].slug).toMatch(/^business/);
      expect(results[2].action).toBe("inserted");
      expect(results[3].action).toBe("inserted");
      expect(results[2].venueId).not.toBe(results[3].venueId);

      // Import jobs & items tracking
      await createImportJob(handle.db, {
        id: "job-test-1",
        total: 4,
        status: "running",
      });
      await upsertImportJobItem(handle.db, {
        jobId: "job-test-1",
        inputUrl: arabicOnly.sourceUrl,
        status: "succeeded",
        venueId: results[1].venueId,
        governorate: "Kairouan",
        menuItemCount: arabicOnly.menu.length,
      });
      await updateImportJob(handle.db, "job-test-1", {
        status: "completed",
        processed: 4,
        succeeded: 4,
        completedAt: Date.now(),
      });
    } finally {
      handle.close();
    }

    const roundTripped = await readVenuesFromSqlite(dbPath);
    expect(roundTripped).toHaveLength(4);
    expect(buildSlugStem("Café L'Étoile")).toBe("cafe-l-etoile");
  });

  it("migrates pre-0004 (0000..0003) SQLite DBs cleanly without index-ordering errors and preserves legacy rows", async () => {
    const dir = makeTempDir("vitrine-m4-pre0004-");
    const dbPath = join(dir, "legacy.sqlite");
    const drizzleDir = resolve(process.cwd(), "drizzle");
    const pre0004Files = [
      "0000_organic_thing.sql",
      "0001_free_cloak.sql",
      "0002_harsh_richard_fisk.sql",
      "0003_sticky_shiver_man.sql",
    ];

    const seedDb = new DatabaseSync(dbPath);
    try {
      seedDb.exec("PRAGMA foreign_keys = ON;");
      for (const file of pre0004Files) {
        const sql = readFileSync(join(drizzleDir, file), "utf8");
        const statements = sql
          .split("--> statement-breakpoint")
          .map((s) => s.trim())
          .filter(Boolean);
        for (const stmt of statements) {
          seedDb.exec(stmt);
        }
      }

      // Insert an existing legacy pre-0004 venue row
      seedDb
        .prepare(
          `INSERT INTO venues (id, owner, slug, name, kind, address, phone, photo)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          "legacy-venue-1",
          "owner-1",
          "cafe-ancien-tunis",
          "Café Ancien Tunis",
          "cafe",
          "Medina, Tunis",
          "+21671000111",
          "",
        );
    } finally {
      seedDb.close();
    }

    // openSqlitePersistence() runs ensureSchema() and must upgrade cleanly
    const handle = await openSqlitePersistence(dbPath);
    try {
      const upserted = await upsertVenue(
        handle.db,
        sampleVenue({
          name: "Bistro Migré",
          placeId: "ChIJMigrated004",
          governorate: "Sousse",
        }),
      );
      expect(upserted.action).toBe("inserted");
    } finally {
      handle.close();
    }

    const verifyDb = new DatabaseSync(dbPath);
    try {
      const cols = (
        verifyDb.prepare("PRAGMA table_info(venues)").all() as Array<{ name: string }>
      ).map((c) => c.name);
      expect(cols).toContain("governorate");
      expect(cols).toContain("place_id");
      expect(cols).toContain("dedupe_key");
      expect(cols).toContain("source_metadata_json");

      const indexes = (
        verifyDb
          .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'venues'")
          .all() as Array<{ name: string }>
      ).map((r) => r.name);
      expect(indexes).toContain("venue_governorate");
      expect(indexes).toContain("venue_place_id");
      expect(indexes).toContain("venue_dedupe_key");

      const legacyRow = verifyDb
        .prepare("SELECT id, name, slug FROM venues WHERE id = ?")
        .get("legacy-venue-1") as { id: string; name: string; slug: string } | undefined;
      expect(legacyRow).toEqual({
        id: "legacy-venue-1",
        name: "Café Ancien Tunis",
        slug: "cafe-ancien-tunis",
      });

      const fkCheck = verifyDb.prepare("PRAGMA foreign_key_check").all();
      expect(fkCheck).toEqual([]);
    } finally {
      verifyDb.close();
    }
  });

  it("falls back past rejected data: URIs to first valid remote photo for venues.photo on insert and update", async () => {
    const dir = makeTempDir("vitrine-m4-photo-");
    const dbPath = join(dir, "photos.sqlite");
    const handle = await openSqlitePersistence(dbPath);

    try {
      const inserted = await upsertVenue(
        handle.db,
        sampleVenue({
          name: "Café Hero Photo",
          placeId: "ChIJHeroPhoto1",
          photos: [
            "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD",
            "https://lh5.googleusercontent.com/p/valid-hero.jpg",
          ],
        }),
      );
      expect(inserted.action).toBe("inserted");

      // Also test update branch when existing venue had no photo and incoming has [data:, https://]
      const emptyPhotoVenue = await upsertVenue(
        handle.db,
        sampleVenue({
          name: "Café Update Photo",
          placeId: "ChIJHeroPhoto2",
          cid: undefined,
          featureId: undefined,
          phone: "+21671999111",
          socialLinks: {},
          photos: [],
        }),
      );
      await upsertVenue(
        handle.db,
        sampleVenue({
          name: "Café Update Photo",
          placeId: "ChIJHeroPhoto2",
          cid: undefined,
          featureId: undefined,
          phone: "+21671999111",
          socialLinks: {},
          photos: [
            "data:image/png;base64,iVBORw0KGgo=",
            "https://lh5.googleusercontent.com/p/updated-hero.jpg",
          ],
        }),
      );

      const rawDb = new DatabaseSync(dbPath);
      try {
        const row1 = rawDb
          .prepare("SELECT photo FROM venues WHERE id = ?")
          .get(inserted.venueId) as { photo: string };
        expect(row1.photo).toBe("https://lh5.googleusercontent.com/p/valid-hero.jpg");

        const row2 = rawDb
          .prepare("SELECT photo FROM venues WHERE id = ?")
          .get(emptyPhotoVenue.venueId) as { photo: string };
        expect(row2.photo).toBe("https://lh5.googleusercontent.com/p/updated-hero.jpg");
      } finally {
        rawDb.close();
      }
    } finally {
      handle.close();
    }
  });

  it("throws ENOENT instead of creating an empty file when reading a nonexistent SQLite path", async () => {
    const dir = makeTempDir("vitrine-m4-missing-db-");
    const missingDb = join(dir, "does-not-exist.sqlite");
    await expect(readVenuesFromSource(missingDb)).rejects.toThrow(/ENOENT/i);
    expect(existsSync(missingDb)).toBe(false);
  });
});

describe("M4 Persistence — Pure JSON, JSONL & RFC 4180 CSV Exporters", () => {
  it("escapes CSV quotes/commas/newlines per RFC 4180 and preserves UTF-8 French & Arabic text", async () => {
    expect(escapeCsvField('Café "El Ali", Médina')).toBe('"Café ""El Ali"", Médina"');
    expect(escapeCsvField("Line1\nLine2")).toBe('"Line1\nLine2"');

    const venues = [
      sampleVenue(),
      sampleVenue({
        name: "مطعم المدينة",
        governorate: "Kairouan",
        language: "ar",
        address: "القيروان، تونس",
      }),
    ];

    const csv = exportVenuesToCsv(venues);
    expect(csv).toContain('""El Ali""');
    expect(csv).toContain("مطعم المدينة");
    expect(csv).toContain("Kairouan");

    const json = exportVenuesToJson(venues);
    expect(JSON.parse(json)).toHaveLength(2);

    const jsonl = exportVenuesToJsonl(venues);
    expect(jsonl.trim().split("\n")).toHaveLength(2);

    // readVenuesFromSource auto-detects .jsonl & .json
    const dir = makeTempDir("vitrine-m4-exp-");
    const jsonlPath = join(dir, "venues.jsonl");
    writeFileSync(jsonlPath, jsonl, "utf8");
    const loaded = await readVenuesFromSource(jsonlPath);
    expect(loaded).toHaveLength(2);
    expect(loaded[1].name).toBe("مطعم المدينة");
  });
});
