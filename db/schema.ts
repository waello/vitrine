import { sql } from "drizzle-orm";
import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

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
  latitude: real(),
  longitude: real(),
  governorate: text(),
  city: text(),
  place_id: text(),
  maps_cid: text(),
  maps_ftid: text(),
  website_url: text(),
  instagram_url: text(),
  tiktok_url: text(),
  facebook_url: text(),
  rating: real(),
  review_count: integer(),
  hours_json: text(),
  language: text().notNull().default("fr"),
  dedupe_key: text(),
  source_metadata_json: text(),
}, (v) => [
  uniqueIndex("venue_slug").on(v.slug),
  index("venue_owner").on(v.owner),
  index("venue_governorate").on(v.governorate),
  index("venue_place_id").on(v.place_id),
  index("venue_dedupe_key").on(v.dedupe_key),
]);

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
  variants_json: text(),
  confidence: real(),
  sort_order: integer().notNull().default(0),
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

export const importJobs = sqliteTable("import_jobs", {
  id: text().primaryKey(),
  owner: text().notNull(),
  name: text().notNull().default(""),
  source_type: text().notNull().default("manual"),
  governorate: text().notNull().default(""),
  status: text().notNull().default("pending"),
  total: integer().notNull().default(0),
  processed: integer().notNull().default(0),
  succeeded: integer().notNull().default(0),
  failed: integer().notNull().default(0),
  skipped_duplicates: integer().notNull().default(0),
  merged_count: integer().notNull().default(0),
  with_menu_count: integer().notNull().default(0),
  config_json: text().notNull().default("{}"),
  summary_json: text().notNull().default("{}"),
  error: text().notNull().default(""),
  created_at: integer().notNull(),
  updated_at: integer().notNull(),
  completed_at: integer(),
}, (j) => [
  index("import_jobs_status_created").on(j.status, j.created_at),
  index("import_jobs_owner_created").on(j.owner, j.created_at),
]);

export const importJobItems = sqliteTable("import_job_items", {
  id: text().primaryKey(),
  job_id: text().notNull().references(() => importJobs.id, { onDelete: "cascade" }),
  input_url: text().notNull(),
  canonical_url: text().notNull().default(""),
  platform: text().notNull().default(""),
  status: text().notNull().default("pending"),
  attempts: integer().notNull().default(0),
  venue_id: text().references(() => venues.id, { onDelete: "set null" }),
  dedupe_key: text(),
  governorate: text().notNull().default(""),
  menu_item_count: integer().notNull().default(0),
  result_json: text(),
  diagnostics_json: text().notNull().default("[]"),
  error: text().notNull().default(""),
  duration_ms: integer().notNull().default(0),
  created_at: integer().notNull(),
  updated_at: integer().notNull(),
}, (i) => [
  index("import_job_items_job_status").on(i.job_id, i.status),
  index("import_job_items_venue").on(i.venue_id),
  index("import_job_items_dedupe").on(i.dedupe_key),
]);
