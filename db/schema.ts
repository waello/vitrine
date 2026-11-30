import { sql } from "drizzle-orm";
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const venues = sqliteTable("venues", {
  id: text().primaryKey(),
  owner: text().notNull(),
  slug: text().notNull(),
  name: text().notNull(),
  kind: text().notNull(),
  source: text().notNull().default(""),
  description: text().notNull().default(""),
  address: text().notNull().default(""),
  phone: text().notNull().default(""),
  photo: text().notNull().default(""),
  currency: text().notNull().default("TND"),
  timezone: text().notNull().default("Africa/Tunis"),
  theme: text().notNull().default("olive"),
  days: text().notNull().default("1,2,3,4,5,6"),
  open: integer().notNull().default(720),
  close: integer().notNull().default(1320),
  duration: integer().notNull().default(90),
  booking: integer().notNull().default(1),
  published: integer().notNull().default(0),
  design: text().notNull().default("{}"),
  qr_service: integer().notNull().default(0),
  waitlist: integer().notNull().default(0),
}, (v) => [uniqueIndex("venue_slug").on(v.slug), index("venue_owner").on(v.owner)]);

export const menu = sqliteTable("menu", {
  id: text().primaryKey(),
  venue: text().notNull().references(() => venues.id),
  name: text().notNull(),
  category: text().notNull(),
  details: text().notNull().default(""),
  price: integer().notNull(),
  available: integer().notNull().default(1),
  tags: text().notNull().default(""),
  photo: text().notNull().default(""),
  featured: integer().notNull().default(0),
}, (m) => [index("menu_venue").on(m.venue)]);

export const venueTables = sqliteTable("venue_tables", {
  id: text().primaryKey(),
  venue: text().notNull().references(() => venues.id),
  name: text().notNull(),
  area: text().notNull().default("Dining room"),
  seats: integer().notNull(),
  enabled: integer().notNull().default(1),
}, (t) => [index("tables_venue").on(t.venue)]);

export const reservations = sqliteTable("reservations", {
  id: text().primaryKey(),
  venue: text().notNull().references(() => venues.id),
  table_id: text().notNull().references(() => venueTables.id),
  date: text().notNull(),
  start: integer().notNull(),
  end: integer().notNull(),
  party: integer().notNull(),
  name: text().notNull(),
  contact: text().notNull().default(""),
  status: text().notNull().default("confirmed"),
  channel: text().notNull().default("website"),
}, (r) => [index("booking_table_date").on(r.venue, r.date, r.table_id)]);

export const serviceRequests = sqliteTable("service_requests", {
  id: text().primaryKey(),
  venue: text().notNull().references(() => venues.id),
  reservation: text().notNull().references(() => reservations.id),
  kind: text().notNull(),
  created_at: integer().notNull(),
  handled_at: integer(),
}, (r) => [
  index("service_venue").on(r.venue, r.created_at),
  uniqueIndex("service_pending_kind").on(r.reservation, r.kind).where(sql`${r.handled_at} IS NULL`),
]);

export const waitlistEntries = sqliteTable("waitlist_entries", {
  id: text().primaryKey(),
  venue: text().notNull().references(() => venues.id),
  date: text().notNull(),
  name: text().notNull(),
  phone: text().notNull(),
  party: integer().notNull(),
  status: text().notNull().default("waiting"),
  created_at: integer().notNull(),
}, (w) => [
  index("waitlist_venue_date").on(w.venue, w.date, w.created_at),
  uniqueIndex("waitlist_active_phone").on(w.venue, w.date, w.phone).where(sql`${w.status} IN ('waiting','contacted')`),
]);

export const accounts = sqliteTable("accounts", {
  id: text().primaryKey(),
  email: text().notNull(),
  password: text().notNull(),
  role: text().notNull().default("user"),
  disabled: integer().notNull().default(0),
  created_at: integer().notNull(),
}, (a) => [uniqueIndex("account_email").on(a.email)]);

export const accountSessions = sqliteTable("account_sessions", {
  token_hash: text().primaryKey(),
  account: text().notNull().references(() => accounts.id, { onDelete: "cascade" }),
  expires_at: integer().notNull(),
}, (s) => [index("session_account").on(s.account)]);

export const accountThrottle = sqliteTable("account_throttle", {
  bucket: text().primaryKey(),
  count: integer().notNull(),
  expires_at: integer().notNull(),
}, (t) => [index("throttle_expiry").on(t.expires_at)]);
