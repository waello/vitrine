import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import {
  BatchRunner,
  BatchSummarySchema,
  parseBatchInputs,
  runBatch,
  type BatchInputItem,
  type BatchProgress,
} from "../../lib/pipeline/batch-runner";
import type { ExtractedVenue, ExtractionResult } from "../../lib/schema/venue-ingestion";
import { computeDedupeKeys } from "../../lib/tunisia/dedupe";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

function makeVenue(overrides: Partial<ExtractedVenue> = {}): ExtractedVenue {
  const base: ExtractedVenue = {
    name: "Café El Medina",
    kind: "cafe",
    sourceUrl: "https://maps.google.com/?cid=1001",
    canonicalUrl: "https://maps.google.com/?cid=1001",
    platform: "google_maps",
    governorate: "Tunis",
    city: "Tunis",
    latitude: 36.7985,
    longitude: 10.1712,
    phone: "+21671234567",
    language: "fr",
    currency: "TND",
    photos: ["https://cdn.example.tn/photo1.jpg"],
    gallery: [],
    reviews: [],
    socialLinks: {},
    menu: [
      {
        name: "Café Turc",
        category: "Boissons",
        priceMillimes: 3500,
        currency: "TND",
      },
    ],
    dedupeKeys: [],
    diagnostics: [],
    ...overrides,
  };
  base.dedupeKeys = computeDedupeKeys(base);
  return base;
}

describe("M4 BatchRunner — parseBatchInputs", () => {
  it("parses RFC 4180 CSV, JSON, JSONL (isolating corrupt lines), and TXT", () => {
    const csv = [
      "url,name,governorate,kind",
      '"https://maps.app.goo.gl/abc","Café ""El Ali"", Tunis",Tunis,cafe',
      "https://www.instagram.com/bistro_sousse/,Bistro Sousse,Sousse,restaurant",
    ].join("\n");
    const parsedCsv = parseBatchInputs(csv, "csv");
    expect(parsedCsv.parseErrors).toHaveLength(0);
    expect(parsedCsv.items).toHaveLength(2);
    expect(parsedCsv.items[0].name).toBe('Café "El Ali", Tunis');
    expect(parsedCsv.items[0].governorate).toBe("Tunis");
    expect(parsedCsv.items[1].kind).toBe("restaurant");

    const json = JSON.stringify([
      "https://maps.app.goo.gl/one",
      { url: "https://www.tiktok.com/@sfax_cafe", governorate: "Sfax" },
    ]);
    const parsedJson = parseBatchInputs(json, "json");
    expect(parsedJson.items).toHaveLength(2);

    const jsonl = [
      JSON.stringify({ url: "https://maps.app.goo.gl/valid1" }),
      "{not-valid-json!!!",
      JSON.stringify({ url: "https://maps.app.goo.gl/valid2" }),
    ].join("\n");
    const parsedJsonl = parseBatchInputs(jsonl, "jsonl");
    expect(parsedJsonl.items).toHaveLength(2);
    expect(parsedJsonl.parseErrors).toHaveLength(1);
    expect(parsedJsonl.parseErrors[0].line).toBe(2);

    const txt = "# comment\nhttps://maps.app.goo.gl/t1\n\nhttps://maps.app.goo.gl/t2\n";
    const parsedTxt = parseBatchInputs(txt, "txt");
    expect(parsedTxt.items).toHaveLength(2);
  });

  it("rejects malformed CSV with unclosed quotes or missing URL column", () => {
    expect(() =>
      parseBatchInputs('name,city\n"Unclosed Quote,Tunis\n', "csv"),
    ).toThrow(/unclosed/i);

    expect(() =>
      parseBatchInputs("name,city\nCafe El Ali,Tunis\n", "csv"),
    ).toThrow(/url/i);
  });

  it("auto-detects pretty-printed JSON objects without formatHint", () => {
    const prettyJson = JSON.stringify(
      {
        urls: [
          "https://maps.app.goo.gl/pretty1",
          { url: "https://www.instagram.com/pretty_cafe/", governorate: "Tunis" },
        ],
      },
      null,
      2,
    );
    const parsed = parseBatchInputs(prettyJson);
    expect(parsed.parseErrors).toHaveLength(0);
    expect(parsed.items).toHaveLength(2);
    expect(parsed.items[0].url).toBe("https://maps.app.goo.gl/pretty1");
    expect(parsed.items[1].governorate).toBe("Tunis");
  });
});

describe("M4 BatchRunner — concurrency, rate limiting, retries, dedupe & resume", () => {
  it("handles 100-item concurrent batch with bounded concurrency, retries, dead-letter isolation & cross-platform dedupe", async () => {
    const outDir = makeTempDir("vitrine-m4-100-");
    const sqlitePath = join(outDir, "batch100.sqlite");
    const inputs: BatchInputItem[] = [];

    // 80 unique venues across 4 governorates
    const govs = ["Tunis", "Sousse", "Sfax", "Nabeul"];
    for (let i = 0; i < 80; i++) {
      inputs.push({
        id: `v-${i}`,
        url: `https://host-${i % 5}.example.tn/maps/place/${i}`,
      });
    }
    // 10 cross-platform duplicates (IG & TikTok matching venues 0..9 via phone/handle)
    for (let i = 0; i < 10; i++) {
      inputs.push({
        id: `dup-${i}`,
        url:
          i % 2 === 0
            ? `https://www.instagram.com/venue_${i}/`
            : `https://www.tiktok.com/@venue_${i}`,
      });
    }
    // 5 transient retryable items (429 twice then 200; 503 once then 200)
    for (let i = 0; i < 5; i++) {
      inputs.push({
        id: `retry-${i}`,
        url: `https://retry.example.tn/place/${i}`,
      });
    }
    // 5 non-retryable failures (SSRF / 404)
    for (let i = 0; i < 5; i++) {
      inputs.push({
        id: `fail-${i}`,
        url:
          i % 2 === 0
            ? `https://dead.example.tn/not-found/${i}`
            : `http://169.254.169.254/latest/${i}`,
      });
    }

    expect(inputs).toHaveLength(100);

    let inFlight = 0;
    let maxInFlight = 0;
    const attemptsByUrl = new Map<string, number>();

    const mockExtractor = async (url: string): Promise<ExtractionResult> => {
      inFlight += 1;
      if (inFlight > maxInFlight) maxInFlight = inFlight;
      const attempt = (attemptsByUrl.get(url) ?? 0) + 1;
      attemptsByUrl.set(url, attempt);

      await new Promise((r) => setTimeout(r, 2));
      inFlight -= 1;

      if (url.includes("169.254.169.254")) {
        return {
          ok: false,
          venue: null,
          diagnostics: [
            {
              stage: "resolve",
              code: "ssrf_blocked",
              message: "Blocked metadata IP",
              recoverable: false,
            },
          ],
          attemptedStrategies: ["ssrf_guard"],
          durationMs: 2,
        };
      }

      if (url.includes("dead.example.tn")) {
        return {
          ok: false,
          venue: null,
          diagnostics: [
            {
              stage: "maps",
              code: "http_404_not_found",
              message: "Place not found",
              recoverable: false,
            },
          ],
          attemptedStrategies: ["maps_public"],
          durationMs: 2,
        };
      }

      if (url.includes("retry.example.tn")) {
        const idx = Number(url.split("/").pop());
        const requiredAttempts = idx % 2 === 0 ? 3 : 2;
        if (attempt < requiredAttempts) {
          return {
            ok: false,
            venue: null,
            diagnostics: [
              {
                stage: "maps",
                code: idx % 2 === 0 ? "http_429_rate_limited" : "http_503",
                message: "Transient upstream throttling",
                recoverable: true,
              },
            ],
            attemptedStrategies: ["maps_public"],
            durationMs: 2,
          };
        }
        return {
          ok: true,
          venue: makeVenue({
            name: `Retry Cafe ${idx}`,
            sourceUrl: url,
            canonicalUrl: url,
            placeId: `ChIJRetry_${idx}`,
            governorate: govs[idx % govs.length],
            latitude: 35.1 + idx * 0.05,
            longitude: 9.5 + idx * 0.05,
            phone: `+2169910000${idx}`,
          }),
          diagnostics: [],
          attemptedStrategies: ["maps_public"],
          durationMs: 4,
        };
      }

      if (url.includes("instagram.com/venue_")) {
        const idx = Number(url.match(/venue_(\d+)/)?.[1] ?? "0");
        return {
          ok: true,
          venue: makeVenue({
            name: `Venue ${idx}`,
            platform: "instagram",
            sourceUrl: url,
            canonicalUrl: url,
            placeId: undefined,
            cid: undefined,
            latitude: undefined,
            longitude: undefined,
            governorate: govs[idx % govs.length],
            phone: `+216710000${String(idx).padStart(2, "0")}`,
            socialLinks: { instagram: url },
            menu: [
              {
                name: `IG Special ${idx}`,
                category: "Specials",
                priceMillimes: 14500,
                currency: "TND",
              },
            ],
          }),
          diagnostics: [],
          attemptedStrategies: ["instagram_embed"],
          durationMs: 3,
        };
      }

      if (url.includes("tiktok.com/@venue_")) {
        const idx = Number(url.match(/venue_(\d+)/)?.[1] ?? "0");
        return {
          ok: true,
          venue: makeVenue({
            name: `Venue ${idx}`,
            platform: "tiktok",
            sourceUrl: url,
            canonicalUrl: url,
            placeId: undefined,
            cid: undefined,
            latitude: undefined,
            longitude: undefined,
            governorate: govs[idx % govs.length],
            phone: `+216710000${String(idx).padStart(2, "0")}`,
            socialLinks: { tiktok: url },
            menu: [
              {
                name: `TikTok Platter ${idx}`,
                category: "Plats",
                priceMillimes: 22000,
                currency: "TND",
              },
            ],
          }),
          diagnostics: [],
          attemptedStrategies: ["tiktok_rehydration"],
          durationMs: 3,
        };
      }

      const idx = Number(url.split("/").pop());
      return {
        ok: true,
        venue: makeVenue({
          name: `Venue ${idx}`,
          sourceUrl: url,
          canonicalUrl: url,
          placeId: `ChIJVenue_${idx}`,
          governorate: govs[idx % govs.length],
          latitude: 36.7 + (idx % 20) * 0.01,
          longitude: 10.1 + Math.floor(idx / 20) * 0.01,
          phone: `+216710000${String(idx).padStart(2, "0")}`,
        }),
        diagnostics: [],
        attemptedStrategies: ["maps_public"],
        durationMs: 3,
      };
    };

    const progressEvents: BatchProgress[] = [];
    const summary = await BatchRunner.run({
      jobId: "m4-100-test",
      inputs,
      outDir,
      concurrency: 6,
      maxRetries: 3,
      rateLimitPerHostMs: 0,
      sqlitePath,
      exportCsv: true,
      onProgress: (p) => progressEvents.push(p),
      extractor: mockExtractor,
    });

    expect(() => BatchSummarySchema.parse(summary)).not.toThrow();
    expect(maxInFlight).toBeLessThanOrEqual(6);
    expect(summary.total).toBe(100);
    expect(summary.succeeded).toBe(95);
    expect(summary.failed).toBe(5);
    expect(summary.mergedCount).toBe(10);
    expect(progressEvents.length).toBe(100);

    // Non-retryable failures must be attempted ONLY ONCE (no wasted retries)
    for (let i = 0; i < 5; i++) {
      const url =
        i % 2 === 0
          ? `https://dead.example.tn/not-found/${i}`
          : `http://169.254.169.254/latest/${i}`;
      expect(attemptsByUrl.get(url)).toBe(1);
    }

    // Dead letter has exact 5 lines
    const deadLines = readFileSync(summary.deadLetterPath, "utf8")
      .split(/\r?\n/)
      .filter(Boolean);
    expect(deadLines).toHaveLength(5);

    // Canonical venues.jsonl has exact 85 unique venues (80 + 5 retry, 10 merged)
    const venueLines = readFileSync(summary.outputJsonlPath, "utf8")
      .split(/\r?\n/)
      .filter(Boolean);
    expect(venueLines).toHaveLength(85);

    // SQLite has exact 85 venues and clean foreign keys
    const db = new DatabaseSync(sqlitePath);
    try {
      const countRow = db.prepare("SELECT COUNT(*) AS cnt FROM venues").get() as {
        cnt: number;
      };
      expect(countRow.cnt).toBe(85);
      const fkCheck = db.prepare("PRAGMA foreign_key_check").all();
      expect(fkCheck).toEqual([]);
    } finally {
      db.close();
    }
  });

  it("enforces per-host rate limiting spacing", async () => {
    const outDir = makeTempDir("vitrine-m4-rate-");
    const timestamps: number[] = [];

    const summary = await runBatch({
      jobId: "m4-rate",
      inputs: [
        { url: "https://same-host.example.tn/1" },
        { url: "https://same-host.example.tn/2" },
        { url: "https://same-host.example.tn/3" },
      ],
      outDir,
      concurrency: 3,
      rateLimitPerHostMs: 30,
      extractor: async (url) => {
        timestamps.push(Date.now());
        return {
          ok: true,
          venue: makeVenue({
            name: `Host ${url.slice(-1)}`,
            placeId: `ChIJRate_${url.slice(-1)}`,
            sourceUrl: url,
            canonicalUrl: url,
            phone: `+2165500000${url.slice(-1)}`,
          }),
          diagnostics: [],
          attemptedStrategies: ["mock"],
          durationMs: 1,
        };
      },
    });

    expect(summary.succeeded).toBe(3);
    expect(timestamps).toHaveLength(3);
    expect(timestamps[1] - timestamps[0]).toBeGreaterThanOrEqual(25);
    expect(timestamps[2] - timestamps[1]).toBeGreaterThanOrEqual(25);
  });

  it("supports crash-safe abort + --resume without re-fetching completed items and merges cross-checkpoint duplicates", async () => {
    const outDir = makeTempDir("vitrine-m4-resume-");
    const controller = new AbortController();
    const fetchedUrls: string[] = [];

    const allInputs: BatchInputItem[] = [
      { id: "item-1", url: "https://maps.example.tn/v1" },
      { id: "item-2", url: "https://maps.example.tn/v2" },
      { id: "item-3", url: "https://maps.example.tn/v3" },
      { id: "item-4", url: "https://instagram.com/v1_ig/" }, // duplicates item-1 via phone!
    ];

    const extractor = async (url: string): Promise<ExtractionResult> => {
      fetchedUrls.push(url);
      if (url.endsWith("/v1")) {
        return {
          ok: true,
          venue: makeVenue({
            name: "Café Carthage",
            placeId: "ChIJCarthage1",
            phone: "+21671111111",
            sourceUrl: url,
            canonicalUrl: url,
          }),
          diagnostics: [],
          attemptedStrategies: ["maps"],
          durationMs: 1,
        };
      }
      if (url.endsWith("/v2")) {
        controller.abort(); // simulate mid-run crash after item 2
        return {
          ok: true,
          venue: makeVenue({
            name: "Café Sidi Bou",
            placeId: "ChIJSidiBou2",
            phone: "+21671222222",
            sourceUrl: url,
            canonicalUrl: url,
          }),
          diagnostics: [],
          attemptedStrategies: ["maps"],
          durationMs: 1,
        };
      }
      if (url.endsWith("/v3")) {
        return {
          ok: true,
          venue: makeVenue({
            name: "Café La Marsa",
            placeId: "ChIJMarsa3",
            phone: "+21671333333",
            sourceUrl: url,
            canonicalUrl: url,
          }),
          diagnostics: [],
          attemptedStrategies: ["maps"],
          durationMs: 1,
        };
      }
      return {
        ok: true,
        venue: makeVenue({
          name: "Café Carthage",
          platform: "instagram",
          placeId: undefined,
          phone: "+21671111111",
          socialLinks: { instagram: url },
          sourceUrl: url,
          canonicalUrl: url,
          menu: [
            {
              name: "Bambalouni",
              category: "Desserts",
              priceMillimes: 4500,
              currency: "TND",
            },
          ],
        }),
        diagnostics: [],
        attemptedStrategies: ["ig"],
        durationMs: 1,
      };
    };

    // Phase 1 aborts after 2 items
    await new BatchRunner().run({
      jobId: "m4-resume-job",
      inputs: allInputs,
      outDir,
      concurrency: 1,
      signal: controller.signal,
      extractor,
    });

    expect(fetchedUrls).toEqual([
      "https://maps.example.tn/v1",
      "https://maps.example.tn/v2",
    ]);

    // Phase 2 resumes and processes only item-3 & item-4
    fetchedUrls.length = 0;
    const resumed = await BatchRunner.run({
      jobId: "m4-resume-job",
      inputs: allInputs,
      outDir,
      concurrency: 1,
      resume: true,
      extractor,
    });

    expect(fetchedUrls).toEqual([
      "https://maps.example.tn/v3",
      "https://instagram.com/v1_ig/",
    ]);
    expect(resumed.total).toBe(4);
    expect(resumed.succeeded).toBe(4);
    expect(resumed.mergedCount).toBe(1);

    const venues = readFileSync(resumed.outputJsonlPath, "utf8")
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => JSON.parse(l) as ExtractedVenue);
    expect(venues).toHaveLength(3);
    const carthage = venues.find((v) => v.placeId === "ChIJCarthage1");
    expect(carthage?.socialLinks.instagram).toBe("https://instagram.com/v1_ig/");
    expect(carthage?.menu.some((m) => m.name === "Bambalouni")).toBe(true);
  });

  it("handles empty batch cleanly and redacts transport secrets from diagnostics & dead-letter", async () => {
    const outDir = makeTempDir("vitrine-m4-empty-");
    const emptySummary = await BatchRunner.run({
      jobId: "m4-empty",
      inputs: [],
      outDir,
    });
    expect(emptySummary.total).toBe(0);
    expect(emptySummary.succeeded).toBe(0);
    expect(emptySummary.failed).toBe(0);

    const secretDir = makeTempDir("vitrine-m4-secret-");
    const secretVal = "super_secret_ig_cookie_987654321";
    const res = await BatchRunner.run({
      jobId: "m4-secret",
      inputs: [{ url: "https://example.tn/fail" }],
      outDir: secretDir,
      maxRetries: 0,
      transport: { igSessionId: secretVal },
      extractor: async () => ({
        ok: false,
        venue: null,
        diagnostics: [
          {
            stage: "instagram",
            code: "http_403",
            message: `Auth rejected with token ${secretVal}`,
            recoverable: false,
          },
        ],
        attemptedStrategies: ["ig"],
        durationMs: 1,
      }),
    });

    const dlText = readFileSync(res.deadLetterPath, "utf8");
    const cpText = readFileSync(res.checkpointPath, "utf8");
    expect(dlText).not.toContain(secretVal);
    expect(cpText).not.toContain(secretVal);
    expect(dlText).toContain("[REDACTED]");
  });

  it("recovers cleanly from a crash-truncated last line without trailing newline in checkpoint.jsonl", async () => {
    const outDir = makeTempDir("vitrine-m4-trunc-");
    const inputs: BatchInputItem[] = [
      { id: "t-1", url: "https://trunc-1.tn/" },
      { id: "t-2", url: "https://trunc-2.tn/" },
      { id: "t-3", url: "https://trunc-3.tn/" },
    ];

    // Pre-populate venues.jsonl with t-1 and checkpoint.jsonl with 1 valid line + 1 truncated line WITHOUT \n
    const v1 = makeVenue({
      name: "Trunc Venue 1",
      placeId: "ChIJTrunc1",
      sourceUrl: "https://trunc-1.tn/",
      canonicalUrl: "https://trunc-1.tn/",
      phone: "+21671010101",
    });
    writeFileSync(join(outDir, "venues.jsonl"), JSON.stringify(v1) + "\n", "utf8");
    writeFileSync(
      join(outDir, "checkpoint.jsonl"),
      JSON.stringify({
        key: "id:t-1",
        id: "t-1",
        url: "https://trunc-1.tn/",
        status: "succeeded",
        dedupeKey: "place_id:ChIJTrunc1",
        attempts: 1,
        timestamp: Date.now(),
      }) +
        "\n" +
        '{"key":"id:t-2","id":"t-2","url":"https://trunc-2.tn/","stat',
      "utf8",
    );

    const run2Fetches: string[] = [];
    const makeExtractor = (log: string[]) => async (url: string): Promise<ExtractionResult> => {
      log.push(url);
      const num = url.match(/trunc-(\d+)/)?.[1] ?? "0";
      return {
        ok: true,
        venue: makeVenue({
          name: `Trunc Venue ${num}`,
          placeId: `ChIJTrunc${num}`,
          sourceUrl: url,
          canonicalUrl: url,
          phone: `+2167101010${num}`,
        }),
        diagnostics: [],
        attemptedStrategies: ["mock"],
        durationMs: 1,
      };
    };

    const run2 = await BatchRunner.run({
      jobId: "m4-trunc",
      inputs,
      outDir,
      concurrency: 1,
      resume: true,
      extractor: makeExtractor(run2Fetches),
    });

    expect(run2Fetches).toEqual(["https://trunc-2.tn/", "https://trunc-3.tn/"]);
    expect(run2.succeeded).toBe(3);

    // Verify every single line in checkpoint.jsonl parses cleanly (no glued lines)
    const cpLines = readFileSync(run2.checkpointPath, "utf8").split(/\r?\n/).filter(Boolean);
    expect(cpLines).toHaveLength(3);
    for (const line of cpLines) {
      expect(() => JSON.parse(line)).not.toThrow();
    }

    // Run 3 with resume: true must perform ZERO re-fetches!
    const run3Fetches: string[] = [];
    const run3 = await BatchRunner.run({
      jobId: "m4-trunc",
      inputs,
      outDir,
      concurrency: 1,
      resume: true,
      extractor: makeExtractor(run3Fetches),
    });
    expect(run3Fetches).toEqual([]);
    expect(run3.succeeded).toBe(3);
  });

  it("reconciles dead-letter.jsonl on --resume (removes recovered items, avoids duplicate failures & parse errors)", async () => {
    const outDir = makeTempDir("vitrine-m4-dl-reconcile-");
    const inputs: BatchInputItem[] = [
      { id: "ok-1", url: "https://dl-ok.tn/" },
      { id: "perm-fail", url: "https://dl-perm-fail.tn/" },
      { id: "flaky-recover", url: "https://dl-flaky.tn/" },
    ];
    const initialErrors = [
      { line: 2, raw: "{corrupt-jsonl-a", error: "Invalid JSONL line" },
      { line: 4, raw: "{corrupt-jsonl-b", error: "Invalid JSONL line" },
    ];

    let phase = 1;
    const extractor = async (url: string): Promise<ExtractionResult> => {
      if (url.includes("dl-ok")) {
        return {
          ok: true,
          venue: makeVenue({
            name: "OK Venue",
            placeId: "ChIJDLOK1",
            sourceUrl: url,
            canonicalUrl: url,
            phone: "+21671444001",
          }),
          diagnostics: [],
          attemptedStrategies: ["mock"],
          durationMs: 1,
        };
      }
      if (url.includes("dl-perm-fail")) {
        return {
          ok: false,
          venue: null,
          diagnostics: [
            { stage: "maps", code: "http_404", message: "Not found", recoverable: false },
          ],
          attemptedStrategies: ["mock"],
          durationMs: 1,
        };
      }
      if (phase === 1) {
        return {
          ok: false,
          venue: null,
          diagnostics: [
            { stage: "maps", code: "http_503", message: "Upstream 503", recoverable: true },
          ],
          attemptedStrategies: ["mock"],
          durationMs: 1,
        };
      }
      return {
        ok: true,
        venue: makeVenue({
          name: "Recovered Venue",
          placeId: "ChIJDLRecov1",
          sourceUrl: url,
          canonicalUrl: url,
          phone: "+21671444002",
        }),
        diagnostics: [],
        attemptedStrategies: ["mock"],
        durationMs: 1,
      };
    };

    const run1 = await BatchRunner.run({
      jobId: "m4-dl",
      inputs,
      initialErrors,
      outDir,
      concurrency: 1,
      maxRetries: 0,
      extractor,
    });
    expect(run1.succeeded).toBe(1);
    expect(run1.failed).toBe(4); // 2 URL failures + 2 parse errors
    const dl1 = readFileSync(run1.deadLetterPath, "utf8")
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { url: string; code?: string });
    expect(dl1).toHaveLength(4);

    // Phase 2: flaky-recover succeeds, perm-fail fails again, initialErrors passed again on --resume
    phase = 2;
    const run2 = await BatchRunner.run({
      jobId: "m4-dl",
      inputs,
      initialErrors,
      outDir,
      concurrency: 1,
      maxRetries: 0,
      resume: true,
      extractor,
    });
    expect(run2.succeeded).toBe(2);
    expect(run2.failed).toBe(3); // 1 perm-fail + 2 unique parse errors

    const dl2 = readFileSync(run2.deadLetterPath, "utf8")
      .split(/\r?\n/)
      .filter(Boolean)
      .map((l) => JSON.parse(l) as { url: string; code?: string });
    expect(dl2).toHaveLength(3);
    expect(dl2.filter((r) => r.url === "https://dl-perm-fail.tn/")).toHaveLength(1);
    expect(dl2.filter((r) => r.url === "https://dl-flaky.tn/")).toHaveLength(0);
    expect(dl2.filter((r) => r.code === "input_parse_error")).toHaveLength(2);
  });

  it("performs 0 re-fetches on --resume for repeated duplicate URLs without explicit id", async () => {
    const outDir = makeTempDir("vitrine-m4-dup-url-resume-");
    const inputs: BatchInputItem[] = [
      { url: "https://same-url.tn/" },
      { url: "https://same-url.tn/" },
    ];

    let fetchCount = 0;
    const extractor = async (url: string): Promise<ExtractionResult> => {
      fetchCount += 1;
      return {
        ok: true,
        venue: makeVenue({
          name: "Same URL Venue",
          placeId: "ChIJSameUrl1",
          sourceUrl: url,
          canonicalUrl: url,
          phone: "+21671888111",
        }),
        diagnostics: [],
        attemptedStrategies: ["mock"],
        durationMs: 1,
      };
    };

    const run1 = await BatchRunner.run({
      jobId: "m4-dup-url",
      inputs,
      outDir,
      concurrency: 1,
      extractor,
    });
    expect(fetchCount).toBe(2);
    expect(run1.succeeded).toBe(2);
    expect(run1.skippedDuplicates).toBe(1);
    expect(run1.mergedCount).toBe(0);

    fetchCount = 0;
    const run2 = await BatchRunner.run({
      jobId: "m4-dup-url",
      inputs,
      outDir,
      concurrency: 1,
      resume: true,
      extractor,
    });
    expect(fetchCount).toBe(0);
    expect(run2.succeeded).toBe(2);
    expect(run2.skippedDuplicates).toBe(1);
    expect(run2.mergedCount).toBe(0);
  });

  it("redacts proxy credentials & URL/query secrets across all outDir files and SQLite tables", async () => {
    const outDir = makeTempDir("vitrine-m4-deep-secret-");
    const sqlitePath = join(outDir, "secrets.sqlite");
    const proxyPass = "PROXY_SECRET_PASS_776655";
    const proxyUser = "proxyadmin";
    const gKey = "GPLACES_SECRET_KEY_889900";
    const igSess = "IG_SESSION_SECRET_334455";
    const sidecarToken = "SIDECAR_TOKEN_445566";

    const inputs: BatchInputItem[] = [
      { id: "ok-sec", url: `https://maps.example.tn/place?key=${gKey}` },
      { id: "fail-sec", url: `https://ig.example.tn/fail?session=${igSess}` },
    ];

    const summary = await BatchRunner.run({
      jobId: "m4-deep-sec",
      inputs,
      outDir,
      sqlitePath,
      exportCsv: true,
      maxRetries: 0,
      transport: {
        igSessionId: igSess,
        googlePlacesApiKey: gKey,
        socialProxyUrl: `http://${proxyUser}:${proxyPass}@proxy.internal:8888`,
        sidecarUrl: `https://sidecar.internal/render?token=${sidecarToken}`,
      },
      extractor: async (url) => {
        if (url.includes("/fail")) {
          return {
            ok: false,
            venue: null,
            diagnostics: [
              {
                stage: "instagram",
                code: "http_403",
                message: `Proxy failed for ${proxyUser}:${proxyPass} with session ${igSess} and token ${sidecarToken}`,
                hint: `Check http://${proxyUser}:${proxyPass}@proxy.internal:8888`,
                recoverable: false,
              },
            ],
            attemptedStrategies: ["ig"],
            durationMs: 1,
          };
        }
        return {
          ok: true,
          venue: makeVenue({
            name: "Café Secret Test",
            placeId: "ChIJSecret01",
            sourceUrl: `https://maps.example.tn/place?key=${gKey}`,
            canonicalUrl: `https://maps.example.tn/place?key=${gKey}`,
            menuUrl: `https://menu.example.tn/carte?token=${sidecarToken}`,
            description: `Fetched via ${proxyPass}`,
            photos: [`https://cdn.example.tn/photo.jpg?key=${gKey}`],
            gallery: [`https://cdn.example.tn/gallery.jpg?session=${igSess}`],
            reviews: [`Debug note ${proxyPass}`],
            socialLinks: {
              website: `https://cafe.example.tn/?key=${gKey}`,
              instagram: `https://instagram.com/cafe/?session=${igSess}`,
              orderingUrls: [`https://order.example.tn/?token=${sidecarToken}`],
            },
            menu: [
              {
                name: "Espresso",
                category: "Boissons",
                details: `Note ${proxyPass}`,
                priceMillimes: 3000,
                currency: "TND",
                photoUrl: `https://cdn.example.tn/esp.jpg?key=${gKey}`,
                sourceUrl: `https://menu.example.tn/item?token=${sidecarToken}`,
              },
            ],
            diagnostics: [
              {
                stage: "maps",
                code: "warn_proxy",
                message: `Used ${proxyPass}`,
                recoverable: true,
              },
            ],
          }),
          diagnostics: [],
          attemptedStrategies: ["maps"],
          durationMs: 2,
        };
      },
    });

    const forbiddenSecrets = [proxyPass, proxyUser, gKey, igSess, sidecarToken];
    const filesToCheck = [
      summary.outputJsonlPath,
      summary.checkpointPath,
      summary.deadLetterPath,
      join(outDir, "summary.json"),
      join(outDir, "venues.csv"),
    ];

    for (const file of filesToCheck) {
      const content = readFileSync(file, "utf8");
      for (const secret of forbiddenSecrets) {
        expect(content, `Secret "${secret}" leaked in ${file}`).not.toContain(secret);
      }
    }

    const db = new DatabaseSync(sqlitePath);
    try {
      const tables = ["venues", "menu", "import_jobs", "import_job_items"];
      for (const table of tables) {
        const dump = JSON.stringify(db.prepare(`SELECT * FROM ${table}`).all());
        for (const secret of forbiddenSecrets) {
          expect(dump, `Secret "${secret}" leaked in SQLite table ${table}`).not.toContain(secret);
        }
      }
    } finally {
      db.close();
    }
  });
});
