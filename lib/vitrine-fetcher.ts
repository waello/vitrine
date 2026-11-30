/**
 * Vitrine Internal Resilient Fetcher
 *
 * Production-grade HTTP transport layer for Cloudflare Workers and Node.js:
 * - Per-host adaptive circuit breaker (immediately short-circuits throttled hosts
 *   like Google Maps after HTTP 429 and probes half-open after cooldown)
 * - In-flight request coalescing (singleflight) to prevent burst fan-out
 * - Bounded LRU in-memory cache for GET 200 responses and 3xx short-link redirects
 * - Polite per-host pacing for public open-data APIs (e.g. Nominatim 1 req/s)
 * - Jittered retry on transient 502/503/504 errors honoring Retry-After & AbortSignal
 */

export interface ResilientFetchOptions {
  /** Use isolated state instead of the shared isolate-wide registry (ideal for unit tests). */
  isolated?: boolean;
  /** Maximum entries in the in-memory response cache (default: 200). */
  maxCacheEntries?: number;
  /** Maximum response body size in bytes eligible for caching (default: 512 KB). */
  maxCacheBodyBytes?: number;
  /** Default cache TTL in ms for GET 200 responses (default: 10 minutes). */
  defaultCacheTtlMs?: number;
  /** Cache TTL in ms for 3xx short-link redirects (default: 30 minutes). */
  redirectCacheTtlMs?: number;
  /** Cooldown in ms after Google Maps HTTP 429 (default: 45s). */
  google429CooldownMs?: number;
  /** Cooldown in ms after non-Google HTTP 429 (default: 20s). */
  default429CooldownMs?: number;
  /** Maximum retries on transient 502/503/504 errors (default: 1). */
  maxTransientRetries?: number;
  /** Disable polite pacing (useful in unit tests with mocked fetch). */
  disablePacing?: boolean;
  /** Clock function override for deterministic tests. */
  now?: () => number;
}

interface HostCircuitState {
  consecutiveFailures: number;
  cooldownUntil: number;
  halfOpenInFlight: boolean;
  lastErrorStatus: number;
}

interface CachedResponseEntry {
  status: number;
  statusText: string;
  headers: Array<[string, string]>;
  body: Uint8Array;
  expiresAt: number;
}

interface BufferedResponse {
  status: number;
  statusText: string;
  headers: Array<[string, string]>;
  body: Uint8Array;
}

export interface FetcherStats {
  cacheHits: number;
  cacheMisses: number;
  coalescedHits: number;
  circuitShortCircuits: number;
  retries: number;
  cacheSize: number;
  openCircuits: Array<{ host: string; cooldownRemainingMs: number; status: number }>;
}

interface FetcherRegistry {
  circuits: Map<string, HostCircuitState>;
  cache: Map<string, CachedResponseEntry>;
  inflight: Map<string, Promise<BufferedResponse>>;
  lastRequestAt: Map<string, number>;
  stats: {
    cacheHits: number;
    cacheMisses: number;
    coalescedHits: number;
    circuitShortCircuits: number;
    retries: number;
  };
}

function createRegistry(): FetcherRegistry {
  return {
    circuits: new Map(),
    cache: new Map(),
    inflight: new Map(),
    lastRequestAt: new Map(),
    stats: {
      cacheHits: 0,
      cacheMisses: 0,
      coalescedHits: 0,
      circuitShortCircuits: 0,
      retries: 0,
    },
  };
}

const SHARED_REGISTRY = createRegistry();

export function resetFetcherState(): void {
  SHARED_REGISTRY.circuits.clear();
  SHARED_REGISTRY.cache.clear();
  SHARED_REGISTRY.inflight.clear();
  SHARED_REGISTRY.lastRequestAt.clear();
  SHARED_REGISTRY.stats.cacheHits = 0;
  SHARED_REGISTRY.stats.cacheMisses = 0;
  SHARED_REGISTRY.stats.coalescedHits = 0;
  SHARED_REGISTRY.stats.circuitShortCircuits = 0;
  SHARED_REGISTRY.stats.retries = 0;
}

export function getFetcherStats(nowMs = Date.now()): FetcherStats {
  const openCircuits: FetcherStats["openCircuits"] = [];
  for (const [host, state] of SHARED_REGISTRY.circuits.entries()) {
    if (state.cooldownUntil > nowMs) {
      openCircuits.push({
        host,
        cooldownRemainingMs: state.cooldownUntil - nowMs,
        status: state.lastErrorStatus,
      });
    }
  }
  return {
    ...SHARED_REGISTRY.stats,
    cacheSize: SHARED_REGISTRY.cache.size,
    openCircuits,
  };
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const TRANSIENT_STATUSES = new Set([502, 503, 504]);

function isGoogleMapsWebHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return /^(?:(?:www|maps|m|mobile)\.)?google\.(?:com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2,3})$/i.test(
    h,
  );
}

function circuitKeyForUrl(parsedUrl: URL): string {
  const host = parsedUrl.hostname.toLowerCase();
  if (isGoogleMapsWebHost(host)) {
    if (parsedUrl.pathname.startsWith("/maps/preview/")) {
      return `${host}:maps_preview`;
    }
    if (
      parsedUrl.pathname === "/search" &&
      parsedUrl.searchParams.get("tbm") === "map"
    ) {
      return `${host}:maps_search`;
    }
  }
  return host;
}

function isShortenerHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return (
    h === "maps.app.goo.gl" ||
    h === "goo.gl" ||
    h === "g.page" ||
    h === "g.co" ||
    h === "share.google" ||
    h === "vm.tiktok.com" ||
    h === "vt.tiktok.com"
  );
}

function isApiAuthHost(hostname: string): boolean {
  const h = hostname.toLowerCase();
  return (
    h === "places.googleapis.com" ||
    h === "generativelanguage.googleapis.com" ||
    h === "api.openai.com" ||
    h === "api.anthropic.com" ||
    h === "openrouter.ai" ||
    h === "api.groq.com" ||
    h === "api.together.xyz" ||
    h === "api.fireworks.ai" ||
    h === "maps-import.invalid"
  );
}

function politePacingMs(hostname: string): number {
  const h = hostname.toLowerCase();
  if (h === "nominatim.openstreetmap.org") return 1_050;
  if (h === "overpass-api.de") return 750;
  return 0;
}

function parseRetryAfterMs(headerVal: string | null, nowMs: number): number | null {
  if (!headerVal) return null;
  const trimmed = headerVal.trim();
  if (/^\d+$/.test(trimmed)) {
    const secs = Number(trimmed);
    if (Number.isFinite(secs) && secs >= 0) return secs * 1000;
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - nowMs);
  }
  return null;
}

async function sleepWithSignal(ms: number, signal?: AbortSignal | null): Promise<void> {
  if (ms <= 0) return;
  if (signal?.aborted) {
    throw signal.reason ?? new DOMException("Aborted", "AbortError");
  }
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function extractUrlString(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.href;
  return input.url;
}

function toBufferedResponse(entry: BufferedResponse): Response {
  const headers = new Headers();
  for (const [k, v] of entry.headers) {
    headers.append(k, v);
  }
  const copy = new Uint8Array(entry.body.byteLength);
  copy.set(entry.body);
  // 3xx manual redirects and 204/304 responses must not receive a non-null body if empty
  const body =
    copy.byteLength === 0 && (REDIRECT_STATUSES.has(entry.status) || entry.status === 204 || entry.status === 304)
      ? null
      : copy;
  return new Response(body, {
    status: entry.status,
    statusText: entry.statusText,
    headers,
  });
}

function isCacheableContentType(contentType: string | null): boolean {
  if (!contentType) return true;
  const ct = contentType.toLowerCase();
  return (
    ct.includes("application/json") ||
    ct.includes("text/") ||
    ct.includes("application/xhtml") ||
    ct.includes("application/xml") ||
    ct.includes("application/ld+json")
  );
}

function setLruCache(
  cache: Map<string, CachedResponseEntry>,
  key: string,
  entry: CachedResponseEntry,
  maxEntries: number,
): void {
  if (cache.has(key)) cache.delete(key);
  cache.set(key, entry);
  while (cache.size > maxEntries) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
    else break;
  }
}

export function createResilientFetch(
  baseFetch: typeof fetch = globalThis.fetch,
  options?: ResilientFetchOptions,
): typeof fetch {
  const registry = options?.isolated ? createRegistry() : SHARED_REGISTRY;
  const maxCacheEntries = options?.maxCacheEntries ?? 200;
  const maxCacheBodyBytes = options?.maxCacheBodyBytes ?? 512_000;
  const defaultCacheTtlMs = options?.defaultCacheTtlMs ?? 10 * 60_000;
  const redirectCacheTtlMs = options?.redirectCacheTtlMs ?? 30 * 60_000;
  const google429CooldownMs = options?.google429CooldownMs ?? 45_000;
  const default429CooldownMs = options?.default429CooldownMs ?? 20_000;
  const maxTransientRetries = options?.maxTransientRetries ?? 1;
  const disablePacing = options?.disablePacing ?? false;
  const now = options?.now ?? (() => Date.now());

  const resilientFetch = async (
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> => {
    const urlStr = extractUrlString(input);
    const method = (
      init?.method ??
      (typeof input === "object" && "method" in input ? input.method : "GET")
    ).toUpperCase();
    const redirectMode = init?.redirect ?? "follow";
    const signal = init?.signal ?? null;

    let parsedUrl: URL | null = null;
    try {
      parsedUrl = new URL(urlStr);
    } catch {
      return baseFetch(input, init);
    }

    const host = parsedUrl.hostname.toLowerCase();

    // Bypass cache & circuit breaker for local/sidecar/auth API endpoints (e.g. Google Places API, Vision API)
    if (isApiAuthHost(host) || host === "127.0.0.1" || host === "localhost") {
      return baseFetch(input, init);
    }

    const isGet = method === "GET" || method === "HEAD";
    const cacheKey = `${method}:${redirectMode}:${parsedUrl.href}`;

    // 1. In-memory LRU cache check (GET only)
    if (isGet) {
      const cached = registry.cache.get(cacheKey);
      if (cached) {
        if (cached.expiresAt > now()) {
          // Refresh LRU order
          registry.cache.delete(cacheKey);
          registry.cache.set(cacheKey, cached);
          registry.stats.cacheHits++;
          return toBufferedResponse(cached);
        }
        registry.cache.delete(cacheKey);
      }
      registry.stats.cacheMisses++;
    }

    // 2. Per-host (and per-Google-endpoint) circuit breaker check
    const circuitKey = circuitKeyForUrl(parsedUrl);
    const circuit = registry.circuits.get(circuitKey);
    const currentNow = now();
    let isHalfOpenProbe = false;
    if (circuit && circuit.cooldownUntil > currentNow) {
      registry.stats.circuitShortCircuits++;
      return new Response("Upstream host temporarily in cooldown after rate limit.", {
        status: circuit.lastErrorStatus || 429,
        headers: {
          "X-Vitrine-Circuit": "open",
          "Retry-After": String(
            Math.max(1, Math.ceil((circuit.cooldownUntil - currentNow) / 1000)),
          ),
        },
      });
    } else if (circuit && circuit.cooldownUntil > 0 && circuit.cooldownUntil <= currentNow) {
      if (circuit.halfOpenInFlight) {
        registry.stats.circuitShortCircuits++;
        return new Response("Upstream host cooldown probe in progress.", {
          status: circuit.lastErrorStatus || 429,
          headers: { "X-Vitrine-Circuit": "half-open-busy" },
        });
      }
      circuit.halfOpenInFlight = true;
      isHalfOpenProbe = true;
    }

    // 3. In-flight request coalescing (singleflight) for identical GET requests
    if (isGet && !isHalfOpenProbe) {
      const existing = registry.inflight.get(cacheKey);
      if (existing) {
        registry.stats.coalescedHits++;
        const buffered = await existing;
        if (signal?.aborted) {
          throw signal.reason ?? new DOMException("Aborted", "AbortError");
        }
        return toBufferedResponse(buffered);
      }
    }

    const executeRequest = async (): Promise<BufferedResponse> => {
      try {
        // 4. Polite per-host pacing (e.g. Nominatim 1 req/s policy)
        if (!disablePacing) {
          const minGap = politePacingMs(host);
          if (minGap > 0) {
            const prev = registry.lastRequestAt.get(host) ?? 0;
            const waitMs = prev + minGap - now();
            if (waitMs > 0 && waitMs <= 3_000) {
              await sleepWithSignal(waitMs, signal);
            }
            registry.lastRequestAt.set(host, now());
          }
        }

        let attempt = 0;
        let response: Response;
        while (true) {
          response = await baseFetch(input, init);
          const status = response.status;

          // Retry transient 502/503/504 (or non-Google 429 with very short Retry-After <= 1.5s)
          const retryAfterMs = parseRetryAfterMs(
            response.headers.get("retry-after"),
            now(),
          );
          const shouldRetryTransient =
            attempt < maxTransientRetries &&
            (TRANSIENT_STATUSES.has(status) ||
              (status === 429 &&
                !isGoogleMapsWebHost(host) &&
                retryAfterMs !== null &&
                retryAfterMs <= 1_500));

          if (!shouldRetryTransient) break;

          await response.body?.cancel().catch(() => {});
          attempt++;
          registry.stats.retries++;
          const backoffMs =
            retryAfterMs !== null
              ? Math.min(retryAfterMs, 1_500)
              : Math.min(300 * attempt + Math.floor(Math.random() * 150), 1_500);
          await sleepWithSignal(backoffMs, signal);
        }

        // Update circuit breaker state based on outcome
        const status = response.status;
        if (status === 429) {
          const prev = registry.circuits.get(circuitKey) ?? {
            consecutiveFailures: 0,
            cooldownUntil: 0,
            halfOpenInFlight: false,
            lastErrorStatus: 429,
          };
          prev.consecutiveFailures += 1;
          prev.halfOpenInFlight = false;
          prev.lastErrorStatus = 429;

          const retryAfterMs = parseRetryAfterMs(
            response.headers.get("retry-after"),
            now(),
          );
          const threshold = isGoogleMapsWebHost(host) ? 1 : 2;
          if (prev.consecutiveFailures >= threshold) {
            const baseCooldown = isGoogleMapsWebHost(host)
              ? google429CooldownMs
              : default429CooldownMs;
            const cooldownMs = Math.min(
              Math.max(retryAfterMs ?? baseCooldown, 5_000),
              120_000,
            );
            prev.cooldownUntil = now() + cooldownMs;
          }
          registry.circuits.set(circuitKey, prev);
        } else if (status >= 200 && status < 400) {
          if (registry.circuits.has(circuitKey)) {
            registry.circuits.delete(circuitKey);
          }
        } else if (isHalfOpenProbe && circuit) {
          circuit.halfOpenInFlight = false;
          if (status >= 500) {
            circuit.cooldownUntil = now() + default429CooldownMs;
            circuit.lastErrorStatus = status;
          }
        }

        // Buffer response for singleflight sharing and optional caching
        const headers: Array<[string, string]> = [];
        response.headers.forEach((value, key) => {
          headers.push([key, value]);
        });

        let bodyBytes: Uint8Array;
        if (REDIRECT_STATUSES.has(status) || !response.body) {
          await response.body?.cancel().catch(() => {});
          bodyBytes = new Uint8Array(0);
        } else {
          const buf = await response.arrayBuffer();
          bodyBytes = new Uint8Array(buf);
        }

        const buffered: BufferedResponse = {
          status,
          statusText: response.statusText,
          headers,
          body: bodyBytes,
        };

        // Store cacheable GET 200 responses and 3xx short-link redirects
        if (isGet && maxCacheEntries > 0) {
          const contentType = response.headers.get("content-type");
          const isCacheableRedirect =
            REDIRECT_STATUSES.has(status) &&
            redirectMode === "manual" &&
            Boolean(response.headers.get("location")) &&
            isShortenerHost(host);
          const isCacheableOk =
            status === 200 &&
            bodyBytes.byteLength <= maxCacheBodyBytes &&
            isCacheableContentType(contentType);

          if (isCacheableRedirect || isCacheableOk) {
            setLruCache(
              registry.cache,
              cacheKey,
              {
                ...buffered,
                expiresAt:
                  now() + (isCacheableRedirect ? redirectCacheTtlMs : defaultCacheTtlMs),
              },
              maxCacheEntries,
            );
          }
        }

        return buffered;
      } catch (err) {
        if (isHalfOpenProbe && circuit) {
          circuit.halfOpenInFlight = false;
        }
        throw err;
      }
    };

    if (isGet && !isHalfOpenProbe) {
      const promise = executeRequest().finally(() => {
        registry.inflight.delete(cacheKey);
      });
      registry.inflight.set(cacheKey, promise);
      const buffered = await promise;
      return toBufferedResponse(buffered);
    }

    const buffered = await executeRequest();
    return toBufferedResponse(buffered);
  };

  return resilientFetch as typeof fetch;
}
