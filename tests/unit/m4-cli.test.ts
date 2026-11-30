import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openSqlitePersistence, upsertVenue } from "../../lib/pipeline/persistence";
import { ExtractionResultSchema, type ExtractedVenue } from "../../lib/schema/venue-ingestion";
import { computeDedupeKeys } from "../../lib/tunisia/dedupe";

const CLI_PATH = resolve(process.cwd(), "scripts/tunisia-ingest.mjs");
const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function runCli(args: string[]) {
  return spawnSync(process.execPath, [CLI_PATH, ...args], {
    encoding: "utf8",
    timeout: 20_000,
  });
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe("M4 CLI — scripts/tunisia-ingest.mjs standalone execution", () => {
  it("supports --help and rejects unknown subcommands / missing flags cleanly", () => {
    const help = runCli(["--help"]);
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("extract");
    expect(help.stdout).toContain("batch");
    expect(help.stdout).toContain("discover");
    expect(help.stdout).toContain("export");

    const unknown = runCli(["does-not-exist"]);
    expect(unknown.status).not.toBe(0);
    expect(unknown.stderr.length).toBeGreaterThan(0);

    const missingInput = runCli(["batch"]);
    expect(missingInput.status).not.toBe(0);
    expect(missingInput.stderr).toContain("--input");
  }, 25_000);

  it("rejects unknown CLI flags (--bogus-flag 123, --bogus-flag=123, --concurreny 4, -x, cross-command flags)", () => {
    const bogusVal = runCli(["discover", "--governorate", "Tunis", "--bogus-flag", "123"]);
    expect(bogusVal.status).toBe(1);
    expect(bogusVal.stderr).toMatch(/unknown option --bogus-flag/i);

    const bogusEq = runCli(["discover", "--governorate", "Tunis", "--bogus-flag=123"]);
    expect(bogusEq.status).toBe(1);
    expect(bogusEq.stderr).toMatch(/unknown option --bogus-flag/i);

    const typo = runCli(["batch", "--concurreny", "4"]);
    expect(typo.status).toBe(1);
    expect(typo.stderr).toMatch(/unknown option --concurreny/i);

    const shortUnknown = runCli(["discover", "-x"]);
    expect(shortUnknown.status).toBe(1);
    expect(shortUnknown.stderr).toMatch(/unknown option -x/i);

    const wrongCmdFlag = runCli(["discover", "--governorate", "Tunis", "--strict"]);
    expect(wrongCmdFlag.status).toBe(1);
    expect(wrongCmdFlag.stderr).toMatch(/unknown option --strict/i);
  }, 25_000);

  it("runs discover for all 24 governorates and rejects unknown governorates", () => {
    const dir = makeTempDir("vitrine-cli-disc-");
    const outPath = join(dir, "seeds.jsonl");

    const res = runCli([
      "discover",
      "--governorate",
      "all",
      "--kind",
      "all",
      "--out",
      outPath,
    ]);
    expect(res.status).toBe(0);
    expect(existsSync(outPath)).toBe(true);

    const lines = readFileSync(outPath, "utf8")
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { governorate: string });
    const govs = new Set(lines.map((l) => l.governorate.toLowerCase()));
    expect(govs.size).toBe(24);

    const bad = runCli(["discover", "--governorate", "Atlantis", "--out", join(dir, "bad.jsonl")]);
    expect(bad.status).not.toBe(0);
    expect(bad.stderr + bad.stdout).toMatch(/Atlantis/i);
  }, 25_000);

  it("runs export from SQLite and JSONL to json, jsonl, and RFC 4180 csv with UTF-8 FR/AR", async () => {
    const dir = makeTempDir("vitrine-cli-exp-");
    const dbPath = join(dir, "catalog.sqlite");
    const handle = await openSqlitePersistence(dbPath);

    try {
      const v1: ExtractedVenue = {
        name: 'Café "El Ali", Médina',
        kind: "cafe",
        sourceUrl: "https://maps.google.com/?cid=555",
        canonicalUrl: "https://maps.google.com/?cid=555",
        platform: "google_maps",
        governorate: "Tunis",
        language: "fr",
        currency: "TND",
        photos: [],
        gallery: [],
        reviews: [],
        socialLinks: {},
        menu: [],
        dedupeKeys: [],
        diagnostics: [],
      };
      v1.dedupeKeys = computeDedupeKeys(v1);

      const v2: ExtractedVenue = {
        name: "مطعم المدينة",
        kind: "restaurant",
        sourceUrl: "https://maps.google.com/?cid=666",
        canonicalUrl: "https://maps.google.com/?cid=666",
        platform: "google_maps",
        governorate: "Kairouan",
        language: "ar",
        currency: "TND",
        photos: [],
        gallery: [],
        reviews: [],
        socialLinks: {},
        menu: [],
        dedupeKeys: [],
        diagnostics: [],
      };
      v2.dedupeKeys = computeDedupeKeys(v2);

      await upsertVenue(handle.db, v1);
      await upsertVenue(handle.db, v2);
    } finally {
      handle.close();
    }

    const csvOut = join(dir, "out.csv");
    const jsonOut = join(dir, "out.json");
    const jsonlOut = join(dir, "out.jsonl");

    expect(
      runCli(["export", "--input", dbPath, "--format", "csv", "--out", csvOut]).status,
    ).toBe(0);
    expect(
      runCli(["export", "--input", dbPath, "--format", "json", "--out", jsonOut]).status,
    ).toBe(0);
    expect(
      runCli(["export", "--input", dbPath, "--format", "jsonl", "--out", jsonlOut]).status,
    ).toBe(0);

    const csvText = readFileSync(csvOut, "utf8");
    expect(csvText).toContain('""El Ali""');
    expect(csvText).toContain("مطعم المدينة");

    const jsonArr = JSON.parse(readFileSync(jsonOut, "utf8")) as ExtractedVenue[];
    expect(jsonArr).toHaveLength(2);

    const jsonlLines = readFileSync(jsonlOut, "utf8").split(/\r?\n/).filter(Boolean);
    expect(jsonlLines).toHaveLength(2);
  }, 25_000);

  it("handles extract SSRF rejection with pure JSON stdout and non-zero exit code", () => {
    const ssrfRes = runCli(["extract", "http://169.254.169.254/latest/meta-data/"]);
    expect(ssrfRes.status).not.toBe(0);
    const parsed = ExtractionResultSchema.parse(JSON.parse(ssrfRes.stdout));
    expect(parsed.ok).toBe(false);
  }, 25_000);

  it("rejects malformed CSV input in batch subcommand", () => {
    const dir = makeTempDir("vitrine-cli-badcsv-");
    const badCsv = join(dir, "bad.csv");
    writeFileSync(badCsv, 'name,city\n"Unclosed,Tunis\n', "utf8");
    const badCsvRes = runCli(["batch", "--input", badCsv, "--out", join(dir, "out-bad")]);
    expect(badCsvRes.status).not.toBe(0);
  }, 25_000);

  it("exits 0 by default and non-zero with --strict when batch has dead-letter failures", () => {
    const dir = makeTempDir("vitrine-cli-batch-");
    const ssrfTxt = join(dir, "ssrf.txt");
    writeFileSync(ssrfTxt, "http://127.0.0.1/secret\n", "utf8");
    const nonStrict = runCli([
      "batch",
      "--input",
      ssrfTxt,
      "--out",
      join(dir, "out-nonstrict"),
    ]);
    expect(nonStrict.status).toBe(0);

    const strict = runCli([
      "batch",
      "--input",
      ssrfTxt,
      "--out",
      join(dir, "out-strict"),
      "--strict",
    ]);
    expect(strict.status).not.toBe(0);
  }, 25_000);
});
