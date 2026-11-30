import { readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { DEMO_MENU, matchesMenuItem, type MenuItem, type Venue } from "@/lib/vitrine";

interface MockD1PreparedStatement {
  bind: (...params: unknown[]) => MockD1PreparedStatement;
  first: <T = unknown>() => Promise<T | null>;
  all: <T = unknown>() => Promise<{ results: T[] }>;
}

interface MockD1Database {
  prepare: (sql: string) => MockD1PreparedStatement;
  batch: (
    statements: MockD1PreparedStatement[],
  ) => Promise<Array<{ results: unknown[] }>>;
}

let activeDb: DatabaseSync | null = null;

function createD1Adapter(sqlite: DatabaseSync): MockD1Database {
  const makeStatement = (
    sql: string,
    params: unknown[] = [],
  ): MockD1PreparedStatement => ({
    bind(...nextParams: unknown[]) {
      return makeStatement(sql, nextParams);
    },
    async first<T = unknown>() {
      const stmt = sqlite.prepare(sql);
      const row = stmt.get(...(params as Array<string | number | null>));
      return (row ?? null) as T | null;
    },
    async all<T = unknown>() {
      const stmt = sqlite.prepare(sql);
      const rows = stmt.all(...(params as Array<string | number | null>));
      return { results: rows as T[] };
    },
  });

  return {
    prepare(sql: string) {
      return makeStatement(sql);
    },
    async batch(statements: MockD1PreparedStatement[]) {
      const results: Array<{ results: unknown[] }> = [];
      for (const stmt of statements) {
        results.push(await stmt.all());
      }
      return results;
    },
  };
}

vi.mock("cloudflare:workers", () => ({
  env: {
    get DB() {
      return activeDb ? createD1Adapter(activeDb) : undefined;
    },
  },
}));

const MIGRATION_FILES = [
  "drizzle/0000_organic_thing.sql",
  "drizzle/0001_free_cloak.sql",
  "drizzle/0002_harsh_richard_fisk.sql",
  "drizzle/0003_sticky_shiver_man.sql",
  "drizzle/0004_tunisia_ingestion.sql",
];

function applyMigrations(db: DatabaseSync, count = MIGRATION_FILES.length) {
  db.exec("PRAGMA foreign_keys = ON;");
  for (let i = 0; i < count; i++) {
    const sql = readFileSync(path.resolve(MIGRATION_FILES[i]), "utf8");
    db.exec(sql);
  }
}

describe("M1 DB Migrations, Multilingual Search & vitrine-db Helpers", () => {
  beforeEach(() => {
    activeDb = null;
  });

  it("applies 0000..0004 cleanly with legacy row compatibility, enriched inserts, FKs, and indexes", () => {
    const db = new DatabaseSync(":memory:");
    applyMigrations(db, 4);

    // Insert legacy venue + menu rows BEFORE 0004 using exact workspace/route.ts column lists
    db.prepare(
      "INSERT INTO venues (id, owner, slug, name, kind, source, address, phone, description, photo, booking, design, theme, days, open, close, currency) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    ).run(
      "v-legacy",
      "owner-1",
      "cafe-legacy",
      "Café Legacy",
      "cafe",
      "https://maps.app.goo.gl/legacy",
      "La Marsa, Tunis",
      "+21622111222",
      "Legacy cafe",
      "",
      1,
      "{}",
      "olive",
      "1,2,3,4,5,6",
      480,
      1320,
      "TND",
    );

    db.prepare(
      "INSERT INTO menu (id, venue, name, category, details, price) VALUES (?,?,?,?,?,?)",
    ).run("m-legacy", "v-legacy", "Café Crème", "Boissons", "Lait frais", 3500);

    // Apply migration 0004
    const migration0004 = readFileSync(
      path.resolve("drizzle/0004_tunisia_ingestion.sql"),
      "utf8",
    );
    db.exec(migration0004);

    // Legacy venue row gets default language='fr' and NULL nullable columns
    const legacyVenue = db
      .prepare(
        "SELECT language, latitude, longitude, governorate, city, place_id, maps_cid, maps_ftid, website_url, instagram_url, tiktok_url, facebook_url, rating, review_count, hours_json, dedupe_key, source_metadata_json FROM venues WHERE id=?",
      )
      .get("v-legacy") as Record<string, unknown>;

    expect(legacyVenue.language).toBe("fr");
    expect(legacyVenue.latitude).toBeNull();
    expect(legacyVenue.longitude).toBeNull();
    expect(legacyVenue.governorate).toBeNull();
    expect(legacyVenue.place_id).toBeNull();
    expect(legacyVenue.dedupe_key).toBeNull();

    // Legacy menu row gets default sort_order=0 and NULL nullable columns
    const legacyMenu = db
      .prepare("SELECT variants_json, confidence, sort_order FROM menu WHERE id=?")
      .get("m-legacy") as Record<string, unknown>;
    expect(legacyMenu.sort_order).toBe(0);
    expect(legacyMenu.variants_json).toBeNull();
    expect(legacyMenu.confidence).toBeNull();

    // Legacy INSERT statements still succeed AFTER 0004
    db.prepare(
      "INSERT INTO venues (id, owner, slug, name, kind, source, address, phone, description, photo, booking, design, theme, days, open, close, currency) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    ).run(
      "v-legacy-2",
      "owner-1",
      "cafe-legacy-2",
      "Café Legacy 2",
      "cafe",
      "",
      "Tunis",
      "",
      "",
      "",
      1,
      "{}",
      "olive",
      "1,2,3,4,5,6",
      480,
      1320,
      "TND",
    );

    // Enriched inserts + multi-tenant duplicate place_id/dedupe_key across distinct owners/slugs
    const insertEnriched = db.prepare(
      `INSERT INTO venues (
        id, owner, slug, name, kind, published,
        latitude, longitude, governorate, city, place_id, maps_cid, maps_ftid,
        website_url, instagram_url, tiktok_url, facebook_url,
        rating, review_count, hours_json, language, dedupe_key, source_metadata_json
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    );

    insertEnriched.run(
      "v-tn-1",
      "owner-1",
      "el-ali-owner1",
      "مقهى العالي",
      "cafe",
      1,
      36.7985,
      10.171,
      "Tunis",
      "Médina",
      "ChIJ_EL_ALI",
      "987654321",
      "0x12fd:0x3ade68b1",
      "https://elali.tn",
      "https://instagram.com/elali.tn",
      "https://tiktok.com/@elali.tn",
      "https://facebook.com/elali.tn",
      4.6,
      850,
      '[{"day":1,"open":"09:00","close":"23:00"}]',
      "ar",
      "place_id:ChIJ_EL_ALI",
      '{"platform":"google_maps"}',
    );

    // Different owner imports the exact same place_id / dedupe_key with a different slug -> MUST succeed
    insertEnriched.run(
      "v-tn-2",
      "owner-2",
      "el-ali-owner2",
      "Café El Ali",
      "cafe",
      1,
      36.7985,
      10.171,
      "Tunis",
      "Médina",
      "ChIJ_EL_ALI",
      "987654321",
      "0x12fd:0x3ade68b1",
      "https://elali.tn",
      null,
      null,
      null,
      4.6,
      850,
      null,
      "fr",
      "place_id:ChIJ_EL_ALI",
      null,
    );

    // Enriched menu items + sort_order ordering
    db.prepare(
      "INSERT INTO menu (id, venue, name, category, details, price, photo, variants_json, confidence, sort_order) VALUES (?,?,?,?,?,?,?,?,?,?)",
    ).run(
      "m-2",
      "v-tn-1",
      "Thé aux amandes",
      "Boissons",
      "",
      7500,
      "https://cdn.example.com/tea.jpg",
      '[{"label":"Petit","priceMillimes":6000},{"label":"Grand","priceMillimes":7500}]',
      0.95,
      20,
    );
    db.prepare(
      "INSERT INTO menu (id, venue, name, category, details, price, photo, variants_json, confidence, sort_order) VALUES (?,?,?,?,?,?,?,?,?,?)",
    ).run(
      "m-1",
      "v-tn-1",
      "Café Turc",
      "Boissons",
      "Eau de géranium",
      4500,
      "data:image/jpeg;base64,AAAA1234567890",
      null,
      0.99,
      10,
    );

    const ordered = db
      .prepare("SELECT id FROM menu WHERE venue=? ORDER BY sort_order, rowid")
      .all("v-tn-1") as Array<{ id: string }>;
    expect(ordered.map((r) => r.id)).toEqual(["m-1", "m-2"]);

    // import_jobs + import_job_items FK behaviors (SET NULL on venue delete, CASCADE on job delete)
    const now = Date.now();
    db.prepare(
      "INSERT INTO import_jobs (id, owner, name, governorate, status, total, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
    ).run("job-1", "cli", "Tunis Crawl", "Tunis", "running", 2, now, now);

    db.prepare(
      "INSERT INTO import_job_items (id, job_id, input_url, venue_id, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?)",
    ).run(
      "ji-1",
      "job-1",
      "https://maps.app.goo.gl/elali",
      "v-tn-2",
      "succeeded",
      now,
      now,
    );

    // Deleting venue v-tn-2 sets import_job_items.venue_id = NULL
    db.prepare("DELETE FROM venues WHERE id=?").run("v-tn-2");
    const afterVenueDelete = db
      .prepare("SELECT venue_id FROM import_job_items WHERE id=?")
      .get("ji-1") as { venue_id: string | null };
    expect(afterVenueDelete.venue_id).toBeNull();

    // Deleting import_jobs row cascades and deletes import_job_items
    db.prepare("DELETE FROM import_jobs WHERE id=?").run("job-1");
    const afterJobDelete = db
      .prepare("SELECT COUNT(*) as cnt FROM import_job_items WHERE job_id=?")
      .get("job-1") as { cnt: number };
    expect(afterJobDelete.cnt).toBe(0);

    // Verify all expected indexes exist in sqlite_master
    const indexRows = db
      .prepare("SELECT name FROM sqlite_master WHERE type='index'")
      .all() as Array<{ name: string }>;
    const indexNames = new Set(indexRows.map((r) => r.name));
    expect(indexNames.has("venue_governorate")).toBe(true);
    expect(indexNames.has("venue_place_id")).toBe(true);
    expect(indexNames.has("venue_dedupe_key")).toBe(true);
    expect(indexNames.has("import_jobs_status_created")).toBe(true);
    expect(indexNames.has("import_jobs_owner_created")).toBe(true);
    expect(indexNames.has("import_job_items_job_status")).toBe(true);
    expect(indexNames.has("import_job_items_venue")).toBe(true);
    expect(indexNames.has("import_job_items_dedupe")).toBe(true);

    // Verify drizzle journal stays in sync
    const journal = JSON.parse(
      readFileSync(path.resolve("drizzle/meta/_journal.json"), "utf8"),
    ) as { entries: Array<{ idx: number; tag: string }> };
    const latest = journal.entries[journal.entries.length - 1];
    expect(latest.idx).toBe(4);
    expect(latest.tag).toBe("0004_tunisia_ingestion");

    db.close();
  });

  it("matches multilingual Arabic and French menu queries in matchesMenuItem", () => {
    const frItem: MenuItem = {
      id: "1",
      name: "Crème brûlée à la vanille",
      category: "Desserts",
      details: "Gâteau maison",
      price: 12000,
      available: 1,
      tags: "",
      photo: "",
      featured: 0,
    };
    const arItem: MenuItem = {
      id: "2",
      name: "قَهْوَة عربي",
      category: "مشروبات ساخنة",
      details: "شاي أحمر مع ١٢ حبة بندق",
      price: 5500,
      available: 1,
      tags: "",
      photo: "",
      featured: 0,
    };

    expect(matchesMenuItem(frItem, "")).toBe(true);
    expect(matchesMenuItem(frItem, "   ")).toBe(true);
    expect(matchesMenuItem(frItem, "creme")).toBe(true);
    expect(matchesMenuItem(frItem, "gateau")).toBe(true);
    expect(matchesMenuItem(frItem, "couscous")).toBe(false);

    expect(matchesMenuItem(arItem, "قهوه")).toBe(true);
    expect(matchesMenuItem(arItem, "احمر")).toBe(true);
    expect(matchesMenuItem(arItem, "12")).toBe(true);
    expect(matchesMenuItem(arItem, "بيتزا")).toBe(false);

    expect(DEMO_MENU.length).toBeGreaterThan(0);
  });

  it("reads enriched venues, preserves remote vs data-URI menu photos, and queries import jobs via lib/vitrine-db", async () => {
    const db = new DatabaseSync(":memory:");
    applyMigrations(db);
    activeDb = db;

    const vitrineDb = await import("@/lib/vitrine-db");

    const now = Date.now();
    db.prepare(
      `INSERT INTO venues (
        id, owner, slug, name, kind, published, governorate, city,
        place_id, language, dedupe_key, rating, review_count
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      "v1",
      "owner-a",
      "dar-sousse",
      "Dar Sousse",
      "restaurant",
      1,
      "Sousse",
      "Hammam Sousse",
      "ChIJ_SOUSSE",
      "ar",
      "place_id:ChIJ_SOUSSE",
      4.8,
      210,
    );

    db.prepare(
      "INSERT INTO menu (id, venue, name, category, details, price, photo, variants_json, confidence, sort_order) VALUES (?,?,?,?,?,?,?,?,?,?)",
    ).run(
      "item-remote",
      "v1",
      "Ojja Merguez",
      "Plats",
      "",
      18000,
      "https://lh3.googleusercontent.com/ojja.jpg",
      '[{"label":"Standard","priceMillimes":18000}]',
      0.9,
      2,
    );

    db.prepare(
      "INSERT INTO menu (id, venue, name, category, details, price, photo, variants_json, confidence, sort_order) VALUES (?,?,?,?,?,?,?,?,?,?)",
    ).run(
      "item-data",
      "v1",
      "Brik au thon",
      "Entrées",
      "",
      7000,
      "data:image/jpeg;base64,QUJDREVGR0hJSktMTU5PUA==",
      null,
      0.95,
      1,
    );

    db.prepare(
      "INSERT INTO import_jobs (id, owner, name, governorate, status, total, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)",
    ).run("job-99", "admin", "Sousse Import", "Sousse", "completed", 1, now, now);

    db.prepare(
      "INSERT INTO import_job_items (id, job_id, input_url, platform, status, venue_id, dedupe_key, governorate, menu_item_count, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
    ).run(
      "job-item-1",
      "job-99",
      "https://maps.app.goo.gl/sousse",
      "google_maps",
      "succeeded",
      "v1",
      "place_id:ChIJ_SOUSSE",
      "Sousse",
      2,
      now,
      now,
    );

    const venue = await vitrineDb.getVenue("dar-sousse");
    expect(venue).not.toBeNull();
    expect(venue?.governorate).toBe("Sousse");
    expect(venue?.city).toBe("Hammam Sousse");
    expect(venue?.language).toBe("ar");
    expect(venue?.rating).toBe(4.8);

    const byDedupe = await vitrineDb.findVenueByDedupeKey("place_id:ChIJ_SOUSSE");
    expect(byDedupe?.id).toBe("v1");

    const byPlaceId = await vitrineDb.findVenueByPlaceId("ChIJ_SOUSSE");
    expect(byPlaceId?.slug).toBe("dar-sousse");

    const menu = await vitrineDb.getMenu(venue as Venue);
    expect(menu.map((m) => m.id)).toEqual(["item-data", "item-remote"]);
    expect(menu[0].photo).toMatch(/^\/api\/menu-photo\/dar-sousse\/item-data\?v=/);
    expect(menu[1].photo).toBe("https://lh3.googleusercontent.com/ojja.jpg");
    expect(menu[1].variants_json).toContain("Standard");
    expect(menu[1].sort_order).toBe(2);

    const jobs = await vitrineDb.listImportJobs(10);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].id).toBe("job-99");

    const job = await vitrineDb.getImportJob("job-99");
    expect(job?.status).toBe("completed");

    const items = await vitrineDb.getImportJobItems("job-99");
    expect(items).toHaveLength(1);
    expect(items[0].venue_id).toBe("v1");

    // normalizeVenueRow falls back invalid language to "fr"
    const normalized = vitrineDb.normalizeVenueRow({
      ...(venue as Venue),
      language: "xx" as Venue["language"],
    });
    expect(normalized?.language).toBe("fr");

    db.close();
  });
});
