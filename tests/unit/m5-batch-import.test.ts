import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

function createD1Adapter(sqlite: DatabaseSync) {
  function prepare(sql: string) {
    let params: unknown[] = [];
    const normalize = (v: unknown) =>
      v === undefined || v === null
        ? null
        : typeof v === "boolean"
          ? v
            ? 1
            : 0
          : v;

    const stmtObj = {
      bind(...values: unknown[]) {
        params = values.map(normalize);
        return stmtObj;
      },
      async first<T = Record<string, unknown>>() {
        const stmt = sqlite.prepare(sql);
        const row = stmt.get(...(params as never[]));
        return (row ?? null) as T | null;
      },
      async all<T = Record<string, unknown>>() {
        const stmt = sqlite.prepare(sql);
        const rows = stmt.all(...(params as never[]));
        return { results: rows as T[] };
      },
      async run() {
        const stmt = sqlite.prepare(sql);
        const res = stmt.run(...(params as never[]));
        return {
          success: true,
          meta: {
            changes: Number(res.changes ?? 0),
            last_row_id: Number(res.lastInsertRowid ?? 0),
          },
        };
      },
    };
    return stmtObj;
  }

  return {
    prepare,
    async batch(statements: ReturnType<typeof prepare>[]) {
      const out = [];
      for (const s of statements) {
        out.push(await s.all());
      }
      return out;
    },
    async exec(query: string) {
      sqlite.exec(query);
    },
  };
}

let activeSqlite: DatabaseSync | null = null;
let activeSessionCookie: string | null = null;

vi.mock("cloudflare:workers", () => ({
  env: {
    get DB() {
      return activeSqlite ? createD1Adapter(activeSqlite) : undefined;
    },
    CUSTOMER_HTTP_MAPS_IMPORT: undefined,
  },
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get(name: string) {
      if (
        activeSessionCookie &&
        (name === "__Host-vitrine_session" || name === "vitrine_session")
      ) {
        return { name, value: activeSessionCookie };
      }
      return undefined;
    },
  }),
  headers: async () => new Headers(),
}));

vi.mock("node:dns", () => ({
  promises: {
    resolve4: async () => ["93.184.216.34"],
    resolve6: async () => [],
  },
}));

import { GET, POST } from "../../app/api/batch-import/route";

function initTestDb(): DatabaseSync {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys = ON;");
  const drizzleDir = path.resolve(process.cwd(), "drizzle");
  const migrations = readdirSync(drizzleDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of migrations) {
    const sql = readFileSync(path.join(drizzleDir, file), "utf8");
    for (const part of sql.split("--> statement-breakpoint")) {
      const trimmed = part.trim();
      if (trimmed) db.exec(trimmed);
    }
  }
  return db;
}

function seedSession(db: DatabaseSync, role: "admin" | "user"): string {
  const accountId = `acct-${role}-${Math.random().toString(16).slice(2, 10)}`;
  const token = createHash("sha256")
    .update(`token-${accountId}`)
    .digest("hex");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const now = Date.now();
  db.prepare(
    `INSERT INTO accounts (id, email, password, role, disabled, created_at)
     VALUES (?, ?, 'hash', ?, 0, ?)`,
  ).run(accountId, `${role}@vitrine.tn`, role, now);
  db.prepare(
    `INSERT INTO account_sessions (token_hash, account, expires_at)
     VALUES (?, ?, ?)`,
  ).run(tokenHash, accountId, now + 86_400_000);
  return token;
}

function makePost(body: unknown, origin: string | null = "https://vitrine.test") {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (origin !== null) headers.set("origin", origin);
  return new Request("https://vitrine.test/api/batch-import", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

function makeGet(query = "") {
  return new Request(`https://vitrine.test/api/batch-import${query}`, {
    method: "GET",
  });
}

function makeMockVenueHtml(name: string, city: string, dish: string, price: string) {
  return `<!doctype html>
    <html lang="fr">
      <head>
        <title>${name}</title>
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@type": "CafeOrCoffeeShop",
            "name": "${name}",
            "address": "${city}, Tunisia",
            "telephone": "+216 71 222 333",
            "hasMenu": {
              "@type": "Menu",
              "hasMenuSection": [{
                "@type": "MenuSection",
                "name": "Carte",
                "hasMenuItem": [{
                  "@type": "MenuItem",
                  "name": "${dish}",
                  "offers": { "@type": "Offer", "price": "${price}", "priceCurrency": "TND" }
                }]
              }]
            }
          }
        </script>
      </head>
      <body><h1>${name}</h1></body>
    </html>`;
}

describe("M5 /api/batch-import (POST & GET)", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    activeSqlite = initTestDb();
    activeSessionCookie = null;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    activeSessionCookie = null;
    if (activeSqlite) {
      activeSqlite.close();
      activeSqlite = null;
    }
    vi.restoreAllMocks();
  });

  it("enforces admin authentication (401 unauth, 403 non-admin) and CSRF origin checks", async () => {
    // Unauthenticated POST -> 401
    const unauthPost = await POST(
      makePost({ urls: ["https://cafe-a.tn/"] }),
    );
    expect(unauthPost.status).toBe(401);

    // Unauthenticated GET -> 401
    const unauthGet = await GET(makeGet());
    expect(unauthGet.status).toBe(401);

    // Non-admin user -> 403 on POST and GET
    activeSessionCookie = seedSession(activeSqlite!, "user");
    const userPost = await POST(makePost({ urls: ["https://cafe-a.tn/"] }));
    expect(userPost.status).toBe(403);
    const userGet = await GET(makeGet());
    expect(userGet.status).toBe(403);

    // Admin cross-origin POST -> 403
    activeSessionCookie = seedSession(activeSqlite!, "admin");
    const crossPost = await POST(
      makePost({ urls: ["https://cafe-a.tn/"] }, "https://attacker.example"),
    );
    expect(crossPost.status).toBe(403);

    // Admin GET without Origin -> 200
    const adminGet = await GET(makeGet());
    expect(adminGet.status).toBe(200);
  });

  it("validates unknown governorate, empty payload, and >500 inputs with 400", async () => {
    activeSessionCookie = seedSession(activeSqlite!, "admin");

    const emptyRes = await POST(makePost({ name: "Empty" }));
    expect(emptyRes.status).toBe(400);

    const badGovRes = await POST(
      makePost({ governorate: "Atlantis", urls: ["https://cafe-a.tn/"] }),
    );
    expect(badGovRes.status).toBe(400);

    const tooMany = Array.from({ length: 501 }, (_, i) => `https://v${i}.tn/`);
    const overLimitRes = await POST(makePost({ urls: tooMany }));
    expect(overLimitRes.status).toBe(400);
  });

  it("executes batch with error isolation, duplicate tracking, synchronous DB persistence, and job-scoped exports", async () => {
    activeSessionCookie = seedSession(activeSqlite!, "admin");

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("robots.txt")) {
        return new Response("User-agent: *\nAllow: /\n", { status: 200 });
      }
      if (url.includes("cafe-el-ali.tn")) {
        return new Response(
          makeMockVenueHtml("Café El Ali", "Tunis", "Thé aux pignons", "7.500"),
          { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
        );
      }
      if (url.includes("bistro-sousse.tn")) {
        return new Response(
          makeMockVenueHtml("Bistro Sousse", "Sousse", "Brik au thon", "6.000"),
          { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
        );
      }
      return new Response("Not Found", { status: 404 });
    }) as unknown as typeof fetch;

    // Job 1: 4 items -> 1 valid, 1 SSRF blocked, 1 404 failed, 1 duplicate of valid
    const res1 = await POST(
      makePost({
        name: "Tunis Triage Batch",
        governorate: "Tunis",
        urls: [
          "https://cafe-el-ali.tn/",
          "http://169.254.169.254/latest/meta-data/",
          "https://missing-cafe.tn/",
          "https://cafe-el-ali.tn/",
        ],
      }),
    );
    expect(res1.status).toBe(200);
    const job1 = (await res1.json()) as {
      jobId: string;
      status: string;
      total: number;
      succeeded: number;
      failed: number;
      skippedDuplicates: number;
      withMenuCount: number;
    };
    expect(job1.jobId).toBeTruthy();
    expect(job1.total).toBe(4);
    expect(job1.status).toBe("partial");
    expect(job1.failed).toBe(2);
    expect(job1.skippedDuplicates).toBe(1);

    // Immediate synchronous SQLite check: all 4 rows persisted in import_job_items
    const dbItems = activeSqlite!
      .prepare("SELECT * FROM import_job_items WHERE job_id = ?")
      .all(job1.jobId);
    expect(dbItems.length).toBe(4);

    // Create Job 2 with a separate venue (Sousse)
    const res2 = await POST(
      makePost({
        name: "Sousse CSV Batch",
        csv: "url,governorate\nhttps://bistro-sousse.tn/,Sousse\n",
      }),
    );
    expect(res2.status).toBe(200);
    const job2 = (await res2.json()) as { jobId: string; total: number };
    expect(job2.total).toBe(1);

    // GET list returns both jobs
    const listRes = await GET(makeGet());
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as { jobs: Array<{ id: string }> };
    expect(listData.jobs.some((j) => j.id === job1.jobId)).toBe(true);
    expect(listData.jobs.some((j) => j.id === job2.jobId)).toBe(true);

    // GET ?jobId= returns parsed diagnostics
    const detailRes = await GET(makeGet(`?jobId=${encodeURIComponent(job1.jobId)}`));
    expect(detailRes.status).toBe(200);
    const detailData = (await detailRes.json()) as {
      items: Array<{ input_url: string; status: string; diagnostics: Array<{ code: string }> }>;
    };
    const ssrfItem = detailData.items.find((i) => i.input_url.includes("169.254.169.254"));
    expect(ssrfItem?.status).toBe("failed");
    expect(
      ssrfItem?.diagnostics.some(
        (d) => d.code === "ssrf_blocked" || d.code === "invalid_url",
      ),
    ).toBe(true);

    // Job-scoped JSON export for Job 1 must NOT include Job 2's Bistro Sousse
    const jsonExportRes = await GET(
      makeGet(`?jobId=${encodeURIComponent(job1.jobId)}&format=json`),
    );
    expect(jsonExportRes.status).toBe(200);
    expect(jsonExportRes.headers.get("content-type")).toContain("application/json");
    const exportedJob1 = (await jsonExportRes.json()) as Array<{ name: string }>;
    expect(exportedJob1.some((v) => v.name === "Café El Ali")).toBe(true);
    expect(exportedJob1.some((v) => v.name === "Bistro Sousse")).toBe(false);

    // Job-scoped CSV export
    const csvExportRes = await GET(
      makeGet(`?jobId=${encodeURIComponent(job1.jobId)}&format=csv`),
    );
    expect(csvExportRes.status).toBe(200);
    expect(csvExportRes.headers.get("content-type")).toContain("text/csv");
    const csvText = await csvExportRes.text();
    expect(csvText).toContain(",");
    expect(csvText).toContain("Café El Ali");
    expect(csvText).not.toContain("Bistro Sousse");

    // Unsupported format -> 400; unknown jobId -> 404
    const badFmt = await GET(makeGet(`?jobId=${encodeURIComponent(job1.jobId)}&format=xml`));
    expect(badFmt.status).toBe(400);
    const missingJob = await GET(makeGet("?jobId=nonexistent-job-id"));
    expect(missingJob.status).toBe(404);
  });

  it("retries failed items via action: retry-failed and updates counters and attempts", async () => {
    activeSessionCookie = seedSession(activeSqlite!, "admin");
    let recover = false;

    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("robots.txt")) {
        return new Response("User-agent: *\nAllow: /\n", { status: 200 });
      }
      if (url.includes("flaky-cafe.tn")) {
        if (!recover) return new Response("Service Unavailable", { status: 503 });
        return new Response(
          makeMockVenueHtml("Flaky Café", "Sfax", "Café Turc", "3.500"),
          { status: 200, headers: { "content-type": "text/html; charset=utf-8" } },
        );
      }
      return new Response("Not Found", { status: 404 });
    }) as unknown as typeof fetch;

    const createRes = await POST(
      makePost({
        name: "Retry Test",
        urls: ["https://flaky-cafe.tn/"],
      }),
    );
    const created = (await createRes.json()) as {
      jobId: string;
      status: string;
      failed: number;
    };
    expect(created.status).toBe("failed");
    expect(created.failed).toBe(1);

    recover = true;
    const retryRes = await POST(
      makePost({ action: "retry-failed", jobId: created.jobId }),
    );
    expect(retryRes.status).toBe(200);
    const retried = (await retryRes.json()) as {
      status: string;
      succeeded: number;
      failed: number;
      retried: number;
      items: Array<{ attempts: number; status: string }>;
    };
    expect(retried.retried).toBe(1);
    expect(retried.status).toBe("completed");
    expect(retried.succeeded).toBe(1);
    expect(retried.failed).toBe(0);
    expect(retried.items[0]?.attempts).toBe(2);
    expect(retried.items[0]?.status).toBe("succeeded");
  });
});
