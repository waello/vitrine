import { localNow, DEMO_TABLES, type RequestKind, type ServiceBoard, type ServiceRequest, type Table, type Venue, type WaitEntry } from "./vitrine";
import { database } from "./vitrine-db";

export const seatedGrace = 90;

export async function getTable(venue: Venue, code: string) {
  if (venue.id === "demo") return DEMO_TABLES.find(table => table.id === code) ?? null;
  if (!/^[0-9a-f-]{36}$/i.test(code)) return null;
  return database().prepare("SELECT id, name, area, seats, enabled FROM venue_tables WHERE venue=? AND id=?")
    .bind(venue.id, code).first<Table>();
}

export async function tableOpenForService(venue: Venue, table: Table) {
  if (!venue.qr_service || !venue.published) return false;
  if (venue.id === "demo") return true;
  const { date, minute } = localNow(venue.timezone);
  const active = await database().prepare(`
    SELECT id FROM reservations WHERE venue=? AND table_id=? AND date=? AND status='seated'
      AND start<=? AND end+?>? LIMIT 1
  `).bind(venue.id, table.id, date, minute + 25, seatedGrace, minute).first<{ id: string }>();
  return Boolean(active);
}

export async function addTableRequest(venue: Venue, table: Table, kind: RequestKind) {
  const { date, minute } = localNow(venue.timezone);
  const db = database();
  const created = await db.prepare(`
    INSERT INTO service_requests (id, venue, reservation, kind, created_at)
    SELECT ?, v.id, r.id, ?, ? FROM venues v JOIN reservations r ON r.venue=v.id
    WHERE v.id=? AND v.qr_service=1 AND v.published=1 AND r.table_id=? AND r.date=?
      AND r.status='seated' AND r.start<=? AND r.end+?>?
    ORDER BY r.start DESC LIMIT 1
    ON CONFLICT DO NOTHING RETURNING id
  `).bind(crypto.randomUUID(), kind, Date.now(), venue.id, table.id, date, minute + 25, seatedGrace, minute)
    .first<{ id: string }>();
  return Boolean(created) || await tableOpenForService(venue, table);
}

export async function serviceBoard(venue: Venue): Promise<ServiceBoard> {
  const { date, minute } = localNow(venue.timezone);
  const db = database();
  const result = await db.batch([
    db.prepare(`
      SELECT s.id, s.kind, t.name AS table_name, s.created_at
      FROM service_requests s JOIN reservations r ON r.id=s.reservation
      JOIN venue_tables t ON t.id=r.table_id
      WHERE s.venue=? AND s.handled_at IS NULL AND r.date=? AND r.status='seated' AND r.end+?>?
      ORDER BY s.created_at LIMIT 100
    `).bind(venue.id, date, seatedGrace, minute),
    db.prepare(`
      SELECT id, name, phone, party, status, created_at FROM waitlist_entries
      WHERE venue=? AND date=? AND status IN ('waiting','contacted') ORDER BY created_at LIMIT 100
    `).bind(venue.id, date),
  ]);
  return { requests: result[0].results as ServiceRequest[], waiting: result[1].results as WaitEntry[] };
}

export async function guestWaitlistOpen(venue: Venue) {
  if (!venue.waitlist || !venue.published) return false;
  if (venue.id === "demo") return true;
  const { date, minute } = localNow(venue.timezone);
  const day = String(new Date(date + "T00:00:00Z").getUTCDay());
  return venue.days.split(",").includes(day) && minute >= venue.open && minute < venue.close;
}

export async function addWaitEntry(venue: Venue, entry: { name: string; phone: string; party: number }, staff: boolean) {
  const { date } = localNow(venue.timezone);
  const phone = entry.phone.replace(/[^\d+]/g, "");
  const db = database();
  const created = await db.prepare(`
    INSERT INTO waitlist_entries (id, venue, date, name, phone, party, created_at)
    SELECT ?, v.id, ?, ?, ?, ?, ? FROM venues v
    WHERE v.id=? AND (?=1 OR (v.waitlist=1 AND v.published=1))
      AND (SELECT COUNT(*) FROM waitlist_entries w WHERE w.venue=v.id AND w.date=? AND w.status IN ('waiting','contacted'))<100
    ON CONFLICT DO NOTHING RETURNING id
  `).bind(crypto.randomUUID(), date, entry.name, phone, entry.party, Date.now(), venue.id, Number(staff), date).first<{ id: string }>();
  if (created) return true;
  return Boolean(await db.prepare("SELECT id FROM waitlist_entries WHERE venue=? AND date=? AND phone=? AND status IN ('waiting','contacted')")
    .bind(venue.id, date, phone).first<{ id: string }>());
}
