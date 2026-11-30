import { env } from "cloudflare:workers";
import { chooseStarts, DEMO_MENU, DEMO_TABLES, DEMO_VENUE, type MenuItem, type Reservation, type Slot, type Table, type Venue, walkInTime } from "./vitrine";

export function database() {
  if (!env.DB) throw new Error("Database unavailable.");
  return env.DB;
}

const venueFields = "id, slug, name, kind, source, description, address, phone, photo, currency, timezone, theme, days, open, close, duration, booking, published, design, qr_service, waitlist";

export async function ownVenue(owner: string, slug: string) {
  return database().prepare(`SELECT ${venueFields} FROM venues WHERE owner=? AND slug=?`).bind(owner, slug).first<Venue>();
}

export async function getVenue(slug: string, owner?: string) {
  if (slug === DEMO_VENUE.slug) return DEMO_VENUE;
  const db = database();
  return owner
    ? db.prepare(`SELECT ${venueFields} FROM venues WHERE slug=? AND (published=1 OR owner=?)`).bind(slug, owner).first<Venue>()
    : db.prepare(`SELECT ${venueFields} FROM venues WHERE slug=? AND published=1`).bind(slug).first<Venue>();
}

export async function listVenues(owner: string) {
  return (await database().prepare("SELECT slug, name, kind, published FROM venues WHERE owner=? ORDER BY rowid DESC").bind(owner)
    .all<Pick<Venue, "slug" | "name" | "kind" | "published">>()).results;
}

function menuQuery(venue: Venue) {
  return database().prepare(`
    SELECT id, name, category, details, price, available, tags, featured,
      CASE WHEN photo='' THEN '' ELSE '/api/menu-photo/'||?||'/'||id||'?v='||length(photo)||'-'||hex(substr(photo,-13,9)) END AS photo
    FROM menu WHERE venue=? ORDER BY rowid
  `).bind(venue.slug, venue.id);
}

export async function getMenu(venue: Venue) {
  if (venue.id === "demo") return DEMO_MENU;
  return (await menuQuery(venue).all<MenuItem>()).results;
}

export async function getWorkspace(venue: Venue, date: string) {
  const db = database();
  const result = await db.batch([
    db.prepare("SELECT id, name, area, seats, enabled FROM venue_tables WHERE venue=? ORDER BY rowid").bind(venue.id),
    db.prepare("SELECT r.id, r.table_id, t.name AS table_name, r.date, r.start, r.end, r.party, r.name, r.contact, r.status, r.channel FROM reservations r JOIN venue_tables t ON t.id=r.table_id WHERE r.venue=? AND r.date=? ORDER BY r.start, r.name").bind(venue.id, date),
    menuQuery(venue),
  ]);
  return { venue, tables: result[0].results as Table[], reservations: result[1].results as Reservation[], items: result[2].results as MenuItem[] };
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
