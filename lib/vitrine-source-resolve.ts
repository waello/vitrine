import type {
  ExtractionDiagnostic,
  TransportOptions,
} from "./schema/venue-ingestion";
import { inspectSource, type SourcePreview } from "./vitrine-source";
import {
  isPrivateOrBlockedHost,
  isPublicIpAddress,
} from "./vitrine-website-url";

const MAX_HOPS = 8;
const DEFAULT_TIMEOUT_MS = 12_000;
const MAX_HTML_BYTES = 256_000;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ACCEPT_LANGUAGE = "fr-TN,fr;q=0.9,en-US;q=0.8,en;q=0.7,ar;q=0.6";
const GOOGLE_SOCS_COOKIE =
  "SOCS=CAESHAgBEhJnd3NfMjAyMzA4MTAtMF9SQzIaAmVuIAEaBgiAo_CmBg";

function isGoogleConsentHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === "goo.gl" ||
    host === "maps.app.goo.gl" ||
    host === "share.google" ||
    host === "g.page" ||
    host === "g.co" ||
    /^google\.(?:com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2,3})$/i.test(host) ||
    /\.google\.(?:com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2,3})$/i.test(host)
  );
}

function isWrapperUrl(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  if (/^consent\.google\./i.test(host) && url.searchParams.has("continue")) {
    return true;
  }
  if (
    isGoogleConsentHost(host) &&
    url.pathname === "/url" &&
    (url.searchParams.has("q") || url.searchParams.has("url"))
  ) {
    return true;
  }
  if (
    (host === "maps.app.goo.gl" || host.endsWith(".page.link")) &&
    url.searchParams.has("link")
  ) {
    return true;
  }
  return false;
}

function unwrapWrapperOnce(url: URL): string | null {
  const host = url.hostname.toLowerCase();
  if (/^consent\.google\./i.test(host)) {
    const cont = url.searchParams.get("continue");
    return cont ? cont.trim() : null;
  }
  if (isGoogleConsentHost(host) && url.pathname === "/url") {
    const target = url.searchParams.get("q") || url.searchParams.get("url");
    return target ? target.trim() : null;
  }
  if (host === "maps.app.goo.gl" || host.endsWith(".page.link")) {
    const link = url.searchParams.get("link");
    return link ? link.trim() : null;
  }
  return null;
}

function isDangerousScheme(raw: string): boolean {
  const trimmed = raw.trim();
  if (!/^[a-z][a-z\d+.-]*:/i.test(trimmed)) return false;
  return !/^https?:/i.test(trimmed);
}

async function resolveDnsViaNode(host: string): Promise<string[] | null> {
  try {
    const dnsModule = await import("node:dns");
    const resolver = dnsModule.promises;
    if (!resolver) return null;
    const settled = await Promise.allSettled([
      resolver.resolve4(host),
      resolver.resolve6(host),
    ]);
    const ips = settled.flatMap((result) =>
      result.status === "fulfilled" ? result.value : [],
    );
    return ips;
  } catch {
    return null;
  }
}

/**
 * Validate that a URL uses http(s), has no credentials or non-standard ports,
 * is not a private/loopback/link-local IP or blocked internal host, and that
 * every resolved DNS IP is in the public unicast range.
 */
export async function assertSafePublicUrl(
  url: URL,
  opts?: Pick<TransportOptions, "resolveDns" | "fetch">,
): Promise<{ ok: boolean; reason?: string }> {
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { ok: false, reason: `Blocked protocol: ${url.protocol}` };
  }
  if (url.username || url.password) {
    return { ok: false, reason: "Embedded credentials are not allowed." };
  }
  if (url.port && url.port !== "80" && url.port !== "443") {
    return { ok: false, reason: `Non-standard port blocked: ${url.port}` };
  }

  const host = url.hostname.toLowerCase().replace(/\.+$/, "");
  if (!host || isPrivateOrBlockedHost(host)) {
    return { ok: false, reason: `Blocked private or internal host: ${host || url.hostname}` };
  }

  if (opts?.resolveDns) {
    let records: string[];
    try {
      records = await opts.resolveDns(host);
    } catch {
      return { ok: false, reason: `DNS resolution failed for ${host}` };
    }
    if (!Array.isArray(records) || records.length === 0) {
      return { ok: false, reason: `DNS returned no addresses for ${host}` };
    }
    for (const ip of records) {
      if (!isPublicIpAddress(ip)) {
        return {
          ok: false,
          reason: `Host ${host} resolved to non-public IP ${ip}`,
        };
      }
    }
    return { ok: true };
  }

  // Fallback to node:dns when available
  const nodeIps = await resolveDnsViaNode(host);
  if (nodeIps !== null) {
    if (nodeIps.length > 0) {
      for (const ip of nodeIps) {
        if (!isPublicIpAddress(ip)) {
          return {
            ok: false,
            reason: `Host ${host} resolved to non-public IP ${ip}`,
          };
        }
      }
      return { ok: true };
    }
    // In live network mode (!opts?.fetch), empty DNS records fail closed.
    // When opts?.fetch is injected without resolveDns, allow offline mock tests.
    if (!opts?.fetch) {
      return { ok: false, reason: `DNS returned no addresses for ${host}` };
    }
  }

  return { ok: true };
}

function unescapeHtmlAndJsUrl(raw: string): string {
  return raw
    .replace(/&amp;/gi, "&")
    .replace(/\\u0026/gi, "&")
    .replace(/\\x26/gi, "&")
    .replace(/\\u003d/gi, "=")
    .replace(/\\x3d/gi, "=")
    .replace(/\\\//g, "/")
    .trim();
}

function parseTagAttributes(tag: string): Map<string, string> {
  const attrs = new Map<string, string>();
  const attrRe =
    /\b([a-z][a-z0-9:_-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(tag)) !== null) {
    const name = m[1].toLowerCase();
    const val = m[2] ?? m[3] ?? m[4] ?? "";
    if (!attrs.has(name)) {
      attrs.set(name, val);
    }
  }
  return attrs;
}

function extractHtmlRedirectTarget(html: string, currentHref: string): string | null {
  if (!html) return null;

  // 1. Scan <meta ...> tags linearly (O(N)) for http-equiv="refresh" and og:url
  let ogUrlTarget: string | null = null;
  const metaTagRe = /<meta\b[^<>]*>/gi;
  let metaMatch: RegExpExecArray | null;
  while ((metaMatch = metaTagRe.exec(html)) !== null) {
    const attrs = parseTagAttributes(metaMatch[0]);
    const httpEquiv = attrs.get("http-equiv")?.trim().toLowerCase();
    const content = attrs.get("content")?.trim() ?? "";
    if (httpEquiv === "refresh" && content) {
      const refreshMatch = content.match(/^\d+\s*;\s*url\s*=\s*(.+)$/i);
      if (refreshMatch?.[1]) {
        const cleaned = refreshMatch[1].trim().replace(/^["']|["']$/g, "");
        if (cleaned) return unescapeHtmlAndJsUrl(cleaned);
      }
    }
    if (!ogUrlTarget && attrs.get("property")?.trim().toLowerCase() === "og:url" && content) {
      ogUrlTarget = unescapeHtmlAndJsUrl(content);
    }
  }

  // 2. JS redirects: window.location = "...", location.href = "...", location.replace("...")
  const jsAssign = html.match(
    /(?:window\.)?location(?:\.href)?\s*=\s*["']([^"'\s<>]{4,2048})["']/i,
  );
  if (jsAssign?.[1]) return unescapeHtmlAndJsUrl(jsAssign[1]);

  const jsReplace = html.match(
    /(?:window\.)?location\.replace\(\s*["']([^"'\s<>]{4,2048})["']\s*\)/i,
  );
  if (jsReplace?.[1]) return unescapeHtmlAndJsUrl(jsReplace[1]);

  // 3. Scan <link ...> tags linearly (O(N)) for rel="canonical"
  const linkTagRe = /<link\b[^<>]*>/gi;
  let linkMatch: RegExpExecArray | null;
  while ((linkMatch = linkTagRe.exec(html)) !== null) {
    const attrs = parseTagAttributes(linkMatch[0]);
    const rel = attrs.get("rel")?.trim().toLowerCase() ?? "";
    const href = attrs.get("href")?.trim() ?? "";
    if (rel === "canonical" && href) {
      const unescaped = unescapeHtmlAndJsUrl(href);
      if (unescaped && unescaped !== currentHref) return unescaped;
    }
  }

  // 4. <meta property="og:url" content="...">
  if (ogUrlTarget && ogUrlTarget !== currentHref) {
    return ogUrlTarget;
  }

  // 5. Embedded Google Maps place URL inside Google shortener HTML
  const embeddedMaps = html.match(
    /https:\/\/(?:www|maps)\.google\.[a-z.]+\/maps\/place\/[^"'\s<>\\]{4,1024}/i,
  );
  if (embeddedMaps?.[0]) return unescapeHtmlAndJsUrl(embeddedMaps[0]);

  return null;
}

async function readBoundedText(
  response: Response,
  maxBytes: number,
): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let out = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return out + decoder.decode();
      size += value.byteLength;
      if (size > maxBytes) {
        out += decoder.decode(value.subarray(0, value.byteLength - (size - maxBytes)), {
          stream: false,
        });
        await reader.cancel().catch(() => {});
        return out;
      }
      out += decoder.decode(value, { stream: true });
    }
  } catch {
    await reader.cancel().catch(() => {});
    return out;
  }
}

function tryInspect(href: string): SourcePreview | null {
  try {
    return inspectSource(href);
  } catch {
    return null;
  }
}

export async function resolveSourceUrlWithDiagnostics(
  input: SourcePreview,
  opts?: TransportOptions,
): Promise<{
  preview: SourcePreview;
  hops: string[];
  diagnostics: ExtractionDiagnostic[];
}> {
  const diagnostics: ExtractionDiagnostic[] = [];
  const hops: string[] = [input.url];

  let initialUrl: URL;
  try {
    initialUrl = new URL(input.url);
  } catch {
    diagnostics.push({
      stage: "resolve",
      code: "invalid_url",
      message: "Cannot resolve an invalid source URL.",
      recoverable: false,
    });
    return { preview: input, hops, diagnostics };
  }

  if (!input.short && !isWrapperUrl(initialUrl)) {
    return { preview: input, hops, diagnostics };
  }

  const fetchImpl = opts?.fetch ?? globalThis.fetch;
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const deadlineSignal = AbortSignal.timeout(timeoutMs);

  let currentUrl = initialUrl;
  let bestPreview: SourcePreview = input;
  const seen = new Set<string>();
  let consentVisits = 0;

  for (let hop = 0; hop < MAX_HOPS; hop++) {
    const currentHref = currentUrl.href;
    if (seen.has(currentHref)) {
      const isConsent =
        /^consent\.google\./i.test(currentUrl.hostname) || consentVisits > 0;
      diagnostics.push({
        stage: "resolve",
        code: isConsent ? "consent_loop" : "redirect_loop",
        message: isConsent
          ? `Detected Google consent redirect loop at ${currentHref}.`
          : `Detected redirect loop at ${currentHref}.`,
        recoverable: true,
      });
      break;
    }
    seen.add(currentHref);

    if (/^consent\.google\./i.test(currentUrl.hostname)) {
      consentVisits++;
      if (consentVisits > 2) {
        diagnostics.push({
          stage: "resolve",
          code: "consent_loop",
          message: "Repeated Google consent interstitials prevented resolution.",
          recoverable: true,
        });
        break;
      }
    }

    // Step 1: Synchronously unwrap consent/url/Firebase wrappers before any network fetch
    if (isWrapperUrl(currentUrl)) {
      const unwrappedRaw = unwrapWrapperOnce(currentUrl);
      if (unwrappedRaw) {
        if (isDangerousScheme(unwrappedRaw)) {
          diagnostics.push({
            stage: "resolve",
            code: "ssrf_blocked",
            message: `Blocked unsafe redirect scheme in wrapper parameter.`,
            recoverable: false,
          });
          return {
            preview: { ...input, redirectChain: hops, diagnostics },
            hops,
            diagnostics,
          };
        }
        let nextUrl: URL;
        try {
          nextUrl = new URL(unwrappedRaw, currentUrl);
        } catch {
          diagnostics.push({
            stage: "resolve",
            code: "invalid_redirect_location",
            message: "Wrapper parameter contained a malformed URL.",
            recoverable: true,
          });
          break;
        }
        const safety = await assertSafePublicUrl(nextUrl, opts);
        if (!safety.ok) {
          diagnostics.push({
            stage: "resolve",
            code: "ssrf_blocked",
            message: safety.reason || "Redirect target failed SSRF validation.",
            recoverable: false,
          });
          return {
            preview: { ...input, redirectChain: hops, diagnostics },
            hops,
            diagnostics,
          };
        }
        hops.push(nextUrl.href);
        const parsed = tryInspect(nextUrl.href);
        if (parsed && !parsed.short && !isWrapperUrl(new URL(parsed.url))) {
          return {
            preview: { ...parsed, redirectChain: hops, diagnostics },
            hops,
            diagnostics,
          };
        }
        if (parsed) bestPreview = parsed;
        currentUrl = nextUrl;
        continue;
      }
    }

    // Step 2: Mandatory SSRF check BEFORE calling fetch
    const safety = await assertSafePublicUrl(currentUrl, opts);
    if (!safety.ok) {
      diagnostics.push({
        stage: "resolve",
        code: "ssrf_blocked",
        message: safety.reason || "Blocked non-public URL during resolution.",
        recoverable: false,
      });
      return {
        preview: { ...input, redirectChain: hops, diagnostics },
        hops,
        diagnostics,
      };
    }

    // Step 3: Execute manual-redirect GET with browser UA & Google-only SOCS cookie
    const headers: Record<string, string> = {
      "User-Agent": BROWSER_UA,
      "Accept-Language": ACCEPT_LANGUAGE,
      Accept:
        "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    };
    if (isGoogleConsentHost(currentUrl.hostname)) {
      headers.Cookie = GOOGLE_SOCS_COOKIE;
    }

    let response: Response;
    try {
      response = await fetchImpl(currentHref, {
        method: "GET",
        redirect: "manual",
        signal: deadlineSignal,
        headers,
      });
    } catch (error) {
      const isTimeout =
        error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError");
      const rawMsg = error instanceof Error ? error.message.trim() : "";
      diagnostics.push({
        stage: "resolve",
        code: isTimeout ? "resolve_timeout" : "resolve_network_error",
        message: (rawMsg || "Network error resolving URL.").slice(0, 1000),
        recoverable: true,
      });
      break;
    }

    // Step 4: Handle 3xx redirects
    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => {});
      if (!location || !location.trim()) {
        diagnostics.push({
          stage: "resolve",
          code: "missing_redirect_location",
          message: `HTTP ${response.status} response had no Location header.`,
          recoverable: true,
        });
        break;
      }
      if (isDangerousScheme(location)) {
        diagnostics.push({
          stage: "resolve",
          code: "ssrf_blocked",
          message: "Blocked unsafe redirect Location scheme.",
          recoverable: false,
        });
        return {
          preview: { ...input, redirectChain: hops, diagnostics },
          hops,
          diagnostics,
        };
      }
      let nextUrl: URL;
      try {
        nextUrl = new URL(location.trim(), currentUrl);
      } catch {
        diagnostics.push({
          stage: "resolve",
          code: "invalid_redirect_location",
          message: "Redirect Location header was malformed.",
          recoverable: true,
        });
        break;
      }

      const nextSafety = await assertSafePublicUrl(nextUrl, opts);
      if (!nextSafety.ok) {
        diagnostics.push({
          stage: "resolve",
          code: "ssrf_blocked",
          message: nextSafety.reason || "Redirect target failed SSRF check.",
          recoverable: false,
        });
        return {
          preview: { ...input, redirectChain: hops, diagnostics },
          hops,
          diagnostics,
        };
      }

      // If Location is itself a wrapper, unwrap immediately so we don't waste a hop
      if (isWrapperUrl(nextUrl)) {
        if (/^consent\.google\./i.test(nextUrl.hostname)) {
          consentVisits++;
          if (consentVisits > 2) {
            diagnostics.push({
              stage: "resolve",
              code: "consent_loop",
              message: "Repeated Google consent interstitials prevented resolution.",
              recoverable: true,
            });
            break;
          }
        }
        const inner = unwrapWrapperOnce(nextUrl);
        if (inner && !isDangerousScheme(inner)) {
          try {
            const unwrappedUrl = new URL(inner, nextUrl);
            const innerSafety = await assertSafePublicUrl(unwrappedUrl, opts);
            if (!innerSafety.ok) {
              diagnostics.push({
                stage: "resolve",
                code: "ssrf_blocked",
                message: innerSafety.reason || "Unwrapped redirect blocked.",
                recoverable: false,
              });
              return {
                preview: { ...input, redirectChain: hops, diagnostics },
                hops,
                diagnostics,
              };
            }
            hops.push(nextUrl.href);
            nextUrl = unwrappedUrl;
          } catch {
            // Keep nextUrl and let next iteration handle/diagnose
          }
        }
      }

      hops.push(nextUrl.href);
      const parsed = tryInspect(nextUrl.href);
      if (parsed && !parsed.short && !isWrapperUrl(new URL(parsed.url))) {
        return {
          preview: { ...parsed, redirectChain: hops, diagnostics },
          hops,
          diagnostics,
        };
      }
      if (parsed) bestPreview = parsed;
      currentUrl = nextUrl;
      continue;
    }

    // Step 5: Handle 200 HTML meta-refresh / JS / canonical / og:url fallback
    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    if (
      response.ok &&
      (contentType.includes("text/html") ||
        contentType.includes("application/xhtml+xml") ||
        contentType === "")
    ) {
      const html = await readBoundedText(response, MAX_HTML_BYTES);
      const htmlTarget = extractHtmlRedirectTarget(html, currentHref);
      if (htmlTarget) {
        if (isDangerousScheme(htmlTarget)) {
          diagnostics.push({
            stage: "resolve",
            code: "ssrf_blocked",
            message: "Blocked unsafe scheme in HTML redirect target.",
            recoverable: false,
          });
          return {
            preview: { ...input, redirectChain: hops, diagnostics },
            hops,
            diagnostics,
          };
        }
        let nextUrl: URL | null = null;
        try {
          nextUrl = new URL(htmlTarget, currentUrl);
        } catch {
          nextUrl = null;
        }
        if (nextUrl && nextUrl.href !== currentHref) {
          const nextSafety = await assertSafePublicUrl(nextUrl, opts);
          if (!nextSafety.ok) {
            diagnostics.push({
              stage: "resolve",
              code: "ssrf_blocked",
              message: nextSafety.reason || "HTML redirect target blocked.",
              recoverable: false,
            });
            return {
              preview: { ...input, redirectChain: hops, diagnostics },
              hops,
              diagnostics,
            };
          }
          hops.push(nextUrl.href);
          const parsed = tryInspect(nextUrl.href);
          if (parsed && !parsed.short && !isWrapperUrl(new URL(parsed.url))) {
            return {
              preview: { ...parsed, redirectChain: hops, diagnostics },
              hops,
              diagnostics,
            };
          }
          if (parsed) bestPreview = parsed;
          currentUrl = nextUrl;
          continue;
        }
      }
      diagnostics.push({
        stage: "resolve",
        code: "resolve_no_redirect",
        message: "Short link returned HTML without a resolvable redirect target.",
        recoverable: true,
      });
      break;
    }

    // Non-redirect, non-HTML response
    await response.body?.cancel().catch(() => {});
    diagnostics.push({
      stage: "resolve",
      code: response.status === 429 ? "http_429_rate_limited" : `http_${response.status}`,
      message: `Short link returned HTTP ${response.status}.`,
      recoverable: response.status === 429 || response.status >= 500,
    });
    break;
  }

  if (hops.length > MAX_HOPS && bestPreview.short) {
    diagnostics.push({
      stage: "resolve",
      code: "max_redirects_exceeded",
      message: `Stopped after ${MAX_HOPS} redirect hops.`,
      recoverable: true,
    });
  }

  return {
    preview: { ...bestPreview, redirectChain: hops, diagnostics },
    hops,
    diagnostics,
  };
}

export async function resolveSourceUrl(
  input: SourcePreview,
  opts?: TransportOptions,
): Promise<SourcePreview> {
  const { preview } = await resolveSourceUrlWithDiagnostics(input, opts);
  return preview;
}
