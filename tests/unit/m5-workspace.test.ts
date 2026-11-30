import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function createD1Adapter(sqlite: DatabaseSync) {
  function prepare(sql: string) {
    let params: unknown[] = [];
    const normalize = (v: unknown) =>
      v === undefined || v === null
        ? null
        : typeof v === "boolean"
          ? v
            ? 1
            : 0
          : v;

    const stmtObj = {
      bind(...values: unknown[]) {
        params = values.map(normalize);
        return stmtObj;
      },
      async first<T = Record<string, unknown>>() {
        const stmt = sqlite.prepare(sql);
        const row = stmt.get(...(params as never[]));
        return (row ?? null) as T | null;
      },
      async all<T = Record<string, unknown>>() {
        const stmt = sqlite.prepare(sql);
        const rows = stmt.all(...(params as never[]));
        return { results: rows as T[] };
      },
      async run() {
        const stmt = sqlite.prepare(sql);
        const res = stmt.run(...(params as never[]));
        return {
          success: true,
          meta: {
            changes: Number(res.changes ?? 0),
            last_row_id: Number(res.lastInsertRowid ?? 0),
          },
        };
      },
    };
    return stmtObj;
  }

  return {
    prepare,
    async batch(statements: ReturnType<typeof prepare>[]) {
      const out = [];
      for (const s of statements) {
        out.push(await s.run());
      }
      return out;
    },
    async exec(query: string) {
      sqlite.exec(query);
    },
  };
}

let activeSqlite: DatabaseSync | null = null;
let activeSessionCookie: string | null = null;

vi.mock("cloudflare:workers", () => ({
  env: {
    get DB() {
      return activeSqlite ? createD1Adapter(activeSqlite) : undefined;
    },
  },
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get(name: string) {
      if (
        activeSessionCookie &&
        (name === "__Host-vitrine_session" || name === "vitrine_session")
      ) {
        return { name, value: activeSessionCookie };
      }
      return undefined;
    },
  }),
  headers: async () => new Headers(),
}));

import { POST } from "../../app/api/workspace/route";

function initTestDb(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  const drizzleDir = path.resolve(process.cwd(), "drizzle");
  const migrations = readdirSync(drizzleDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of migrations) {
    const sql = readFileSync(path.join(drizzleDir, file), "utf8");
    for (const part of sql.split("--> statement-breakpoint")) {
      const trimmed = part.trim();
      if (trimmed) db.exec(trimmed);
    }
  }
  return db;
}

function seedUser(db: DatabaseSync): string {
  const accountId = "user-m5-workspace";
  const token = createHash("sha256").update("ws-token").digest("hex");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const now = Date.now();
  db.prepare(
    `INSERT INTO accounts (id, email, password, role, disabled, created_at)
     VALUES (?, 'owner@vitrine.tn', 'hash', 'user', 0, ?)`,
  ).run(accountId, now);
  db.prepare(
    `INSERT INTO account_sessions (token_hash, account, expires_at)
     VALUES (?, ?, ?)`,
  ).run(tokenHash, accountId, now + 86_400_000);
  return token;
}

function makePost(body: unknown) {
  return new Request("https://vitrine.test/api/workspace", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      origin: "https://vitrine.test",
    },
    body: JSON.stringify(body),
  });
}

describe("M5 POST /api/workspace enriched persistence", () => {
  beforeEach(() => {
    activeSqlite = initTestDb();
    activeSessionCookie = seedUser(activeSqlite);
  });

  afterEach(() => {
    activeSessionCookie = null;
    if (activeSqlite) {
      activeSqlite.close();
      activeSqlite = null;
    }
  });

  it("persists all enriched venue columns, >100 menu items with variants/priceMillimes, and remote HTTPS photos", async () => {
    const menuItems = Array.from({ length: 130 }, (_, i) => ({
      name: `Plat ${i + 1}`,
      category: i % 2 === 0 ? "Entrées" : "Plats",
      details: "Spécialité tunisienne",
      priceMillimes: 12000 + i * 500,
      ...(i === 0
        ? {
            variants: [
              { label: "Normale", priceMillimes: 12000 },
              { label: "Grande", priceMillimes: 18500 },
            ],
            confidence: 0.94,
            photo: "https://cdn.example.tn/dishes/plat-1.jpg",
          }
        : {}),
      sortOrder: i,
    }));

    const res = await POST(
      makePost({
        action: "create",
        name: "Dar Kairouan",
        kind: "restaurant",
        source: "https://dar-kairouan.tn/",
        address: "Avenue Habib Bourguiba, Kairouan",
        phone: "+216 77 123 456",
        description: "Cuisine traditionnelle tunisienne",
        currency: "TND",
        language: "ar",
        photo: "https://cdn.example.tn/cover.jpg",
        latitude: 35.6781,
        longitude: 10.0963,
        governorate: "Kairouan",
        city: "Kairouan",
        placeId: "ChIJTestPlaceId123",
        cid: "1234567890",
        featureId: "0x12fd:0x9999",
        socialLinks: {
          website: "https://dar-kairouan.tn/",
          instagram: "https://www.instagram.com/darkairouan/",
          tiktok: "https://www.tiktok.com/@darkairouan",
          facebook: "https://www.facebook.com/darkairouan",
        },
        rating: 4.8,
        reviewCount: 245,
        hours: [
          { day: 1, open: "08:00", close: "23:00" },
          { day: 2, open: "08:00", close: "23:00" },
          { day: 0, open: "", close: "", closed: true },
        ],
        sourceMetadataJson: JSON.stringify({ platform: "website" }),
        menuItems,
      }),
    );

    expect(res.status).toBe(201);
    const created = (await res.json()) as { slug: string };
    expect(created.slug).toBe("dar-kairouan");

    const venueRow = activeSqlite!
      .prepare("SELECT * FROM venues WHERE slug = ?")
      .get("dar-kairouan") as Record<string, unknown>;

    expect(venueRow.language).toBe("ar");
    expect(venueRow.governorate).toBe("Kairouan");
    expect(venueRow.city).toBe("Kairouan");
    expect(venueRow.latitude).toBe(35.6781);
    expect(venueRow.longitude).toBe(10.0963);
    expect(venueRow.place_id).toBe("ChIJTestPlaceId123");
    expect(venueRow.maps_cid).toBe("1234567890");
    expect(venueRow.maps_ftid).toBe("0x12fd:0x9999");
    expect(venueRow.website_url).toBe("https://dar-kairouan.tn/");
    expect(venueRow.instagram_url).toBe("https://www.instagram.com/darkairouan/");
    expect(venueRow.tiktok_url).toBe("https://www.tiktok.com/@darkairouan");
    expect(venueRow.facebook_url).toBe("https://www.facebook.com/darkairouan");
    expect(venueRow.rating).toBe(4.8);
    expect(venueRow.review_count).toBe(245);
    expect(venueRow.photo).toBe("https://cdn.example.tn/cover.jpg");
    expect(venueRow.days).toBe("1,2");
    expect(venueRow.open).toBe(480);
    expect(venueRow.close).toBe(1380);
    expect(typeof venueRow.dedupe_key).toBe("string");
    expect((venueRow.dedupe_key as string).startsWith("place_id:")).toBe(true);

    const savedMenu = activeSqlite!
      .prepare("SELECT * FROM menu WHERE venue = ? ORDER BY sort_order ASC")
      .all(venueRow.id as string) as Array<Record<string, unknown>>;
    expect(savedMenu.length).toBe(130);
    expect(savedMenu[0].variants_json).toContain("Normale");
    expect(savedMenu[0].confidence).toBe(0.94);
    expect(savedMenu[0].photo).toBe("https://cdn.example.tn/dishes/plat-1.jpg");
    expect(savedMenu[129].sort_order).toBe(129);
  });

  it("rejects unsafe/SSRF photo URLs on create", async () => {
    const res1 = await POST(
      makePost({
        action: "create",
        name: "Unsafe Photo Cafe",
        kind: "cafe",
        photo: "https://127.0.0.1/secret.png",
      }),
    );
    expect(res1.status).toBe(400);

    const res2 = await POST(
      makePost({
        action: "create",
        name: "XSS Photo Cafe",
        kind: "cafe",
        photo: "javascript:alert(1)",
      }),
    );
    expect(res2.status).toBe(400);
  });

  it("preserves untouched enriched fields in settings and updates variants/confidence in menu action", async () => {
    const createRes = await POST(
      makePost({
        action: "create",
        name: "Café Bizerte",
        kind: "cafe",
        governorate: "Bizerte",
        language: "fr",
        instagramUrl: "https://www.instagram.com/cafebizerte/",
        rating: 4.5,
      }),
    );
    expect(createRes.status).toBe(201);
    const { slug } = (await createRes.json()) as { slug: string };

    // Legacy settings call omitting enriched columns must preserve governorate, instagram_url, rating
    const settingsRes = await POST(
      makePost({
        action: "settings",
        slug,
        name: "Café Bizerte Corniche",
        source: "",
        description: "Vue sur mer",
        address: "Corniche, Bizerte",
        phone: "+216 72 555 111",
        photo: "https://cdn.example.tn/bizerte.webp",
        currency: "TND",
        timezone: "Africa/Tunis",
        theme: "olive",
        days: [1, 2, 3, 4, 5],
        open: "08:00",
        close: "22:00",
        duration: 60,
        booking: false,
      }),
    );
    expect(settingsRes.status).toBe(200);

    const updatedVenue = activeSqlite!
      .prepare("SELECT * FROM venues WHERE slug = ?")
      .get(slug) as Record<string, unknown>;
    expect(updatedVenue.name).toBe("Café Bizerte Corniche");
    expect(updatedVenue.governorate).toBe("Bizerte");
    expect(updatedVenue.instagram_url).toBe("https://www.instagram.com/cafebizerte/");
    expect(updatedVenue.rating).toBe(4.5);
    expect(updatedVenue.photo).toBe("https://cdn.example.tn/bizerte.webp");

    // Add menu item with variants & confidence
    const addMenuRes = await POST(
      makePost({
        action: "menu",
        slug,
        name: "Pizza Margherita",
        category: "Pizzas",
        details: "Tomate, mozzarella",
        price: 14000,
        photo: "https://cdn.example.tn/pizza.jpg",
        variants: [
          { label: "26cm", priceMillimes: 14000 },
          { label: "33cm", priceMillimes: 19500 },
        ],
        confidence: 0.88,
        sortOrder: 3,
      }),
    );
    expect(addMenuRes.status).toBe(200);

    const addedItem = activeSqlite!
      .prepare("SELECT * FROM menu WHERE venue = ?")
      .get(updatedVenue.id as string) as Record<string, unknown>;
    expect(addedItem.variants_json).toContain("33cm");
    expect(addedItem.confidence).toBe(0.88);
    expect(addedItem.sort_order).toBe(3);

    // Edit item WITHOUT passing variants -> preserves variants_json
    const editKeepRes = await POST(
      makePost({
        action: "menu",
        slug,
        id: addedItem.id,
        name: "Pizza Margherita Royale",
        category: "Pizzas",
        details: "Tomate, mozzarella, basilic",
        price: 15000,
      }),
    );
    expect(editKeepRes.status).toBe(200);
    const keptItem = activeSqlite!
      .prepare("SELECT * FROM menu WHERE id = ?")
      .get(addedItem.id as string) as Record<string, unknown>;
    expect(keptItem.name).toBe("Pizza Margherita Royale");
    expect(keptItem.variants_json).toContain("33cm");

    // Edit item passing variants: [] -> clears variants_json
    const editClearRes = await POST(
      makePost({
        action: "menu",
        slug,
        id: addedItem.id,
        name: "Pizza Margherita Royale",
        category: "Pizzas",
        details: "Tomate, mozzarella, basilic",
        price: 15000,
        variants: [],
      }),
    );
    expect(editClearRes.status).toBe(200);
    const clearedItem = activeSqlite!
      .prepare("SELECT * FROM menu WHERE id = ?")
      .get(addedItem.id as string) as Record<string, unknown>;
    expect(clearedItem.variants_json).toBeNull();
  });
});
