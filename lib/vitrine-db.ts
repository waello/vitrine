import { env } from "cloudflare:workers";
import {
  chooseStarts,
  DEMO_MENU,
  DEMO_TABLES,
  DEMO_VENUE,
  type ImportJob,
  type ImportJobItem,
  type MenuItem,
  type Reservation,
  type Slot,
  type Table,
  type Venue,
  type VenueLanguage,
  walkInTime,
} from "./vitrine";

export function database() {
  if (!env.DB) throw new Error("Database unavailable.");
  return env.DB;
}

export const VENUE_FIELDS = [
  "id", "slug", "name", "kind", "source", "description", "address", "phone", "photo", "currency",
  "timezone", "theme", "days", "open", "close", "duration", "booking", "published", "design", "qr_service", "waitlist",
  "latitude", "longitude", "governorate", "city", "place_id", "maps_cid", "maps_ftid",
  "website_url", "instagram_url", "tiktok_url", "facebook_url", "rating", "review_count",
  "hours_json", "language", "dedupe_key", "source_metadata_json",
].join(", ");

const venueFields = VENUE_FIELDS;

const VALID_LANGUAGES = new Set<VenueLanguage>(["fr", "ar", "en"]);

export function normalizeVenueRow(row: Venue | null): Venue | null {
  if (!row) return null;
  const language: VenueLanguage =
    row.language && VALID_LANGUAGES.has(row.language) ? row.language : "fr";
  return { ...row, language };
}

export function normalizeMenuItemRow(row: MenuItem): MenuItem {
  return { ...row, sort_order: row.sort_order ?? 0 };
}

export async function ownVenue(owner: string, slug: string) {
  const row = await database()
    .prepare(`SELECT ${venueFields} FROM venues WHERE owner=? AND slug=?`)
    .bind(owner, slug)
    .first<Venue>();
  return normalizeVenueRow(row);
}

export async function getVenue(slug: string, owner?: string) {
  if (slug === DEMO_VENUE.slug) return DEMO_VENUE;
  const db = database();
  const row = owner
    ? await db.prepare(`SELECT ${venueFields} FROM venues WHERE slug=? AND (published=1 OR owner=?)`).bind(slug, owner).first<Venue>()
    : await db.prepare(`SELECT ${venueFields} FROM venues WHERE slug=? AND published=1`).bind(slug).first<Venue>();
  return normalizeVenueRow(row);
}

export async function findVenueByDedupeKey(dedupeKey: string) {
  const row = await database()
    .prepare(`SELECT ${venueFields} FROM venues WHERE dedupe_key=? LIMIT 1`)
    .bind(dedupeKey)
    .first<Venue>();
  return normalizeVenueRow(row);
}

export async function findVenueByPlaceId(placeId: string) {
  const row = await database()
    .prepare(`SELECT ${venueFields} FROM venues WHERE place_id=? LIMIT 1`)
    .bind(placeId)
    .first<Venue>();
  return normalizeVenueRow(row);
}

export async function listVenues(owner: string) {
  return (await database().prepare("SELECT slug, name, kind, published FROM venues WHERE owner=? ORDER BY rowid DESC").bind(owner)
    .all<Pick<Venue, "slug" | "name" | "kind" | "published">>()).results;
}

function menuQuery(venue: Venue) {
  return database().prepare(`
    SELECT id, name, category, details, price, available, tags, featured,
      variants_json, confidence, sort_order,
      CASE
        WHEN photo='' THEN ''
        WHEN photo LIKE 'data:%' THEN '/api/menu-photo/'||?||'/'||id||'?v='||length(photo)||'-'||hex(substr(photo,-13,9))
        ELSE photo
      END AS photo
    FROM menu WHERE venue=? ORDER BY sort_order, rowid
  `).bind(venue.slug, venue.id);
}

export async function getMenu(venue: Venue) {
  if (venue.id === "demo") return DEMO_MENU;
  const rows = (await menuQuery(venue).all<MenuItem>()).results;
  return rows.map(normalizeMenuItemRow);
}

export async function getWorkspace(venue: Venue, date: string) {
  const db = database();
  const result = await db.batch([
    db.prepare("SELECT id, name, area, seats, enabled FROM venue_tables WHERE venue=? ORDER BY rowid").bind(venue.id),
    db.prepare("SELECT r.id, r.table_id, t.name AS table_name, r.date, r.start, r.end, r.party, r.name, r.contact, r.status, r.channel FROM reservations r JOIN venue_tables t ON t.id=r.table_id WHERE r.venue=? AND r.date=? ORDER BY r.start, r.name").bind(venue.id, date),
    menuQuery(venue),
  ]);
  return {
    venue,
    tables: result[0].results as Table[],
    reservations: result[1].results as Reservation[],
    items: (result[2].results as MenuItem[]).map(normalizeMenuItemRow),
  };
}

export async function getSlots(venue: Venue, date: string, party: number, channel = "website"): Promise<Slot[]> {
  const immediate = channel === "walk-in" ? walkInTime(venue, date) : null;
  const starts = chooseStarts(venue, date);
  if (immediate !== null) starts.unshift(immediate);
  if (!starts.length) return [];
  if (venue.id === "demo") {
    return starts.map((start) => ({ start, tables: DEMO_TABLES.filter(t => t.seats >= party) })).filter(slot => slot.tables.length);
  }

  const db = database();
  const result = await db.batch([
    db.prepare("SELECT id, name FROM venue_tables WHERE venue=? AND enabled=1 AND seats>=? ORDER BY seats, name").bind(venue.id, party),
    db.prepare("SELECT table_id, start, end FROM reservations WHERE venue=? AND date=? AND status IN ('confirmed','seated')").bind(venue.id, date),
  ]);
  const tables = result[0].results as Slot["tables"];
  const busy = result[1].results as Pick<Reservation, "table_id" | "start" | "end">[];
  return starts.map((start) => ({
    start, immediate: start === immediate,
    tables: tables.filter(table => !busy.some(r => r.table_id === table.id && r.start < start + venue.duration && r.end > start)),
  })).filter(slot => slot.tables.length);
}

export async function insertBooking(venue: Venue, booking: {
  id: string; date: string; start: number; party: number; name: string; contact: string; channel: string; table: string;
}) {
  const db = database();
  const { id, date, start, party, name, contact, channel, table } = booking;
  const end = start + venue.duration;
  const saved = await db.prepare(`
    INSERT INTO reservations (id, venue, table_id, date, start, end, party, name, contact, channel)
    SELECT ?, v.id, t.id, ?, ?, ?, ?, ?, ?, ?
    FROM venues v JOIN venue_tables t ON t.venue=v.id
    WHERE v.id=? AND v.duration=? AND v.open=? AND v.close=? AND v.days=?
      AND (? != 'website' OR (v.published=1 AND v.booking=1))
      AND t.enabled=1 AND t.seats>=? AND (?='' OR t.id=?)
      AND NOT EXISTS (
        SELECT 1 FROM reservations r
        WHERE r.venue=v.id AND r.table_id=t.id AND r.date=?
          AND r.status IN ('confirmed','seated') AND r.start < ? AND r.end > ?
      )
    ORDER BY t.seats, t.name LIMIT 1
    ON CONFLICT(id) DO NOTHING
    RETURNING id
  `).bind(id, date, start, end, party, name, contact, channel, venue.id, venue.duration, venue.open, venue.close, venue.days,
    channel, party, table, table, date, end, start).first<{ id: string }>();
  if (saved) return saved;
  return db.prepare("SELECT id FROM reservations WHERE id=? AND venue=? AND date=? AND start=? AND party=? AND name=? AND contact=? AND channel=?")
    .bind(id, venue.id, date, start, party, name, contact, channel).first<{ id: string }>();
}

export function checkOrigin(request: Request) {
  const origin = request.headers.get("origin");
  return origin === new URL(request.url).origin;
}

export async function listImportJobs(limit = 50): Promise<ImportJob[]> {
  const safeLimit = Number.isFinite(limit) ? Math.floor(limit) : 50;
  const boundedLimit = Math.max(1, Math.min(200, safeLimit));
  const rows = await database()
    .prepare(
      "SELECT id, owner, name, source_type, governorate, status, total, processed, succeeded, failed, skipped_duplicates, merged_count, with_menu_count, config_json, summary_json, error, created_at, updated_at, completed_at FROM import_jobs ORDER BY created_at DESC LIMIT ?",
    )
    .bind(boundedLimit)
    .all<ImportJob>();
  return rows.results;
}

export async function getImportJob(jobId: string): Promise<ImportJob | null> {
  return database()
    .prepare(
      "SELECT id, owner, name, source_type, governorate, status, total, processed, succeeded, failed, skipped_duplicates, merged_count, with_menu_count, config_json, summary_json, error, created_at, updated_at, completed_at FROM import_jobs WHERE id=?",
    )
    .bind(jobId)
    .first<ImportJob>();
}

export async function getImportJobItems(jobId: string): Promise<ImportJobItem[]> {
  const rows = await database()
    .prepare(
      "SELECT id, job_id, input_url, canonical_url, platform, status, attempts, venue_id, dedupe_key, governorate, menu_item_count, result_json, diagnostics_json, error, duration_ms, created_at, updated_at FROM import_job_items WHERE job_id=? ORDER BY created_at ASC, rowid ASC",
    )
    .bind(jobId)
    .all<ImportJobItem>();
  return rows.results;
}
