/**
 * Pure Node 22 TypeScript & Cloudflare Workers virtual module loader.
 * Uses ONLY Node 22 built-in modules (`node:module`, `node:fs`, `node:path`, `node:url`).
 *
 * Capabilities:
 *  - Resolves `@/*` path aliases against repo root (matching tsconfig.json)
 *  - Resolves extensionless `.ts`/`.mts`/`.js`/`.mjs` and directory `index.*` imports
 *  - Handles bare `.json` imports without `with { type: "json" }`
 *  - Falls back to `stripTypeScriptTypes(..., { mode: "transform" })` on ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX
 *  - Exposes virtual `cloudflare:workers` module backed by a swappable `node:sqlite` D1 adapter
 *  - Installs an in-memory `globalThis.caches` polyfill when absent, resettable per test
 */

import { registerHooks, stripTypeScriptTypes } from "node:module";
import dns from "node:dns";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../..",
);

const HOOK_STATE_SYM = Symbol.for("vitrine.e2e.tsLoaderState");
const CANDIDATE_SUFFIXES = [
  ".ts",
  ".mts",
  ".js",
  ".mjs",
  "/index.ts",
  "/index.mts",
  "/index.js",
  "/index.mjs",
];

function getState() {
  if (!globalThis[HOOK_STATE_SYM]) {
    globalThis[HOOK_STATE_SYM] = {
      registered: false,
      sqliteDb: null,
      d1Adapter: null,
      extraEnv: {},
      cachesMap: new Map(),
      requestContext: null,
      mockDnsResolver: null,
      dnsPatched: false,
    };
  }
  return globalThis[HOOK_STATE_SYM];
}

function coerceD1Param(val) {
  if (typeof val === "boolean") return val ? 1 : 0;
  return val;
}

/**
 * Wraps a `node:sqlite` `DatabaseSync` instance into a Cloudflare D1-compatible interface.
 * Supports `.prepare(sql).bind(...params).first(col?) / .all() / .run() / .raw()`,
 * `.batch(statements)`, and `.exec(sql)`. Coerces booleans to 1/0 like Cloudflare D1.
 */
export function createD1Adapter(sqliteDb) {
  if (!sqliteDb) return null;

  function makePrepared(sql, boundParams = []) {
    return {
      _sql: sql,
      _params: boundParams,
      bind(...params) {
        return makePrepared(sql, params.map(coerceD1Param));
      },
      async first(colName) {
        const stmt = sqliteDb.prepare(sql);
        const row = stmt.get(...boundParams);
        if (row === undefined) return null;
        if (typeof colName === "string") {
          return Object.prototype.hasOwnProperty.call(row, colName)
            ? row[colName]
            : null;
        }
        return { ...row };
      },
      async all() {
        const start = performance.now();
        const stmt = sqliteDb.prepare(sql);
        const rows = stmt.all(...boundParams).map((r) => ({ ...r }));
        return {
          results: rows,
          success: true,
          meta: {
            duration: performance.now() - start,
            changes: 0,
            last_row_id: 0,
            rows_read: rows.length,
            rows_written: 0,
          },
        };
      },
      async run() {
        const start = performance.now();
        const stmt = sqliteDb.prepare(sql);
        const info = stmt.run(...boundParams);
        return {
          results: [],
          success: true,
          meta: {
            duration: performance.now() - start,
            changes: Number(info?.changes ?? 0),
            last_row_id: Number(info?.lastInsertRowid ?? 0),
            rows_read: 0,
            rows_written: Number(info?.changes ?? 0),
          },
        };
      },
      async raw(options = {}) {
        const stmt = sqliteDb.prepare(sql);
        const rows = stmt.all(...boundParams);
        if (rows.length === 0) return [];
        const cols = Object.keys(rows[0]);
        const values = rows.map((r) => cols.map((c) => r[c]));
        return options.columnNames ? [cols, ...values] : values;
      },
    };
  }

  return {
    prepare(sql) {
      return makePrepared(sql, []);
    },
    async batch(statements) {
      const results = [];
      sqliteDb.exec("BEGIN");
      try {
        for (const st of statements) {
          const upper = String(st._sql || "").trim().toUpperCase();
          if (upper.startsWith("SELECT") || upper.startsWith("PRAGMA") || upper.includes("RETURNING")) {
            results.push(await st.all());
          } else {
            results.push(await st.run());
          }
        }
        sqliteDb.exec("COMMIT");
      } catch (err) {
        sqliteDb.exec("ROLLBACK");
        throw err;
      }
      return results;
    },
    async exec(sql) {
      const start = performance.now();
      sqliteDb.exec(sql);
      return { count: 1, duration: performance.now() - start };
    },
  };
}

/**
 * Sets the active `node:sqlite` `DatabaseSync` instance exposed via `cloudflare:workers`'s `env.DB`.
 */
export function setMockD1Database(sqliteDb) {
  const state = getState();
  state.sqliteDb = sqliteDb ?? null;
  state.d1Adapter = sqliteDb ? createD1Adapter(sqliteDb) : null;
  return state.d1Adapter;
}

/**
 * Sets or clears extra `env` properties exposed on `cloudflare:workers` `env`.
 */
export function setMockWorkerEnv(overrides = {}) {
  const state = getState();
  state.extraEnv = { ...overrides };
}

/**
 * Sets the active Request headers/URL context read by virtual `next/headers` (`cookies()` / `headers()`).
 * Returns the previous context so callers can restore it in `finally`.
 */
export function setMockRequestContext(request) {
  const state = getState();
  const prev = state.requestContext;
  if (!request) {
    state.requestContext = null;
  } else if (request instanceof Request) {
    state.requestContext = { headers: new Headers(request.headers), url: request.url };
  } else if (request instanceof Headers) {
    state.requestContext = { headers: new Headers(request), url: "" };
  } else if (typeof request === "object") {
    state.requestContext = {
      headers: new Headers(request.headers ?? undefined),
      url: String(request.url ?? ""),
    };
  }
  return prev;
}

/**
 * Installs a thin delegating proxy on `dns.promises.{resolve4,resolve6,lookup}` once at loader
 * registration time so both `import { promises as dns } from "node:dns"` and
 * `import { resolve4 } from "node:dns/promises"` obey scoped mock DNS resolvers regardless of import order.
 */
function installDnsDelegate() {
  const state = getState();
  if (state.dnsPatched) return;
  state.dnsPatched = true;
  const origResolve4 = dns.promises.resolve4.bind(dns.promises);
  const origResolve6 = dns.promises.resolve6.bind(dns.promises);
  const origLookup = dns.promises.lookup.bind(dns.promises);

  dns.promises.resolve4 = async function delegatedResolve4(hostname, options) {
    const fn = state.mockDnsResolver;
    if (!fn) return origResolve4(hostname, options);
    const ips = await fn(hostname);
    const v4 = ips.filter((ip) => !String(ip).includes(":"));
    if (v4.length === 0) {
      const err = new Error(`queryA ENODATA ${hostname}`);
      err.code = "ENODATA";
      throw err;
    }
    return v4;
  };
  dns.promises.resolve6 = async function delegatedResolve6(hostname, options) {
    const fn = state.mockDnsResolver;
    if (!fn) return origResolve6(hostname, options);
    const ips = await fn(hostname);
    const v6 = ips.filter((ip) => String(ip).includes(":"));
    if (v6.length === 0) {
      const err = new Error(`queryAaaa ENODATA ${hostname}`);
      err.code = "ENODATA";
      throw err;
    }
    return v6;
  };
  dns.promises.lookup = async function delegatedLookup(hostname, options) {
    const fn = state.mockDnsResolver;
    if (!fn) return origLookup(hostname, options);
    const ips = await fn(hostname);
    if (!ips.length) {
      const err = new Error(`getaddrinfo ENOTFOUND ${hostname}`);
      err.code = "ENOTFOUND";
      throw err;
    }
    if (options && typeof options === "object" && options.all) {
      return ips.map((address) => ({ address, family: String(address).includes(":") ? 6 : 4 }));
    }
    return { address: ips[0], family: String(ips[0]).includes(":") ? 6 : 4 };
  };
}

/**
 * Sets or clears the active mock DNS resolver used by the early `dns.promises` delegator.
 * Returns the previous resolver so callers can restore it in `finally`.
 */
export function setMockDnsResolver(resolver) {
  const state = getState();
  const prev = state.mockDnsResolver;
  state.mockDnsResolver = typeof resolver === "function" ? resolver : null;
  return prev;
}

/**
 * Clears all in-memory Cache API entries used by Cloudflare Workers route handlers.
 */
export function resetMockCaches() {
  const state = getState();
  state.cachesMap.clear();
}

function ensureGlobalCaches() {
  if (typeof globalThis.caches !== "undefined") return;
  const state = getState();
  globalThis.caches = {
    async open(cacheName) {
      if (!state.cachesMap.has(cacheName)) {
        state.cachesMap.set(cacheName, new Map());
      }
      const store = state.cachesMap.get(cacheName);
      return {
        async match(req) {
          const key = typeof req === "string" ? req : req?.url ?? String(req);
          const hit = store.get(key);
          return hit ? hit.clone() : undefined;
        },
        async put(req, res) {
          const key = typeof req === "string" ? req : req?.url ?? String(req);
          store.set(key, res.clone());
        },
        async delete(req) {
          const key = typeof req === "string" ? req : req?.url ?? String(req);
          return store.delete(key);
        },
      };
    },
    default: {
      async match(req) {
        const c = await globalThis.caches.open("default");
        return c.match(req);
      },
      async put(req, res) {
        const c = await globalThis.caches.open("default");
        return c.put(req, res);
      },
      async delete(req) {
        const c = await globalThis.caches.open("default");
        return c.delete(req);
      },
    },
  };
}

function resolveLocalFile(basePath) {
  if (fs.existsSync(basePath) && fs.statSync(basePath).isFile()) {
    return basePath;
  }
  for (const suffix of CANDIDATE_SUFFIXES) {
    const candidate = basePath + suffix;
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  if (basePath.endsWith(".js") || basePath.endsWith(".mjs")) {
    const tsCandidate = basePath.replace(/\.m?js$/, ".ts");
    if (fs.existsSync(tsCandidate) && fs.statSync(tsCandidate).isFile()) {
      return tsCandidate;
    }
    const mtsCandidate = basePath.replace(/\.m?js$/, ".mts");
    if (fs.existsSync(mtsCandidate) && fs.statSync(mtsCandidate).isFile()) {
      return mtsCandidate;
    }
  }
  return null;
}

const VIRTUAL_CLOUDFLARE_URL = "vitrine-virtual:cloudflare:workers";
const VIRTUAL_NEXT_HEADERS_URL = "vitrine-virtual:next:headers";
const VIRTUAL_NEXT_NAVIGATION_URL = "vitrine-virtual:next:navigation";
const VIRTUAL_NEXT_SERVER_URL = "vitrine-virtual:next:server";

const VIRTUAL_CLOUDFLARE_SOURCE = `
const state = globalThis[Symbol.for("vitrine.e2e.tsLoaderState")];
export const env = new Proxy({}, {
  get(_target, prop) {
    if (prop === "DB") return state?.d1Adapter ?? undefined;
    if (state?.extraEnv && Object.prototype.hasOwnProperty.call(state.extraEnv, prop)) {
      return state.extraEnv[prop];
    }
    if (typeof prop === "string" && Object.prototype.hasOwnProperty.call(process.env, prop)) {
      return process.env[prop];
    }
    return undefined;
  },
  has(_target, prop) {
    if (prop === "DB") return Boolean(state?.d1Adapter);
    if (state?.extraEnv && prop in state.extraEnv) return true;
    return typeof prop === "string" && prop in process.env;
  },
  ownKeys() {
    const keys = new Set(["DB", ...Object.keys(state?.extraEnv ?? {})]);
    return [...keys];
  },
  getOwnPropertyDescriptor(_target, prop) {
    return { enumerable: true, configurable: true, value: this.get(_target, prop) };
  },
});
export function waitUntil(promise) {
  return Promise.resolve(promise);
}
export default { env, waitUntil };
`;

const VIRTUAL_NEXT_HEADERS_SOURCE = `
const state = globalThis[Symbol.for("vitrine.e2e.tsLoaderState")];

function parseCookieHeader(raw) {
  const map = new Map();
  if (!raw) return map;
  for (const part of String(raw).split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const name = trimmed.slice(0, eqIdx).trim();
    const value = trimmed.slice(eqIdx + 1).trim();
    if (name) map.set(name, value);
  }
  return map;
}

export async function cookies() {
  const cookieHeader = state?.requestContext?.headers?.get("cookie") ?? "";
  const store = parseCookieHeader(cookieHeader);
  return {
    get(name) {
      if (!store.has(name)) return undefined;
      return { name, value: store.get(name) };
    },
    getAll(name) {
      if (typeof name === "string") {
        return store.has(name) ? [{ name, value: store.get(name) }] : [];
      }
      return [...store.entries()].map(([k, v]) => ({ name: k, value: v }));
    },
    has(name) {
      return store.has(name);
    },
    set(name, value) {
      if (typeof name === "object" && name !== null) {
        store.set(String(name.name), String(name.value ?? ""));
      } else {
        store.set(String(name), String(value ?? ""));
      }
      return this;
    },
    delete(name) {
      store.delete(typeof name === "object" && name !== null ? String(name.name) : String(name));
      return this;
    },
    get size() {
      return store.size;
    },
    [Symbol.iterator]() {
      return [...store.entries()].map(([k, v]) => [k, { name: k, value: v }])[Symbol.iterator]();
    },
    toString() {
      return [...store.entries()].map(([k, v]) => k + "=" + v).join("; ");
    },
  };
}

export async function headers() {
  return new Headers(state?.requestContext?.headers ?? undefined);
}

export default { cookies, headers };
`;

const VIRTUAL_NEXT_NAVIGATION_SOURCE = `
export function redirect(url, type = "replace") {
  const err = new Error("NEXT_REDIRECT");
  err.digest = "NEXT_REDIRECT;" + type + ";" + String(url) + ";307;";
  err.code = "NEXT_REDIRECT";
  err.url = String(url);
  throw err;
}

export function permanentRedirect(url, type = "replace") {
  const err = new Error("NEXT_REDIRECT");
  err.digest = "NEXT_REDIRECT;" + type + ";" + String(url) + ";308;";
  err.code = "NEXT_REDIRECT";
  err.url = String(url);
  throw err;
}

export function notFound() {
  const err = new Error("NEXT_NOT_FOUND");
  err.digest = "NEXT_HTTP_ERROR_FALLBACK;404";
  err.code = "NEXT_NOT_FOUND";
  throw err;
}

export function useRouter() {
  return { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
}
export function usePathname() {
  return "/";
}
export function useSearchParams() {
  return new URLSearchParams();
}
export function useParams() {
  return {};
}
export default { redirect, permanentRedirect, notFound, useRouter, usePathname, useSearchParams, useParams };
`;

const VIRTUAL_NEXT_SERVER_SOURCE = `
export class NextRequest extends Request {
  constructor(input, init) {
    super(input, init);
    this.nextUrl = new URL(this.url);
    const raw = this.headers.get("cookie") || "";
    const map = new Map();
    for (const part of raw.split(";")) {
      const trimmed = part.trim();
      const idx = trimmed.indexOf("=");
      if (idx > 0) map.set(trimmed.slice(0, idx).trim(), trimmed.slice(idx + 1).trim());
    }
    this.cookies = {
      get: (name) => (map.has(name) ? { name, value: map.get(name) } : undefined),
      getAll: () => [...map.entries()].map(([name, value]) => ({ name, value })),
      has: (name) => map.has(name),
    };
  }
}

export class NextResponse extends Response {
  static json(data, init = {}) {
    const headers = new Headers(init.headers);
    if (!headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }
    return new NextResponse(JSON.stringify(data), { ...init, headers });
  }
  static redirect(url, status = 307) {
    const code = typeof status === "number" ? status : (status?.status ?? 307);
    return new NextResponse(null, { status: code, headers: { location: String(url) } });
  }
  static next(init = {}) {
    return new NextResponse(null, { status: 200, ...init });
  }
}

export default { NextRequest, NextResponse };
`;

export function registerVitrineTsLoader() {
  ensureGlobalCaches();
  installDnsDelegate();
  const state = getState();
  if (state.registered) return;
  state.registered = true;

  registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "cloudflare:workers") {
        return { url: VIRTUAL_CLOUDFLARE_URL, shortCircuit: true };
      }
      if (specifier === "next/headers") {
        return { url: VIRTUAL_NEXT_HEADERS_URL, shortCircuit: true };
      }
      if (specifier === "next/navigation") {
        return { url: VIRTUAL_NEXT_NAVIGATION_URL, shortCircuit: true };
      }
      if (specifier === "next/server") {
        try {
          return nextResolve("next/server.js", context);
        } catch {
          return { url: VIRTUAL_NEXT_SERVER_URL, shortCircuit: true };
        }
      }
      if (context.parentURL?.includes("/node_modules/")) {
        return nextResolve(specifier, context);
      }
      if (specifier.startsWith("@/")) {
        const target = resolveLocalFile(path.join(REPO_ROOT, specifier.slice(2)));
        if (target) {
          return nextResolve(pathToFileURL(target).href, context);
        }
      }
      if (
        (specifier.startsWith("./") || specifier.startsWith("../")) &&
        context.parentURL?.startsWith("file:")
      ) {
        const parentDir = path.dirname(fileURLToPath(context.parentURL));
        const target = resolveLocalFile(path.resolve(parentDir, specifier));
        if (target) {
          return nextResolve(pathToFileURL(target).href, context);
        }
      }
      return nextResolve(specifier, context);
    },
    load(url, context, nextLoad) {
      if (url === VIRTUAL_CLOUDFLARE_URL) {
        return {
          format: "module",
          source: VIRTUAL_CLOUDFLARE_SOURCE,
          shortCircuit: true,
        };
      }
      if (url === VIRTUAL_NEXT_HEADERS_URL) {
        return {
          format: "module",
          source: VIRTUAL_NEXT_HEADERS_SOURCE,
          shortCircuit: true,
        };
      }
      if (url === VIRTUAL_NEXT_NAVIGATION_URL) {
        return {
          format: "module",
          source: VIRTUAL_NEXT_NAVIGATION_SOURCE,
          shortCircuit: true,
        };
      }
      if (url === VIRTUAL_NEXT_SERVER_URL) {
        return {
          format: "module",
          source: VIRTUAL_NEXT_SERVER_SOURCE,
          shortCircuit: true,
        };
      }
      if (url.includes("/node_modules/")) {
        return nextLoad(url, context);
      }
      if (url.startsWith("file:")) {
        const pathname = new URL(url).pathname;
        if (pathname.endsWith(".json") && context.importAttributes?.type !== "json") {
          const raw = fs.readFileSync(fileURLToPath(url), "utf8");
          return {
            format: "module",
            source: `export default JSON.parse(${JSON.stringify(raw)});`,
            shortCircuit: true,
          };
        }
      }
      try {
        return nextLoad(url, context);
      } catch (err) {
        if (
          err?.code === "ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX" &&
          url.startsWith("file:") &&
          /\.(m?ts)$/.test(new URL(url).pathname)
        ) {
          const raw = fs.readFileSync(fileURLToPath(url), "utf8");
          const transformed = stripTypeScriptTypes(raw, {
            mode: "transform",
            sourceUrl: url,
          });
          return {
            format: "module",
            source: transformed,
            shortCircuit: true,
          };
        }
        throw err;
      }
    },
  });
}

// Automatically register when imported directly or via `node --import`
registerVitrineTsLoader();
