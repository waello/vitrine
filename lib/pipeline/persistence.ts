import {
  ExtractedVenueSchema,
  type BatchJobItemStatus,
  type BatchJobStatus,
  type ExtractedMenuItem,
  type ExtractedVenue,
  type ExtractionDiagnostic,
  type MenuVariant,
  type OpeningHoursEntry,
  type SocialLinks,
  type SourcePlatform,
  type VenueKind,
  type VenueLanguage,
} from "../schema/venue-ingestion";
import { computeDedupeKeys, isSameVenue, mergeVenues } from "../tunisia/dedupe";

const DEMO_VENUE_SLUG = "dar-olive";
const DEFAULT_OWNER = "system:tunisia-ingest";
const SQLITE_MAGIC = "SQLite format 3\u0000";

export interface D1LikePreparedStatement {
  bind(...values: unknown[]): D1LikePreparedStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
  run(): Promise<{ success?: boolean; meta?: { changes?: number } }>;
}

export interface D1LikeDatabase {
  prepare(query: string): D1LikePreparedStatement;
  batch<T = unknown>(
    statements: D1LikePreparedStatement[],
  ): Promise<Array<{ results: T[] }>>;
  exec(query: string): Promise<unknown>;
}

export interface SqlitePersistenceHandle {
  db: D1LikeDatabase;
  close: () => void;
  path: string;
}

export interface UpsertVenueOptions {
  owner?: string;
  published?: boolean;
  redactSecrets?: readonly string[];
}

export interface UpsertVenueResult {
  venueId: string;
  slug: string;
  action: "inserted" | "merged";
  dedupeKey: string | null;
  menuCount: number;
  venue: ExtractedVenue;
}

export interface ImportJobRecordInput {
  id: string;
  owner?: string;
  name?: string;
  sourceType?: string;
  governorate?: string;
  status?: BatchJobStatus;
  total?: number;
  processed?: number;
  succeeded?: number;
  failed?: number;
  skippedDuplicates?: number;
  mergedCount?: number;
  withMenuCount?: number;
  configJson?: string;
  summaryJson?: string;
  error?: string;
  createdAt?: number;
  updatedAt?: number;
  completedAt?: number | null;
}

export interface ImportJobPatch {
  status?: BatchJobStatus;
  total?: number;
  processed?: number;
  succeeded?: number;
  failed?: number;
  skippedDuplicates?: number;
  mergedCount?: number;
  withMenuCount?: number;
  summaryJson?: string;
  error?: string;
  updatedAt?: number;
  completedAt?: number | null;
}

export interface ImportJobItemRecordInput {
  id?: string;
  jobId: string;
  inputUrl: string;
  canonicalUrl?: string;
  platform?: string;
  status: BatchJobItemStatus;
  attempts?: number;
  venueId?: string | null;
  dedupeKey?: string | null;
  governorate?: string;
  menuItemCount?: number;
  resultJson?: string | null;
  diagnostics?: readonly ExtractionDiagnostic[];
  error?: string;
  durationMs?: number;
  createdAt?: number;
  updatedAt?: number;
}

export type ExportFormat = "json" | "jsonl" | "csv";

interface RawVenueRow {
  id: string;
  owner: string;
  slug: string;
  name: string;
  kind: string;
  source: string;
  description: string;
  address: string;
  phone: string;
  photo: string;
  currency: string;
  timezone: string;
  theme: string;
  days: string;
  open: number;
  close: number;
  duration: number;
  booking: number;
  published: number;
  design: string;
  qr_service: number;
  waitlist: number;
  latitude: number | null;
  longitude: number | null;
  governorate: string | null;
  city: string | null;
  place_id: string | null;
  maps_cid: string | null;
  maps_ftid: string | null;
  website_url: string | null;
  instagram_url: string | null;
  tiktok_url: string | null;
  facebook_url: string | null;
  rating: number | null;
  review_count: number | null;
  hours_json: string | null;
  language: string;
  dedupe_key: string | null;
  source_metadata_json: string | null;
}

interface RawMenuRow {
  id: string;
  venue: string;
  name: string;
  category: string;
  details: string;
  price: number;
  available: number;
  tags: string;
  photo: string;
  featured: number;
  variants_json: string | null;
  confidence: number | null;
  sort_order: number;
}

interface StoredMenuMeta {
  index: number;
  priceIsNull?: boolean;
  priceText?: string;
  currency?: string;
  sourceUrl?: string;
}

interface StoredSourceMetadata {
  platform?: SourcePlatform;
  sourceUrl?: string;
  canonicalUrl?: string;
  dedupeKeys?: string[];
  photos?: string[];
  gallery?: string[];
  reviews?: string[];
  socialLinks?: SocialLinks;
  menuUrl?: string;
  diagnostics?: ExtractionDiagnostic[];
  menuMeta?: StoredMenuMeta[];
}

function generateUuid(): string {
  if (typeof globalThis.crypto !== "undefined" && typeof globalThis.crypto.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  const hex = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, "0");
  return `${hex()}${hex()}-${hex()}-4${hex().slice(1)}-a${hex().slice(1)}-${hex()}${hex()}${hex()}`;
}

async function loadNodeSqlite(): Promise<typeof import("node:sqlite")> {
  const spec = ["node", "sqlite"].join(":");
  return (await import(/* @vite-ignore */ spec)) as typeof import("node:sqlite");
}

async function loadNodeFsPromises(): Promise<typeof import("node:fs/promises")> {
  const spec = ["node", "fs/promises"].join(":");
  return (await import(/* @vite-ignore */ spec)) as typeof import("node:fs/promises");
}

async function loadNodePath(): Promise<typeof import("node:path")> {
  const spec = ["node", "path"].join(":");
  return (await import(/* @vite-ignore */ spec)) as typeof import("node:path");
}

function normalizeSqlParam(value: unknown): string | number | bigint | Uint8Array | null {
  if (value === undefined || value === null) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "string" || typeof value === "number" || typeof value === "bigint") {
    return value;
  }
  if (value instanceof Uint8Array) return value;
  return String(value);
}

class NodeSqliteStatement implements D1LikePreparedStatement {
  private readonly rawDb: import("node:sqlite").DatabaseSync;
  private readonly sql: string;
  private boundParams: Array<string | number | bigint | Uint8Array | null>;

  constructor(rawDb: import("node:sqlite").DatabaseSync, sql: string) {
    this.rawDb = rawDb;
    this.sql = sql;
    this.boundParams = [];
  }

  bind(...values: unknown[]): D1LikePreparedStatement {
    this.boundParams = values.map(normalizeSqlParam);
    return this;
  }

  async first<T = Record<string, unknown>>(): Promise<T | null> {
    const stmt = this.rawDb.prepare(this.sql);
    const row = stmt.get(...this.boundParams);
    return row ? (row as T) : null;
  }

  async all<T = Record<string, unknown>>(): Promise<{ results: T[] }> {
    const stmt = this.rawDb.prepare(this.sql);
    const rows = stmt.all(...this.boundParams);
    return { results: rows as T[] };
  }

  async run(): Promise<{ success?: boolean; meta?: { changes?: number } }> {
    const stmt = this.rawDb.prepare(this.sql);
    const res = stmt.run(...this.boundParams);
    return {
      success: true,
      meta: {
        changes: typeof res.changes === "number" ? res.changes : Number(res.changes ?? 0),
      },
    };
  }

  executeSync(): { results: unknown[] } {
    const trimmed = this.sql.trim().toUpperCase();
    const stmt = this.rawDb.prepare(this.sql);
    if (trimmed.startsWith("SELECT") || trimmed.startsWith("PRAGMA") || trimmed.startsWith("WITH")) {
      return { results: stmt.all(...this.boundParams) };
    }
    stmt.run(...this.boundParams);
    return { results: [] };
  }
}

class NodeSqliteDatabaseAdapter implements D1LikeDatabase {
  private readonly rawDb: import("node:sqlite").DatabaseSync;

  constructor(rawDb: import("node:sqlite").DatabaseSync) {
    this.rawDb = rawDb;
  }

  prepare(query: string): D1LikePreparedStatement {
    return new NodeSqliteStatement(this.rawDb, query);
  }

  async batch<T = unknown>(
    statements: D1LikePreparedStatement[],
  ): Promise<Array<{ results: T[] }>> {
    const outputs: Array<{ results: T[] }> = [];
    this.rawDb.exec("BEGIN IMMEDIATE");
    try {
      for (const stmt of statements) {
        if (stmt instanceof NodeSqliteStatement) {
          outputs.push(stmt.executeSync() as { results: T[] });
        } else {
          await stmt.run();
          outputs.push({ results: [] });
        }
      }
      this.rawDb.exec("COMMIT");
      return outputs;
    } catch (error) {
      try {
        this.rawDb.exec("ROLLBACK");
      } catch {
        // Ignore rollback errors if transaction already aborted
      }
      throw error;
    }
  }

  async exec(query: string): Promise<unknown> {
    this.rawDb.exec(query);
    return { ok: true };
  }
}

/**
 * Wrap an existing Node `DatabaseSync` instance in the D1-compatible interface.
 */
export function wrapNodeSqliteDatabase(
  rawDb: import("node:sqlite").DatabaseSync,
): D1LikeDatabase {
  return new NodeSqliteDatabaseAdapter(rawDb);
}

const FULL_BOOTSTRAP_DDL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS venues (
    id text PRIMARY KEY NOT NULL,
    owner text NOT NULL,
    slug text NOT NULL,
    name text NOT NULL,
    kind text NOT NULL,
    source text DEFAULT '' NOT NULL,
    description text DEFAULT '' NOT NULL,
    address text DEFAULT '' NOT NULL,
    phone text DEFAULT '' NOT NULL,
    photo text DEFAULT '' NOT NULL,
    currency text DEFAULT 'TND' NOT NULL,
    timezone text DEFAULT 'Africa/Tunis' NOT NULL,
    theme text DEFAULT 'olive' NOT NULL,
    days text DEFAULT '1,2,3,4,5,6' NOT NULL,
    open integer DEFAULT 720 NOT NULL,
    close integer DEFAULT 1320 NOT NULL,
    duration integer DEFAULT 90 NOT NULL,
    booking integer DEFAULT 1 NOT NULL,
    published integer DEFAULT 0 NOT NULL,
    design text DEFAULT '{}' NOT NULL,
    qr_service integer DEFAULT 0 NOT NULL,
    waitlist integer DEFAULT 0 NOT NULL,
    latitude real,
    longitude real,
    governorate text,
    city text,
    place_id text,
    maps_cid text,
    maps_ftid text,
    website_url text,
    instagram_url text,
    tiktok_url text,
    facebook_url text,
    rating real,
    review_count integer,
    hours_json text,
    language text DEFAULT 'fr' NOT NULL,
    dedupe_key text,
    source_metadata_json text
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS venue_slug ON venues (slug)`,
  `CREATE INDEX IF NOT EXISTS venue_owner ON venues (owner)`,
  `CREATE TABLE IF NOT EXISTS menu (
    id text PRIMARY KEY NOT NULL,
    venue text NOT NULL,
    name text NOT NULL,
    category text NOT NULL,
    details text DEFAULT '' NOT NULL,
    price integer NOT NULL,
    available integer DEFAULT 1 NOT NULL,
    tags text DEFAULT '' NOT NULL,
    photo text DEFAULT '' NOT NULL,
    featured integer DEFAULT 0 NOT NULL,
    variants_json text,
    confidence real,
    sort_order integer DEFAULT 0 NOT NULL,
    FOREIGN KEY (venue) REFERENCES venues(id) ON UPDATE no action ON DELETE no action
  )`,
  `CREATE INDEX IF NOT EXISTS menu_venue ON menu (venue)`,
  `CREATE TABLE IF NOT EXISTS venue_tables (
    id text PRIMARY KEY NOT NULL,
    venue text NOT NULL,
    name text NOT NULL,
    area text DEFAULT 'Dining room' NOT NULL,
    seats integer NOT NULL,
    enabled integer DEFAULT 1 NOT NULL,
    FOREIGN KEY (venue) REFERENCES venues(id) ON UPDATE no action ON DELETE no action
  )`,
  `CREATE INDEX IF NOT EXISTS tables_venue ON venue_tables (venue)`,
  `CREATE TABLE IF NOT EXISTS reservations (
    id text PRIMARY KEY NOT NULL,
    venue text NOT NULL,
    table_id text NOT NULL,
    date text NOT NULL,
    start integer NOT NULL,
    end integer NOT NULL,
    party integer NOT NULL,
    name text NOT NULL,
    contact text DEFAULT '' NOT NULL,
    status text DEFAULT 'confirmed' NOT NULL,
    channel text DEFAULT 'website' NOT NULL,
    FOREIGN KEY (venue) REFERENCES venues(id) ON UPDATE no action ON DELETE no action,
    FOREIGN KEY (table_id) REFERENCES venue_tables(id) ON UPDATE no action ON DELETE no action
  )`,
  `CREATE INDEX IF NOT EXISTS booking_table_date ON reservations (venue, date, table_id)`,
  `CREATE TABLE IF NOT EXISTS service_requests (
    id text PRIMARY KEY NOT NULL,
    venue text NOT NULL,
    reservation text NOT NULL,
    kind text NOT NULL,
    created_at integer NOT NULL,
    handled_at integer,
    FOREIGN KEY (venue) REFERENCES venues(id) ON UPDATE no action ON DELETE no action,
    FOREIGN KEY (reservation) REFERENCES reservations(id) ON UPDATE no action ON DELETE no action
  )`,
  `CREATE INDEX IF NOT EXISTS service_venue ON service_requests (venue, created_at)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS service_pending_kind ON service_requests (reservation, kind) WHERE handled_at IS NULL`,
  `CREATE TABLE IF NOT EXISTS waitlist_entries (
    id text PRIMARY KEY NOT NULL,
    venue text NOT NULL,
    date text NOT NULL,
    name text NOT NULL,
    phone text NOT NULL,
    party integer NOT NULL,
    status text DEFAULT 'waiting' NOT NULL,
    created_at integer NOT NULL,
    FOREIGN KEY (venue) REFERENCES venues(id) ON UPDATE no action ON DELETE no action
  )`,
  `CREATE INDEX IF NOT EXISTS waitlist_venue_date ON waitlist_entries (venue, date, created_at)`,
  `CREATE UNIQUE INDEX IF NOT EXISTS waitlist_active_phone ON waitlist_entries (venue, date, phone) WHERE status IN ('waiting','contacted')`,
  `CREATE TABLE IF NOT EXISTS accounts (
    id text PRIMARY KEY NOT NULL,
    email text NOT NULL,
    password text NOT NULL,
    role text DEFAULT 'user' NOT NULL,
    disabled integer DEFAULT 0 NOT NULL,
    created_at integer NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS account_email ON accounts (email)`,
  `CREATE TABLE IF NOT EXISTS account_sessions (
    token_hash text PRIMARY KEY NOT NULL,
    account text NOT NULL,
    expires_at integer NOT NULL,
    FOREIGN KEY (account) REFERENCES accounts(id) ON UPDATE no action ON DELETE cascade
  )`,
  `CREATE INDEX IF NOT EXISTS session_account ON account_sessions (account)`,
  `CREATE TABLE IF NOT EXISTS account_throttle (
    bucket text PRIMARY KEY NOT NULL,
    count integer NOT NULL,
    expires_at integer NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS throttle_expiry ON account_throttle (expires_at)`,
  `CREATE TABLE IF NOT EXISTS import_jobs (
    id text PRIMARY KEY NOT NULL,
    owner text NOT NULL,
    name text DEFAULT '' NOT NULL,
    source_type text DEFAULT 'manual' NOT NULL,
    governorate text DEFAULT '' NOT NULL,
    status text DEFAULT 'pending' NOT NULL,
    total integer DEFAULT 0 NOT NULL,
    processed integer DEFAULT 0 NOT NULL,
    succeeded integer DEFAULT 0 NOT NULL,
    failed integer DEFAULT 0 NOT NULL,
    skipped_duplicates integer DEFAULT 0 NOT NULL,
    merged_count integer DEFAULT 0 NOT NULL,
    with_menu_count integer DEFAULT 0 NOT NULL,
    config_json text DEFAULT '{}' NOT NULL,
    summary_json text DEFAULT '{}' NOT NULL,
    error text DEFAULT '' NOT NULL,
    created_at integer NOT NULL,
    updated_at integer NOT NULL,
    completed_at integer
  )`,
  `CREATE INDEX IF NOT EXISTS import_jobs_status_created ON import_jobs (status, created_at)`,
  `CREATE INDEX IF NOT EXISTS import_jobs_owner_created ON import_jobs (owner, created_at)`,
  `CREATE TABLE IF NOT EXISTS import_job_items (
    id text PRIMARY KEY NOT NULL,
    job_id text NOT NULL,
    input_url text NOT NULL,
    canonical_url text DEFAULT '' NOT NULL,
    platform text DEFAULT '' NOT NULL,
    status text DEFAULT 'pending' NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    venue_id text,
    dedupe_key text,
    governorate text DEFAULT '' NOT NULL,
    menu_item_count integer DEFAULT 0 NOT NULL,
    result_json text,
    diagnostics_json text DEFAULT '[]' NOT NULL,
    error text DEFAULT '' NOT NULL,
    duration_ms integer DEFAULT 0 NOT NULL,
    created_at integer NOT NULL,
    updated_at integer NOT NULL,
    FOREIGN KEY (job_id) REFERENCES import_jobs(id) ON UPDATE no action ON DELETE cascade,
    FOREIGN KEY (venue_id) REFERENCES venues(id) ON UPDATE no action ON DELETE set null
  )`,
  `CREATE INDEX IF NOT EXISTS import_job_items_job_status ON import_job_items (job_id, status)`,
  `CREATE INDEX IF NOT EXISTS import_job_items_venue ON import_job_items (venue_id)`,
  `CREATE INDEX IF NOT EXISTS import_job_items_dedupe ON import_job_items (dedupe_key)`,
];

const VENUE_ENRICHED_ALTERS: ReadonlyArray<{ col: string; sql: string }> = [
  { col: "design", sql: "ALTER TABLE venues ADD COLUMN design text DEFAULT '{}' NOT NULL" },
  { col: "qr_service", sql: "ALTER TABLE venues ADD COLUMN qr_service integer DEFAULT 0 NOT NULL" },
  { col: "waitlist", sql: "ALTER TABLE venues ADD COLUMN waitlist integer DEFAULT 0 NOT NULL" },
  { col: "latitude", sql: "ALTER TABLE venues ADD COLUMN latitude real" },
  { col: "longitude", sql: "ALTER TABLE venues ADD COLUMN longitude real" },
  { col: "governorate", sql: "ALTER TABLE venues ADD COLUMN governorate text" },
  { col: "city", sql: "ALTER TABLE venues ADD COLUMN city text" },
  { col: "place_id", sql: "ALTER TABLE venues ADD COLUMN place_id text" },
  { col: "maps_cid", sql: "ALTER TABLE venues ADD COLUMN maps_cid text" },
  { col: "maps_ftid", sql: "ALTER TABLE venues ADD COLUMN maps_ftid text" },
  { col: "website_url", sql: "ALTER TABLE venues ADD COLUMN website_url text" },
  { col: "instagram_url", sql: "ALTER TABLE venues ADD COLUMN instagram_url text" },
  { col: "tiktok_url", sql: "ALTER TABLE venues ADD COLUMN tiktok_url text" },
  { col: "facebook_url", sql: "ALTER TABLE venues ADD COLUMN facebook_url text" },
  { col: "rating", sql: "ALTER TABLE venues ADD COLUMN rating real" },
  { col: "review_count", sql: "ALTER TABLE venues ADD COLUMN review_count integer" },
  { col: "hours_json", sql: "ALTER TABLE venues ADD COLUMN hours_json text" },
  { col: "language", sql: "ALTER TABLE venues ADD COLUMN language text DEFAULT 'fr' NOT NULL" },
  { col: "dedupe_key", sql: "ALTER TABLE venues ADD COLUMN dedupe_key text" },
  { col: "source_metadata_json", sql: "ALTER TABLE venues ADD COLUMN source_metadata_json text" },
];

const VENUE_ENRICHED_INDEXES: readonly string[] = [
  `CREATE INDEX IF NOT EXISTS venue_governorate ON venues (governorate)`,
  `CREATE INDEX IF NOT EXISTS venue_place_id ON venues (place_id)`,
  `CREATE INDEX IF NOT EXISTS venue_dedupe_key ON venues (dedupe_key)`,
];

const MENU_ENRICHED_ALTERS: ReadonlyArray<{ col: string; sql: string }> = [
  { col: "available", sql: "ALTER TABLE menu ADD COLUMN available integer DEFAULT 1 NOT NULL" },
  { col: "tags", sql: "ALTER TABLE menu ADD COLUMN tags text DEFAULT '' NOT NULL" },
  { col: "photo", sql: "ALTER TABLE menu ADD COLUMN photo text DEFAULT '' NOT NULL" },
  { col: "featured", sql: "ALTER TABLE menu ADD COLUMN featured integer DEFAULT 0 NOT NULL" },
  { col: "variants_json", sql: "ALTER TABLE menu ADD COLUMN variants_json text" },
  { col: "confidence", sql: "ALTER TABLE menu ADD COLUMN confidence real" },
  { col: "sort_order", sql: "ALTER TABLE menu ADD COLUMN sort_order integer DEFAULT 0 NOT NULL" },
];

/**
 * Ensure all Drizzle 0000..0004 tables, columns, and indexes exist idempotently.
 */
export async function ensureSchema(db: D1LikeDatabase): Promise<void> {
  try {
    await db.exec("PRAGMA foreign_keys = ON;");
  } catch {
    // D1 manages PRAGMA foreign_keys automatically
  }

  for (const ddl of FULL_BOOTSTRAP_DDL) {
    await db.exec(ddl);
  }

  const venueCols = await db
    .prepare("PRAGMA table_info(venues)")
    .all<{ name: string }>();
  const venueColSet = new Set(venueCols.results.map((r) => r.name));
  for (const alter of VENUE_ENRICHED_ALTERS) {
    if (!venueColSet.has(alter.col)) {
      await db.exec(alter.sql);
    }
  }

  for (const idxSql of VENUE_ENRICHED_INDEXES) {
    await db.exec(idxSql);
  }

  const menuCols = await db
    .prepare("PRAGMA table_info(menu)")
    .all<{ name: string }>();
  const menuColSet = new Set(menuCols.results.map((r) => r.name));
  for (const alter of MENU_ENRICHED_ALTERS) {
    if (!menuColSet.has(alter.col)) {
      await db.exec(alter.sql);
    }
  }
}

/**
 * Open a local Node SQLite database file (creating parent dirs & schema automatically).
 * Uses bundler-invisible dynamic imports so Cloudflare Worker bundles never include `node:sqlite`.
 */
export async function openSqlitePersistence(
  sqlitePath: string,
): Promise<SqlitePersistenceHandle> {
  const fsPromises = await loadNodeFsPromises();
  const pathMod = await loadNodePath();
  const sqliteMod = await loadNodeSqlite();

  if (sqlitePath !== ":memory:") {
    const dir = pathMod.dirname(pathMod.resolve(sqlitePath));
    await fsPromises.mkdir(dir, { recursive: true });
  }

  const rawDb = new sqliteMod.DatabaseSync(sqlitePath);
  rawDb.exec("PRAGMA foreign_keys = ON;");
  if (sqlitePath !== ":memory:") {
    try {
      rawDb.exec("PRAGMA journal_mode = WAL;");
      rawDb.exec("PRAGMA busy_timeout = 5000;");
    } catch {
      // Ignore journal mode errors on read-only or restricted filesystems
    }
  }

  const db = new NodeSqliteDatabaseAdapter(rawDb);
  await ensureSchema(db);

  return {
    db,
    path: sqlitePath,
    close: () => {
      rawDb.close();
    },
  };
}

function normalizeSecrets(secrets: readonly string[]): string[] {
  const unique = new Set<string>();
  for (const secret of secrets) {
    const trimmed = secret.trim();
    if (trimmed.length >= 4) {
      unique.add(trimmed);
    }
  }
  return Array.from(unique).sort((a, b) => b.length - a.length);
}

function redactText(input: string, secrets: readonly string[]): string {
  if (!input || secrets.length === 0) return input;
  let out = input;
  for (const secret of secrets) {
    if (secret.length >= 4 && out.includes(secret)) {
      out = out.split(secret).join("[REDACTED]");
    }
  }
  return out;
}

function redactOptionalText(
  input: string | undefined,
  secrets: readonly string[],
): string | undefined {
  if (input === undefined) return undefined;
  return redactText(input, secrets);
}

function redactDiagnostics(
  diagnostics: readonly ExtractionDiagnostic[],
  secrets: readonly string[],
): ExtractionDiagnostic[] {
  if (secrets.length === 0) return diagnostics.map((d) => ({ ...d }));
  return diagnostics.map((d) => ({
    stage: d.stage,
    code: d.code,
    message: redactText(d.message, secrets),
    recoverable: d.recoverable,
    ...(d.hint ? { hint: redactText(d.hint, secrets) } : {}),
  }));
}

/**
 * Redact all secret tokens across every persisted string field of an `ExtractedVenue`.
 */
export function redactExtractedVenue(
  venue: ExtractedVenue,
  rawSecrets: readonly string[],
): ExtractedVenue {
  const secrets = normalizeSecrets(rawSecrets);
  if (secrets.length === 0) return venue;

  const sl = venue.socialLinks;
  const redactedSocialLinks: SocialLinks = {
    ...(sl.instagram !== undefined ? { instagram: redactText(sl.instagram, secrets) } : {}),
    ...(sl.tiktok !== undefined ? { tiktok: redactText(sl.tiktok, secrets) } : {}),
    ...(sl.facebook !== undefined ? { facebook: redactText(sl.facebook, secrets) } : {}),
    ...(sl.whatsapp !== undefined ? { whatsapp: redactText(sl.whatsapp, secrets) } : {}),
    ...(sl.linkinbio !== undefined ? { linkinbio: redactText(sl.linkinbio, secrets) } : {}),
    ...(sl.website !== undefined ? { website: redactText(sl.website, secrets) } : {}),
    ...(sl.orderingUrls !== undefined
      ? { orderingUrls: sl.orderingUrls.map((u) => redactText(u, secrets)) }
      : {}),
  };

  const redactedMenu: ExtractedMenuItem[] = venue.menu.map((item) => ({
    ...item,
    ...(item.details !== undefined ? { details: redactText(item.details, secrets) } : {}),
    ...(item.priceText !== undefined ? { priceText: redactText(item.priceText, secrets) } : {}),
    ...(item.photoUrl !== undefined ? { photoUrl: redactText(item.photoUrl, secrets) } : {}),
    ...(item.sourceUrl !== undefined ? { sourceUrl: redactText(item.sourceUrl, secrets) } : {}),
  }));

  return {
    ...venue,
    sourceUrl: redactText(venue.sourceUrl, secrets),
    canonicalUrl: redactText(venue.canonicalUrl, secrets),
    ...(venue.menuUrl !== undefined ? { menuUrl: redactText(venue.menuUrl, secrets) } : {}),
    ...(venue.description !== undefined
      ? { description: redactOptionalText(venue.description, secrets) }
      : {}),
    ...(venue.address !== undefined
      ? { address: redactOptionalText(venue.address, secrets) }
      : {}),
    photos: venue.photos.map((p) => redactText(p, secrets)),
    gallery: venue.gallery.map((g) => redactText(g, secrets)),
    reviews: venue.reviews.map((r) => redactText(r, secrets)),
    socialLinks: redactedSocialLinks,
    menu: redactedMenu,
    dedupeKeys: venue.dedupeKeys.map((k) => redactText(k, secrets)),
    diagnostics: redactDiagnostics(venue.diagnostics, secrets),
  };
}

function safeRemotePhotoUrl(url: string | undefined): string {
  if (!url) return "";
  const trimmed = url.trim();
  if (!trimmed) return "";
  if (/^data:/i.test(trimmed)) return "";
  if (/^https?:\/\//i.test(trimmed)) return trimmed.slice(0, 2048);
  return "";
}

function parseClockMinutes(clock: string): number | null {
  const match = /^([01]\d|2[0-4]):([0-5]\d)$/.exec(clock.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const mins = Number(match[2]);
  return hours * 60 + mins;
}

function deriveLegacySchedule(hours: readonly OpeningHoursEntry[] | undefined): {
  days: string;
  open: number;
  close: number;
} {
  if (!hours || hours.length === 0) {
    return { days: "1,2,3,4,5,6", open: 720, close: 1320 };
  }
  const openEntries = hours.filter((h) => !h.closed && h.open && h.close);
  if (openEntries.length === 0) {
    return { days: "1,2,3,4,5,6", open: 720, close: 1320 };
  }
  const daySet = new Set<number>();
  let minOpen = 24 * 60;
  let maxClose = 0;
  for (const entry of openEntries) {
    daySet.add(entry.day);
    const o = parseClockMinutes(entry.open);
    const c = parseClockMinutes(entry.close);
    if (o !== null && o < minOpen) minOpen = o;
    if (c !== null && c > maxClose) maxClose = c;
  }
  const days = Array.from(daySet)
    .sort((a, b) => a - b)
    .join(",");
  const open = minOpen < 24 * 60 ? minOpen : 720;
  const close = maxClose > open ? maxClose : 1320;
  return {
    days: days || "1,2,3,4,5,6",
    open,
    close,
  };
}

/**
 * Generate an ASCII kebab-case slug stem matching `/^[a-z0-9-]{1,45}$/`.
 * Uses ES2017-compatible NFKD diacritic stripping (no `\p{...}`).
 */
export function buildSlugStem(name: string): string {
  const stem = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 45)
    .replace(/-+$/, "");
  return stem || "business";
}

async function allocateUniqueSlug(
  db: D1LikeDatabase,
  name: string,
  venueId: string,
): Promise<string> {
  const stem = buildSlugStem(name);
  const candidates: string[] = [];
  if (stem !== DEMO_VENUE_SLUG) {
    candidates.push(stem);
  }
  candidates.push(`${stem}-${venueId.slice(0, 8)}`);

  for (const candidate of candidates) {
    const existing = await db
      .prepare("SELECT id FROM venues WHERE slug = ? LIMIT 1")
      .bind(candidate)
      .first<{ id: string }>();
    if (!existing) return candidate;
  }

  for (let i = 0; i < 10; i++) {
    const fallback = `${stem.slice(0, 35)}-${generateUuid().slice(0, 8)}`;
    const existing = await db
      .prepare("SELECT id FROM venues WHERE slug = ? LIMIT 1")
      .bind(fallback)
      .first<{ id: string }>();
    if (!existing) return fallback;
  }
  return `venue-${generateUuid().slice(0, 12)}`;
}

function safeJsonParse<T>(raw: string | null | undefined): T | null {
  if (!raw || !raw.trim()) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function buildSourceMetadataJson(
  venue: ExtractedVenue,
  dedupeKeys: readonly string[],
  secrets: readonly string[],
): string {
  const menuMeta: StoredMenuMeta[] = [];
  for (let i = 0; i < venue.menu.length; i++) {
    const item = venue.menu[i];
    if (
      item.priceMillimes === null ||
      item.priceText ||
      (item.currency && item.currency !== "TND") ||
      item.sourceUrl
    ) {
      menuMeta.push({
        index: i,
        ...(item.priceMillimes === null ? { priceIsNull: true } : {}),
        ...(item.priceText ? { priceText: item.priceText } : {}),
        ...(item.currency && item.currency !== "TND" ? { currency: item.currency } : {}),
        ...(item.sourceUrl ? { sourceUrl: item.sourceUrl } : {}),
      });
    }
  }

  const metadata: StoredSourceMetadata = {
    platform: venue.platform,
    sourceUrl: venue.sourceUrl,
    canonicalUrl: venue.canonicalUrl,
    dedupeKeys: Array.from(dedupeKeys),
    photos: venue.photos.map(safeRemotePhotoUrl).filter(Boolean),
    gallery: venue.gallery.map(safeRemotePhotoUrl).filter(Boolean),
    reviews: venue.reviews.slice(0, 20),
    socialLinks: venue.socialLinks,
    ...(venue.menuUrl ? { menuUrl: venue.menuUrl } : {}),
    diagnostics: redactDiagnostics(venue.diagnostics, secrets),
    ...(menuMeta.length > 0 ? { menuMeta } : {}),
  };

  return JSON.stringify(metadata);
}

function normalizeLanguage(lang: string | null | undefined): VenueLanguage {
  if (lang === "ar" || lang === "en" || lang === "fr") return lang;
  return "fr";
}

function normalizeKind(kind: string | null | undefined): VenueKind {
  return kind === "cafe" ? "cafe" : "restaurant";
}

function normalizePlatform(platform: string | null | undefined): SourcePlatform {
  if (
    platform === "google_maps" ||
    platform === "instagram" ||
    platform === "tiktok" ||
    platform === "linkinbio" ||
    platform === "website"
  ) {
    return platform;
  }
  return "google_maps";
}

function reconstructMenuItems(
  menuRows: readonly RawMenuRow[],
  menuMeta: readonly StoredMenuMeta[] | undefined,
): ExtractedMenuItem[] {
  const metaByIndex = new Map<number, StoredMenuMeta>();
  if (menuMeta) {
    for (const m of menuMeta) {
      metaByIndex.set(m.index, m);
    }
  }

  return menuRows.map((row, idx) => {
    const meta = metaByIndex.get(idx);
    const parsedVariants = safeJsonParse<MenuVariant[]>(row.variants_json);
    const tags = row.tags
      ? row.tags
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean)
      : undefined;
    const priceMillimes = meta?.priceIsNull ? null : row.price;
    const item: ExtractedMenuItem = {
      name: row.name,
      category: row.category || "Menu",
      ...(row.details ? { details: row.details } : {}),
      priceMillimes,
      ...(meta?.priceText ? { priceText: meta.priceText } : {}),
      currency: meta?.currency || "TND",
      ...(parsedVariants && parsedVariants.length > 0 ? { variants: parsedVariants } : {}),
      ...(tags && tags.length > 0 ? { tags } : {}),
      ...(row.photo ? { photoUrl: row.photo } : {}),
      ...(meta?.sourceUrl ? { sourceUrl: meta.sourceUrl } : {}),
      ...(typeof row.confidence === "number" && Number.isFinite(row.confidence)
        ? { confidence: row.confidence }
        : {}),
    };
    return item;
  });
}

function rowToExtractedVenue(
  row: RawVenueRow,
  menuRows: readonly RawMenuRow[],
): ExtractedVenue {
  const meta = safeJsonParse<StoredSourceMetadata>(row.source_metadata_json) ?? {};
  const parsedHours = safeJsonParse<OpeningHoursEntry[]>(row.hours_json);

  const socialLinks: SocialLinks = {
    ...(meta.socialLinks ?? {}),
    ...(row.website_url ? { website: row.website_url } : {}),
    ...(row.instagram_url ? { instagram: row.instagram_url } : {}),
    ...(row.tiktok_url ? { tiktok: row.tiktok_url } : {}),
    ...(row.facebook_url ? { facebook: row.facebook_url } : {}),
  };

  const photos =
    meta.photos && meta.photos.length > 0
      ? meta.photos
      : row.photo
        ? [row.photo]
        : [];

  const dedupeKeySet = new Set<string>();
  if (row.dedupe_key) dedupeKeySet.add(row.dedupe_key);
  if (meta.dedupeKeys) {
    for (const key of meta.dedupeKeys) {
      if (key && key.trim()) dedupeKeySet.add(key.trim());
    }
  }

  const venue: ExtractedVenue = {
    name: row.name,
    kind: normalizeKind(row.kind),
    sourceUrl: meta.sourceUrl || row.source || `https://vitrine.tn/s/${row.slug}`,
    canonicalUrl: meta.canonicalUrl || row.source || `https://vitrine.tn/s/${row.slug}`,
    platform: normalizePlatform(meta.platform),
    ...(row.place_id ? { placeId: row.place_id } : {}),
    ...(row.maps_cid ? { cid: row.maps_cid } : {}),
    ...(row.maps_ftid ? { featureId: row.maps_ftid } : {}),
    ...(row.description ? { description: row.description } : {}),
    ...(row.address ? { address: row.address } : {}),
    ...(row.governorate ? { governorate: row.governorate } : {}),
    ...(row.city ? { city: row.city } : {}),
    ...(typeof row.latitude === "number" && Number.isFinite(row.latitude)
      ? { latitude: row.latitude }
      : {}),
    ...(typeof row.longitude === "number" && Number.isFinite(row.longitude)
      ? { longitude: row.longitude }
      : {}),
    ...(row.phone ? { phone: row.phone } : {}),
    ...(typeof row.rating === "number" && Number.isFinite(row.rating)
      ? { rating: row.rating }
      : {}),
    ...(typeof row.review_count === "number" && Number.isFinite(row.review_count)
      ? { reviewCount: row.review_count }
      : {}),
    language: normalizeLanguage(row.language),
    currency: row.currency || "TND",
    ...(parsedHours && parsedHours.length > 0 ? { hours: parsedHours } : {}),
    photos,
    gallery: meta.gallery ?? [],
    reviews: meta.reviews ?? [],
    socialLinks,
    ...(meta.menuUrl ? { menuUrl: meta.menuUrl } : {}),
    menu: reconstructMenuItems(menuRows, meta.menuMeta),
    dedupeKeys: Array.from(dedupeKeySet),
    diagnostics: meta.diagnostics ?? [],
  };

  // Recompute keys to ensure full coverage
  const computed = computeDedupeKeys(venue);
  const mergedKeys = Array.from(new Set([...computed, ...venue.dedupeKeys]));
  venue.dedupeKeys = mergedKeys;
  return venue;
}

const ALL_VENUE_COLUMNS = [
  "id", "owner", "slug", "name", "kind", "source", "description", "address", "phone", "photo",
  "currency", "timezone", "theme", "days", "open", "close", "duration", "booking", "published",
  "design", "qr_service", "waitlist", "latitude", "longitude", "governorate", "city",
  "place_id", "maps_cid", "maps_ftid", "website_url", "instagram_url", "tiktok_url", "facebook_url",
  "rating", "review_count", "hours_json", "language", "dedupe_key", "source_metadata_json",
].join(", ");

async function findMatchingVenueRow(
  db: D1LikeDatabase,
  incoming: ExtractedVenue,
  incomingKeys: readonly string[],
): Promise<RawVenueRow | null> {
  // 1. Fast indexed strong-ID queries (Rule 1)
  if (incoming.placeId) {
    const row = await db
      .prepare(`SELECT ${ALL_VENUE_COLUMNS} FROM venues WHERE place_id = ? LIMIT 1`)
      .bind(incoming.placeId)
      .first<RawVenueRow>();
    if (row) return row;
  }

  if (incoming.cid) {
    const row = await db
      .prepare(`SELECT ${ALL_VENUE_COLUMNS} FROM venues WHERE maps_cid = ? LIMIT 1`)
      .bind(incoming.cid)
      .first<RawVenueRow>();
    if (row) return row;
  }

  if (incoming.featureId) {
    const row = await db
      .prepare(`SELECT ${ALL_VENUE_COLUMNS} FROM venues WHERE maps_ftid = ? LIMIT 1`)
      .bind(incoming.featureId)
      .first<RawVenueRow>();
    if (row) return row;
  }

  if (incomingKeys.length > 0) {
    const placeholders = incomingKeys.map(() => "?").join(", ");
    const rows = await db
      .prepare(`SELECT ${ALL_VENUE_COLUMNS} FROM venues WHERE dedupe_key IN (${placeholders})`)
      .bind(...incomingKeys)
      .all<RawVenueRow>();
    for (const candidate of rows.results) {
      const candidateVenue = rowToExtractedVenue(candidate, []);
      if (isSameVenue(candidateVenue, incoming)) {
        return candidate;
      }
    }
  }

  // 2. Contact / social exact-column candidates
  const candidateRows = new Map<string, RawVenueRow>();

  if (incoming.phone) {
    const phoneRows = await db
      .prepare(`SELECT ${ALL_VENUE_COLUMNS} FROM venues WHERE phone = ?`)
      .bind(incoming.phone)
      .all<RawVenueRow>();
    for (const r of phoneRows.results) candidateRows.set(r.id, r);
  }

  if (incoming.socialLinks.instagram) {
    const igRows = await db
      .prepare(`SELECT ${ALL_VENUE_COLUMNS} FROM venues WHERE lower(instagram_url) = lower(?)`)
      .bind(incoming.socialLinks.instagram)
      .all<RawVenueRow>();
    for (const r of igRows.results) candidateRows.set(r.id, r);
  }

  if (incoming.socialLinks.tiktok) {
    const ttRows = await db
      .prepare(`SELECT ${ALL_VENUE_COLUMNS} FROM venues WHERE lower(tiktok_url) = lower(?)`)
      .bind(incoming.socialLinks.tiktok)
      .all<RawVenueRow>();
    for (const r of ttRows.results) candidateRows.set(r.id, r);
  }

  for (const candidate of candidateRows.values()) {
    const candidateVenue = rowToExtractedVenue(candidate, []);
    if (isSameVenue(candidateVenue, incoming)) {
      return candidate;
    }
  }

  // 3. Multi-signal fallback scan (handles cross-platform cid/ftid/phone/ig/tt/geo+name stored in source_metadata_json)
  // Scope by governorate or bounding box first if table is large; otherwise scan all rows.
  let fallbackRows: RawVenueRow[] = [];
  if (incoming.governorate) {
    const scoped = await db
      .prepare(
        `SELECT ${ALL_VENUE_COLUMNS} FROM venues WHERE governorate = ? OR governorate IS NULL`,
      )
      .bind(incoming.governorate)
      .all<RawVenueRow>();
    fallbackRows = scoped.results;
  } else {
    const all = await db
      .prepare(`SELECT ${ALL_VENUE_COLUMNS} FROM venues`)
      .all<RawVenueRow>();
    fallbackRows = all.results;
  }

  for (const candidate of fallbackRows) {
    if (candidateRows.has(candidate.id)) continue;
    const candidateVenue = rowToExtractedVenue(candidate, []);
    if (isSameVenue(candidateVenue, incoming)) {
      return candidate;
    }
  }

  // If incoming had a governorate but existing row had a different/missing governorate (e.g. IG post vs Maps pin),
  // check remaining rows only if not already matched.
  if (incoming.governorate) {
    const rest = await db
      .prepare(
        `SELECT ${ALL_VENUE_COLUMNS} FROM venues WHERE governorate IS NOT NULL AND governorate != ?`,
      )
      .bind(incoming.governorate)
      .all<RawVenueRow>();
    for (const candidate of rest.results) {
      if (candidateRows.has(candidate.id)) continue;
      const candidateVenue = rowToExtractedVenue(candidate, []);
      if (isSameVenue(candidateVenue, incoming)) {
        return candidate;
      }
    }
  }

  return null;
}

function buildMenuInsertStatements(
  db: D1LikeDatabase,
  venueId: string,
  items: readonly ExtractedMenuItem[],
): D1LikePreparedStatement[] {
  const stmts: D1LikePreparedStatement[] = [];
  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx];
    const menuId = generateUuid();
    const price =
      typeof item.priceMillimes === "number" && Number.isFinite(item.priceMillimes)
        ? Math.max(0, Math.round(item.priceMillimes))
        : 0;
    const details =
      item.details && item.details.trim()
        ? item.details.trim()
        : item.priceMillimes === null && item.priceText
          ? item.priceText.trim()
          : "";
    const tags = item.tags && item.tags.length > 0 ? item.tags.join(",") : "";
    const photo = safeRemotePhotoUrl(item.photoUrl);
    const variantsJson =
      item.variants && item.variants.length > 0 ? JSON.stringify(item.variants) : null;
    const confidence =
      typeof item.confidence === "number" && Number.isFinite(item.confidence)
        ? item.confidence
        : null;

    stmts.push(
      db
        .prepare(
          `INSERT INTO menu (
            id, venue, name, category, details, price, available, tags, photo, featured,
            variants_json, confidence, sort_order
          ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, 0, ?, ?, ?)`,
        )
        .bind(
          menuId,
          venueId,
          item.name.trim(),
          (item.category || "Menu").trim(),
          details,
          price,
          tags,
          photo,
          variantsJson,
          confidence,
          idx,
        ),
    );
  }
  return stmts;
}

/**
 * Idempotently upsert an `ExtractedVenue` (and its menu) into D1 or Node SQLite.
 * - Matches existing rows across all dedupe signals (place_id, maps_cid, maps_ftid,
 *   dedupe_key, phone, IG/TikTok handles, geo+name).
 * - Merges non-destructively via `mergeVenues()` and updates `venues` in-place
 *   (NEVER deletes/replaces `venues`, preserving all foreign-key references).
 * - Persists `menu` items with `price = priceMillimes ?? 0`, `variants_json`, `confidence`, and `sort_order`.
 */
export async function upsertVenue(
  db: D1LikeDatabase,
  venue: ExtractedVenue,
  opts: UpsertVenueOptions = {},
): Promise<UpsertVenueResult> {
  const owner = opts.owner ?? DEFAULT_OWNER;
  const secrets = normalizeSecrets(opts.redactSecrets ?? []);
  const incomingKeys = Array.from(
    new Set([...computeDedupeKeys(venue), ...venue.dedupeKeys]),
  );
  const normalizedIncoming: ExtractedVenue = redactExtractedVenue(
    {
      ...venue,
      dedupeKeys: incomingKeys,
    },
    secrets,
  );

  const existingRow = await findMatchingVenueRow(db, normalizedIncoming, normalizedIncoming.dedupeKeys);

  if (existingRow) {
    const existingMenuRes = await db
      .prepare(
        `SELECT id, venue, name, category, details, price, available, tags, photo, featured,
                variants_json, confidence, sort_order
         FROM menu WHERE venue = ? ORDER BY sort_order ASC, rowid ASC`,
      )
      .bind(existingRow.id)
      .all<RawMenuRow>();

    const existingVenue = rowToExtractedVenue(existingRow, existingMenuRes.results);
    const merged = mergeVenues(existingVenue, normalizedIncoming);
    const mergedKeys = Array.from(
      new Set([...computeDedupeKeys(merged), ...merged.dedupeKeys]),
    );
    const finalVenue: ExtractedVenue = redactExtractedVenue(
      {
        ...merged,
        dedupeKeys: mergedKeys,
      },
      secrets,
    );

    const primaryDedupeKey = finalVenue.dedupeKeys[0] ?? null;
    const schedule = deriveLegacySchedule(finalVenue.hours);
    const primaryPhoto =
      finalVenue.photos.map(safeRemotePhotoUrl).find(Boolean) ||
      existingRow.photo ||
      "";
    const hoursJson =
      finalVenue.hours && finalVenue.hours.length > 0
        ? JSON.stringify(finalVenue.hours)
        : existingRow.hours_json;
    const sourceMetaJson = buildSourceMetadataJson(finalVenue, finalVenue.dedupeKeys, secrets);

    const updateVenueStmt = db
      .prepare(
        `UPDATE venues SET
          name = ?,
          kind = ?,
          source = ?,
          description = ?,
          address = ?,
          phone = ?,
          photo = ?,
          currency = ?,
          days = ?,
          open = ?,
          close = ?,
          latitude = ?,
          longitude = ?,
          governorate = ?,
          city = ?,
          place_id = ?,
          maps_cid = ?,
          maps_ftid = ?,
          website_url = ?,
          instagram_url = ?,
          tiktok_url = ?,
          facebook_url = ?,
          rating = ?,
          review_count = ?,
          hours_json = ?,
          language = ?,
          dedupe_key = ?,
          source_metadata_json = ?
        WHERE id = ?`,
      )
      .bind(
        finalVenue.name.trim(),
        finalVenue.kind,
        finalVenue.canonicalUrl || finalVenue.sourceUrl,
        finalVenue.description ?? "",
        finalVenue.address ?? "",
        finalVenue.phone ?? "",
        primaryPhoto,
        finalVenue.currency || "TND",
        schedule.days,
        schedule.open,
        schedule.close,
        finalVenue.latitude ?? null,
        finalVenue.longitude ?? null,
        finalVenue.governorate ?? null,
        finalVenue.city ?? null,
        finalVenue.placeId ?? null,
        finalVenue.cid ?? null,
        finalVenue.featureId ?? null,
        finalVenue.socialLinks.website ?? null,
        finalVenue.socialLinks.instagram ?? null,
        finalVenue.socialLinks.tiktok ?? null,
        finalVenue.socialLinks.facebook ?? null,
        finalVenue.rating ?? null,
        finalVenue.reviewCount ?? null,
        hoursJson,
        finalVenue.language || "fr",
        primaryDedupeKey,
        sourceMetaJson,
        existingRow.id,
      );

    const deleteMenuStmt = db
      .prepare("DELETE FROM menu WHERE venue = ?")
      .bind(existingRow.id);
    const menuStmts = buildMenuInsertStatements(db, existingRow.id, finalVenue.menu);

    await db.batch([updateVenueStmt, deleteMenuStmt, ...menuStmts]);

    return {
      venueId: existingRow.id,
      slug: existingRow.slug,
      action: "merged",
      dedupeKey: primaryDedupeKey,
      menuCount: finalVenue.menu.length,
      venue: finalVenue,
    };
  }

  // Insert brand-new venue
  const venueId = generateUuid();
  const slug = await allocateUniqueSlug(db, normalizedIncoming.name, venueId);
  const primaryDedupeKey = normalizedIncoming.dedupeKeys[0] ?? null;
  const schedule = deriveLegacySchedule(normalizedIncoming.hours);
  const primaryPhoto =
    normalizedIncoming.photos.map(safeRemotePhotoUrl).find(Boolean) ?? "";
  const hoursJson =
    normalizedIncoming.hours && normalizedIncoming.hours.length > 0
      ? JSON.stringify(normalizedIncoming.hours)
      : null;
  const sourceMetaJson = buildSourceMetadataJson(
    normalizedIncoming,
    normalizedIncoming.dedupeKeys,
    secrets,
  );
  const booking = normalizedIncoming.kind === "restaurant" ? 1 : 0;
  const published = opts.published ? 1 : 0;

  const insertVenueStmt = db
    .prepare(
      `INSERT INTO venues (
        id, owner, slug, name, kind, source, description, address, phone, photo,
        currency, timezone, theme, days, open, close, duration, booking, published,
        design, qr_service, waitlist,
        latitude, longitude, governorate, city, place_id, maps_cid, maps_ftid,
        website_url, instagram_url, tiktok_url, facebook_url,
        rating, review_count, hours_json, language, dedupe_key, source_metadata_json
      ) VALUES (
        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
        ?, 'Africa/Tunis', 'olive', ?, ?, ?, 90, ?, ?,
        '{}', 0, 0,
        ?, ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?
      )`,
    )
    .bind(
      venueId,
      owner,
      slug,
      normalizedIncoming.name.trim(),
      normalizedIncoming.kind,
      normalizedIncoming.canonicalUrl || normalizedIncoming.sourceUrl,
      normalizedIncoming.description ?? "",
      normalizedIncoming.address ?? "",
      normalizedIncoming.phone ?? "",
      primaryPhoto,
      normalizedIncoming.currency || "TND",
      schedule.days,
      schedule.open,
      schedule.close,
      booking,
      published,
      normalizedIncoming.latitude ?? null,
      normalizedIncoming.longitude ?? null,
      normalizedIncoming.governorate ?? null,
      normalizedIncoming.city ?? null,
      normalizedIncoming.placeId ?? null,
      normalizedIncoming.cid ?? null,
      normalizedIncoming.featureId ?? null,
      normalizedIncoming.socialLinks.website ?? null,
      normalizedIncoming.socialLinks.instagram ?? null,
      normalizedIncoming.socialLinks.tiktok ?? null,
      normalizedIncoming.socialLinks.facebook ?? null,
      normalizedIncoming.rating ?? null,
      normalizedIncoming.reviewCount ?? null,
      hoursJson,
      normalizedIncoming.language || "fr",
      primaryDedupeKey,
      sourceMetaJson,
    );

  const menuStmts = buildMenuInsertStatements(db, venueId, normalizedIncoming.menu);
  await db.batch([insertVenueStmt, ...menuStmts]);

  return {
    venueId,
    slug,
    action: "inserted",
    dedupeKey: primaryDedupeKey,
    menuCount: normalizedIncoming.menu.length,
    venue: normalizedIncoming,
  };
}

/**
 * Bulk idempotent upsert of multiple venues sequentially to preserve dedupe invariants.
 */
export async function upsertVenuesBatch(
  db: D1LikeDatabase,
  venues: readonly ExtractedVenue[],
  opts: UpsertVenueOptions = {},
): Promise<UpsertVenueResult[]> {
  const results: UpsertVenueResult[] = [];
  for (const venue of venues) {
    results.push(await upsertVenue(db, venue, opts));
  }
  return results;
}

export async function createImportJob(
  db: D1LikeDatabase,
  input: ImportJobRecordInput,
): Promise<void> {
  const now = input.createdAt ?? Date.now();
  await db
    .prepare(
      `INSERT INTO import_jobs (
        id, owner, name, source_type, governorate, status,
        total, processed, succeeded, failed, skipped_duplicates, merged_count, with_menu_count,
        config_json, summary_json, error, created_at, updated_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        status = excluded.status,
        total = excluded.total,
        processed = excluded.processed,
        succeeded = excluded.succeeded,
        failed = excluded.failed,
        skipped_duplicates = excluded.skipped_duplicates,
        merged_count = excluded.merged_count,
        with_menu_count = excluded.with_menu_count,
        summary_json = excluded.summary_json,
        error = excluded.error,
        updated_at = excluded.updated_at,
        completed_at = excluded.completed_at`,
    )
    .bind(
      input.id,
      input.owner ?? DEFAULT_OWNER,
      input.name ?? `Batch ${input.id}`,
      input.sourceType ?? "cli",
      input.governorate ?? "",
      input.status ?? "running",
      input.total ?? 0,
      input.processed ?? 0,
      input.succeeded ?? 0,
      input.failed ?? 0,
      input.skippedDuplicates ?? 0,
      input.mergedCount ?? 0,
      input.withMenuCount ?? 0,
      input.configJson ?? "{}",
      input.summaryJson ?? "{}",
      input.error ?? "",
      now,
      input.updatedAt ?? now,
      input.completedAt ?? null,
    )
    .run();
}

export async function updateImportJob(
  db: D1LikeDatabase,
  jobId: string,
  patch: ImportJobPatch,
): Promise<void> {
  const sets: string[] = [];
  const params: unknown[] = [];

  if (patch.status !== undefined) {
    sets.push("status = ?");
    params.push(patch.status);
  }
  if (patch.total !== undefined) {
    sets.push("total = ?");
    params.push(patch.total);
  }
  if (patch.processed !== undefined) {
    sets.push("processed = ?");
    params.push(patch.processed);
  }
  if (patch.succeeded !== undefined) {
    sets.push("succeeded = ?");
    params.push(patch.succeeded);
  }
  if (patch.failed !== undefined) {
    sets.push("failed = ?");
    params.push(patch.failed);
  }
  if (patch.skippedDuplicates !== undefined) {
    sets.push("skipped_duplicates = ?");
    params.push(patch.skippedDuplicates);
  }
  if (patch.mergedCount !== undefined) {
    sets.push("merged_count = ?");
    params.push(patch.mergedCount);
  }
  if (patch.withMenuCount !== undefined) {
    sets.push("with_menu_count = ?");
    params.push(patch.withMenuCount);
  }
  if (patch.summaryJson !== undefined) {
    sets.push("summary_json = ?");
    params.push(patch.summaryJson);
  }
  if (patch.error !== undefined) {
    sets.push("error = ?");
    params.push(patch.error);
  }
  if (patch.completedAt !== undefined) {
    sets.push("completed_at = ?");
    params.push(patch.completedAt);
  }

  sets.push("updated_at = ?");
  params.push(patch.updatedAt ?? Date.now());
  params.push(jobId);

  await db
    .prepare(`UPDATE import_jobs SET ${sets.join(", ")} WHERE id = ?`)
    .bind(...params)
    .run();
}

export async function upsertImportJobItem(
  db: D1LikeDatabase,
  item: ImportJobItemRecordInput,
  redactSecrets: readonly string[] = [],
): Promise<string> {
  const id = item.id ?? generateUuid();
  const now = item.updatedAt ?? Date.now();
  const createdAt = item.createdAt ?? now;
  const secrets = normalizeSecrets(redactSecrets);
  const diagnosticsJson = JSON.stringify(
    redactDiagnostics(item.diagnostics ?? [], secrets),
  );
  const safeInputUrl = redactText(item.inputUrl, secrets);
  const safeCanonicalUrl = item.canonicalUrl ? redactText(item.canonicalUrl, secrets) : "";
  const safeResultJson =
    item.resultJson !== undefined && item.resultJson !== null
      ? redactText(item.resultJson, secrets)
      : null;
  const errorText = item.error ? redactText(item.error, secrets) : "";

  await db
    .prepare(
      `INSERT INTO import_job_items (
        id, job_id, input_url, canonical_url, platform, status, attempts,
        venue_id, dedupe_key, governorate, menu_item_count,
        result_json, diagnostics_json, error, duration_ms, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        input_url = excluded.input_url,
        canonical_url = excluded.canonical_url,
        platform = excluded.platform,
        status = excluded.status,
        attempts = excluded.attempts,
        venue_id = excluded.venue_id,
        dedupe_key = excluded.dedupe_key,
        governorate = excluded.governorate,
        menu_item_count = excluded.menu_item_count,
        result_json = excluded.result_json,
        diagnostics_json = excluded.diagnostics_json,
        error = excluded.error,
        duration_ms = excluded.duration_ms,
        updated_at = excluded.updated_at`,
    )
    .bind(
      id,
      item.jobId,
      safeInputUrl,
      safeCanonicalUrl,
      item.platform ?? "",
      item.status,
      item.attempts ?? 1,
      item.venueId ?? null,
      item.dedupeKey ?? null,
      item.governorate ?? "",
      item.menuItemCount ?? 0,
      safeResultJson,
      diagnosticsJson,
      errorText,
      Math.max(0, Math.round(item.durationMs ?? 0)),
      createdAt,
      now,
    )
    .run();

  return id;
}

/**
 * Reconstruct all persisted venues (with ordered menus) from a D1/SQLite database.
 */
export async function readVenuesFromDb(
  db: D1LikeDatabase,
): Promise<ExtractedVenue[]> {
  const venuesRes = await db
    .prepare(`SELECT ${ALL_VENUE_COLUMNS} FROM venues ORDER BY rowid ASC`)
    .all<RawVenueRow>();

  const menusRes = await db
    .prepare(
      `SELECT id, venue, name, category, details, price, available, tags, photo, featured,
              variants_json, confidence, sort_order
       FROM menu ORDER BY venue ASC, sort_order ASC, rowid ASC`,
    )
    .all<RawMenuRow>();

  const menusByVenue = new Map<string, RawMenuRow[]>();
  for (const m of menusRes.results) {
    const list = menusByVenue.get(m.venue);
    if (list) {
      list.push(m);
    } else {
      menusByVenue.set(m.venue, [m]);
    }
  }

  return venuesRes.results.map((row) =>
    rowToExtractedVenue(row, menusByVenue.get(row.id) ?? []),
  );
}

/**
 * Read venues directly from a local SQLite database file.
 */
export async function readVenuesFromSqlite(
  sqlitePath: string,
): Promise<ExtractedVenue[]> {
  if (sqlitePath !== ":memory:") {
    const fsPromises = await loadNodeFsPromises();
    await fsPromises.access(sqlitePath);
  }
  const handle = await openSqlitePersistence(sqlitePath);
  try {
    return await readVenuesFromDb(handle.db);
  } finally {
    handle.close();
  }
}

// ============================================================================
// Pure Worker-Safe Exporters & Readers (JSON / JSONL / RFC 4180 CSV)
// ============================================================================

export function escapeCsvField(value: unknown): string {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (
    str.includes('"') ||
    str.includes(",") ||
    str.includes("\n") ||
    str.includes("\r")
  ) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

const CSV_HEADERS: readonly string[] = [
  "name",
  "kind",
  "platform",
  "governorate",
  "city",
  "address",
  "phone",
  "latitude",
  "longitude",
  "rating",
  "reviewCount",
  "language",
  "currency",
  "website",
  "instagram",
  "tiktok",
  "facebook",
  "whatsapp",
  "linkinbio",
  "menuUrl",
  "menuCount",
  "canonicalUrl",
  "sourceUrl",
  "placeId",
  "cid",
  "featureId",
  "dedupeKey",
];

export function exportVenuesToCsv(venues: readonly ExtractedVenue[]): string {
  const lines: string[] = [CSV_HEADERS.join(",")];
  for (const venue of venues) {
    const rowValues: unknown[] = [
      venue.name,
      venue.kind,
      venue.platform,
      venue.governorate ?? "",
      venue.city ?? "",
      venue.address ?? "",
      venue.phone ?? "",
      venue.latitude ?? "",
      venue.longitude ?? "",
      venue.rating ?? "",
      venue.reviewCount ?? "",
      venue.language ?? "fr",
      venue.currency ?? "TND",
      venue.socialLinks?.website ?? "",
      venue.socialLinks?.instagram ?? "",
      venue.socialLinks?.tiktok ?? "",
      venue.socialLinks?.facebook ?? "",
      venue.socialLinks?.whatsapp ?? "",
      venue.socialLinks?.linkinbio ?? "",
      venue.menuUrl ?? "",
      venue.menu?.length ?? 0,
      venue.canonicalUrl ?? "",
      venue.sourceUrl ?? "",
      venue.placeId ?? "",
      venue.cid ?? "",
      venue.featureId ?? "",
      venue.dedupeKeys?.[0] ?? "",
    ];
    lines.push(rowValues.map(escapeCsvField).join(","));
  }
  return lines.join("\n") + "\n";
}

export function exportVenuesToJson(venues: readonly ExtractedVenue[]): string {
  return JSON.stringify(venues, null, 2) + "\n";
}

export function exportVenuesToJsonl(venues: readonly ExtractedVenue[]): string {
  if (venues.length === 0) return "";
  return venues.map((venue) => JSON.stringify(venue)).join("\n") + "\n";
}

export function formatVenuesExport(
  venues: readonly ExtractedVenue[],
  format: ExportFormat,
): string {
  if (format === "csv") return exportVenuesToCsv(venues);
  if (format === "jsonl") return exportVenuesToJsonl(venues);
  return exportVenuesToJson(venues);
}

function coerceVenueRecord(raw: unknown): ExtractedVenue | null {
  if (!raw || typeof raw !== "object") return null;
  const parsed = ExtractedVenueSchema.safeParse(raw);
  if (parsed.success) return parsed.data;

  // Tolerate partial venue records written by external tools or lightweight JSONL files
  const obj = raw as Record<string, unknown>;
  if (typeof obj.name !== "string" || !obj.name.trim()) return null;
  const fallbackUrl =
    (typeof obj.canonicalUrl === "string" && obj.canonicalUrl.trim()) ||
    (typeof obj.sourceUrl === "string" && obj.sourceUrl.trim()) ||
    "https://www.google.com/maps";

  const candidate = {
    name: obj.name.trim(),
    kind: obj.kind === "cafe" ? "cafe" : "restaurant",
    sourceUrl:
      typeof obj.sourceUrl === "string" && obj.sourceUrl.trim()
        ? obj.sourceUrl.trim()
        : fallbackUrl,
    canonicalUrl: fallbackUrl,
    platform: normalizePlatform(typeof obj.platform === "string" ? obj.platform : undefined),
    ...(typeof obj.placeId === "string" && obj.placeId.trim() ? { placeId: obj.placeId.trim() } : {}),
    ...(typeof obj.cid === "string" && obj.cid.trim() ? { cid: obj.cid.trim() } : {}),
    ...(typeof obj.featureId === "string" && obj.featureId.trim()
      ? { featureId: obj.featureId.trim() }
      : {}),
    ...(typeof obj.description === "string" ? { description: obj.description } : {}),
    ...(typeof obj.address === "string" ? { address: obj.address } : {}),
    ...(typeof obj.governorate === "string" && obj.governorate.trim()
      ? { governorate: obj.governorate.trim() }
      : {}),
    ...(typeof obj.city === "string" && obj.city.trim() ? { city: obj.city.trim() } : {}),
    ...(typeof obj.latitude === "number" ? { latitude: obj.latitude } : {}),
    ...(typeof obj.longitude === "number" ? { longitude: obj.longitude } : {}),
    ...(typeof obj.phone === "string" ? { phone: obj.phone } : {}),
    ...(typeof obj.rating === "number" ? { rating: obj.rating } : {}),
    ...(typeof obj.reviewCount === "number" ? { reviewCount: obj.reviewCount } : {}),
    language: normalizeLanguage(typeof obj.language === "string" ? obj.language : undefined),
    currency:
      typeof obj.currency === "string" && obj.currency.trim().length >= 3
        ? obj.currency.trim()
        : "TND",
    ...(Array.isArray(obj.hours) ? { hours: obj.hours } : {}),
    photos: Array.isArray(obj.photos) ? obj.photos : [],
    gallery: Array.isArray(obj.gallery) ? obj.gallery : [],
    reviews: Array.isArray(obj.reviews) ? obj.reviews : [],
    socialLinks:
      obj.socialLinks && typeof obj.socialLinks === "object" ? obj.socialLinks : {},
    ...(typeof obj.menuUrl === "string" && obj.menuUrl.trim() ? { menuUrl: obj.menuUrl.trim() } : {}),
    menu: Array.isArray(obj.menu) ? obj.menu : [],
    dedupeKeys: Array.isArray(obj.dedupeKeys) ? obj.dedupeKeys : [],
    diagnostics: Array.isArray(obj.diagnostics) ? obj.diagnostics : [],
  };
  const retried = ExtractedVenueSchema.safeParse(candidate);
  return retried.success ? retried.data : null;
}

export function readVenuesFromJsonlContent(content: string): ExtractedVenue[] {
  const venues: ExtractedVenue[] = [];
  const lines = content.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    try {
      const parsed = JSON.parse(line) as unknown;
      const venue = coerceVenueRecord(parsed);
      if (venue) venues.push(venue);
    } catch {
      // Skip malformed lines when reading JSONL exports
    }
  }
  return venues;
}

export function readVenuesFromJsonContent(content: string): ExtractedVenue[] {
  const parsed = JSON.parse(content) as unknown;
  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && Array.isArray((parsed as { venues?: unknown[] }).venues)
      ? (parsed as { venues: unknown[] }).venues
      : [];
  const venues: ExtractedVenue[] = [];
  for (const item of list) {
    const venue = coerceVenueRecord(item);
    if (venue) venues.push(venue);
  }
  return venues;
}

/**
 * Node-only helper: read venues from `.sqlite`, `.db`, `.jsonl`, or `.json`.
 */
export async function readVenuesFromSource(
  inputPath: string,
): Promise<ExtractedVenue[]> {
  const fsPromises = await loadNodeFsPromises();
  const pathMod = await loadNodePath();
  const ext = pathMod.extname(inputPath).toLowerCase();

  if (ext === ".sqlite" || ext === ".db" || ext === ".sqlite3") {
    return readVenuesFromSqlite(inputPath);
  }

  // Peek header bytes to detect SQLite files regardless of extension
  const rawBuffer = await fsPromises.readFile(inputPath);
  if (
    rawBuffer.length >= SQLITE_MAGIC.length &&
    rawBuffer.subarray(0, SQLITE_MAGIC.length).toString("utf8") === SQLITE_MAGIC
  ) {
    return readVenuesFromSqlite(inputPath);
  }

  const content = rawBuffer.toString("utf8").replace(/^\uFEFF/, "");
  if (ext === ".json") {
    return readVenuesFromJsonContent(content);
  }

  const trimmed = content.trim();
  if (trimmed.startsWith("[") || (trimmed.startsWith("{") && trimmed.endsWith("}") && !trimmed.includes("\n{"))) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) {
        return readVenuesFromJsonContent(trimmed);
      }
      if (parsed && typeof parsed === "object" && Array.isArray((parsed as { venues?: unknown[] }).venues)) {
        return readVenuesFromJsonContent(trimmed);
      }
      const single = coerceVenueRecord(parsed);
      if (single) return [single];
    } catch {
      // Fall through to JSONL
    }
  }

  return readVenuesFromJsonlContent(content);
}

/**
 * Node-only helper: atomically write formatted export file (`json`, `jsonl`, or `csv`).
 */
export async function writeVenuesExportFile(
  venues: readonly ExtractedVenue[],
  format: ExportFormat,
  outPath: string,
): Promise<void> {
  const fsPromises = await loadNodeFsPromises();
  const pathMod = await loadNodePath();
  const resolved = pathMod.resolve(outPath);
  await fsPromises.mkdir(pathMod.dirname(resolved), { recursive: true });
  const content = formatVenuesExport(venues, format);
  const tmpPath = `${resolved}.${process.pid}.${Date.now()}.tmp`;
  await fsPromises.writeFile(tmpPath, content, "utf8");
  await fsPromises.rename(tmpPath, resolved);
}
