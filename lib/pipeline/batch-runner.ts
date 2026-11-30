import {
  BatchInputItemSchema,
  BatchProgressSchema,
  BatchSummarySchema,
  type BatchInputItem,
  type BatchProgress,
  type BatchSummary,
  type ExtractedVenue,
  type ExtractionDiagnostic,
  type ExtractionResult,
  type TransportOptions,
} from "../schema/venue-ingestion";
import { computeDedupeKeys, isSameVenue, mergeVenues } from "../tunisia/dedupe";
import { extractSource } from "./orchestrator";
import {
  createImportJob,
  exportVenuesToCsv,
  exportVenuesToJsonl,
  openSqlitePersistence,
  readVenuesFromJsonlContent,
  redactExtractedVenue,
  updateImportJob,
  upsertImportJobItem,
  upsertVenue,
  type SqlitePersistenceHandle,
} from "./persistence";

export {
  BatchInputItemSchema,
  BatchProgressSchema,
  BatchSummarySchema,
  type BatchInputItem,
  type BatchProgress,
  type BatchSummary,
};

export type BatchInputFormat = "csv" | "json" | "jsonl" | "txt";

export interface BatchParseError {
  line: number;
  raw: string;
  error: string;
}

export interface ParsedBatchInputsResult {
  items: BatchInputItem[];
  parseErrors: BatchParseError[];
}

export interface BatchRunOptions {
  jobId: string;
  inputs: BatchInputItem[];
  outDir: string;
  concurrency?: number;
  maxRetries?: number;
  rateLimitPerHostMs?: number;
  resume?: boolean;
  sqlitePath?: string;
  exportCsv?: boolean;
  transport?: TransportOptions;
  onProgress?: (progress: BatchProgress) => void;
  /** Optional parse errors isolated while reading malformed JSONL input lines. */
  initialErrors?: BatchParseError[];
  /** Optional abort signal for graceful interruption & checkpoint persistence. */
  signal?: AbortSignal;
  /** Optional owner tag for SQLite/D1 persistence. */
  owner?: string;
  /** Optional custom extractor override for deterministic testing. */
  extractor?: (url: string, opts?: TransportOptions) => Promise<ExtractionResult>;
}

interface CheckpointRecord {
  key: string;
  id?: string;
  url: string;
  status: "succeeded" | "merged" | "duplicate" | "failed";
  dedupeKey?: string;
  attempts: number;
  error?: string;
  timestamp: number;
}

interface DeadLetterRecord {
  key?: string;
  id?: string;
  url: string;
  error: string;
  code?: string;
  attempts: number;
  diagnostics: ExtractionDiagnostic[];
  timestamp: number;
}

interface IndexedBatchInput {
  item: BatchInputItem;
  key: string;
}

async function loadNodeFsPromises(): Promise<typeof import("node:fs/promises")> {
  const spec = ["node", "fs/promises"].join(":");
  return (await import(/* @vite-ignore */ spec)) as typeof import("node:fs/promises");
}

async function loadNodePath(): Promise<typeof import("node:path")> {
  const spec = ["node", "path"].join(":");
  return (await import(/* @vite-ignore */ spec)) as typeof import("node:path");
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function collectUrlSecrets(rawUrl: string | undefined): string[] {
  const tokens: string[] = [];
  if (!rawUrl || !rawUrl.trim()) return tokens;
  const trimmed = rawUrl.trim();
  tokens.push(trimmed);
  try {
    const parsed = new URL(trimmed);
    tokens.push(parsed.href);
    if (parsed.username || parsed.password) {
      tokens.push(`${parsed.username}:${parsed.password}`);
      if (parsed.username) {
        tokens.push(parsed.username);
        try {
          tokens.push(decodeURIComponent(parsed.username));
        } catch {
          // Ignore malformed encoding
        }
      }
      if (parsed.password) {
        tokens.push(parsed.password);
        try {
          tokens.push(decodeURIComponent(parsed.password));
        } catch {
          // Ignore malformed encoding
        }
      }
    }
    if (parsed.search && parsed.search.length > 1) {
      tokens.push(parsed.search);
    }
    parsed.searchParams.forEach((value) => {
      const val = value.trim();
      if (val) {
        tokens.push(val);
        tokens.push(encodeURIComponent(val));
      }
    });
  } catch {
    // Non-URL proxy string still redacted via trimmed above
  }
  return tokens;
}

function collectSecrets(transport?: TransportOptions): string[] {
  const raw: Array<string | undefined> = [
    transport?.igSessionId,
    transport?.visionApiKey,
    transport?.googlePlacesApiKey,
    ...collectUrlSecrets(transport?.visionBaseUrl),
    ...collectUrlSecrets(transport?.socialProxyUrl),
    ...collectUrlSecrets(transport?.sidecarUrl),
  ];
  if (typeof process !== "undefined" && process.env) {
    raw.push(
      process.env.VITRINE_IG_SESSIONID,
      process.env.VITRINE_VISION_API_KEY,
      process.env.OPENAI_API_KEY,
      process.env.ANTHROPIC_API_KEY,
      process.env.GEMINI_API_KEY,
      process.env.GOOGLE_PLACES_API_KEY,
      ...collectUrlSecrets(process.env.VITRINE_VISION_BASE_URL),
      ...collectUrlSecrets(process.env.OPENAI_BASE_URL),
      ...collectUrlSecrets(process.env.VITRINE_SOCIAL_PROXY_URL),
      ...collectUrlSecrets(process.env.VITRINE_SIDECAR_URL),
    );
  }
  const unique = new Set<string>();
  for (const val of raw) {
    const trimmed = val?.trim();
    if (trimmed && trimmed.length >= 4) {
      unique.add(trimmed);
    }
  }
  return Array.from(unique).sort((a, b) => b.length - a.length);
}

function redactString(input: string, secrets: readonly string[]): string {
  if (!input || secrets.length === 0) return input;
  let out = input;
  for (const secret of secrets) {
    if (secret.length >= 4 && out.includes(secret)) {
      out = out.split(secret).join("[REDACTED]");
    }
  }
  return out;
}

function redactDiagnostics(
  diagnostics: readonly ExtractionDiagnostic[],
  secrets: readonly string[],
): ExtractionDiagnostic[] {
  if (secrets.length === 0) return diagnostics.map((d) => ({ ...d }));
  return diagnostics.map((d) => ({
    stage: d.stage,
    code: d.code,
    message: redactString(d.message, secrets),
    recoverable: d.recoverable,
    ...(d.hint ? { hint: redactString(d.hint, secrets) } : {}),
  }));
}

const HARD_NON_RETRYABLE_CODES = new Set<string>([
  "invalid_url",
  "ssrf_blocked",
  "dns_rebind_blocked",
  "robots_disallowed",
]);

const NON_RETRYABLE_CODES = new Set<string>([
  "invalid_url",
  "ssrf_blocked",
  "dns_rebind_blocked",
  "not_found",
  "http_400",
  "http_401",
  "http_403",
  "http_404",
  "http_404_not_found",
  "robots_disallowed",
  "instagram_auth_wall",
  "response_too_large",
  "pdf_parse_failed",
  "venue_schema_validation_failed",
  "result_schema_validation_failed",
]);

function isRetryableFailure(result: ExtractionResult): boolean {
  if (result.ok) return false;
  const diags = result.diagnostics;
  if (diags.length === 0) return false;

  // Hard security/validation errors MUST NEVER be retried even if an earlier hop emitted a retryable diagnostic
  const hasHardSecurityBlock = diags.some((d) =>
    HARD_NON_RETRYABLE_CODES.has(d.code.toLowerCase()),
  );
  if (hasHardSecurityBlock) return false;

  // Check if any diagnostic is explicitly retryable transient failure
  const hasExplicitRetryable = diags.some((d) => {
    const code = d.code.toLowerCase();
    if (NON_RETRYABLE_CODES.has(code)) return false;
    if (
      /^http_429/.test(code) ||
      /^http_5\d\d/.test(code) ||
      code.includes("429") ||
      code.includes("503") ||
      code.includes("502") ||
      code.includes("504") ||
      code.includes("500") ||
      code.includes("rate_limit") ||
      code.includes("timeout") ||
      code.includes("network") ||
      code.includes("fetch_failed") ||
      code.includes("body_read_failed") ||
      code.includes("resolve_failed") ||
      code.includes("embed_fetch_failed") ||
      code.includes("profile_fetch_failed") ||
      code.includes("proxy_fetch_failed") ||
      code.includes("sidecar_render_failed") ||
      code.includes("sidecar_http_5") ||
      code.includes("unexpected_error")
    ) {
      return true;
    }
    return false;
  });

  if (hasExplicitRetryable) return true;

  // Reject if any non-retryable code (404, auth wall, etc.) caused the failure
  const hasNonRetryable = diags.some((d) =>
    NON_RETRYABLE_CODES.has(d.code.toLowerCase()),
  );
  if (hasNonRetryable) return false;

  // Otherwise retry if at least one diagnostic reports recoverable: true
  return diags.some((d) => d.recoverable);
}

function getHostKey(rawUrl: string): string {
  try {
    const trimmed = rawUrl.trim();
    const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    return new URL(withScheme).hostname.toLowerCase() || "unknown";
  } catch {
    return "unknown";
  }
}

class PerHostRateLimiter {
  private readonly minIntervalMs: number;
  private readonly nextAllowedByHost: Map<string, number>;

  constructor(minIntervalMs: number) {
    this.minIntervalMs = Math.max(0, minIntervalMs);
    this.nextAllowedByHost = new Map<string, number>();
  }

  async waitTurn(url: string): Promise<void> {
    if (this.minIntervalMs <= 0) return;
    const host = getHostKey(url);
    const now = Date.now();
    const jitter =
      this.minIntervalMs >= 10
        ? Math.floor(Math.random() * Math.min(8, Math.max(1, Math.floor(this.minIntervalMs * 0.15))))
        : 0;
    const scheduled = Math.max(now, this.nextAllowedByHost.get(host) ?? now);
    this.nextAllowedByHost.set(host, scheduled + this.minIntervalMs + jitter);
    const waitMs = scheduled - now;
    if (waitMs > 0) {
      await sleep(waitMs);
    }
  }
}

function assignInputKeys(
  inputs: readonly BatchInputItem[],
  secrets: readonly string[],
): IndexedBatchInput[] {
  const seenBaseKeys = new Map<string, number>();
  return inputs.map((item) => {
    const baseKey =
      item.id && item.id.trim()
        ? `id:${redactString(item.id.trim(), secrets)}`
        : `url:${redactString(item.url.trim(), secrets)}`;
    const count = (seenBaseKeys.get(baseKey) ?? 0) + 1;
    seenBaseKeys.set(baseKey, count);
    const key = count === 1 ? baseKey : `${baseKey}#${count}`;
    return { item, key };
  });
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function buildJobItemId(jobId: string, itemKey: string): string {
  const raw = `${jobId}:${itemKey}`;
  if (raw.length <= 120) return raw;
  return `${jobId.slice(0, 32)}:${itemKey.slice(0, 72)}#${fnv1aHex(raw)}`;
}

function deriveDeadLetterKey(rec: DeadLetterRecord): string {
  if (rec.key && rec.key.trim()) {
    return rec.key.trim();
  }
  if (rec.code === "input_parse_error") {
    const diagMsg = rec.diagnostics?.[0]?.message ?? "";
    const lineMatch = /^Line (\d+):/.exec(diagMsg);
    if (lineMatch) return `parse:${lineMatch[1]}`;
    return `parse:${rec.url}`;
  }
  if (rec.id && rec.id.trim()) {
    return `id:${rec.id.trim()}`;
  }
  return `url:${rec.url.trim()}`;
}

function formatDeadLettersJsonl(map: Map<string, DeadLetterRecord>): string {
  if (map.size === 0) return "";
  return (
    Array.from(map.values())
      .map((rec) => JSON.stringify(rec))
      .join("\n") + "\n"
  );
}

async function atomicWriteText(
  fsPromises: typeof import("node:fs/promises"),
  targetPath: string,
  content: string,
): Promise<void> {
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${Math.floor(Math.random() * 100000)}.tmp`;
  await fsPromises.writeFile(tmpPath, content, "utf8");
  await fsPromises.rename(tmpPath, targetPath);
}

function normalizeInputItem(raw: unknown): BatchInputItem | null {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    return BatchInputItemSchema.parse({ url: trimmed });
  }
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const urlCandidate =
    (typeof obj.url === "string" && obj.url.trim()) ||
    (typeof obj.sourceUrl === "string" && obj.sourceUrl.trim()) ||
    (typeof obj.source === "string" && obj.source.trim()) ||
    (typeof obj.link === "string" && obj.link.trim()) ||
    "";
  if (!urlCandidate) return null;

  const kindRaw =
    typeof obj.kind === "string" ? obj.kind.trim().toLowerCase() : undefined;
  const kind =
    kindRaw === "cafe" || kindRaw === "restaurant" ? kindRaw : undefined;

  const candidate: Record<string, unknown> = {
    url: urlCandidate,
  };
  if (typeof obj.id === "string" && obj.id.trim()) candidate.id = obj.id.trim();
  if (typeof obj.name === "string" && obj.name.trim()) candidate.name = obj.name.trim();
  if (typeof obj.governorate === "string" && obj.governorate.trim()) {
    candidate.governorate = obj.governorate.trim();
  }
  if (typeof obj.city === "string" && obj.city.trim()) candidate.city = obj.city.trim();
  if (kind) candidate.kind = kind;
  if (typeof obj.website === "string" && obj.website.trim()) {
    candidate.website = obj.website.trim();
  }

  const parsed = BatchInputItemSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

function parseRfc4180CsvStrict(content: string): string[][] {
  const cleaned = content.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let fieldStart = true;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"' && fieldStart) {
      inQuotes = true;
      fieldStart = false;
    } else if (ch === ",") {
      row.push(field);
      field = "";
      fieldStart = true;
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      fieldStart = true;
    } else if (ch === "\r") {
      if (cleaned[i + 1] === "\n") i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      fieldStart = true;
    } else {
      field += ch;
      fieldStart = false;
    }
  }

  if (inQuotes) {
    throw new Error("Malformed CSV input: unclosed quoted field.");
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((r) => r.some((cell) => cell.trim().length > 0));
}

/**
 * Parse CSV, JSON, JSONL, or plain-text batch inputs.
 * - CSV: strict RFC 4180; throws on unclosed quote or missing URL column.
 * - JSONL: isolates corrupt JSON lines into `parseErrors` without aborting valid rows.
 * - JSON: supports array of items/strings or `{ urls | items | venues }`.
 * - TXT: one URL per line, ignoring blank lines and `#` comments.
 */
export function parseBatchInputs(
  content: string,
  formatHint?: BatchInputFormat,
): ParsedBatchInputsResult {
  const cleaned = content.replace(/^\uFEFF/, "");
  const trimmed = cleaned.trim();
  if (!trimmed) {
    return { items: [], parseErrors: [] };
  }

  let detectedFormat: BatchInputFormat;
  if (formatHint) {
    detectedFormat = formatHint;
  } else if (trimmed.startsWith("[")) {
    detectedFormat = "json";
  } else if (trimmed.startsWith("{")) {
    if (trimmed.endsWith("}")) {
      try {
        JSON.parse(trimmed);
        detectedFormat = "json";
      } catch {
        detectedFormat = "jsonl";
      }
    } else {
      detectedFormat = "jsonl";
    }
  } else if (
    trimmed.includes(",") &&
    /^[^,\n]*(?:url|source|link)/i.test(trimmed.split(/\r?\n/)[0] ?? "")
  ) {
    detectedFormat = "csv";
  } else {
    detectedFormat = "txt";
  }
  const format: BatchInputFormat = detectedFormat;

  if (format === "csv") {
    const rows = parseRfc4180CsvStrict(cleaned);
    if (rows.length === 0) return { items: [], parseErrors: [] };

    const headerRow = rows[0].map((h) => h.trim().toLowerCase());
    const urlColIdx = headerRow.findIndex(
      (h) => h === "url" || h === "sourceurl" || h === "source_url" || h === "source" || h === "link",
    );

    if (urlColIdx === -1) {
      // Allow single-column headerless CSV only if first cell looks like a URL
      if (rows[0].length === 1 && /^https?:\/\//i.test(rows[0][0].trim())) {
        const items: BatchInputItem[] = [];
        for (const r of rows) {
          const item = normalizeInputItem(r[0]);
          if (item) items.push(item);
        }
        return { items, parseErrors: [] };
      }
      throw new Error(
        `Malformed CSV input: missing required "url" column (found headers: ${rows[0].join(", ")}).`,
      );
    }

    const items: BatchInputItem[] = [];
    const parseErrors: BatchParseError[] = [];
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const record: Record<string, string> = {};
      for (let c = 0; c < headerRow.length; c++) {
        record[headerRow[c]] = (r[c] ?? "").trim();
      }
      record.url = (r[urlColIdx] ?? "").trim();
      const item = normalizeInputItem(record);
      if (item) {
        items.push(item);
      } else {
        parseErrors.push({
          line: i + 1,
          raw: r.join(","),
          error: "Missing or invalid URL in CSV row",
        });
      }
    }
    return { items, parseErrors };
  }

  if (format === "json") {
    const parsed = JSON.parse(trimmed) as unknown;
    let rawList: unknown[];
    if (Array.isArray(parsed)) {
      rawList = parsed;
    } else if (parsed && typeof parsed === "object") {
      const obj = parsed as { urls?: unknown[]; items?: unknown[]; venues?: unknown[] };
      if (Array.isArray(obj.urls)) {
        rawList = obj.urls;
      } else if (Array.isArray(obj.items)) {
        rawList = obj.items;
      } else if (Array.isArray(obj.venues)) {
        rawList = obj.venues;
      } else if (normalizeInputItem(parsed)) {
        rawList = [parsed];
      } else {
        rawList = [];
      }
    } else {
      throw new Error("Invalid JSON batch input: expected an array of URLs or input objects.");
    }
    const items: BatchInputItem[] = [];
    const parseErrors: BatchParseError[] = [];
    for (let i = 0; i < rawList.length; i++) {
      const item = normalizeInputItem(rawList[i]);
      if (item) {
        items.push(item);
      } else {
        parseErrors.push({
          line: i + 1,
          raw: JSON.stringify(rawList[i]),
          error: "Missing or invalid URL in JSON item",
        });
      }
    }
    return { items, parseErrors };
  }

  if (format === "jsonl") {
    const items: BatchInputItem[] = [];
    const parseErrors: BatchParseError[] = [];
    const lines = cleaned.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line) continue;
      try {
        const parsed = JSON.parse(line) as unknown;
        const item = normalizeInputItem(parsed);
        if (item) {
          items.push(item);
        } else {
          parseErrors.push({
            line: i + 1,
            raw: line,
            error: "Missing or invalid URL in JSONL object",
          });
        }
      } catch (err) {
        parseErrors.push({
          line: i + 1,
          raw: line,
          error: err instanceof Error ? `Invalid JSONL line: ${err.message}` : "Invalid JSONL line",
        });
      }
    }
    return { items, parseErrors };
  }

  // Plain-text .txt: one URL per line
  const items: BatchInputItem[] = [];
  const lines = cleaned.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const item = normalizeInputItem(line);
    if (item) items.push(item);
  }
  return { items, parseErrors: [] };
}

/**
 * Node-only helper: load and parse batch input items from a `.csv`, `.json`, `.jsonl`, or `.txt` file.
 */
export async function loadBatchInputsFromFile(
  filePath: string,
): Promise<ParsedBatchInputsResult> {
  const fsPromises = await loadNodeFsPromises();
  const pathMod = await loadNodePath();
  const content = await fsPromises.readFile(filePath, "utf8");
  const ext = pathMod.extname(filePath).toLowerCase();
  const formatHint: BatchInputFormat | undefined =
    ext === ".csv"
      ? "csv"
      : ext === ".json"
        ? "json"
        : ext === ".jsonl" || ext === ".ndjson"
          ? "jsonl"
          : ext === ".txt"
            ? "txt"
            : undefined;
  return parseBatchInputs(content, formatHint);
}

function buildErrorSummaryMessage(result: ExtractionResult): {
  code: string;
  message: string;
} {
  const first = result.diagnostics[0];
  if (first) {
    return { code: first.code, message: `${first.stage}/${first.code}: ${first.message}` };
  }
  return { code: "extraction_failed", message: "Extraction returned ok: false" };
}

function venuesStructurallyEqual(a: ExtractedVenue, b: ExtractedVenue): boolean {
  return (
    a.name === b.name &&
    a.kind === b.kind &&
    (a.description ?? "") === (b.description ?? "") &&
    (a.address ?? "") === (b.address ?? "") &&
    (a.phone ?? "") === (b.phone ?? "") &&
    (a.governorate ?? "") === (b.governorate ?? "") &&
    (a.city ?? "") === (b.city ?? "") &&
    a.latitude === b.latitude &&
    a.longitude === b.longitude &&
    (a.placeId ?? "") === (b.placeId ?? "") &&
    (a.cid ?? "") === (b.cid ?? "") &&
    (a.featureId ?? "") === (b.featureId ?? "") &&
    a.rating === b.rating &&
    a.reviewCount === b.reviewCount &&
    (a.menuUrl ?? "") === (b.menuUrl ?? "") &&
    JSON.stringify(a.hours ?? []) === JSON.stringify(b.hours ?? []) &&
    JSON.stringify(a.photos) === JSON.stringify(b.photos) &&
    JSON.stringify(a.gallery) === JSON.stringify(b.gallery) &&
    JSON.stringify(a.reviews) === JSON.stringify(b.reviews) &&
    JSON.stringify(a.socialLinks) === JSON.stringify(b.socialLinks) &&
    JSON.stringify(a.menu) === JSON.stringify(b.menu)
  );
}

/**
 * Production large-scale resumable batch ingestion runner for Tunisia cafes & restaurants.
 */
export class BatchRunner {
  static async run(options: BatchRunOptions): Promise<BatchSummary> {
    return runBatch(options);
  }

  async run(options: BatchRunOptions): Promise<BatchSummary> {
    return runBatch(options);
  }
}

export async function runBatch(options: BatchRunOptions): Promise<BatchSummary> {
  const fsPromises = await loadNodeFsPromises();
  const pathMod = await loadNodePath();

  const startedAt = Date.now();
  const outDir = pathMod.resolve(options.outDir);
  await fsPromises.mkdir(outDir, { recursive: true });

  const checkpointPath = pathMod.join(outDir, "checkpoint.jsonl");
  const outputJsonlPath = pathMod.join(outDir, "venues.jsonl");
  const deadLetterPath = pathMod.join(outDir, "dead-letter.jsonl");
  const summaryPath = pathMod.join(outDir, "summary.json");
  const csvPath = pathMod.join(outDir, "venues.csv");

  const concurrency = Math.max(1, Math.floor(options.concurrency ?? 4));
  const maxRetries = Math.max(0, Math.floor(options.maxRetries ?? 2));
  const rateLimitPerHostMs = Math.max(0, Math.floor(options.rateLimitPerHostMs ?? 0));
  const resume = options.resume === true;
  const secrets = collectSecrets(options.transport);
  const runExtractor = options.extractor ?? extractSource;
  const initialErrors = options.initialErrors ?? [];

  // Live canonical venue registry (deduplicated & merged)
  const canonicalVenues: ExtractedVenue[] = [];
  const priorCompletedKeys = new Map<string, CheckpointRecord>();
  const deadLetterMap = new Map<string, DeadLetterRecord>();

  // Counters
  const total = options.inputs.length + initialErrors.length;
  let processed = 0;
  let succeeded = 0;
  let failed = 0;
  let skippedDuplicates = 0;
  let mergedCount = 0;

  if (resume) {
    // 1. Reload existing venues.jsonl to re-seed live dedupe registry across checkpoint boundary
    try {
      const existingVenuesContent = await fsPromises.readFile(outputJsonlPath, "utf8");
      const loaded = readVenuesFromJsonlContent(existingVenuesContent);
      for (const v of loaded) {
        canonicalVenues.push(redactExtractedVenue(v, secrets));
      }
    } catch {
      // Fresh venues.jsonl
    }

    // 2. Reload prior checkpoint.jsonl and atomically rewrite with only valid newline-terminated lines
    const validCheckpointRecords: CheckpointRecord[] = [];
    let checkpointExisted = false;
    try {
      const existingCheckpoint = await fsPromises.readFile(checkpointPath, "utf8");
      checkpointExisted = true;
      for (const rawLine of existingCheckpoint.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        try {
          const rec = JSON.parse(line) as CheckpointRecord;
          if (rec && typeof rec.key === "string") {
            validCheckpointRecords.push(rec);
            // Skip items that already completed successfully in prior run
            if (
              rec.status === "succeeded" ||
              rec.status === "merged" ||
              rec.status === "duplicate"
            ) {
              priorCompletedKeys.set(rec.key, rec);
            }
          }
        } catch {
          // Discard truncated trailing line from mid-write crash
        }
      }
    } catch {
      // Fresh checkpoint.jsonl
    }

    const sanitizedCheckpoint =
      validCheckpointRecords.length > 0
        ? validCheckpointRecords.map((r) => JSON.stringify(r)).join("\n") + "\n"
        : "";
    if (checkpointExisted || validCheckpointRecords.length > 0) {
      await atomicWriteText(fsPromises, checkpointPath, sanitizedCheckpoint);
    } else {
      await fsPromises.writeFile(checkpointPath, "", "utf8");
    }

    // 3. Reload existing dead-letter.jsonl into keyed map & reconcile with completed keys
    try {
      const existingDead = await fsPromises.readFile(deadLetterPath, "utf8");
      for (const rawLine of existingDead.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line) continue;
        try {
          const rec = JSON.parse(line) as DeadLetterRecord;
          if (rec && typeof rec.url === "string") {
            const key = deriveDeadLetterKey(rec);
            deadLetterMap.set(key, { ...rec, key });
          }
        } catch {
          // Discard truncated trailing line from mid-write crash
        }
      }
    } catch {
      // Fresh dead-letter.jsonl
    }

    // Remove any stale dead-letter entries for items already completed in checkpoint.jsonl
    for (const completedKey of priorCompletedKeys.keys()) {
      deadLetterMap.delete(completedKey);
    }
    await atomicWriteText(fsPromises, deadLetterPath, formatDeadLettersJsonl(deadLetterMap));
  } else {
    // Fresh run: initialize empty artifact files cleanly
    await fsPromises.writeFile(checkpointPath, "", "utf8");
    await fsPromises.writeFile(deadLetterPath, "", "utf8");
    await fsPromises.writeFile(outputJsonlPath, "", "utf8");
  }

  // Record any input-file parse errors (e.g. corrupt JSONL lines) keyed by line to prevent duplicates on --resume
  if (initialErrors.length > 0) {
    for (const parseErr of initialErrors) {
      const parseKey = `parse:${parseErr.line}`;
      const rec: DeadLetterRecord = {
        key: parseKey,
        url: redactString(parseErr.raw.slice(0, 500) || `line:${parseErr.line}`, secrets),
        error: redactString(parseErr.error, secrets),
        code: "input_parse_error",
        attempts: 0,
        diagnostics: [
          {
            stage: "batch_input",
            code: "input_parse_error",
            message: redactString(`Line ${parseErr.line}: ${parseErr.error}`, secrets),
            recoverable: false,
          },
        ],
        timestamp: Date.now(),
      };
      deadLetterMap.set(parseKey, rec);
      failed += 1;
      processed += 1;
    }
    await atomicWriteText(fsPromises, deadLetterPath, formatDeadLettersJsonl(deadLetterMap));
  }

  // Open optional SQLite persistence handle
  let sqliteHandle: SqlitePersistenceHandle | null = null;
  if (options.sqlitePath) {
    sqliteHandle = await openSqlitePersistence(options.sqlitePath);
    await createImportJob(sqliteHandle.db, {
      id: options.jobId,
      owner: options.owner,
      name: `Batch ${options.jobId}`,
      sourceType: "cli",
      status: "running",
      total,
      createdAt: startedAt,
      updatedAt: startedAt,
    });
  }

  // Partition inputs into restored (skipped on resume) vs pending with disambiguated keys
  const indexedInputs = assignInputKeys(options.inputs, secrets);
  const pendingInputs: IndexedBatchInput[] = [];

  for (const entry of indexedInputs) {
    const prior = priorCompletedKeys.get(entry.key);
    if (resume && prior) {
      processed += 1;
      succeeded += 1;
      if (prior.status === "merged") mergedCount += 1;
      if (prior.status === "duplicate") skippedDuplicates += 1;
      continue;
    }
    pendingInputs.push(entry);
  }

  const rateLimiter = new PerHostRateLimiter(rateLimitPerHostMs);

  // Strict commit serialization queue so concurrent workers NEVER race on dedupe/SQLite/checkpoint
  let commitChain: Promise<void> = Promise.resolve();
  function runSerialized<T>(fn: () => Promise<T>): Promise<T> {
    const next = commitChain.then(fn, fn);
    commitChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  function emitProgress(currentUrl?: string): void {
    if (!options.onProgress) return;
    const withMenuCount = canonicalVenues.filter((v) => v.menu.length > 0).length;
    const progress: BatchProgress = BatchProgressSchema.parse({
      jobId: options.jobId,
      total,
      processed,
      succeeded,
      failed,
      skippedDuplicates,
      mergedCount,
      withMenuCount,
      ...(currentUrl ? { currentUrl: redactString(currentUrl, secrets) } : {}),
      elapsedMs: Math.max(0, Date.now() - startedAt),
    });
    options.onProgress(progress);
  }

  async function extractItemWithRetries(item: BatchInputItem): Promise<{
    result: ExtractionResult;
    attempts: number;
    durationMs: number;
  }> {
    const itemStart = Date.now();
    let attempts = 0;
    let lastResult: ExtractionResult | null = null;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (options.signal?.aborted) {
        return {
          result: {
            ok: false,
            venue: null,
            diagnostics: [
              {
                stage: "batch",
                code: "aborted",
                message: "Batch execution aborted",
                recoverable: true,
              },
            ],
            attemptedStrategies: [],
            durationMs: Date.now() - itemStart,
          },
          attempts,
          durationMs: Date.now() - itemStart,
        };
      }

      attempts = attempt + 1;
      await rateLimiter.waitTurn(item.url);

      try {
        lastResult = await runExtractor(item.url, options.transport);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        lastResult = {
          ok: false,
          venue: null,
          diagnostics: [
            {
              stage: "batch",
              code: "unexpected_error",
              message: redactString(msg, secrets),
              recoverable: true,
            },
          ],
          attemptedStrategies: [],
          durationMs: Date.now() - itemStart,
        };
      }

      if (lastResult.ok && lastResult.venue) {
        return {
          result: lastResult,
          attempts,
          durationMs: Date.now() - itemStart,
        };
      }

      if (attempt < maxRetries && isRetryableFailure(lastResult)) {
        const baseBackoff = Math.min(250, 30 * Math.pow(2, attempt));
        const jitter = Math.floor(Math.random() * 15);
        await sleep(baseBackoff + jitter);
        continue;
      }

      break;
    }

    return {
      result: lastResult ?? {
        ok: false,
        venue: null,
        diagnostics: [
          {
            stage: "batch",
            code: "extraction_failed",
            message: "Extraction failed without diagnostics",
            recoverable: false,
          },
        ],
        attemptedStrategies: [],
        durationMs: Date.now() - itemStart,
      },
      attempts,
      durationMs: Date.now() - itemStart,
    };
  }

  try {
    let nextIdx = 0;

    async function workerLoop(): Promise<void> {
      while (true) {
        if (options.signal?.aborted) return;
        const idx = nextIdx;
        if (idx >= pendingInputs.length) return;
        nextIdx += 1;

        const entry = pendingInputs[idx];
        const item = entry.item;
        const itemKey = entry.key;
        const { result, attempts, durationMs } = await extractItemWithRetries(item);

        if (options.signal?.aborted && !result.ok) {
          return;
        }

        await runSerialized(async () => {
          const safeUrl = redactString(item.url, secrets);
          const now = Date.now();

          if (result.ok && result.venue) {
            const incomingKeys = Array.from(
              new Set([...computeDedupeKeys(result.venue), ...result.venue.dedupeKeys]),
            );
            const incomingVenue: ExtractedVenue = redactExtractedVenue(
              {
                ...result.venue,
                dedupeKeys: incomingKeys,
                diagnostics: redactDiagnostics(result.venue.diagnostics, secrets),
              },
              secrets,
            );

            // Live cross-source deduplication & canonical merge
            let matchIdx = -1;
            for (let i = 0; i < canonicalVenues.length; i++) {
              if (isSameVenue(canonicalVenues[i], incomingVenue)) {
                matchIdx = i;
                break;
              }
            }

            let finalVenue: ExtractedVenue;
            let checkpointStatus: CheckpointRecord["status"] = "succeeded";
            let itemStatus: "succeeded" | "duplicate" = "succeeded";

            if (matchIdx >= 0) {
              const existing = canonicalVenues[matchIdx];
              const merged = mergeVenues(existing, incomingVenue);
              const mergedKeys = Array.from(
                new Set([...computeDedupeKeys(merged), ...merged.dedupeKeys]),
              );
              finalVenue = redactExtractedVenue(
                { ...merged, dedupeKeys: mergedKeys },
                secrets,
              );
              canonicalVenues[matchIdx] = finalVenue;

              if (venuesStructurallyEqual(existing, finalVenue)) {
                skippedDuplicates += 1;
                checkpointStatus = "duplicate";
                itemStatus = "duplicate";
              } else {
                mergedCount += 1;
                checkpointStatus = "merged";
                itemStatus = "duplicate";
              }
            } else {
              finalVenue = incomingVenue;
              canonicalVenues.push(finalVenue);
            }

            succeeded += 1;
            processed += 1;

            // Remove any prior dead-letter failure for this recovered item
            const removedDeadLetter = deadLetterMap.delete(itemKey);

            // Optional SQLite persistence (serialized inside commitChain!)
            let venueId: string | null = null;
            if (sqliteHandle) {
              const upsertRes = await upsertVenue(sqliteHandle.db, finalVenue, {
                owner: options.owner,
                redactSecrets: secrets,
              });
              venueId = upsertRes.venueId;
              await upsertImportJobItem(
                sqliteHandle.db,
                {
                  id: buildJobItemId(options.jobId, itemKey),
                  jobId: options.jobId,
                  inputUrl: safeUrl,
                  canonicalUrl: finalVenue.canonicalUrl,
                  platform: finalVenue.platform,
                  status: itemStatus,
                  attempts,
                  venueId,
                  dedupeKey: upsertRes.dedupeKey,
                  governorate: finalVenue.governorate ?? "",
                  menuItemCount: finalVenue.menu.length,
                  diagnostics: finalVenue.diagnostics,
                  durationMs,
                  updatedAt: now,
                },
                secrets,
              );
            }

            // Append crash-safe checkpoint record
            const cpRecord: CheckpointRecord = {
              key: itemKey,
              ...(item.id ? { id: redactString(item.id, secrets) } : {}),
              url: safeUrl,
              status: checkpointStatus,
              ...(finalVenue.dedupeKeys[0] ? { dedupeKey: finalVenue.dedupeKeys[0] } : {}),
              attempts,
              timestamp: now,
            };
            await fsPromises.appendFile(
              checkpointPath,
              JSON.stringify(cpRecord) + "\n",
              "utf8",
            );

            // Atomically persist canonical venues.jsonl so a crash never leaves half-written records
            await atomicWriteText(
              fsPromises,
              outputJsonlPath,
              exportVenuesToJsonl(canonicalVenues),
            );

            if (removedDeadLetter) {
              await atomicWriteText(
                fsPromises,
                deadLetterPath,
                formatDeadLettersJsonl(deadLetterMap),
              );
            }
          } else {
            const errInfo = buildErrorSummaryMessage(result);
            const cleanDiagnostics = redactDiagnostics(result.diagnostics, secrets);
            const safeErrorMsg = redactString(errInfo.message, secrets);

            failed += 1;
            processed += 1;

            const dlRecord: DeadLetterRecord = {
              key: itemKey,
              ...(item.id ? { id: redactString(item.id, secrets) } : {}),
              url: safeUrl,
              error: safeErrorMsg,
              code: errInfo.code,
              attempts,
              diagnostics: cleanDiagnostics,
              timestamp: now,
            };
            deadLetterMap.set(itemKey, dlRecord);
            await atomicWriteText(
              fsPromises,
              deadLetterPath,
              formatDeadLettersJsonl(deadLetterMap),
            );

            const cpRecord: CheckpointRecord = {
              key: itemKey,
              ...(item.id ? { id: redactString(item.id, secrets) } : {}),
              url: safeUrl,
              status: "failed",
              attempts,
              error: safeErrorMsg,
              timestamp: now,
            };
            await fsPromises.appendFile(
              checkpointPath,
              JSON.stringify(cpRecord) + "\n",
              "utf8",
            );

            if (sqliteHandle) {
              await upsertImportJobItem(
                sqliteHandle.db,
                {
                  id: buildJobItemId(options.jobId, itemKey),
                  jobId: options.jobId,
                  inputUrl: safeUrl,
                  status: "failed",
                  attempts,
                  diagnostics: cleanDiagnostics,
                  error: safeErrorMsg,
                  durationMs,
                  updatedAt: now,
                },
                secrets,
              );
            }
          }

          emitProgress(safeUrl);
        });
      }
    }

    const workerCount = Math.min(concurrency, Math.max(1, pendingInputs.length));
    const workers: Promise<void>[] = [];
    for (let w = 0; w < workerCount; w++) {
      workers.push(workerLoop());
    }
    await Promise.all(workers);
    await commitChain;

    // Final atomic writes of venues.jsonl and dead-letter.jsonl (handles empty batches cleanly too)
    await atomicWriteText(
      fsPromises,
      outputJsonlPath,
      exportVenuesToJsonl(canonicalVenues),
    );
    await atomicWriteText(
      fsPromises,
      deadLetterPath,
      formatDeadLettersJsonl(deadLetterMap),
    );

    if (options.exportCsv) {
      await atomicWriteText(
        fsPromises,
        csvPath,
        exportVenuesToCsv(canonicalVenues),
      );
    }

    // Build platform & governorate histograms from canonical venues (omitting empty/undefined!)
    const byPlatform: Record<string, number> = {};
    const byGovernorate: Record<string, number> = {};
    let withMenuCount = 0;

    for (const venue of canonicalVenues) {
      if (venue.platform) {
        byPlatform[venue.platform] = (byPlatform[venue.platform] ?? 0) + 1;
      }
      if (venue.governorate && venue.governorate.trim()) {
        const gov = venue.governorate.trim();
        byGovernorate[gov] = (byGovernorate[gov] ?? 0) + 1;
      }
      if (venue.menu.length > 0) {
        withMenuCount += 1;
      }
    }

    const summary: BatchSummary = BatchSummarySchema.parse({
      jobId: options.jobId,
      total,
      succeeded,
      failed,
      skippedDuplicates,
      mergedCount,
      withMenuCount,
      byPlatform,
      byGovernorate,
      checkpointPath,
      outputJsonlPath,
      deadLetterPath,
    });

    await atomicWriteText(
      fsPromises,
      summaryPath,
      JSON.stringify(summary, null, 2) + "\n",
    );

    if (sqliteHandle) {
      const completedAt = Date.now();
      const jobStatus = options.signal?.aborted
        ? "cancelled"
        : failed > 0 && succeeded === 0
          ? "failed"
          : failed > 0
            ? "partial"
            : "completed";
      await updateImportJob(sqliteHandle.db, options.jobId, {
        status: jobStatus,
        total,
        processed,
        succeeded,
        failed,
        skippedDuplicates,
        mergedCount,
        withMenuCount,
        summaryJson: JSON.stringify(summary),
        completedAt,
        updatedAt: completedAt,
      });
    }

    return summary;
  } finally {
    if (sqliteHandle) {
      sqliteHandle.close();
    }
  }
}
