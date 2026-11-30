/**
 * HTTP API & Storefront verification harness for Tier 1, Tier 3, and Tier 4 tests.
 * Uses ONLY Node 22 built-in modules + relative E2E helpers (zero third-party imports).
 *
 * Supports two execution modes without ever skipping silently:
 *  1. Live server mode when `process.env.VITRINE_E2E_BASE_URL` is set.
 *  2. Deterministic in-process mode for API route handlers (`app/api/source-preview/route.ts`,
 *     `app/api/batch-import/route.ts`, `app/api/maps-photo/route.ts`) using `setMockD1Database`,
 *     `setMockRequestContext`, scoped `globalThis.fetch` + `node:dns` fixture transport,
 *     and matching `Origin` headers.
 *  3. Isolated live Vite+vinext storefront server in `os.tmpdir()` (`node_modules/.vite` cache +
 *     isolated Miniflare D1 SQLite state) with deterministic Drizzle migration & venue seeding
 *     for `/s/[slug]` rendering, plus HTTP API seeding fallback for external `VITRINE_E2E_BASE_URL`.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import {
  REPO_ROOT,
  setMockD1Database,
  setMockWorkerEnv,
  setMockRequestContext,
  setMockDnsResolver,
  resetMockCaches,
} from "./ts-loader.mjs";
import { loadContract, ContractMissingError } from "./contract-loader.mjs";
import {
  createMigratedDb,
  openSqlite,
  applyDrizzleMigrations,
  getTableNames,
} from "./sqlite-helper.mjs";

const DEFAULT_ORIGIN = "https://vitrine.e2e.local";
const DUMMY_SCRYPT_PASSWORD =
  "scrypt-v1:" + "00".repeat(16) + ":" + "00".repeat(32);
const DEFAULT_STOREFRONT_DESIGN = JSON.stringify({
  layout: "courtyard",
  font: "classic",
  accent: "",
  headline: "",
  cta: "",
  logo: "",
  showMenu: true,
  showVisit: true,
});

/**
 * Default deterministic DNS resolver for synthetic `.tn` fixture hosts & SSRF test domains.
 */
export async function defaultFixtureResolveDns(hostname) {
  const h = String(hostname || "").toLowerCase();
  if (h === "127.0.0.1" || h === "localhost" || h === "ssrf-loopback.tn" || h === "rebind.tn") {
    return ["127.0.0.1"];
  }
  if (h === "ssrf-private.tn") return ["10.0.0.1"];
  if (h === "ssrf-metadata.tn") return ["169.254.169.254"];
  if (h === "ssrf-ipv6-loopback.tn") return ["::1"];
  if (h === "ssrf-mixed.tn") return ["197.14.10.20", "10.0.0.5"];
  return ["197.14.10.20"];
}

/**
 * Runs an async callback with `globalThis.fetch` and `dns.promises` temporarily scoped,
 * restoring both unconditionally in `finally`.
 */
export async function withScopedFetch(scopedFetch, fn, resolveDns = defaultFixtureResolveDns) {
  const prevFetch = globalThis.fetch;
  const prevDnsResolver = setMockDnsResolver(resolveDns);
  globalThis.fetch = scopedFetch;
  try {
    return await fn();
  } finally {
    globalThis.fetch = prevFetch;
    setMockDnsResolver(prevDnsResolver);
  }
}

/**
 * Seeds a valid authenticated admin account + session cookie directly into the
 * migrated SQLite DB, aligned 1:1 with `db/schema.ts` and `app/vitrine-auth.ts`.
 */
export function seedAdminSession(db, { email = "admin@vitrine.tn", slug = "cafe-el-ali" } = {}) {
  const nowMs = Date.now();
  const futureMs = nowMs + 86_400_000;
  const token = crypto.randomBytes(32).toString("hex"); // 64 hex chars required by app/vitrine-auth.ts
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");

  const tables = new Set(
    db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .map((r) => r.name),
  );

  let accountId = "acct_e2e_admin_01";
  if (tables.has("accounts")) {
    const colRows = db.prepare("PRAGMA table_info('accounts')").all();
    const colTypes = new Map(colRows.map((c) => [c.name, String(c.type || "").toUpperCase()]));
    const exists = db.prepare("SELECT id FROM accounts WHERE email = ?").get(email);
    if (!exists) {
      const fields = [];
      const values = [];
      const push = (col, val) => {
        if (colTypes.has(col)) {
          fields.push(col);
          values.push(val);
        }
      };
      const tsVal = (col) => (colTypes.get(col)?.includes("INT") ? nowMs : new Date(nowMs).toISOString());
      push("id", accountId);
      push("email", email);
      push("password", DUMMY_SCRYPT_PASSWORD);
      push("password_hash", DUMMY_SCRYPT_PASSWORD);
      push("passwordHash", DUMMY_SCRYPT_PASSWORD);
      push("role", "admin");
      push("disabled", 0);
      push("is_admin", 1);
      push("venue_slug", slug);
      push("created_at", tsVal("created_at"));
      push("updated_at", tsVal("updated_at"));
      if (fields.length > 0) {
        const placeholders = fields.map(() => "?").join(", ");
        db.prepare(`INSERT INTO accounts (${fields.join(", ")}) VALUES (${placeholders})`).run(...values);
      }
    }
    const acctRow = db.prepare("SELECT id FROM accounts WHERE email = ?").get(email);
    accountId = acctRow?.id ?? accountId;

    if (tables.has("account_sessions")) {
      const sColRows = db.prepare("PRAGMA table_info('account_sessions')").all();
      const sColTypes = new Map(sColRows.map((c) => [c.name, String(c.type || "").toUpperCase()]));
      const sFields = [];
      const sValues = [];
      const sPush = (col, val) => {
        if (sColTypes.has(col)) {
          sFields.push(col);
          sValues.push(val);
        }
      };
      const sTsVal = (col, ms) => (sColTypes.get(col)?.includes("INT") ? ms : new Date(ms).toISOString());
      sPush("id", `sess_${token.slice(0, 12)}`);
      sPush("account", accountId);
      sPush("account_id", accountId);
      sPush("token_hash", tokenHash);
      sPush("token", token);
      sPush("expires_at", sTsVal("expires_at", futureMs));
      sPush("created_at", sTsVal("created_at", nowMs));
      if (sFields.length > 0) {
        const placeholders = sFields.map(() => "?").join(", ");
        db.prepare(`INSERT INTO account_sessions (${sFields.join(", ")}) VALUES (${placeholders})`).run(...sValues);
      }
    }
  }

  return {
    accountId,
    email,
    token,
    cookieHeader: `__Host-vitrine_session=${token}; vitrine_session=${token}`,
  };
}

/**
 * Invokes an App Router API route (`POST /api/source-preview`, `POST/GET /api/batch-import`,
 * `GET /api/maps-photo`) either against `VITRINE_E2E_BASE_URL` or in-process.
 */
export async function invokeApiRoute({
  routeFile,
  method = "GET",
  urlPath,
  body,
  headers = {},
  transportFetch,
  resolveDns = defaultFixtureResolveDns,
  db,
  workerEnv = {},
  omitOrigin = false,
  testId = "API",
  featureNum = 18,
}) {
  const baseUrl = process.env.VITRINE_E2E_BASE_URL;
  if (baseUrl) {
    const target = new URL(urlPath, baseUrl);
    const reqHeaders = new Headers(headers);
    if (!omitOrigin && method !== "GET" && method !== "HEAD" && !reqHeaders.has("origin")) {
      reqHeaders.set("origin", target.origin);
    }
    if (body !== undefined && !reqHeaders.has("content-type")) {
      reqHeaders.set("content-type", "application/json");
    }
    return fetch(target.href, {
      method,
      headers: reqHeaders,
      body: body !== undefined ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
    });
  }

  const mod = await loadContract(routeFile, [method], testId, featureNum);
  const handler = mod[method];

  const ownDb = !db;
  const activeDb = db ?? createMigratedDb(":memory:").db;
  setMockD1Database(activeDb);
  setMockWorkerEnv(workerEnv);
  resetMockCaches();

  const fullUrl = new URL(urlPath, DEFAULT_ORIGIN);
  const reqHeaders = new Headers(headers);
  if (!omitOrigin && method !== "GET" && method !== "HEAD" && !reqHeaders.has("origin")) {
    reqHeaders.set("origin", DEFAULT_ORIGIN);
  }
  if (body !== undefined && !reqHeaders.has("content-type")) {
    reqHeaders.set("content-type", "application/json");
  }

  const request = new Request(fullUrl.href, {
    method,
    headers: reqHeaders,
    body: body !== undefined ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
  });

  const prevReqCtx = setMockRequestContext(request);
  try {
    if (transportFetch) {
      return await withScopedFetch(transportFetch, () => handler(request), resolveDns);
    }
    return await handler(request);
  } finally {
    setMockRequestContext(prevReqCtx);
    if (ownDb) {
      setMockD1Database(null);
      activeDb.close();
    }
  }
}

// ---------------------------------------------------------------------------
// Storefront `/s/[slug]` Canonical Fixtures & Isolated Vite+vinext Seeding
// ---------------------------------------------------------------------------

export const DEFAULT_STOREFRONT_VENUES = Object.freeze({
  ar: {
    id: "venue_e2e_matam_kairouan",
    slug: "matam-almedina-kairouan",
    name: "مطعم المدينة القيروان",
    kind: "restaurant",
    language: "ar",
    currency: "TND",
    governorate: "Kairouan",
    city: "Kairouan",
    address: "نهج عقبة بن نافع، القيروان 3100، تونس",
    phone: "+21677230445",
    description: "مطعم تونسي تقليدي في قلب القيروان يقدم الكسكسي بالعلوش والبريك والمقروض.",
    source: "https://matam-almedina.tn/",
    websiteUrl: "https://matam-almedina.tn/",
    instagramUrl: "https://www.instagram.com/matam_almedina_kairouan/",
    latitude: 35.6781,
    longitude: 10.0963,
    placeId: "ChIJ_MatamAlMedinaKairouan06",
    mapsCid: "1903771147557263623",
    mapsFtid: "0x12fdc5a360050505:0x1a6b7c8d9e0f1007",
    rating: 4.7,
    reviewCount: 312,
    hours: [
      { day: 1, open: "09:00", close: "23:00" },
      { day: 2, open: "09:00", close: "23:00" },
      { day: 5, open: "12:00", close: "23:30" },
    ],
    menu: [
      { name: "كسكسي بالعلوش", category: "الأطباق الرئيسية", details: "كسكسي تقليدي بالخضار", priceMillimes: 35000, currency: "TND" },
      { name: "بريك بالتن", category: "المقبلات", details: "بريك مقرمش بالتن والبيض", priceMillimes: 6500, currency: "TND" },
      { name: "مقروض القيروان", category: "الحلويات", details: "مقروض أصيل بالتمر والعسل", priceMillimes: 8000, currency: "TND" },
    ],
  },
  fr: {
    id: "venue_e2e_cafe_el_ali",
    slug: "cafe-el-ali",
    name: "Café El Ali",
    kind: "cafe",
    language: "fr",
    currency: "TND",
    governorate: "Tunis",
    city: "Tunis",
    address: "45 bis Rue Jemaâ Zitouna, Tunis 1006, Tunisia",
    phone: "+21671321927",
    description: "Café traditionnel et terrasse culturelle au cœur de la Médina de Tunis.",
    source: "https://cafe-el-ali.tn/",
    websiteUrl: "https://cafe-el-ali.tn/",
    instagramUrl: "https://www.instagram.com/cafeelali.tn/",
    latitude: 36.7985,
    longitude: 10.1714,
    placeId: "ChIJ_CafeElAliMedinaTunis01",
    mapsCid: "5444341297773204225",
    mapsFtid: "0x12fd3475e0c3a111:0x4b8e2f90a1c2d301",
    rating: 4.6,
    reviewCount: 1248,
    hours: [
      { day: 1, open: "08:00", close: "23:00" },
      { day: 2, open: "08:00", close: "23:00" },
    ],
    menu: [
      { name: "Brik au thon", category: "Entrées", details: "Feuille malsouka, thon, câpres, œuf", priceMillimes: 8500, currency: "TND" },
      { name: "Café Turc", category: "Boissons", details: "Préparé à l'eau de fleur d'oranger", priceMillimes: 4500, currency: "TND" },
    ],
  },
  en: {
    id: "venue_e2e_cafe_des_nattes",
    slug: "cafe-des-nattes-djerba",
    name: "Café des Nattes Djerba",
    kind: "cafe",
    language: "en",
    currency: "TND",
    governorate: "Medenine",
    city: "Djerba",
    address: "Place de l'Indépendance, Houmt Souk, Djerba 4180, Tunisia",
    phone: "+21675650112",
    description: "Traditional Tunisian tea house serving mint tea with pine nuts and pastries.",
    source: "https://cafe-des-nattes.tn/",
    websiteUrl: "https://cafe-des-nattes.tn/",
    instagramUrl: "https://www.instagram.com/cafedesnattes.djerba/",
    latitude: 33.8758,
    longitude: 10.8575,
    placeId: "ChIJ_CafeDesNattesDjerba05",
    mapsCid: "1609771936409583622",
    mapsFtid: "0x12aaa4f250040404:0x165768798a9b0c06",
    rating: 4.5,
    reviewCount: 520,
    hours: [
      { day: 0, open: "08:30", close: "23:30" },
      { day: 1, open: "08:30", close: "23:30" },
    ],
    menu: [
      { name: "Mint Tea with Pine Nuts", category: "Teas", details: "Green mint tea topped with toasted pine nuts", priceMillimes: 8000, currency: "TND" },
      { name: "Tunisian Bambalouni", category: "Pastries", details: "Warm traditional Tunisian ring pastry", priceMillimes: 4500, currency: "TND" },
    ],
  },
});

/**
 * Converts a canonical `ExtractedVenue` into a storefront seeding spec.
 */
export function fromExtractedVenue(venue, slug) {
  if (!venue || typeof venue !== "object") return { slug };
  return {
    id: `venue_e2e_${slug.replace(/[^a-z0-9]+/gi, "_")}`,
    slug,
    name: venue.name || slug,
    kind: venue.kind || "cafe",
    language: venue.language || "fr",
    currency: venue.currency || "TND",
    governorate: venue.governorate || null,
    city: venue.city || null,
    address: venue.address || "",
    phone: venue.phone || "",
    description: venue.description || "",
    source: venue.canonicalUrl || venue.sourceUrl || "",
    websiteUrl: venue.socialLinks?.website || venue.menuUrl || null,
    instagramUrl: venue.socialLinks?.instagram || null,
    tiktokUrl: venue.socialLinks?.tiktok || null,
    facebookUrl: venue.socialLinks?.facebook || null,
    latitude: typeof venue.latitude === "number" ? venue.latitude : null,
    longitude: typeof venue.longitude === "number" ? venue.longitude : null,
    placeId: venue.placeId || null,
    mapsCid: venue.cid || null,
    mapsFtid: venue.featureId || null,
    rating: typeof venue.rating === "number" ? venue.rating : null,
    reviewCount: typeof venue.reviewCount === "number" ? venue.reviewCount : null,
    hours: Array.isArray(venue.hours) ? venue.hours : null,
    dedupeKey: Array.isArray(venue.dedupeKeys) && venue.dedupeKeys.length > 0 ? venue.dedupeKeys[0] : null,
    menu: Array.isArray(venue.menu) && venue.menu.length > 0 ? venue.menu : undefined,
  };
}

function findMiniflareD1Sqlite(stateDir) {
  const d1Dir = path.join(stateDir, "v3", "d1", "miniflare-D1DatabaseObject");
  if (!fs.existsSync(d1Dir)) return null;
  const files = fs
    .readdirSync(d1Dir)
    .filter((f) => f.endsWith(".sqlite") && f !== "metadata.sqlite")
    .sort();
  return files.length > 0 ? path.join(d1Dir, files[0]) : null;
}

function upsertVenueIntoSqlite(d1Path, spec) {
  const db = openSqlite(d1Path);
  try {
    const tables = new Set(getTableNames(db));
    if (!tables.has("venues")) {
      applyDrizzleMigrations(db);
    }

    const vColRows = db.prepare("PRAGMA table_info('venues')").all();
    const vColNames = new Set(vColRows.map((c) => c.name));
    const existing = db.prepare("SELECT id FROM venues WHERE slug = ?").get(spec.slug);
    const venueId = existing?.id || spec.id || `venue_e2e_${spec.slug.replace(/[^a-z0-9]+/gi, "_")}`;

    const socialsObj = {
      ...(spec.instagramUrl ? { instagram: spec.instagramUrl } : {}),
      ...(spec.tiktokUrl ? { tiktok: spec.tiktokUrl } : {}),
      ...(spec.facebookUrl ? { facebook: spec.facebookUrl } : {}),
      ...(spec.websiteUrl ? { website: spec.websiteUrl } : {}),
    };

    const candidateFields = {
      id: venueId,
      owner: "acct_e2e_admin_01",
      slug: spec.slug,
      name: spec.name,
      kind: spec.kind || "cafe",
      source: spec.source || "",
      description: spec.description || "",
      address: spec.address || "",
      phone: spec.phone || "",
      photo: spec.photo || "",
      currency: spec.currency || "TND",
      timezone: "Africa/Tunis",
      theme: "olive",
      days: "1,2,3,4,5,6",
      open: 480,
      close: 1380,
      duration: 90,
      booking: 1,
      published: 1,
      design: DEFAULT_STOREFRONT_DESIGN,
      qr_service: 0,
      waitlist: 0,
      latitude: spec.latitude ?? null,
      longitude: spec.longitude ?? null,
      governorate: spec.governorate ?? null,
      city: spec.city ?? null,
      place_id: spec.placeId ?? null,
      maps_cid: spec.mapsCid ?? null,
      maps_ftid: spec.mapsFtid ?? null,
      website_url: spec.websiteUrl ?? null,
      instagram_url: spec.instagramUrl ?? null,
      tiktok_url: spec.tiktokUrl ?? null,
      facebook_url: spec.facebookUrl ?? null,
      socials_json: Object.keys(socialsObj).length > 0 ? JSON.stringify(socialsObj) : null,
      rating: spec.rating ?? null,
      review_count: spec.reviewCount ?? null,
      hours_json: spec.hours ? JSON.stringify(spec.hours) : null,
      language: spec.language || "fr",
      dedupe_key: spec.dedupeKey ?? (spec.placeId ? `place_id:${spec.placeId}` : `slug:${spec.slug}`),
      source_metadata_json: JSON.stringify({ seededBy: "vitrine-e2e-harness", language: spec.language || "fr" }),
    };

    const cols = [];
    const vals = [];
    for (const [k, v] of Object.entries(candidateFields)) {
      if (vColNames.has(k)) {
        cols.push(k);
        vals.push(v);
      }
    }

    if (existing) {
      const updates = cols.filter((c) => c !== "id").map((c) => `${c} = ?`).join(", ");
      const updateVals = cols.filter((c) => c !== "id").map((c) => candidateFields[c]);
      db.prepare(`UPDATE venues SET ${updates} WHERE id = ?`).run(...updateVals, venueId);
    } else {
      const placeholders = cols.map(() => "?").join(", ");
      db.prepare(`INSERT INTO venues (${cols.join(", ")}) VALUES (${placeholders})`).run(...vals);
    }

    const menuItems = Array.isArray(spec.menu) ? spec.menu : [];
    if (menuItems.length > 0 && new Set(getTableNames(db)).has("menu")) {
      const mColNames = new Set(db.prepare("PRAGMA table_info('menu')").all().map((c) => c.name));
      db.prepare("DELETE FROM menu WHERE venue = ?").run(venueId);
      menuItems.forEach((item, idx) => {
        const priceMillimes = typeof item.priceMillimes === "number" ? item.priceMillimes : 0;
        const mCandidate = {
          id: `${venueId}_item_${idx + 1}`,
          venue: venueId,
          name: item.name,
          category: item.category || "Menu",
          details: item.details || item.priceText || "",
          price: Math.round(priceMillimes / 10), // legacy centimes/price int column
          available: 1,
          tags: Array.isArray(item.tags) ? item.tags.join(",") : "",
          photo: item.photoUrl || "",
          featured: idx === 0 ? 1 : 0,
          variants_json: Array.isArray(item.variants) && item.variants.length > 0 ? JSON.stringify(item.variants) : null,
          confidence: typeof item.confidence === "number" ? item.confidence : 0.95,
          sort_order: idx,
        };
        const mCols = [];
        const mVals = [];
        for (const [k, v] of Object.entries(mCandidate)) {
          if (mColNames.has(k)) {
            mCols.push(k);
            mVals.push(v);
          }
        }
        db.prepare(`INSERT INTO menu (${mCols.join(", ")}) VALUES (${mCols.map(() => "?").join(", ")})`).run(...mVals);
      });
    }
  } finally {
    db.close();
  }
}

async function seedVenueViaExternalHttp(baseUrl, spec) {
  // Check if already present and returning 200
  try {
    const probe = await fetch(`${baseUrl}/s/${encodeURIComponent(spec.slug)}`, {
      signal: AbortSignal.timeout(3000),
    });
    if (probe.status === 200) {
      return { baseUrl, slug: spec.slug };
    }
  } catch {
    // proceed to seed over HTTP API
  }

  const origin = new URL(baseUrl).origin;
  const email = "e2e-storefront@vitrine.tn";
  const password = "VitrineE2ePassword!2026";
  let authRes = await fetch(`${baseUrl}/api/auth`, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ action: "register", email, password }),
  });
  if (authRes.status === 409) {
    authRes = await fetch(`${baseUrl}/api/auth`, {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({ action: "login", email, password }),
    });
  }
  const setCookie = authRes.headers.get("set-cookie") || "";
  const cookieMatch = setCookie.match(/(?:__Host-)?vitrine_session=([^;]+)/);
  if (!cookieMatch) {
    throw new Error(`External storefront HTTP seeding failed to authenticate against ${baseUrl}/api/auth (status=${authRes.status})`);
  }
  const cookieHeader = `__Host-vitrine_session=${cookieMatch[1]}; vitrine_session=${cookieMatch[1]}`;

  const createRes = await fetch(`${baseUrl}/api/workspace`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, cookie: cookieHeader },
    body: JSON.stringify({
      action: "create",
      name: spec.name,
      kind: spec.kind || "cafe",
      source: spec.source || "",
      address: spec.address || "",
      phone: spec.phone || "",
      description: spec.description || "",
      currency: spec.currency || "TND",
      language: spec.language || "fr",
      instagramUrl: spec.instagramUrl || undefined,
      socialLinks: {
        instagram: spec.instagramUrl || undefined,
        tiktok: spec.tiktokUrl || undefined,
        website: spec.websiteUrl || undefined,
      },
      hours: spec.hours || undefined,
      rating: spec.rating ?? undefined,
      reviewCount: spec.reviewCount ?? undefined,
      menuItems: (spec.menu || []).map((m) => ({
        name: m.name,
        category: m.category || "Menu",
        details: m.details || "",
        priceMillimes: m.priceMillimes ?? 0,
      })),
    }),
  });
  if (createRes.status < 200 || createRes.status >= 300) {
    throw new Error(`External storefront workspace create failed (${createRes.status}): ${await createRes.text()}`);
  }
  const created = await createRes.json();
  const createdSlug = created.slug || spec.slug;

  await fetch(`${baseUrl}/api/workspace`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, cookie: cookieHeader },
    body: JSON.stringify({ action: "publish", slug: createdSlug, published: true }),
  });

  return { baseUrl, slug: createdSlug };
}

async function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

let cachedVinextServer = null;
let exitCleanupRegistered = false;

function cleanupTempStorefrontSync(entry) {
  if (!entry) return;
  try {
    if (entry.proc && !entry.proc.killed && entry.proc.exitCode === null) {
      entry.proc.kill("SIGTERM");
    }
  } catch {
    // ignore
  }
  if (entry.tmpDir) {
    try {
      fs.rmSync(entry.tmpDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

/**
 * Ensures a live HTTP base URL is available for `/s/[slug]` storefront rendering.
 * Uses `VITRINE_E2E_BASE_URL` if provided; otherwise launches an isolated live Vite+vinext
 * server whose Vite cache (`<tmpDir>/node_modules/.vite`) and Miniflare D1 SQLite state
 * (`<tmpDir>/state`) live strictly in `os.tmpdir()` with zero repository pollution, then
 * migrates and seeds the 3 canonical storefront venues.
 */
export async function ensureStorefrontBaseUrl(testId = "T1-API-04", featureNum = 18) {
  if (process.env.VITRINE_E2E_BASE_URL) {
    return {
      baseUrl: process.env.VITRINE_E2E_BASE_URL.replace(/\/+$/, ""),
      owned: false,
      d1Path: process.env.VITRINE_E2E_D1_SQLITE || null,
    };
  }
  if (cachedVinextServer && !cachedVinextServer.proc.killed && cachedVinextServer.proc.exitCode === null) {
    return {
      baseUrl: cachedVinextServer.baseUrl,
      owned: false,
      d1Path: cachedVinextServer.d1Path,
    };
  }

  const viteCli = path.join(REPO_ROOT, "node_modules", "vite", "bin", "vite.js");
  const vinextEntry = path.join(REPO_ROOT, "node_modules", "vinext", "dist", "index.js");
  const cfPluginEntry = path.join(REPO_ROOT, "node_modules", "@cloudflare", "vite-plugin", "dist", "index.mjs");
  if (!fs.existsSync(viteCli) || !fs.existsSync(vinextEntry) || !fs.existsSync(cfPluginEntry)) {
    throw new ContractMissingError(
      "app/s/[slug]/page.tsx",
      "VITRINE_E2E_BASE_URL or node_modules/{vite,vinext,@cloudflare/vite-plugin}",
      testId,
      featureNum,
    );
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vitrine-e2e-storefront-"));
  const stateDir = path.join(tmpDir, "state");
  const configPath = path.join(tmpDir, "e2e-vite.config.mjs");
  const configSrc = `
import path from "node:path";
import { pathToFileURL } from "node:url";

const REPO = process.env.VITRINE_E2E_REPO_ROOT;
const TMP = process.env.VITRINE_E2E_TMPDIR;
const { default: vinext } = await import(pathToFileURL(path.join(REPO, "node_modules/vinext/dist/index.js")).href);
const { cloudflare } = await import(pathToFileURL(path.join(REPO, "node_modules/@cloudflare/vite-plugin/dist/index.mjs")).href);

export default {
  root: REPO,
  cacheDir: path.join(TMP, "node_modules", ".vite"),
  plugins: [
    vinext(),
    cloudflare({
      viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] },
      inspectorPort: false,
      persistState: { path: path.join(TMP, "state") },
      config: {
        name: "vitrine-e2e-storefront",
        main: path.join(REPO, "worker/index.ts"),
        compatibility_date: "2026-05-15",
        compatibility_flags: ["nodejs_compat", "global_fetch_strictly_public"],
        d1_databases: [
          {
            binding: "DB",
            database_name: "site-creator-d1",
            database_id: "00000000-0000-4000-8000-000000000000",
          },
        ],
      },
    }),
  ],
};
`;
  fs.writeFileSync(configPath, configSrc, "utf8");

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const proc = spawn(
    process.execPath,
    [viteCli, "--config", configPath, "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
    {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        PORT: String(port),
        VITRINE_E2E_REPO_ROOT: REPO_ROOT,
        VITRINE_E2E_TMPDIR: tmpDir,
        WRANGLER_LOG_PATH: path.join(tmpDir, "wrangler.log"),
        WRANGLER_REGISTRY_PATH: path.join(tmpDir, "wrangler-registry"),
        MINIFLARE_REGISTRY_PATH: path.join(tmpDir, "miniflare-registry"),
        SITES_RUNTIME_ROOT: path.join(tmpDir, "sites-runtime"),
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  let stderrBuf = "";
  proc.stderr?.on("data", (d) => {
    stderrBuf += d.toString();
  });

  const deadline = Date.now() + 35_000;
  let ready = false;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) break;
    try {
      const res = await fetch(`${baseUrl}/`, { signal: AbortSignal.timeout(5000) });
      if (res.status < 500) {
        ready = true;
        break;
      }
    } catch {
      // keep polling until Vite+vinext RSC optimization finishes
    }
    await new Promise((r) => setTimeout(r, 300));
  }

  if (!ready) {
    cleanupTempStorefrontSync({ proc, tmpDir });
    throw new ContractMissingError(
      "app/s/[slug]/page.tsx",
      `isolated Vite+vinext startup failed (${stderrBuf.slice(0, 300)})`,
      testId,
      featureNum,
    );
  }

  // Trigger one D1 lookup so Miniflare materializes the isolated SQLite file
  try {
    await fetch(`${baseUrl}/s/cafe-el-ali`, { signal: AbortSignal.timeout(5000) });
  } catch {
    // ignore 404/500 before migration
  }

  let d1Path = findMiniflareD1Sqlite(stateDir);
  const d1Deadline = Date.now() + 5000;
  while (!d1Path && Date.now() < d1Deadline) {
    await new Promise((r) => setTimeout(r, 150));
    d1Path = findMiniflareD1Sqlite(stateDir);
  }

  if (!d1Path) {
    cleanupTempStorefrontSync({ proc, tmpDir });
    throw new ContractMissingError(
      "app/s/[slug]/page.tsx",
      `isolated Miniflare D1 SQLite database not initialized under ${stateDir}`,
      testId,
      featureNum,
    );
  }

  // Migrate and seed canonical default venues into isolated D1
  for (const spec of Object.values(DEFAULT_STOREFRONT_VENUES)) {
    upsertVenueIntoSqlite(d1Path, spec);
  }

  cachedVinextServer = { proc, baseUrl, tmpDir, d1Path };
  if (!exitCleanupRegistered) {
    exitCleanupRegistered = true;
    process.once("exit", () => {
      cleanupTempStorefrontSync(cachedVinextServer);
      cachedVinextServer = null;
    });
  }

  return { baseUrl, owned: true, d1Path };
}

/**
 * Seeds a list of storefront venue specs into the active storefront D1 database
 * (or via HTTP API fallback when using external `VITRINE_E2E_BASE_URL`).
 */
export async function seedStorefrontVenues(specs, { testId = "T1-API-04", featureNum = 18 } = {}) {
  const { baseUrl, d1Path } = await ensureStorefrontBaseUrl(testId, featureNum);
  const results = [];
  for (const spec of specs) {
    if (d1Path) {
      upsertVenueIntoSqlite(d1Path, spec);
      results.push({ baseUrl, slug: spec.slug });
    } else {
      results.push(await seedVenueViaExternalHttp(baseUrl, spec));
    }
  }
  return results;
}

/**
 * Ensures a single storefront venue is seeded and reachable, returning `{ baseUrl, slug }`.
 */
export async function ensureStorefrontVenue(venueSpec, { testId = "T1-API-04", featureNum = 18 } = {}) {
  const [seeded] = await seedStorefrontVenues([venueSpec], { testId, featureNum });
  return seeded;
}

export async function shutdownStorefrontServer() {
  if (cachedVinextServer) {
    cleanupTempStorefrontSync(cachedVinextServer);
    cachedVinextServer = null;
  }
}
