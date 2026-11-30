#!/usr/bin/env node
import fs from "node:fs";
import fsp from "node:fs/promises";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

const EXTENSION_CANDIDATES = [
  ".ts",
  ".mts",
  ".mjs",
  ".js",
  ".json",
  "/index.ts",
  "/index.mts",
  "/index.mjs",
  "/index.js",
];

function resolveLocalCandidate(basePath) {
  if (fs.existsSync(basePath) && fs.statSync(basePath).isFile()) {
    return basePath;
  }
  for (const suffix of EXTENSION_CANDIDATES) {
    const candidate = basePath + suffix;
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const target = resolveLocalCandidate(path.resolve(REPO_ROOT, specifier.slice(2)));
      if (target) {
        return { url: pathToFileURL(target).href, shortCircuit: true };
      }
    }

    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      context.parentURL &&
      context.parentURL.startsWith("file:")
    ) {
      const parentDir = path.dirname(fileURLToPath(context.parentURL));
      const basePath = path.resolve(parentDir, specifier);
      const target = resolveLocalCandidate(basePath);
      if (target) {
        return { url: pathToFileURL(target).href, shortCircuit: true };
      }
    }

    return nextResolve(specifier, context);
  },

  load(url, context, nextLoad) {
    if (url.startsWith("file:")) {
      const filePath = fileURLToPath(url);
      if (filePath.endsWith(".json")) {
        const rawJson = fs.readFileSync(filePath, "utf8");
        return {
          format: "module",
          source: `export default ${rawJson};\n`,
          shortCircuit: true,
        };
      }
      if (filePath.endsWith(".ts") || filePath.endsWith(".mts")) {
        const rawTs = fs.readFileSync(filePath, "utf8");
        let stripped;
        try {
          stripped = stripTypeScriptTypes(rawTs, { mode: "strip", sourceUrl: url });
        } catch {
          stripped = stripTypeScriptTypes(rawTs, { mode: "transform", sourceUrl: url });
        }
        return {
          format: "module",
          source: stripped,
          shortCircuit: true,
        };
      }
    }

    return nextLoad(url, context);
  },
});

const USAGE_TEXT = `Vitrine Tunisia Cafe & Restaurant Ingestion CLI

Usage:
  node scripts/tunisia-ingest.mjs --help
  node scripts/tunisia-ingest.mjs extract <url> [--out <file>] [--sidecar <url>] [--ocr] [--timeout-ms <N>]
  node scripts/tunisia-ingest.mjs batch --input <file.csv|json|jsonl|txt> --out <dir> [options]
  node scripts/tunisia-ingest.mjs discover --governorate <name|all> [--kind <cafe|restaurant|all>] [--source <path>] [--out <file.jsonl>]
  node scripts/tunisia-ingest.mjs export --input <venues.jsonl|db.sqlite> --format <json|jsonl|csv> [--out <file>]

Commands:
  extract    Extract a single Google Maps, Instagram, TikTok, Link-in-Bio, or website URL to JSON
  batch      Run concurrent resumable batch ingestion with checkpoints, dedupe, dead-letter & optional SQLite/CSV
  discover   Generate Tunisia 24-governorate cafe/restaurant discovery seed queue
  export     Export venues from JSONL, JSON, or SQLite to JSON, JSONL, or RFC 4180 CSV

Batch options:
  --input <path>            Input CSV, JSON, JSONL, or newline URL list (required)
  --out <dir>               Output directory for venues.jsonl, checkpoint.jsonl, dead-letter.jsonl, summary.json (required)
  --concurrency <N>         Bounded concurrency worker count (default: 4)
  --max-retries <N>         Retry attempts for transient 429/5xx/network errors (default: 2)
  --rate-limit-ms <N>       Minimum per-host spacing in ms (default: 0)
  --resume                  Resume from existing checkpoint.jsonl & venues.jsonl
  --sqlite <db.sqlite>      Persist idempotently to local SQLite database
  --export-csv              Also write <out>/venues.csv
  --sidecar <url>           Optional Playwright sidecar URL
  --ocr                     Enable OCR extraction for menu images
  --vision-model <model>    OpenAI / custom Vision LLM model (default: gpt-4o-mini)
  --vision-base-url <url>   Optional OpenAI-compatible API base URL
  --max-menu-images <N>     Max menu photos analyzed per place (1..8)
  --menu-language <code>    Optional ISO 639-1 menu language hint (e.g. fr, ar, en)
  --prefer-vision           Run Vision LLM on menu photos even when text menu items exist
  --strict                  Exit non-zero if any input fails
  --job-id <id>             Custom batch job ID
  --timeout-ms <N>          Per-request timeout in ms
`;

const BOOLEAN_FLAGS = new Set([
  "help",
  "h",
  "resume",
  "export-csv",
  "ocr",
  "prefer-vision",
  "strict",
  "arabic",
]);

const GLOBAL_FLAGS = new Set(["help", "h"]);

const COMMAND_ALLOWED_FLAGS = {
  extract: new Set([
    "help",
    "h",
    "url",
    "out",
    "sidecar",
    "ocr",
    "vision-model",
    "vision-base-url",
    "max-menu-images",
    "menu-language",
    "prefer-vision",
    "timeout-ms",
  ]),
  batch: new Set([
    "help",
    "h",
    "input",
    "out",
    "concurrency",
    "max-retries",
    "rate-limit-ms",
    "resume",
    "sqlite",
    "export-csv",
    "sidecar",
    "ocr",
    "vision-model",
    "vision-base-url",
    "max-menu-images",
    "menu-language",
    "prefer-vision",
    "strict",
    "job-id",
    "timeout-ms",
  ]),
  discover: new Set([
    "help",
    "h",
    "governorate",
    "kind",
    "source",
    "out",
    "limit",
    "max-per-governorate",
    "arabic",
  ]),
  export: new Set(["help", "h", "input", "format", "out"]),
};

const ALL_KNOWN_FLAGS = new Set([
  ...GLOBAL_FLAGS,
  ...COMMAND_ALLOWED_FLAGS.extract,
  ...COMMAND_ALLOWED_FLAGS.batch,
  ...COMMAND_ALLOWED_FLAGS.discover,
  ...COMMAND_ALLOWED_FLAGS.export,
]);

function parseArgs(argv) {
  const positionals = [];
  const flags = {};

  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "-h" || token === "--help") {
      flags.help = true;
      continue;
    }
    if (token.startsWith("--")) {
      const eqIdx = token.indexOf("=");
      if (eqIdx !== -1) {
        const key = token.slice(2, eqIdx);
        const val = token.slice(eqIdx + 1);
        if (!key || !ALL_KNOWN_FLAGS.has(key)) {
          throw new Error(`unknown option --${key}`);
        }
        if (BOOLEAN_FLAGS.has(key)) {
          if (val === "true") {
            flags[key] = true;
          } else if (val === "false") {
            flags[key] = false;
          } else {
            throw new Error(`Invalid boolean value for --${key}: ${val}`);
          }
        } else {
          flags[key] = val;
        }
        continue;
      }
      const key = token.slice(2);
      if (!key || !ALL_KNOWN_FLAGS.has(key)) {
        throw new Error(`unknown option --${key}`);
      }
      if (BOOLEAN_FLAGS.has(key)) {
        flags[key] = true;
        continue;
      }
      const next = argv[i + 1];
      if (next === undefined || (next.startsWith("--") && next.length > 2)) {
        throw new Error(`Missing value for option --${key}`);
      }
      flags[key] = next;
      i += 1;
      continue;
    }
    if (token.startsWith("-") && token.length > 1) {
      throw new Error(`unknown option ${token}`);
    }
    positionals.push(token);
  }

  return { positionals, flags };
}

function validateCommandFlags(command, flags) {
  const allowed = COMMAND_ALLOWED_FLAGS[command];
  if (!allowed) return;
  for (const key of Object.keys(flags)) {
    if (!allowed.has(key)) {
      throw new Error(`unknown option --${key}`);
    }
  }
}

function parseOptionalInt(value, flagName, minValue) {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < minValue) {
    throw new Error(`Invalid integer for --${flagName}: ${value} (expected >= ${minValue})`);
  }
  return n;
}

function buildTransportFromFlags(flags) {
  const transport = {};
  const sidecarUrl =
    typeof flags.sidecar === "string" && flags.sidecar.trim()
      ? flags.sidecar.trim()
      : process.env.VITRINE_SIDECAR_URL?.trim();
  if (sidecarUrl) transport.sidecarUrl = sidecarUrl;

  if (flags.ocr === true) {
    transport.enableOcr = true;
  }

  const timeoutMs = parseOptionalInt(flags["timeout-ms"], "timeout-ms", 100);
  if (timeoutMs !== undefined) {
    transport.timeoutMs = timeoutMs;
  }

  if (process.env.VITRINE_IG_SESSIONID?.trim()) {
    transport.igSessionId = process.env.VITRINE_IG_SESSIONID.trim();
  }
  if (process.env.VITRINE_SOCIAL_PROXY_URL?.trim()) {
    transport.socialProxyUrl = process.env.VITRINE_SOCIAL_PROXY_URL.trim();
  }

  const visionKey =
    process.env.VITRINE_VISION_API_KEY?.trim() ||
    process.env.OPENAI_API_KEY?.trim() ||
    process.env.GEMINI_API_KEY?.trim() ||
    process.env.ANTHROPIC_API_KEY?.trim();
  if (visionKey) {
    transport.visionApiKey = visionKey;
  }
  const visionProvider = process.env.VITRINE_VISION_PROVIDER?.trim().toLowerCase();
  if (
    visionProvider === "openai" ||
    visionProvider === "gemini" ||
    visionProvider === "anthropic"
  ) {
    transport.visionProvider = visionProvider;
  }
  const visionModel =
    typeof flags["vision-model"] === "string" && flags["vision-model"].trim()
      ? flags["vision-model"].trim()
      : process.env.VITRINE_VISION_MODEL?.trim() ||
        process.env.OPENAI_VISION_MODEL?.trim();
  if (visionModel) {
    transport.visionModel = visionModel;
  }
  const visionBaseUrl =
    typeof flags["vision-base-url"] === "string" &&
    flags["vision-base-url"].trim()
      ? flags["vision-base-url"].trim()
      : process.env.VITRINE_VISION_BASE_URL?.trim() ||
        process.env.OPENAI_BASE_URL?.trim();
  if (visionBaseUrl) {
    transport.visionBaseUrl = visionBaseUrl;
  }
  const maxMenuImages = parseOptionalInt(
    flags["max-menu-images"],
    "max-menu-images",
    1,
  );
  if (maxMenuImages !== undefined) {
    transport.visionMaxImages = Math.min(8, maxMenuImages);
  }
  if (
    typeof flags["menu-language"] === "string" &&
    flags["menu-language"].trim()
  ) {
    transport.visionMenuLanguage = flags["menu-language"].trim();
  }
  if (flags["prefer-vision"] === true) {
    transport.visionPreferExtraction = true;
  }

  if (process.env.GOOGLE_PLACES_API_KEY?.trim()) {
    transport.googlePlacesApiKey = process.env.GOOGLE_PLACES_API_KEY.trim();
  }

  // IMPORTANT: Never overwrite transport.fetch or transport.resolveDns so
  // --import tests/e2e/offline-preload.mjs works transparently!
  return Object.keys(transport).length > 0 ? transport : undefined;
}

async function handleExtract(positionals, flags) {
  const url = positionals[0] || (typeof flags.url === "string" ? flags.url : "");
  if (!url || !url.trim()) {
    process.stderr.write("Error: extract requires a <url> argument.\n\n" + USAGE_TEXT);
    return 1;
  }

  const { extractSource } = await import("../lib/pipeline/orchestrator.ts");
  const transport = buildTransportFromFlags(flags);
  const result = await extractSource(url.trim(), transport);
  const payload = JSON.stringify(result, null, 2) + "\n";

  if (typeof flags.out === "string" && flags.out.trim()) {
    const outPath = path.resolve(flags.out.trim());
    await fsp.mkdir(path.dirname(outPath), { recursive: true });
    await fsp.writeFile(outPath, payload, "utf8");
  } else {
    process.stdout.write(payload);
  }

  return result.ok ? 0 : 1;
}

async function handleBatch(flags) {
  const inputPath = typeof flags.input === "string" ? flags.input.trim() : "";
  const outDir = typeof flags.out === "string" ? flags.out.trim() : "";

  if (!inputPath) {
    process.stderr.write("Error: batch requires --input <file>.\n");
    return 1;
  }
  if (!outDir) {
    process.stderr.write("Error: batch requires --out <dir>.\n");
    return 1;
  }

  const { BatchRunner, loadBatchInputsFromFile } = await import(
    "../lib/pipeline/batch-runner.ts"
  );

  const parsed = await loadBatchInputsFromFile(inputPath);
  const concurrency = parseOptionalInt(flags.concurrency, "concurrency", 1);
  const maxRetries = parseOptionalInt(flags["max-retries"], "max-retries", 0);
  const rateLimitPerHostMs = parseOptionalInt(
    flags["rate-limit-ms"],
    "rate-limit-ms",
    0,
  );
  const jobId =
    typeof flags["job-id"] === "string" && flags["job-id"].trim()
      ? flags["job-id"].trim()
      : `batch-${Date.now()}`;
  const sqlitePath =
    typeof flags.sqlite === "string" && flags.sqlite.trim()
      ? flags.sqlite.trim()
      : undefined;
  const transport = buildTransportFromFlags(flags);

  const summary = await BatchRunner.run({
    jobId,
    inputs: parsed.items,
    initialErrors: parsed.parseErrors,
    outDir,
    concurrency,
    maxRetries,
    rateLimitPerHostMs,
    resume: flags.resume === true,
    sqlitePath,
    exportCsv: flags["export-csv"] === true,
    transport,
  });

  process.stdout.write(JSON.stringify(summary, null, 2) + "\n");

  if (flags.strict === true && summary.failed > 0) {
    return 1;
  }
  return 0;
}

async function handleDiscover(flags) {
  const {
    discoverTunisiaSeedsFromSource,
    formatDiscoverySeedsJsonl,
    writeDiscoverySeedsFile,
  } = await import("../lib/pipeline/discovery.ts");

  const governorate =
    typeof flags.governorate === "string" ? flags.governorate.trim() : "all";
  const kind = typeof flags.kind === "string" ? flags.kind.trim() : "all";
  const sourcePath =
    typeof flags.source === "string" && flags.source.trim()
      ? flags.source.trim()
      : undefined;
  const limit = parseOptionalInt(flags.limit, "limit", 1);
  const maxPerGovernorate = parseOptionalInt(
    flags["max-per-governorate"],
    "max-per-governorate",
    1,
  );

  const seeds = await discoverTunisiaSeedsFromSource({
    governorate,
    kind,
    sourcePath,
    limit,
    maxPerGovernorate,
    includeArabicQueries: flags.arabic === true,
  });

  if (typeof flags.out === "string" && flags.out.trim()) {
    const outPath = path.resolve(flags.out.trim());
    await writeDiscoverySeedsFile(seeds, outPath);
    const govSet = new Set(seeds.map((s) => s.governorate));
    process.stdout.write(
      JSON.stringify(
        {
          count: seeds.length,
          governorates: govSet.size,
          out: outPath,
        },
        null,
        2,
      ) + "\n",
    );
  } else {
    process.stdout.write(formatDiscoverySeedsJsonl(seeds));
  }

  return 0;
}

async function handleExport(flags) {
  const inputPath = typeof flags.input === "string" ? flags.input.trim() : "";
  const format =
    typeof flags.format === "string" ? flags.format.trim().toLowerCase() : "";

  if (!inputPath) {
    process.stderr.write("Error: export requires --input <venues.jsonl|db.sqlite>.\n");
    return 1;
  }
  if (format !== "json" && format !== "jsonl" && format !== "csv") {
    process.stderr.write(
      `Error: export requires --format <json|jsonl|csv> (received: ${format || "none"}).\n`,
    );
    return 1;
  }

  const {
    formatVenuesExport,
    readVenuesFromSource,
    writeVenuesExportFile,
  } = await import("../lib/pipeline/persistence.ts");

  const venues = await readVenuesFromSource(inputPath);

  if (typeof flags.out === "string" && flags.out.trim()) {
    const outPath = path.resolve(flags.out.trim());
    await writeVenuesExportFile(venues, format, outPath);
    process.stdout.write(
      JSON.stringify(
        {
          count: venues.length,
          format,
          out: outPath,
        },
        null,
        2,
      ) + "\n",
    );
  } else {
    process.stdout.write(formatVenuesExport(venues, format));
  }

  return 0;
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.length === 0) {
    process.stderr.write("Error: missing command.\n\n" + USAGE_TEXT);
    return 1;
  }

  const { positionals, flags } = parseArgs(argv);
  const command = positionals[0];

  if (flags.help && (!command || command === "help")) {
    process.stdout.write(USAGE_TEXT);
    return 0;
  }

  if (!command) {
    process.stderr.write("Error: missing command.\n\n" + USAGE_TEXT);
    return 1;
  }

  if (flags.help) {
    process.stdout.write(USAGE_TEXT);
    return 0;
  }

  switch (command) {
    case "extract":
      validateCommandFlags("extract", flags);
      return handleExtract(positionals.slice(1), flags);
    case "batch":
      validateCommandFlags("batch", flags);
      return handleBatch(flags);
    case "discover":
      validateCommandFlags("discover", flags);
      return handleDiscover(flags);
    case "export":
      validateCommandFlags("export", flags);
      return handleExport(flags);
    default:
      process.stderr.write(`Error: unknown command "${command}".\n\n` + USAGE_TEXT);
      return 1;
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`Error: ${message}\n`);
    process.exitCode = 1;
  });
