import type {
  ExtractionDiagnostic,
  TransportOptions,
} from "./schema/venue-ingestion";

/**
 * Vitrine Multi-Node Fetcher Swarm Router
 *
 * Distributes sidecar requests (/lookup, /render-page) across a pool of
 * independent Vitrine Fetcher Nodes (configured via VITRINE_SIDECAR_URLS,
 * VITRINE_SIDECAR_URL, or Cloudflare Service Binding CUSTOMER_HTTP_MAPS_IMPORT):
 * - Round-robin load distribution across healthy nodes
 * - Per-node circuit breaker with automatic cooldown on 429 / 5xx / timeout
 * - Instant failover to the next healthy node within the same request
 * - Optional Bearer token auth (VITRINE_SIDECAR_TOKEN) for public HTTPS nodes
 */

interface SwarmNodeState {
  failures: number;
  cooldownUntil: number;
  lastStatus: number;
}

const nodeStates = new Map<string, SwarmNodeState>();
let roundRobinCursor = 0;

const NODE_COOLDOWN_MS = 25_000;
const RETRYABLE_STATUSES = new Set([429, 500, 502, 503, 504]);

export function resetSwarmState(): void {
  nodeStates.clear();
  roundRobinCursor = 0;
}

export function getSwarmHealth(nowMs = Date.now()): Array<{
  node: string;
  healthy: boolean;
  cooldownRemainingMs: number;
  lastStatus: number;
}> {
  return Array.from(nodeStates.entries()).map(([node, state]) => ({
    node,
    healthy: state.cooldownUntil <= nowMs,
    cooldownRemainingMs: Math.max(0, state.cooldownUntil - nowMs),
    lastStatus: state.lastStatus,
  }));
}

export function parseSidecarUrls(
  single?: string | null,
  multiple?: string | string[] | null,
): string[] {
  const rawList: string[] = [];
  if (Array.isArray(multiple)) {
    rawList.push(...multiple);
  } else if (typeof multiple === "string" && multiple.trim()) {
    rawList.push(...multiple.split(/[\s,;]+/));
  }
  if (typeof single === "string" && single.trim()) {
    rawList.push(...single.split(/[\s,;]+/));
  }

  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of rawList) {
    const trimmed = item.trim().replace(/\/+$/, "");
    if (!trimmed) continue;
    try {
      const u = new URL(trimmed);
      if (u.protocol !== "http:" && u.protocol !== "https:") continue;
      const clean = u.href.replace(/\/+$/, "");
      if (!seen.has(clean)) {
        seen.add(clean);
        out.push(clean);
      }
    } catch {
      // Skip malformed sidecar URL
    }
  }
  return out;
}

export function hasConfiguredSidecar(
  reader?: Pick<Fetcher, "fetch">,
  opts?: Pick<TransportOptions, "sidecarFetcher" | "sidecarUrl" | "sidecarUrls">,
): boolean {
  if (reader || opts?.sidecarFetcher) return true;
  return parseSidecarUrls(opts?.sidecarUrl, opts?.sidecarUrls).length > 0;
}

interface SwarmTarget {
  id: string;
  endpoint: string;
  fetchFn: (input: string, init: RequestInit) => Promise<Response>;
}

function buildOrderedTargets(
  path: "/lookup" | "/render-page",
  reader?: Pick<Fetcher, "fetch">,
  opts?: Pick<
    TransportOptions,
    "fetch" | "sidecarFetcher" | "sidecarUrl" | "sidecarUrls"
  >,
): SwarmTarget[] {
  const targets: SwarmTarget[] = [];
  const binding = reader ?? opts?.sidecarFetcher;
  if (binding) {
    targets.push({
      id: "binding:maps-import",
      endpoint: `https://maps-import.invalid${path}`,
      fetchFn: (input, init) =>
        binding.fetch(input, init) as unknown as Promise<Response>,
    });
  }

  const urls = parseSidecarUrls(opts?.sidecarUrl, opts?.sidecarUrls);
  if (urls.length > 0) {
    const baseFetch = opts?.fetch ?? globalThis.fetch;
    const startIdx = roundRobinCursor % urls.length;
    roundRobinCursor = (roundRobinCursor + 1) % Math.max(urls.length, 1);

    const rotated = [...urls.slice(startIdx), ...urls.slice(0, startIdx)];
    const now = Date.now();
    const healthy: string[] = [];
    const cooling: string[] = [];
    for (const url of rotated) {
      const st = nodeStates.get(url);
      if (st && st.cooldownUntil > now) {
        cooling.push(url);
      } else {
        healthy.push(url);
      }
    }
    // Always try healthy nodes first; if all are cooling, still allow one probe on the oldest-cooled node
    const ordered = healthy.length > 0 ? healthy : cooling.slice(0, 1);
    for (const baseUrl of ordered) {
      targets.push({
        id: baseUrl,
        endpoint: `${baseUrl}${path}`,
        fetchFn: (input, init) => baseFetch(input, init),
      });
    }
  }

  return targets;
}

function markNodeHealthy(id: string): void {
  nodeStates.delete(id);
}

function markNodeFailed(id: string, status: number, retryAfterHeader?: string | null): void {
  const prev = nodeStates.get(id) ?? {
    failures: 0,
    cooldownUntil: 0,
    lastStatus: status,
  };
  prev.failures += 1;
  prev.lastStatus = status;

  let cooldownMs = NODE_COOLDOWN_MS;
  if (retryAfterHeader && /^\d+$/.test(retryAfterHeader.trim())) {
    cooldownMs = Math.min(
      Math.max(Number(retryAfterHeader.trim()) * 1000, 3_000),
      90_000,
    );
  }
  prev.cooldownUntil = Date.now() + cooldownMs;
  nodeStates.set(id, prev);
}

export interface SwarmCallResult<T> {
  ok: boolean;
  data: T | null;
  attempts: number;
  usedSwarmFailover: boolean;
  diagnostics: ExtractionDiagnostic[];
}

export async function callSidecarSwarm<T>(
  path: "/lookup" | "/render-page",
  payload: Record<string, unknown>,
  requestSignal: AbortSignal,
  opts?: TransportOptions,
  reader?: Pick<Fetcher, "fetch">,
  stage = "sidecar",
): Promise<SwarmCallResult<T>> {
  const diagnostics: ExtractionDiagnostic[] = [];
  const targets = buildOrderedTargets(path, reader, opts);
  if (targets.length === 0) {
    return { ok: false, data: null, attempts: 0, usedSwarmFailover: false, diagnostics };
  }

  const maxPerNodeTimeout = Math.min(opts?.timeoutMs ?? 36_000, 45_000);
  const perNodeTimeout =
    targets.length > 1
      ? Math.max(8_000, Math.floor(maxPerNodeTimeout / Math.min(targets.length, 3)))
      : maxPerNodeTimeout;
  const token = opts?.sidecarToken?.trim();

  let attempts = 0;
  for (const target of targets) {
    if (requestSignal.aborted) break;
    attempts++;

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const signal = AbortSignal.any([
      requestSignal,
      AbortSignal.timeout(perNodeTimeout),
    ]);

    try {
      const response = await target.fetchFn(target.endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal,
      });

      if (!response.ok) {
        const retryAfter = response.headers.get("retry-after");
        await response.body?.cancel().catch(() => {});
        if (RETRYABLE_STATUSES.has(response.status)) {
          markNodeFailed(target.id, response.status, retryAfter);
        }
        diagnostics.push({
          stage,
          code: `sidecar_http_${response.status}`,
          message: `Maps sidecar returned HTTP ${response.status}.`,
          recoverable: true,
        });
        // Fail over to next node on retryable errors or auth/upstream issues
        continue;
      }

      const data = (await response.json()) as T;
      markNodeHealthy(target.id);
      return {
        ok: true,
        data,
        attempts,
        usedSwarmFailover: attempts > 1,
        diagnostics,
      };
    } catch (error) {
      const isTimeout =
        error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError");
      markNodeFailed(target.id, isTimeout ? 504 : 503);
      const rawMsg = error instanceof Error ? error.message.trim() : "";
      const redacted =
        token && rawMsg ? rawMsg.split(token).join("[REDACTED]") : rawMsg;
      diagnostics.push({
        stage,
        code: isTimeout ? "sidecar_timeout" : "sidecar_unavailable",
        message: (redacted || "Sidecar lookup failed.").slice(0, 1000),
        recoverable: true,
      });
    }
  }

  return {
    ok: false,
    data: null,
    attempts,
    usedSwarmFailover: attempts > 1,
    diagnostics,
  };
}
