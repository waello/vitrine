import { parseHTML } from "linkedom";
import {
  ExtractedMenuItemSchema,
  ExtractedVenueSchema,
  ExtractionResultSchema,
  type ExtractedMenuItem,
  type ExtractedVenue,
  type ExtractionDiagnostic,
  type ExtractionResult,
  type SocialLinks,
  type SourcePlatform,
  type TransportOptions,
  type VenueLanguage,
} from "../schema/venue-ingestion";
import { computeDedupeKeys, mergeVenues } from "../tunisia/dedupe";
import { detectTunisiaLocation } from "../tunisia/geography";
import {
  detectLanguage,
  extractTunisianPhones,
  normalizeMultilingualText,
  normalizeTunisianPhone,
  parseTunisianPrice,
} from "../tunisia/normalize";
import { inferVenueKind } from "../vitrine-maps-public";
import {
  MAX_MENU_DRAFT_ROWS,
  parseMenuTextToItems,
  toExtractedMenuItem,
  type MenuDraftRow,
} from "../vitrine-menu-import";
import {
  inspectSource,
  toCanonicalPlatform,
  type SourcePreview,
} from "../vitrine-source";
import { assertSafePublicUrl } from "../vitrine-source-resolve";
import { extractWebsitePage } from "../vitrine-website-extract";
import { allowedByRobots, parsePublicMenuPdf } from "../vitrine-website-fetch";
import {
  isPrivateOrBlockedHost,
  publicWebsiteUrl,
  stripTrackingParams,
} from "../vitrine-website-url";
import { extractInstagramLink } from "../extractors/instagram";
import {
  convertGoogleDriveToDownloadUrl,
  extractLinkInBio,
  isLinkInBioUrl,
  type DiscoveredLink,
} from "../extractors/linkinbio";
import { extractMapsLink } from "../extractors/maps";
import { resolveInternalOcrRunner } from "../extractors/ocr-node";
import { extractTikTokLink } from "../extractors/tiktok";
import {
  extractMenuHybrid,
  extractMenuWithVision,
} from "../extractors/vision-menu";

const DEFAULT_TIMEOUT_MS = 25_000;
const MAX_HTML_BYTES = 1_600_000;
const MAX_PDF_BYTES = 4_000_000;
const MAX_ROBOTS_BYTES = 128_000;
const MAX_REDIRECT_HOPS = 5;
const MAX_ENRICHMENT_HOPS = 6;
const MAX_MENU_ITEMS = 500;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const WEBSITE_UA = "VitrineImport/1.0";
const ACCEPT_LANGUAGE = "fr-TN,fr;q=0.9,ar;q=0.8,en;q=0.7";
const MAPS_HOST_RE =
  /^(?:maps\.app\.goo\.gl|goo\.gl|share\.google|g\.page|g\.co|(?:www\.|maps\.)?google\.[a-z.]+)$/i;
const ARABIC_CHAR_RE = /[\u0600-\u06FF]/;
const NOISE_ONLY_NAME_RE = /^[^A-Za-z\u00C0-\u024F\u0600-\u06FF]+$/;

function uniqueStrings(values: readonly (string | undefined | null)[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const val of values) {
    const trimmed = typeof val === "string" ? val.trim() : "";
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

function nonEmpty(value: string | null | undefined, maxLen = 2000): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return trimmed ? trimmed.slice(0, maxLen) : undefined;
}

function sanitizeHttpUrl(
  raw: string | null | undefined,
  maxLen = 2048,
): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > maxLen) return undefined;
  if (!/^https?:\/\//i.test(trimmed)) return undefined;
  return trimmed;
}

function isDriveDirectDownloadUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl.trim());
    const host = u.hostname.toLowerCase().replace(/\.+$/, "");
    if (host === "drive.usercontent.google.com") return true;
    if (host === "drive.google.com" && /^\/uc(?:\/|$)/i.test(u.pathname)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function normalizeCurrencyCode(raw: unknown, fallback = "TND"): string {
  if (typeof raw !== "string") return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const upper = trimmed.toUpperCase();
  if (
    upper === "DT" ||
    upper === "D.T" ||
    upper === "D.T." ||
    trimmed === "د.ت" ||
    trimmed === "د.ت." ||
    trimmed === "دينار"
  ) {
    return "TND";
  }
  if (trimmed === "€" || upper === "EURO") return "EUR";
  if (trimmed === "$" || upper === "US$") return "USD";
  if (trimmed === "£") return "GBP";
  if (/^[A-Z]{3,6}$/.test(upper)) return upper;
  return fallback;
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

function collectSecretTokens(opts?: TransportOptions): string[] {
  const env = typeof process !== "undefined" ? process.env : undefined;
  const rawTokens: (string | undefined)[] = [
    opts?.igSessionId,
    opts?.visionApiKey,
    opts?.googlePlacesApiKey,
    opts?.sidecarToken,
    env?.VITRINE_IG_SESSIONID,
    env?.GOOGLE_PLACES_API_KEY,
    env?.VITRINE_SIDECAR_TOKEN,
    env?.VITRINE_VISION_API_KEY,
    env?.GEMINI_API_KEY,
    env?.OPENAI_API_KEY,
    env?.ANTHROPIC_API_KEY,
    ...collectUrlSecrets(opts?.visionBaseUrl),
    ...collectUrlSecrets(env?.VITRINE_VISION_BASE_URL),
    ...collectUrlSecrets(env?.OPENAI_BASE_URL),
    ...collectUrlSecrets(opts?.socialProxyUrl),
    ...collectUrlSecrets(env?.VITRINE_SOCIAL_PROXY_URL),
    ...collectUrlSecrets(opts?.sidecarUrl),
    ...(opts?.sidecarUrls ?? []).flatMap((u) => collectUrlSecrets(u)),
  ];
  return uniqueStrings(rawTokens)
    .filter((token) => token.length >= 4)
    .sort((a, b) => b.length - a.length);
}

function redactSecrets(message: string, secrets: readonly string[]): string {
  let out = message;
  for (const secret of secrets) {
    if (secret && secret.length >= 4) {
      out = out.split(secret).join("[REDACTED]");
    }
  }
  return out;
}

function sanitizeDiagnostic(
  d: ExtractionDiagnostic,
  secrets: readonly string[],
): ExtractionDiagnostic {
  const stage = (d.stage || "orchestrator").trim().slice(0, 80) || "orchestrator";
  const code = (d.code || "unknown_error").trim().slice(0, 80) || "unknown_error";
  const rawMsg =
    typeof d.message === "string"
      ? redactSecrets(d.message.trim(), secrets).trim()
      : "";
  const message = (rawMsg || `${stage}: ${code}`).slice(0, 1000);
  const rawHint =
    typeof d.hint === "string" ? redactSecrets(d.hint.trim(), secrets).trim() : "";
  const hint = rawHint ? rawHint.slice(0, 500) : undefined;
  return {
    stage,
    code,
    message,
    recoverable: Boolean(d.recoverable),
    ...(hint ? { hint } : {}),
  };
}

function dedupeDiagnostics(
  diags: readonly ExtractionDiagnostic[],
): ExtractionDiagnostic[] {
  const out: ExtractionDiagnostic[] = [];
  const seen = new Set<string>();
  for (const d of diags) {
    const key = `${d.stage}|${d.code}|${d.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(d);
  }
  return out;
}

function normalizeVisitKey(rawUrl: string): string {
  try {
    const u = stripTrackingParams(new URL(rawUrl.trim()));
    u.hash = "";
    const pathname = u.pathname.replace(/\/+$/, "") || "/";
    return `${u.hostname.toLowerCase().replace(/^www\./, "")}${pathname}${u.search}`;
  } catch {
    return rawUrl.trim().toLowerCase();
  }
}

function isDangerousScheme(raw: string): boolean {
  const trimmed = raw.trim();
  if (!/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return false;
  return !/^https?:/i.test(trimmed);
}

function looksLikeHtmlBody(text: string): boolean {
  const sample = text.trimStart().slice(0, 256).toLowerCase();
  return (
    sample.startsWith("<!doctype html") ||
    sample.startsWith("<html") ||
    sample.startsWith("<head") ||
    sample.startsWith("<body")
  );
}

function hasPdfMagicHeader(bytes: Uint8Array): boolean {
  if (bytes.length < 5) return false;
  // "%PDF-"
  return (
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  );
}

function parseHtmlLangAttribute(html: string): VenueLanguage | undefined {
  const match = html.slice(0, 2048).match(/<html\b[^>]*\blang\s*=\s*["']?([a-zA-Z-]{2,10})/i);
  if (!match?.[1]) return undefined;
  const primary = match[1].toLowerCase().split("-")[0];
  if (primary === "ar" || primary === "fr" || primary === "en") return primary;
  return undefined;
}

function fallbackNameFromUrl(rawUrl: string, fallback: string): string {
  try {
    const u = new URL(rawUrl);
    const segments = u.pathname.split("/").filter(Boolean);
    const slug = segments[segments.length - 1];
    if (slug && !/^(?:index|home|menu|carte|file|view|uc)$/i.test(slug) && !/\.pdf$/i.test(slug)) {
      const cleaned = decodeURIComponent(slug)
        .replace(/[-_.]+/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      if (cleaned.length >= 2) {
        return cleaned.replace(/\b[a-z]/g, (c) => c.toUpperCase()).slice(0, 120);
      }
    }
    const hostLabel = u.hostname
      .replace(/^www\./i, "")
      .split(".")[0]
      ?.replace(/[-_]+/g, " ")
      .trim();
    if (hostLabel && hostLabel.length >= 2) {
      return hostLabel.replace(/\b[a-z]/g, (c) => c.toUpperCase()).slice(0, 120);
    }
  } catch {
    // Fallback below
  }
  return fallback;
}

function cleanSocialLinks(raw?: SocialLinks): SocialLinks {
  const out: SocialLinks = {};
  if (!raw) return out;
  if (raw.instagram?.trim()) out.instagram = raw.instagram.trim().slice(0, 2048);
  if (raw.tiktok?.trim()) out.tiktok = raw.tiktok.trim().slice(0, 2048);
  if (raw.facebook?.trim()) out.facebook = raw.facebook.trim().slice(0, 2048);
  if (raw.whatsapp?.trim()) out.whatsapp = raw.whatsapp.trim().slice(0, 2048);
  if (raw.linkinbio?.trim()) out.linkinbio = raw.linkinbio.trim().slice(0, 2048);
  if (raw.website?.trim()) out.website = raw.website.trim().slice(0, 2048);
  if (raw.orderingUrls?.length) {
    const cleaned = uniqueStrings(raw.orderingUrls).map((u) => u.slice(0, 2048));
    if (cleaned.length) out.orderingUrls = cleaned;
  }
  return out;
}

function mergeSocialLinks(base: SocialLinks, incoming?: SocialLinks): SocialLinks {
  if (!incoming) return cleanSocialLinks(base);
  const orderingUrls = uniqueStrings([
    ...(base.orderingUrls ?? []),
    ...(incoming.orderingUrls ?? []),
  ]);
  return cleanSocialLinks({
    instagram: base.instagram || incoming.instagram,
    tiktok: base.tiktok || incoming.tiktok,
    facebook: base.facebook || incoming.facebook,
    whatsapp: base.whatsapp || incoming.whatsapp,
    linkinbio: base.linkinbio || incoming.linkinbio,
    website: base.website || incoming.website,
    ...(orderingUrls.length ? { orderingUrls } : {}),
  });
}

async function readStreamBounded(
  response: Response,
  maxBytes: number,
  binary: boolean,
): Promise<{ text: string; bytes: Uint8Array | null; oversized: boolean }> {
  if (!response.body) return { text: "", bytes: null, oversized: false };
  const cl = Number(response.headers.get("content-length"));
  if (Number.isFinite(cl) && cl > maxBytes) {
    await response.body.cancel().catch(() => {});
    return { text: "", bytes: null, oversized: true };
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        if (binary) {
          const out = new Uint8Array(size);
          let offset = 0;
          for (const chunk of chunks) {
            out.set(chunk, offset);
            offset += chunk.length;
          }
          return { text: "", bytes: out, oversized: false };
        }
        return { text: text + decoder.decode(), bytes: null, oversized: false };
      }
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => {});
        return { text: "", bytes: null, oversized: true };
      }
      if (binary) chunks.push(value);
      else text += decoder.decode(value, { stream: true });
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  }
}

interface RobotsPolicy {
  allowAll: boolean;
  text: string;
}

interface FetchedDoc {
  url: URL;
  text: string;
  bytes: Uint8Array | null;
  mime: string;
  status: number;
}

function parseJsonMenuItems(
  rawJson: string,
  sourceUrl: string,
  defaultCurrency = "TND",
): { items: ExtractedMenuItem[]; currency: string } {
  const safeDefault = normalizeCurrencyCode(defaultCurrency, "TND");
  try {
    const data = JSON.parse(rawJson) as unknown;
    const rows: MenuDraftRow[] = [];
    const seen = new Set<string>();
    let currency = safeDefault;

    const visit = (node: unknown, currentCategory: string, depth: number) => {
      if (depth > 8 || rows.length >= MAX_MENU_DRAFT_ROWS || node == null) return;
      if (Array.isArray(node)) {
        for (const child of node) visit(child, currentCategory, depth + 1);
        return;
      }
      if (typeof node === "object") {
        const rec = node as Record<string, unknown>;
        const cat =
          typeof rec.category === "string" && rec.category.trim()
            ? rec.category.trim()
            : typeof rec.category_name === "string" && rec.category_name.trim()
              ? rec.category_name.trim()
              : currentCategory;

        if (
          typeof rec.name === "string" &&
          rec.name.trim() &&
          (typeof rec.price === "number" || typeof rec.price === "string")
        ) {
          const itemCurrency = normalizeCurrencyCode(rec.currency, currency);
          const parsed = parseTunisianPrice(String(rec.price), {
            defaultCurrency: itemCurrency,
            allowBare: true,
          });
          if (parsed && parsed.priceMillimes > 0) {
            const key = `${normalizeMultilingualText(rec.name)}:${parsed.priceMillimes}`;
            if (!seen.has(key)) {
              seen.add(key);
              currency = normalizeCurrencyCode(parsed.currency, itemCurrency);
              rows.push({
                name: rec.name.trim().slice(0, 120),
                price: parsed.priceMillimes,
                category: cat.slice(0, 60),
                details:
                  typeof rec.description === "string"
                    ? rec.description.trim().slice(0, 220)
                    : "",
              });
            }
          }
        }

        const nextCat =
          typeof rec.name === "string" &&
          (Array.isArray(rec.items) ||
            Array.isArray(rec.products) ||
            Array.isArray(rec.dishes))
            ? rec.name.trim()
            : cat;
        for (const val of Object.values(rec)) {
          if (val && typeof val === "object") visit(val, nextCat, depth + 1);
        }
      }
    };

    visit(data, "Menu", 0);
    const finalCurrency = normalizeCurrencyCode(currency, safeDefault);
    return {
      items: rows.map((row) =>
        toExtractedMenuItem(row, {
          currency: finalCurrency,
          sourceUrl,
          confidence: 0.9,
        }),
      ),
      currency: finalCurrency,
    };
  } catch {
    return { items: [], currency: safeDefault };
  }
}

interface WebsiteFetchResult {
  ok: boolean;
  name?: string;
  address?: string;
  phone?: string;
  description?: string;
  currency: string;
  menu: ExtractedMenuItem[];
  menuUrl?: string;
  canonicalUrl: string;
  photos: string[];
  reviews: string[];
  socialLinks: SocialLinks;
  menuImages: string[];
  discoveredMapsUrls: string[];
  discoveredLibUrls: string[];
  geoTextSample?: string;
  htmlLangHint?: VenueLanguage;
  diagnostics: ExtractionDiagnostic[];
}

class OrchestratorWebsiteLoader {
  private readonly robotsCache = new Map<string, Promise<RobotsPolicy>>();
  private readonly opts: TransportOptions | undefined;
  private readonly deadlineAt: number;
  private readonly secrets: readonly string[];

  constructor(
    opts: TransportOptions | undefined,
    deadlineAt: number,
    secrets: readonly string[] = [],
  ) {
    this.opts = opts;
    this.deadlineAt = deadlineAt;
    this.secrets = secrets;
  }

  private remainingMs(): number {
    return Math.max(50, this.deadlineAt - Date.now());
  }

  private async getRobotsPolicy(
    originUrl: URL,
    diagnostics: ExtractionDiagnostic[],
  ): Promise<RobotsPolicy> {
    const key = originUrl.origin;
    const cached = this.robotsCache.get(key);
    if (cached) return cached;

    const promise = this.fetchRobotsPolicy(originUrl, diagnostics);
    this.robotsCache.set(key, promise);
    return promise;
  }

  private async fetchRobotsPolicy(
    originUrl: URL,
    diagnostics: ExtractionDiagnostic[],
  ): Promise<RobotsPolicy> {
    const fetchImpl = this.opts?.fetch ?? globalThis.fetch;
    let current = new URL("/robots.txt", originUrl.origin);
    const seen = new Set<string>();

    for (let hop = 0; hop < MAX_REDIRECT_HOPS; hop++) {
      if (Date.now() >= this.deadlineAt) {
        return { allowAll: true, text: "" };
      }
      if (seen.has(current.href)) {
        return { allowAll: true, text: "" };
      }
      seen.add(current.href);

      const safety = await assertSafePublicUrl(current, this.opts);
      if (!safety.ok) {
        diagnostics.push({
          stage: "security",
          code: safety.reason?.includes("resolved to non-public IP")
            ? "dns_rebind_blocked"
            : "ssrf_blocked",
          message: safety.reason || "Blocked unsafe host during robots.txt check.",
          recoverable: false,
        });
        return { allowAll: false, text: "User-agent: *\nDisallow: /" };
      }

      let response: Response;
      try {
        response = await fetchImpl(current.href, {
          method: "GET",
          redirect: "manual",
          signal: AbortSignal.timeout(this.remainingMs()),
          headers: {
            Accept: "text/plain,*/*;q=0.1",
            "User-Agent": WEBSITE_UA,
          },
        });
      } catch (error) {
        const isTimeout =
          error instanceof Error &&
          (error.name === "TimeoutError" || error.name === "AbortError");
        if (isTimeout) {
          diagnostics.push({
            stage: "robots",
            code: "timeout",
            message: `Timed out fetching robots.txt for ${originUrl.origin}.`,
            recoverable: true,
          });
        }
        return { allowAll: true, text: "" };
      }

      if (REDIRECT_STATUSES.has(response.status)) {
        const location = response.headers.get("location");
        await response.body?.cancel().catch(() => {});
        if (!location) return { allowAll: true, text: "" };
        if (isDangerousScheme(location)) {
          return { allowAll: true, text: "" };
        }
        let next: URL;
        try {
          next = new URL(location.trim(), current);
        } catch {
          return { allowAll: true, text: "" };
        }
        const nextSafety = await assertSafePublicUrl(next, this.opts);
        if (!nextSafety.ok) {
          diagnostics.push({
            stage: "security",
            code: nextSafety.reason?.includes("resolved to non-public IP")
              ? "dns_rebind_blocked"
              : "ssrf_blocked",
            message: nextSafety.reason || "Blocked SSRF redirect in robots.txt.",
            recoverable: false,
          });
          return { allowAll: false, text: "User-agent: *\nDisallow: /" };
        }
        if (next.pathname !== "/robots.txt") {
          return { allowAll: true, text: "" };
        }
        current = next;
        continue;
      }

      if (response.status >= 400 && response.status < 500) {
        await response.body?.cancel().catch(() => {});
        return { allowAll: true, text: "" };
      }
      if (response.status >= 500) {
        await response.body?.cancel().catch(() => {});
        diagnostics.push({
          stage: "robots",
          code: `robots_http_${response.status}`,
          message: `robots.txt returned HTTP ${response.status}; tolerating per RFC 9309.`,
          recoverable: true,
        });
        return { allowAll: true, text: "" };
      }

      const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
      if (
        contentType &&
        !contentType.startsWith("text/plain") &&
        contentType.includes("html")
      ) {
        await response.body?.cancel().catch(() => {});
        diagnostics.push({
          stage: "robots",
          code: "robots_html_ignored",
          message: "robots.txt returned HTML instead of text/plain; treating as allow-all.",
          recoverable: true,
        });
        return { allowAll: true, text: "" };
      }

      try {
        const { text, oversized } = await readStreamBounded(
          response,
          MAX_ROBOTS_BYTES,
          false,
        );
        if (oversized || looksLikeHtmlBody(text)) {
          return { allowAll: true, text: "" };
        }
        return { allowAll: false, text };
      } catch {
        return { allowAll: true, text: "" };
      }
    }

    return { allowAll: true, text: "" };
  }

  private async isAllowedByRobots(
    target: URL,
    diagnostics: ExtractionDiagnostic[],
  ): Promise<{ allowed: boolean; ssrfBlocked: boolean }> {
    const policy = await this.getRobotsPolicy(target, diagnostics);
    const hasSsrf = diagnostics.some(
      (d) => d.code === "ssrf_blocked" || d.code === "dns_rebind_blocked",
    );
    if (hasSsrf) return { allowed: false, ssrfBlocked: true };
    if (policy.allowAll) return { allowed: true, ssrfBlocked: false };
    return {
      allowed: allowedByRobots(policy.text, target.pathname + target.search),
      ssrfBlocked: false,
    };
  }

  private async fetchDocument(
    initialUrl: URL,
    diagnostics: ExtractionDiagnostic[],
  ): Promise<FetchedDoc | null> {
    const fetchImpl = this.opts?.fetch ?? globalThis.fetch;
    let current = stripTrackingParams(initialUrl);
    current.hash = "";
    const seen = new Set<string>();

    for (let hop = 0; hop < MAX_REDIRECT_HOPS; hop++) {
      if (Date.now() >= this.deadlineAt) {
        diagnostics.push({
          stage: "website_fetch",
          code: "timeout",
          message: `Timed out fetching ${current.href}.`,
          recoverable: true,
        });
        return null;
      }

      if (seen.has(current.href)) {
        diagnostics.push({
          stage: "website_fetch",
          code: "cycle_detected",
          message: `Redirect loop detected at ${current.href}.`,
          recoverable: true,
        });
        return null;
      }
      seen.add(current.href);

      const safety = await assertSafePublicUrl(current, this.opts);
      if (!safety.ok) {
        diagnostics.push({
          stage: "security",
          code: safety.reason?.includes("resolved to non-public IP")
            ? "dns_rebind_blocked"
            : "ssrf_blocked",
          message: safety.reason || `Blocked non-public host: ${current.hostname}`,
          recoverable: false,
        });
        return null;
      }

      const robotsCheck = await this.isAllowedByRobots(current, diagnostics);
      if (robotsCheck.ssrfBlocked) return null;
      if (!robotsCheck.allowed) {
        diagnostics.push({
          stage: "robots",
          code: "robots_disallowed",
          message: `robots.txt disallows automated access to ${current.href}.`,
          recoverable: false,
        });
        return null;
      }

      let response: Response;
      try {
        response = await fetchImpl(current.href, {
          method: "GET",
          redirect: "manual",
          signal: AbortSignal.timeout(this.remainingMs()),
          headers: {
            "User-Agent": WEBSITE_UA,
            "Accept-Language": ACCEPT_LANGUAGE,
            Accept:
              "text/html,application/xhtml+xml,application/pdf,application/json;q=0.9,*/*;q=0.5",
          },
        });
      } catch (error) {
        const isTimeout =
          error instanceof Error &&
          (error.name === "TimeoutError" || error.name === "AbortError");
        diagnostics.push({
          stage: "website_fetch",
          code: isTimeout ? "timeout" : "fetch_network_error",
          message:
            error instanceof Error && error.message
              ? redactSecrets(error.message, this.secrets).slice(0, 300)
              : `Network error fetching ${current.href}.`,
          recoverable: true,
        });
        return null;
      }

      if (REDIRECT_STATUSES.has(response.status)) {
        const location = response.headers.get("location");
        await response.body?.cancel().catch(() => {});
        if (!location || !location.trim()) return null;
        if (isDangerousScheme(location)) {
          diagnostics.push({
            stage: "security",
            code: "ssrf_blocked",
            message: "Blocked redirect to unsafe URL scheme.",
            recoverable: false,
          });
          return null;
        }
        let next: URL;
        try {
          next = new URL(location.trim(), current);
        } catch {
          return null;
        }
        const nextSafety = await assertSafePublicUrl(next, this.opts);
        if (!nextSafety.ok) {
          diagnostics.push({
            stage: "security",
            code: nextSafety.reason?.includes("resolved to non-public IP")
              ? "dns_rebind_blocked"
              : "ssrf_blocked",
            message: nextSafety.reason || `Blocked SSRF redirect to ${next.hostname}.`,
            recoverable: false,
          });
          return null;
        }
        current = stripTrackingParams(next);
        current.hash = "";
        continue;
      }

      if (response.status >= 400) {
        await response.body?.cancel().catch(() => {});
        const code =
          response.status === 404
            ? "not_found"
            : response.status === 429
              ? "http_429"
              : `http_${response.status}`;
        const msg =
          response.status === 404
            ? `Website returned HTTP 404 (not found) for ${current.href}.`
            : response.status === 429
              ? `Website returned HTTP 429 (rate limited) for ${current.href}.`
              : `Website returned HTTP ${response.status} for ${current.href}.`;
        diagnostics.push({
          stage: "website_fetch",
          code,
          message: msg,
          recoverable: response.status === 429 || response.status >= 500,
        });
        return null;
      }

      const rawType = response.headers.get("content-type") ?? "";
      const mime = rawType.split(";")[0].trim().toLowerCase();
      const contentDisp = response.headers.get("content-disposition") ?? "";
      const hasPdfDisposition = /filename\*?=(?:UTF-8''|"?)[^";\r\n]*\.pdf(?:["\s;]|$)/i.test(
        contentDisp,
      );
      const isPdf =
        mime === "application/pdf" ||
        (mime === "application/octet-stream" &&
          (/\.pdf(?:$|\?)/i.test(current.href) ||
            isDriveDirectDownloadUrl(current.href) ||
            hasPdfDisposition)) ||
        (mime === "" && (/\.pdf(?:$|\?)/i.test(current.href) || hasPdfDisposition));
      const isJson = mime === "application/json" || mime.endsWith("+json");
      const isHtml =
        mime === "" || mime === "text/html" || mime === "application/xhtml+xml";

      if (!isPdf && !isJson && !isHtml) {
        await response.body?.cancel().catch(() => {});
        diagnostics.push({
          stage: "website_fetch",
          code: "unsupported_content_type",
          message: `Unsupported content type "${mime}" at ${current.href}.`,
          recoverable: false,
        });
        return null;
      }

      const maxBytes = isPdf ? MAX_PDF_BYTES : MAX_HTML_BYTES;
      try {
        const { text, bytes, oversized } = await readStreamBounded(
          response,
          maxBytes,
          isPdf,
        );
        if (oversized) {
          diagnostics.push({
            stage: "website_fetch",
            code: "response_too_large",
            message: `Response from ${current.href} exceeded ${maxBytes} byte limit and was aborted.`,
            recoverable: false,
          });
          return null;
        }
        return {
          url: current,
          text,
          bytes,
          mime: mime || (isPdf ? "application/pdf" : "text/html"),
          status: response.status,
        };
      } catch (error) {
        const isTimeout =
          error instanceof Error &&
          (error.name === "TimeoutError" || error.name === "AbortError");
        diagnostics.push({
          stage: "website_fetch",
          code: isTimeout ? "timeout" : "body_read_failed",
          message:
            error instanceof Error && error.message
              ? redactSecrets(error.message, this.secrets).slice(0, 300)
              : `Failed reading response body from ${current.href}.`,
          recoverable: true,
        });
        return null;
      }
    }

    diagnostics.push({
      stage: "website_fetch",
      code: "max_redirects_exceeded",
      message: `Exceeded ${MAX_REDIRECT_HOPS} redirects fetching ${initialUrl.href}.`,
      recoverable: true,
    });
    return null;
  }

  private scanExtraLinksFromHtml(
    html: string,
    base: URL,
  ): { mapsUrls: string[]; libUrls: string[]; geoTextSample: string } {
    const mapsUrls: string[] = [];
    const libUrls: string[] = [];
    const seenMaps = new Set<string>();
    const seenLib = new Set<string>();
    const textChunks: string[] = [];
    let textLen = 0;
    try {
      const { document } = parseHTML(html);
      for (const el of document.querySelectorAll("address, footer, p, h1, h2")) {
        if (textLen >= 2000) break;
        const txt = nonEmpty(el.textContent, 300);
        if (txt) {
          textChunks.push(txt);
          textLen += txt.length + 1;
        }
      }
      for (const a of document.querySelectorAll("a[href]")) {
        const href = a.getAttribute("href")?.trim();
        if (!href || href.startsWith("#") || isDangerousScheme(href)) continue;
        let resolved: URL;
        try {
          resolved = new URL(href, base);
        } catch {
          continue;
        }
        if (resolved.protocol !== "https:" && resolved.protocol !== "http:") continue;
        const host = resolved.hostname.toLowerCase();
        if (isPrivateOrBlockedHost(host)) continue;

        if (MAPS_HOST_RE.test(host)) {
          const isGoogle = /^(?:www\.|maps\.)?google\.[a-z.]+$/i.test(host);
          if (
            !isGoogle ||
            resolved.pathname.toLowerCase().startsWith("/maps") ||
            resolved.searchParams.has("cid") ||
            resolved.searchParams.has("ftid")
          ) {
            if (!seenMaps.has(resolved.href)) {
              seenMaps.add(resolved.href);
              mapsUrls.push(resolved.href);
            }
            continue;
          }
        }
        if (isLinkInBioUrl(resolved)) {
          const cleaned = stripTrackingParams(resolved);
          cleaned.hash = "";
          if (!seenLib.has(cleaned.href)) {
            seenLib.add(cleaned.href);
            libUrls.push(cleaned.href);
          }
        }
      }
    } catch {
      // Ignore DOM scan failure
    }
    return { mapsUrls, libUrls, geoTextSample: textChunks.join("\n").slice(0, 2000) };
  }

  async extractWebsite(
    rawUrl: string,
    visitedUrls: Set<string>,
  ): Promise<WebsiteFetchResult> {
    const diagnostics: ExtractionDiagnostic[] = [];
    let targetUrl: URL;
    try {
      const upgraded = rawUrl.trim().replace(/^http:/i, "https:");
      targetUrl = stripTrackingParams(new URL(upgraded));
      targetUrl.hash = "";
    } catch {
      diagnostics.push({
        stage: "website_fetch",
        code: "invalid_url",
        message: "Invalid website URL.",
        recoverable: false,
      });
      return {
        ok: false,
        currency: "TND",
        menu: [],
        canonicalUrl: rawUrl,
        photos: [],
        reviews: [],
        socialLinks: {},
        menuImages: [],
        discoveredMapsUrls: [],
        discoveredLibUrls: [],
        diagnostics,
      };
    }

    // Validate against publicWebsiteUrl unless it's a Drive download URL
    const isDriveDownload = isDriveDirectDownloadUrl(targetUrl.href);
    const validated = isDriveDownload ? targetUrl : publicWebsiteUrl(targetUrl.href);
    if (!validated) {
      diagnostics.push({
        stage: "security",
        code: "ssrf_blocked",
        message: "Website URL is invalid or points to a blocked/non-public host.",
        recoverable: false,
      });
      return {
        ok: false,
        currency: "TND",
        menu: [],
        canonicalUrl: rawUrl,
        photos: [],
        reviews: [],
        socialLinks: {},
        menuImages: [],
        discoveredMapsUrls: [],
        discoveredLibUrls: [],
        diagnostics,
      };
    }

    const home = await this.fetchDocument(validated, diagnostics);
    if (!home) {
      return {
        ok: false,
        currency: "TND",
        menu: [],
        canonicalUrl: validated.href,
        photos: [],
        reviews: [],
        socialLinks: {},
        menuImages: [],
        discoveredMapsUrls: [],
        discoveredLibUrls: [],
        diagnostics,
      };
    }

    // 1. Direct PDF document
    if (home.bytes) {
      if (!hasPdfMagicHeader(home.bytes)) {
        diagnostics.push({
          stage: "pdf",
          code: "pdf_parse_failed",
          message: `Invalid or corrupted PDF header at ${home.url.href}.`,
          recoverable: false,
        });
        return {
          ok: false,
          currency: "TND",
          menu: [],
          menuUrl: home.url.href,
          canonicalUrl: home.url.href,
          photos: [],
          reviews: [],
          socialLinks: {},
          menuImages: [],
          discoveredMapsUrls: [],
          discoveredLibUrls: [],
          diagnostics,
        };
      }
      const parsedPdf = await parsePublicMenuPdf(home.bytes, "");
      const menu = parsedPdf.menu.map((row) =>
        toExtractedMenuItem(row, {
          currency: parsedPdf.currency || "TND",
          sourceUrl: home.url.href,
          confidence: 0.85,
        }),
      );
      if (menu.length === 0) {
        diagnostics.push({
          stage: "pdf",
          code: "pdf_parse_failed",
          message: `PDF at ${home.url.href} could not be parsed or contained no extractable menu items.`,
          recoverable: false,
        });
        return {
          ok: false,
          currency: parsedPdf.currency || "TND",
          menu: [],
          menuUrl: home.url.href,
          canonicalUrl: home.url.href,
          photos: [],
          reviews: [],
          socialLinks: {},
          menuImages: [],
          discoveredMapsUrls: [],
          discoveredLibUrls: [],
          diagnostics,
        };
      }
      return {
        ok: true,
        currency: parsedPdf.currency || "TND",
        menu: menu.slice(0, MAX_MENU_ITEMS),
        menuUrl: home.url.href,
        canonicalUrl: home.url.href,
        photos: [],
        reviews: [],
        socialLinks: {},
        menuImages: [],
        discoveredMapsUrls: [],
        discoveredLibUrls: [],
        diagnostics,
      };
    }

    // 2. Direct JSON menu API (e.g. foodbooking.com/api/fb/*)
    if (home.mime === "application/json" || home.mime.endsWith("+json")) {
      const jsonMenu = parseJsonMenuItems(home.text, home.url.href, "TND");
      return {
        ok: jsonMenu.items.length > 0,
        currency: jsonMenu.currency,
        menu: jsonMenu.items.slice(0, MAX_MENU_ITEMS),
        menuUrl: home.url.href,
        canonicalUrl: home.url.href,
        photos: [],
        reviews: [],
        socialLinks: {},
        menuImages: [],
        discoveredMapsUrls: [],
        discoveredLibUrls: [],
        diagnostics,
      };
    }

    // 3. HTML Page
    const htmlLangHint = parseHtmlLangAttribute(home.text);
    const page = extractWebsitePage(home.text, home.url);
    const extraLinks = this.scanExtraLinksFromHtml(home.text, home.url);

    const discoveredMapsUrls = [...extraLinks.mapsUrls];
    const discoveredLibUrls = [...extraLinks.libUrls];
    if (page.socialLinks.linkinbio && !discoveredLibUrls.includes(page.socialLinks.linkinbio)) {
      discoveredLibUrls.push(page.socialLinks.linkinbio);
    }

    // Build secondary link list: same-origin menu/review/gallery + 1-hop off-domain menu/PDF links
    const sameOriginHrefs = uniqueStrings([
      ...page.menuLinks.slice(0, 3),
      ...(!page.menu.length && !page.menuImages.length && home.url.pathname !== "/"
        ? [`${home.url.origin}/`]
        : []),
      ...page.reviewLinks.slice(0, 1),
      ...(page.photos.length < 4 ? page.galleryLinks.slice(0, 1) : []),
    ]);

    const offDomainDirectHrefs: string[] = [];
    for (const href of page.offDomainMenuLinks.slice(0, 3)) {
      if (isLinkInBioUrl(href)) {
        const driveDl = convertGoogleDriveToDownloadUrl(href);
        if (driveDl) {
          offDomainDirectHrefs.push(driveDl);
        } else if (!discoveredLibUrls.includes(href)) {
          discoveredLibUrls.push(href);
        }
      } else {
        offDomainDirectHrefs.push(href);
      }
    }

    const secondaryCandidates = uniqueStrings([
      ...sameOriginHrefs,
      ...offDomainDirectHrefs,
    ]).filter((href) => {
      const key = normalizeVisitKey(href);
      if (visitedUrls.has(key)) return false;
      visitedUrls.add(key);
      return true;
    });

    type PageLike = {
      menu: MenuDraftRow[];
      currency: string;
      menuUrl: string;
      menuImages: string[];
      photos: { url: string; source: string; alt: string }[];
      reviews: { excerpt: string; source: string }[];
      orderingLink?: string;
      socialLinks?: SocialLinks;
    };

    const allPages: PageLike[] = [page];

    for (const href of secondaryCandidates) {
      if (Date.now() >= this.deadlineAt) break;
      const candUrl = isDriveDirectDownloadUrl(href)
        ? new URL(href)
        : publicWebsiteUrl(href);
      if (!candUrl) continue;

      const secDiagnostics: ExtractionDiagnostic[] = [];
      const doc = await this.fetchDocument(candUrl, secDiagnostics);
      diagnostics.push(...secDiagnostics);
      if (!doc) continue;

      if (doc.bytes) {
        if (!hasPdfMagicHeader(doc.bytes)) {
          diagnostics.push({
            stage: "pdf",
            code: "pdf_parse_failed",
            message: `Corrupted PDF linked at ${doc.url.href}.`,
            recoverable: false,
          });
          continue;
        }
        const parsedPdf = await parsePublicMenuPdf(doc.bytes, page.currency);
        if (parsedPdf.menu.length === 0) {
          diagnostics.push({
            stage: "pdf",
            code: "pdf_parse_failed",
            message: `PDF at ${doc.url.href} yielded no extractable menu items.`,
            recoverable: false,
          });
          continue;
        }
        allPages.push({
          menu: parsedPdf.menu,
          currency: parsedPdf.currency || page.currency || "TND",
          menuUrl: doc.url.href,
          menuImages: [],
          photos: [],
          reviews: [],
        });
        continue;
      }

      if (doc.mime === "application/json" || doc.mime.endsWith("+json")) {
        const jsonRes = parseJsonMenuItems(doc.text, doc.url.href, page.currency || "TND");
        if (jsonRes.items.length > 0) {
          allPages.push({
            menu: jsonRes.items.map((item) => ({
              name: item.name,
              price: item.priceMillimes ?? 0,
              category: item.category,
              details: item.details ?? "",
              ...(item.priceText ? { priceText: item.priceText } : {}),
              ...(item.variants ? { variants: item.variants } : {}),
            })),
            currency: jsonRes.currency,
            menuUrl: doc.url.href,
            menuImages: [],
            photos: [],
            reviews: [],
          });
        }
        continue;
      }

      const subPage = extractWebsitePage(doc.text, doc.url, page.name, page.currency);
      allPages.push(subPage);
      const subExtra = this.scanExtraLinksFromHtml(doc.text, doc.url);
      for (const m of subExtra.mapsUrls) {
        if (!discoveredMapsUrls.includes(m)) discoveredMapsUrls.push(m);
      }
      for (const l of subExtra.libUrls) {
        if (!discoveredLibUrls.includes(l)) discoveredLibUrls.push(l);
      }
    }

    const bestMenuPage = allPages.reduce(
      (best, cur) => (cur.menu.length > best.menu.length ? cur : best),
      allPages[0],
    );

    const currency = bestMenuPage.currency || page.currency || "TND";
    const menuUrl =
      bestMenuPage.menuUrl ||
      page.menuLinks[0] ||
      page.offDomainMenuLinks[0] ||
      undefined;

    const menuItems = bestMenuPage.menu
      .slice(0, MAX_MENU_ITEMS)
      .map((row) =>
        toExtractedMenuItem(row, {
          currency,
          sourceUrl: menuUrl || home.url.href,
          confidence: 0.85,
        }),
      );

    const mergedSocials = allPages.reduce<SocialLinks>(
      (acc, cur) => mergeSocialLinks(acc, cur.socialLinks),
      cleanSocialLinks(page.socialLinks),
    );
    if (page.orderingLink) {
      mergedSocials.orderingUrls = uniqueStrings([
        ...(mergedSocials.orderingUrls ?? []),
        page.orderingLink,
      ]);
    }
    if (!mergedSocials.website) {
      mergedSocials.website = home.url.href;
    }

    const photos = uniqueStrings(
      allPages.flatMap((p) => p.photos.map((ph) => ph.url)),
    ).slice(0, 10);
    const reviews = uniqueStrings(
      allPages.flatMap((p) => p.reviews.map((r) => r.excerpt)),
    ).slice(0, 6);
    const menuImages = uniqueStrings(allPages.flatMap((p) => p.menuImages)).slice(0, 8);

    return {
      ok: true,
      name: nonEmpty(page.name, 200),
      address: nonEmpty(page.address, 500),
      phone: nonEmpty(page.phone, 40),
      description: nonEmpty(page.description, 2000),
      currency,
      menu: menuItems,
      menuUrl,
      canonicalUrl: home.url.href,
      photos,
      reviews,
      socialLinks: mergedSocials,
      menuImages,
      discoveredMapsUrls,
      discoveredLibUrls,
      ...(extraLinks.geoTextSample ? { geoTextSample: extraLinks.geoTextSample } : {}),
      htmlLangHint,
      diagnostics,
    };
  }
}

function isGenericFallbackName(name: string): boolean {
  const trimmed = name.trim();
  const lower = trimmed.toLowerCase();
  if (!lower) return true;
  if (
    lower === "instagram venue" ||
    lower === "tiktok venue" ||
    lower === "link-in-bio venue" ||
    lower === "website venue" ||
    lower === "linktr.ee" ||
    lower === "linktree" ||
    lower === "taplink.ws" ||
    lower === "taplink" ||
    lower === "me-qr.com" ||
    lower === "me-qr" ||
    lower === "beacons.ai" ||
    lower === "beacons" ||
    lower === "canva.site" ||
    lower === "canva" ||
    lower === "lnksy.me" ||
    lower === "lnksy" ||
    lower === "bio.site" ||
    lower === "heylink.me" ||
    lower === "heylink" ||
    lower === "linkmeasy" ||
    lower === "drive.google.com" ||
    lower === "google drive" ||
    lower === "instagram" ||
    lower === "tiktok"
  ) {
    return true;
  }
  if (/^@[a-z0-9._-]+$/i.test(trimmed)) return true;
  if (/\|\s*(?:linktree|taplink|beacons|heylink|bio\.site|canva)\s*$/i.test(trimmed)) {
    return true;
  }
  return false;
}

function extractHandleFromSocialUrl(rawUrl: string | undefined): string | undefined {
  if (!rawUrl) return undefined;
  try {
    const u = new URL(rawUrl.trim());
    const host = u.hostname.toLowerCase();
    const seg = u.pathname.split("/").filter(Boolean)[0];
    if (!seg) return undefined;
    if (host.includes("tiktok.com")) {
      return seg.replace(/^@/, "");
    }
    if (
      host.includes("instagram.com") &&
      !/^(?:p|reel|reels|tv|share|explore|accounts)$/i.test(seg)
    ) {
      return seg.replace(/^@/, "");
    }
  } catch {
    // Ignore malformed social URL
  }
  return undefined;
}

function isHandleDerivedName(
  name: string,
  handleHints: readonly (string | undefined)[],
): boolean {
  const trimmed = name.trim();
  if (!trimmed) return true;
  if (/^@[a-z0-9._-]+$/i.test(trimmed)) return true;
  const normName = normalizeMultilingualText(trimmed);
  if (!normName) return true;
  for (const hint of handleHints) {
    if (!hint) continue;
    const cleanHandle = hint.trim().replace(/^@/, "");
    if (!cleanHandle) continue;
    const handleAsName = normalizeMultilingualText(
      cleanHandle.replace(/[._-]+/g, " "),
    );
    const handleCompact = normalizeMultilingualText(cleanHandle);
    if (normName === handleAsName || normName === handleCompact) {
      return true;
    }
  }
  return false;
}

function filterValidMenuItems(items: readonly ExtractedMenuItem[]): ExtractedMenuItem[] {
  const out: ExtractedMenuItem[] = [];
  for (const item of items) {
    if (out.length >= MAX_MENU_ITEMS) break;
    if (!item.name || NOISE_ONLY_NAME_RE.test(item.name)) continue;
    const normalizedItem = {
      ...item,
      currency: normalizeCurrencyCode(item.currency, "TND"),
    };
    const parsed = ExtractedMenuItemSchema.safeParse(normalizedItem);
    if (parsed.success) out.push(parsed.data);
  }
  return out;
}

function buildSeedVenueFromLinkInBio(params: {
  sourceUrl: string;
  canonicalUrl: string;
  title?: string;
  description?: string;
  phones: string[];
  addressHints: string[];
  links: DiscoveredLink[];
  menuItems?: ExtractedMenuItem[];
  diagnostics: ExtractionDiagnostic[];
}): { venue: ExtractedVenue; hasFallbackName: boolean } {
  const socialLinks: SocialLinks = {};
  const orderingUrls: string[] = [];
  let menuUrl: string | undefined;

  for (const link of params.links) {
    switch (link.kind) {
      case "instagram":
        socialLinks.instagram ||= link.url;
        break;
      case "tiktok":
        socialLinks.tiktok ||= link.url;
        break;
      case "facebook":
        socialLinks.facebook ||= link.url;
        break;
      case "whatsapp":
        socialLinks.whatsapp ||= link.url;
        break;
      case "website":
        socialLinks.website ||= link.url;
        break;
      case "ordering":
        orderingUrls.push(link.url);
        break;
      case "pdf":
        menuUrl ||= link.url;
        break;
      case "menu":
        menuUrl ||= link.url;
        break;
      default:
        break;
    }
  }
  if (orderingUrls.length) socialLinks.orderingUrls = uniqueStrings(orderingUrls);
  socialLinks.linkinbio = isLinkInBioUrl(params.canonicalUrl)
    ? params.canonicalUrl
    : params.sourceUrl.trim();

  const hasExplicitTitle = Boolean(nonEmpty(params.title, 200));
  const name =
    nonEmpty(params.title, 200) ||
    fallbackNameFromUrl(params.sourceUrl, "Link-in-Bio Venue");
  const address = nonEmpty(params.addressHints[0], 500);
  const description = nonEmpty(params.description, 2000);
  const rawPhone = params.phones[0];
  const phone = rawPhone ? normalizeTunisianPhone(rawPhone) ?? rawPhone : undefined;
  const geo = detectTunisiaLocation({
    address,
    text: [name, description, ...params.addressHints].filter(Boolean).join("\n"),
  });
  const menu = filterValidMenuItems(params.menuItems ?? []);
  const language = detectLanguage(
    [name, description, address, ...menu.slice(0, 8).map((m) => m.name)]
      .filter(Boolean)
      .join(" "),
  );

  const draft: ExtractedVenue = {
    name,
    kind: inferVenueKind([], [name, description].filter(Boolean).join(" ")),
    sourceUrl: params.sourceUrl.trim().slice(0, 2048),
    canonicalUrl: params.canonicalUrl.trim().slice(0, 2048),
    platform: "linkinbio",
    ...(description ? { description } : {}),
    ...(address ? { address } : {}),
    ...(geo.governorate ? { governorate: geo.governorate } : {}),
    ...(geo.city ? { city: geo.city } : {}),
    ...(phone ? { phone } : {}),
    language,
    currency: "TND",
    photos: [],
    gallery: [],
    reviews: [],
    socialLinks: cleanSocialLinks(socialLinks),
    ...(menuUrl ? { menuUrl } : {}),
    menu,
    dedupeKeys: [],
    diagnostics: params.diagnostics,
  };
  draft.dedupeKeys = computeDedupeKeys(draft);

  return {
    venue: draft,
    hasFallbackName: !hasExplicitTitle || isGenericFallbackName(name),
  };
}

function buildVenueFromWebsite(params: {
  sourceUrl: string;
  web: WebsiteFetchResult;
}): { venue: ExtractedVenue; hasFallbackName: boolean } {
  const hasExplicitName = Boolean(params.web.name);
  const name =
    params.web.name || fallbackNameFromUrl(params.web.canonicalUrl, "Website Venue");
  const rawPhone =
    params.web.phone ||
    (params.web.geoTextSample ? extractTunisianPhones(params.web.geoTextSample)[0] : undefined);
  const phone = rawPhone ? normalizeTunisianPhone(rawPhone) ?? rawPhone : undefined;
  const geo = detectTunisiaLocation({
    address: params.web.address,
    text: [
      name,
      params.web.description,
      params.web.address,
      params.web.geoTextSample,
    ]
      .filter(Boolean)
      .join("\n"),
  });
  const menu = filterValidMenuItems(params.web.menu);
  const sample = [
    name,
    params.web.description,
    params.web.address,
    ...menu.slice(0, 10).map((m) => m.name),
  ]
    .filter(Boolean)
    .join(" ");
  let language = detectLanguage(sample);
  if (params.web.htmlLangHint) {
    if (params.web.htmlLangHint === "ar" && ARABIC_CHAR_RE.test(sample)) {
      language = "ar";
    } else if (params.web.htmlLangHint === "en" && !ARABIC_CHAR_RE.test(sample)) {
      language = "en";
    } else if (params.web.htmlLangHint === "fr" && !ARABIC_CHAR_RE.test(sample)) {
      language = "fr";
    }
  }

  const draft: ExtractedVenue = {
    name,
    kind: inferVenueKind([], [name, params.web.description].filter(Boolean).join(" ")),
    sourceUrl: params.sourceUrl.trim().slice(0, 2048),
    canonicalUrl: params.web.canonicalUrl.trim().slice(0, 2048),
    platform: "website",
    ...(params.web.description ? { description: params.web.description } : {}),
    ...(params.web.address ? { address: params.web.address } : {}),
    ...(geo.governorate ? { governorate: geo.governorate } : {}),
    ...(geo.city ? { city: geo.city } : {}),
    ...(phone ? { phone } : {}),
    language,
    currency: normalizeCurrencyCode(params.web.currency, "TND"),
    photos: params.web.photos,
    gallery: params.web.menuImages,
    reviews: params.web.reviews,
    socialLinks: cleanSocialLinks(params.web.socialLinks),
    ...(params.web.menuUrl ? { menuUrl: params.web.menuUrl } : {}),
    menu,
    dedupeKeys: [],
    diagnostics: params.web.diagnostics,
  };
  draft.dedupeKeys = computeDedupeKeys(draft);

  return {
    venue: draft,
    hasFallbackName: !hasExplicitName || isGenericFallbackName(name),
  };
}

function smartMergeVenue(
  base: ExtractedVenue,
  incoming: ExtractedVenue,
  baseHasFallbackName: boolean,
  incomingHasFallbackName = false,
): ExtractedVenue {
  const merged = mergeVenues(base, incoming);
  // Preserve primary identity fields strictly
  merged.platform = base.platform;
  merged.sourceUrl = base.sourceUrl;
  merged.canonicalUrl = base.canonicalUrl;

  // Upgrade fallback handle/slug name & kind when incoming (e.g. Maps or named Website) has a real name
  if (
    baseHasFallbackName &&
    !incomingHasFallbackName &&
    incoming.name &&
    !isGenericFallbackName(incoming.name)
  ) {
    merged.name = incoming.name;
    merged.kind = incoming.kind;
  }

  // Ensure menu cap
  if (merged.menu.length > MAX_MENU_ITEMS) {
    merged.menu = merged.menu.slice(0, MAX_MENU_ITEMS);
  }
  merged.socialLinks = cleanSocialLinks(merged.socialLinks);
  merged.dedupeKeys = computeDedupeKeys(merged);
  return merged;
}

async function runOcrOnCandidateImages(
  imageUrls: readonly string[],
  currency: string,
  deadlineAt: number,
  opts: TransportOptions,
  diagnostics: ExtractionDiagnostic[],
  secrets: readonly string[] = [],
): Promise<ExtractedMenuItem[]> {
  const candidates = uniqueStrings(imageUrls).slice(0, 4);
  if (!candidates.length) return [];

  // Validate each candidate image URL for SSRF before passing to OCR
  const safeImages: string[] = [];
  for (const img of candidates) {
    try {
      const parsed = new URL(img);
      const safety = await assertSafePublicUrl(parsed, opts);
      if (safety.ok) {
        safeImages.push(parsed.href);
      } else {
        diagnostics.push({
          stage: "security",
          code: safety.reason?.includes("resolved to non-public IP")
            ? "dns_rebind_blocked"
            : "ssrf_blocked",
          message: safety.reason || `Blocked unsafe OCR image URL: ${img.slice(0, 120)}`,
          recoverable: true,
        });
      }
    } catch {
      // Skip malformed image URL
    }
  }
  if (!safeImages.length) return [];

  // 1. Custom injectable ocrRunner (100% Worker-pure, zero Node imports)
  if (opts.ocrRunner) {
    const items: ExtractedMenuItem[] = [];
    const seen = new Set<string>();
    for (const imgUrl of safeImages) {
      if (Date.now() >= deadlineAt) break;
      try {
        const transcript = await opts.ocrRunner(imgUrl);
        if (typeof transcript !== "string" || !transcript.trim()) continue;
        const parsed = parseMenuTextToItems(transcript, {
          defaultCurrency: currency || "TND",
          allowBare: true,
          sourceUrl: imgUrl,
          confidence: 0.7,
        });
        for (const item of parsed) {
          if (items.length >= MAX_MENU_ITEMS) break;
          if (!item.name || NOISE_ONLY_NAME_RE.test(item.name)) continue;
          const key = `${normalizeMultilingualText(item.name)}:${item.priceMillimes ?? item.priceText ?? ""}`;
          if (seen.has(key)) continue;
          seen.add(key);
          items.push(item);
        }
      } catch (error) {
        diagnostics.push({
          stage: "ocr",
          code: "ocr_runner_failed",
          message:
            error instanceof Error && error.message
              ? redactSecrets(error.message, secrets).slice(0, 300)
              : `OCR runner failed on ${imgUrl}.`,
          recoverable: true,
        });
      }
    }
    return filterValidMenuItems(items);
  }

  // 2. Dynamic Node OCR fallback (bundler-invisible so Worker builds never bundle tesseract.js)
  if (typeof process !== "undefined" && Boolean(process.versions?.node)) {
    try {
      const spec = ["..", "extractors", "ocr-node"].join("/");
      const ocrMod = (await import(
        /* @vite-ignore */ spec
      )) as typeof import("../extractors/ocr-node");
      const res = await ocrMod.extractMenuFromImages(safeImages, {
        fetch: opts.fetch,
        resolveDns: opts.resolveDns,
        timeoutMs: Math.max(100, deadlineAt - Date.now()),
        tnd: true,
      });
      diagnostics.push(...res.diagnostics);
      return filterValidMenuItems(res.items);
    } catch (error) {
      diagnostics.push({
        stage: "ocr",
        code: "ocr_node_unavailable",
        message:
          error instanceof Error && error.message
            ? redactSecrets(error.message, secrets).slice(0, 300)
            : "Node OCR runtime could not be loaded.",
        recoverable: true,
      });
      return [];
    }
  }

  // 3. Worker runtime without ocrRunner
  diagnostics.push({
    stage: "ocr",
    code: "ocr_unavailable_in_worker",
    message:
      "Local Tesseract OCR is unavailable in Worker runtime; configure visionApiKey or provide an ocrRunner.",
    recoverable: true,
  });
  return [];
}

function extractMapsUrlsFromText(text: string | undefined): string[] {
  if (!text) return [];
  const matches = text.match(
    /https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|share\.google|g\.page|(?:www\.|maps\.)?google\.[a-z.]+\/maps)[^\s<>"{}|\\^`[\]]*/gi,
  );
  if (!matches) return [];
  return uniqueStrings(
    matches.map((m) => m.replace(/[.,;:!?)\]}"']+$/, "")),
  );
}

export async function extractSource(
  rawInput: string,
  opts?: TransportOptions,
): Promise<ExtractionResult> {
  const startedAt = Date.now();
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const deadlineAt = startedAt + timeoutMs;
  const attemptedStrategies: string[] = [];
  const diagnostics: ExtractionDiagnostic[] = [];
  const secrets = collectSecretTokens(opts);

  const remainingMs = () => Math.max(50, deadlineAt - Date.now());
  const subOpts = (): TransportOptions => ({
    ...opts,
    timeoutMs: remainingMs(),
  });

  const finish = (
    ok: boolean,
    venue: ExtractedVenue | null,
  ): ExtractionResult => {
    const cleanDiags = dedupeDiagnostics(
      diagnostics.map((d) => sanitizeDiagnostic(d, secrets)),
    );
    const safeResult = ExtractionResultSchema.safeParse({
      ok,
      venue,
      diagnostics: cleanDiags,
      attemptedStrategies: uniqueStrings(attemptedStrategies),
      durationMs: Math.max(0, Date.now() - startedAt),
    });
    if (safeResult.success) return safeResult.data;

    return ExtractionResultSchema.parse({
      ok: false,
      venue: null,
      diagnostics: [
        ...cleanDiags,
        sanitizeDiagnostic(
          {
            stage: "validate",
            code: "result_schema_validation_failed",
            message: safeResult.error.issues
              .map((i) => `${i.path.join(".")}: ${i.message}`)
              .join("; ")
              .slice(0, 500),
            recoverable: false,
          },
          secrets,
        ),
      ],
      attemptedStrategies: uniqueStrings(attemptedStrategies),
      durationMs: Math.max(0, Date.now() - startedAt),
    });
  };

  try {
    // STEP 1: Fail-closed input parsing (0 fetches on invalid input)
    let parsed: SourcePreview;
    try {
      parsed = inspectSource(rawInput);
    } catch (error) {
      attemptedStrategies.push("parse");
      diagnostics.push({
        stage: "parse",
        code: "invalid_url",
        message:
          error instanceof Error && error.message
            ? redactSecrets(error.message, secrets).slice(0, 300)
            : "Invalid or unsupported venue URL.",
        recoverable: false,
      });
      return finish(false, null);
    }

    // STEP 1B: Fail-closed pre-flight SSRF & DNS rebinding check BEFORE any fetch
    let initialUrl: URL;
    try {
      initialUrl = new URL(parsed.url);
    } catch {
      attemptedStrategies.push("parse");
      diagnostics.push({
        stage: "parse",
        code: "invalid_url",
        message: "Parsed source URL is malformed.",
        recoverable: false,
      });
      return finish(false, null);
    }

    const preflight = await assertSafePublicUrl(initialUrl, opts);
    if (!preflight.ok) {
      attemptedStrategies.push("security_preflight");
      diagnostics.push({
        stage: "security",
        code: preflight.reason?.includes("resolved to non-public IP")
          ? "dns_rebind_blocked"
          : "ssrf_blocked",
        message: preflight.reason || "Blocked unsafe or non-public URL.",
        recoverable: false,
      });
      return finish(false, null);
    }

    // Shared orchestration state
    const visitedUrls = new Set<string>();
    const markVisited = (u: string | undefined) => {
      if (!u) return;
      visitedUrls.add(normalizeVisitKey(u));
    };
    const hasVisited = (u: string): boolean => visitedUrls.has(normalizeVisitKey(u));

    markVisited(parsed.url);
    if (/^https?:\/\//i.test(rawInput.trim())) {
      markVisited(rawInput.trim());
    }

    const websiteLoader = new OrchestratorWebsiteLoader(opts, deadlineAt, secrets);
    const platform: SourcePlatform =
      parsed.canonicalPlatform ?? toCanonicalPlatform(parsed.platform);

    let venue: ExtractedVenue | null = null;
    let baseHasFallbackName = false;
    let htmlLangHint: VenueLanguage | undefined;
    const candidateMenuImages: string[] = [];
    const libQueue: string[] = [];
    const mapsQueue: string[] = [];
    const menuAndWebQueue: string[] = [];

    const enqueueUnique = (queue: string[], url: string | undefined, front = false) => {
      if (!url || !url.trim()) return;
      const trimmed = url.trim();
      if (queue.includes(trimmed)) return;
      if (front) queue.unshift(trimmed);
      else queue.push(trimmed);
    };

    // STEP 2: Primary platform extraction
    if (platform === "google_maps") {
      attemptedStrategies.push("primary_google_maps");
      const mapsRes = await extractMapsLink(rawInput, subOpts());
      attemptedStrategies.push(...mapsRes.attemptedStrategies);
      diagnostics.push(...mapsRes.diagnostics);
      if (!mapsRes.ok || !mapsRes.venue) {
        return finish(false, null);
      }
      venue = mapsRes.venue;
      markVisited(venue.canonicalUrl);
    } else if (platform === "instagram") {
      attemptedStrategies.push("primary_instagram");
      const igRes = await extractInstagramLink(rawInput, subOpts());
      attemptedStrategies.push(...igRes.attemptedStrategies);
      diagnostics.push(...igRes.diagnostics);
      if (!igRes.ok || !igRes.venue) {
        return finish(false, null);
      }
      venue = igRes.venue;
      markVisited(venue.canonicalUrl);
      markVisited(venue.socialLinks.instagram);
      baseHasFallbackName =
        isGenericFallbackName(venue.name) ||
        isHandleDerivedName(venue.name, [
          parsed.handle,
          extractHandleFromSocialUrl(venue.socialLinks.instagram),
        ]);
      candidateMenuImages.push(...venue.gallery, ...venue.photos);
      for (const mUrl of extractMapsUrlsFromText(venue.description)) {
        enqueueUnique(mapsQueue, mUrl);
      }
    } else if (platform === "tiktok") {
      attemptedStrategies.push("primary_tiktok");
      const ttRes = await extractTikTokLink(rawInput, subOpts());
      attemptedStrategies.push(...ttRes.attemptedStrategies);
      diagnostics.push(...ttRes.diagnostics);
      if (!ttRes.ok || !ttRes.venue) {
        return finish(false, null);
      }
      venue = ttRes.venue;
      markVisited(venue.canonicalUrl);
      markVisited(venue.socialLinks.tiktok);
      baseHasFallbackName =
        isGenericFallbackName(venue.name) ||
        isHandleDerivedName(venue.name, [
          parsed.handle,
          extractHandleFromSocialUrl(venue.socialLinks.tiktok),
        ]);
      candidateMenuImages.push(...venue.gallery, ...venue.photos);
      for (const mUrl of extractMapsUrlsFromText(venue.description)) {
        enqueueUnique(mapsQueue, mUrl);
      }
    } else if (platform === "linkinbio" && !isDriveDirectDownloadUrl(parsed.url)) {
      attemptedStrategies.push("primary_linkinbio");
      const libRes = await extractLinkInBio(parsed.url, subOpts());
      diagnostics.push(...libRes.diagnostics);

      const hasAnySignal =
        libRes.links.length > 0 ||
        libRes.phones.length > 0 ||
        (libRes.menuItems && libRes.menuItems.length > 0) ||
        Boolean(libRes.title);

      if (!hasAnySignal) {
        return finish(false, null);
      }

      const seeded = buildSeedVenueFromLinkInBio({
        sourceUrl: rawInput,
        canonicalUrl: libRes.canonicalUrl || parsed.url,
        title: libRes.title,
        description: libRes.description,
        phones: libRes.phones,
        addressHints: libRes.addressHints,
        links: libRes.links,
        menuItems: libRes.menuItems,
        diagnostics: [],
      });
      venue = seeded.venue;
      baseHasFallbackName = seeded.hasFallbackName;
      // Only mark canonicalUrl visited if it is NOT an unfetched destination URL discovered via 302 redirect
      if (
        libRes.canonicalUrl &&
        !libRes.links.some((l) => normalizeVisitKey(l.url) === normalizeVisitKey(libRes.canonicalUrl!))
      ) {
        markVisited(libRes.canonicalUrl);
      }

      for (const link of libRes.links) {
        if (link.kind === "maps") enqueueUnique(mapsQueue, link.url);
        else if (link.kind === "pdf") enqueueUnique(menuAndWebQueue, link.url, true);
        else if (link.kind === "menu" || link.kind === "ordering") {
          enqueueUnique(menuAndWebQueue, link.url);
        } else if (link.kind === "website") {
          enqueueUnique(menuAndWebQueue, link.url);
        } else if (link.kind === "linkinbio") {
          enqueueUnique(libQueue, link.url);
        }
      }
    } else {
      // platform === "website" OR direct Google Drive /uc download URL
      attemptedStrategies.push(
        isDriveDirectDownloadUrl(parsed.url) ? "primary_drive_pdf" : "primary_website",
      );
      const webRes = await websiteLoader.extractWebsite(parsed.url, visitedUrls);
      diagnostics.push(...webRes.diagnostics);
      if (!webRes.ok) {
        return finish(false, null);
      }
      htmlLangHint = webRes.htmlLangHint;
      const seeded = buildVenueFromWebsite({
        sourceUrl: rawInput,
        web: webRes,
      });
      venue = seeded.venue;
      venue.platform = platform;
      baseHasFallbackName = seeded.hasFallbackName;
      markVisited(webRes.canonicalUrl);
      candidateMenuImages.push(...webRes.menuImages);
      for (const lUrl of webRes.discoveredLibUrls) enqueueUnique(libQueue, lUrl);
      for (const mUrl of webRes.discoveredMapsUrls) enqueueUnique(mapsQueue, mUrl);
    }

    if (!venue) {
      return finish(false, null);
    }

    // Seed cross-platform queues from primary venue's discovered links
    if (
      venue.socialLinks.linkinbio &&
      !hasVisited(venue.socialLinks.linkinbio)
    ) {
      if (isDriveDirectDownloadUrl(venue.socialLinks.linkinbio)) {
        enqueueUnique(menuAndWebQueue, venue.socialLinks.linkinbio, true);
      } else if (isLinkInBioUrl(venue.socialLinks.linkinbio)) {
        enqueueUnique(libQueue, venue.socialLinks.linkinbio);
      }
    }
    if (venue.menuUrl) {
      if (isDriveDirectDownloadUrl(venue.menuUrl)) {
        enqueueUnique(menuAndWebQueue, venue.menuUrl, true);
      } else if (isLinkInBioUrl(venue.menuUrl)) {
        const driveDl = convertGoogleDriveToDownloadUrl(venue.menuUrl);
        if (driveDl) enqueueUnique(menuAndWebQueue, driveDl, true);
        else enqueueUnique(libQueue, venue.menuUrl, true);
      } else {
        enqueueUnique(menuAndWebQueue, venue.menuUrl, true);
      }
    }
    if (venue.socialLinks.website && platform !== "website") {
      if (isDriveDirectDownloadUrl(venue.socialLinks.website)) {
        enqueueUnique(menuAndWebQueue, venue.socialLinks.website, true);
      } else if (isLinkInBioUrl(venue.socialLinks.website)) {
        enqueueUnique(libQueue, venue.socialLinks.website);
      } else {
        enqueueUnique(menuAndWebQueue, venue.socialLinks.website);
      }
    }
    for (const orderUrl of venue.socialLinks.orderingUrls ?? []) {
      if (isDriveDirectDownloadUrl(orderUrl)) {
        enqueueUnique(menuAndWebQueue, orderUrl, true);
      } else if (isLinkInBioUrl(orderUrl)) {
        enqueueUnique(libQueue, orderUrl);
      } else {
        enqueueUnique(menuAndWebQueue, orderUrl);
      }
    }

    let enrichmentHops = 0;

    // STEP 3A: Unwrap discovered Link-in-Bio / QR / Drive hubs
    while (
      libQueue.length > 0 &&
      enrichmentHops < MAX_ENRICHMENT_HOPS &&
      Date.now() < deadlineAt
    ) {
      const nextLib = libQueue.shift()!;
      if (hasVisited(nextLib)) {
        diagnostics.push({
          stage: "orchestrator",
          code: "cycle_detected",
          message: `Skipped already-visited Link-in-Bio URL ${nextLib}.`,
          recoverable: true,
        });
        continue;
      }
      markVisited(nextLib);
      enrichmentHops++;
      attemptedStrategies.push("enrich_linkinbio");

      const libRes = await extractLinkInBio(nextLib, subOpts());
      diagnostics.push(...libRes.diagnostics);

      if (libRes.phones.length > 0 && !normalizeTunisianPhone(venue.phone ?? "")) {
        venue.phone = libRes.phones[0];
      }
      if (libRes.addressHints.length > 0 && !venue.address) {
        venue.address = libRes.addressHints[0];
      }
      if (libRes.menuItems && libRes.menuItems.length > 0 && venue.menu.length === 0) {
        venue.menu = filterValidMenuItems(libRes.menuItems);
      }

      const discoveredSocials: SocialLinks = {};
      const discoveredOrders: string[] = [];
      for (const link of libRes.links) {
        switch (link.kind) {
          case "pdf":
            enqueueUnique(menuAndWebQueue, link.url, true);
            venue.menuUrl ||= link.url;
            break;
          case "menu":
            enqueueUnique(menuAndWebQueue, link.url);
            venue.menuUrl ||= link.url;
            break;
          case "ordering":
            discoveredOrders.push(link.url);
            enqueueUnique(menuAndWebQueue, link.url);
            break;
          case "website":
            discoveredSocials.website ||= link.url;
            enqueueUnique(menuAndWebQueue, link.url);
            break;
          case "maps":
            enqueueUnique(mapsQueue, link.url);
            break;
          case "instagram":
            discoveredSocials.instagram ||= link.url;
            break;
          case "tiktok":
            discoveredSocials.tiktok ||= link.url;
            break;
          case "facebook":
            discoveredSocials.facebook ||= link.url;
            break;
          case "whatsapp":
            discoveredSocials.whatsapp ||= link.url;
            break;
          case "linkinbio":
            if (hasVisited(link.url)) {
              diagnostics.push({
                stage: "orchestrator",
                code: "cycle_detected",
                message: `Cross-platform hub cycle detected at ${link.url}.`,
                recoverable: true,
              });
            } else {
              enqueueUnique(libQueue, link.url);
            }
            break;
          default:
            break;
        }
      }
      if (discoveredOrders.length) discoveredSocials.orderingUrls = discoveredOrders;
      venue.socialLinks = mergeSocialLinks(venue.socialLinks, discoveredSocials);
    }

    // STEP 3B: Enrich from discovered Google Maps link (when primary is not Google Maps)
    while (
      mapsQueue.length > 0 &&
      platform !== "google_maps" &&
      enrichmentHops < MAX_ENRICHMENT_HOPS &&
      Date.now() < deadlineAt
    ) {
      const nextMaps = mapsQueue.shift()!;
      if (hasVisited(nextMaps)) {
        diagnostics.push({
          stage: "orchestrator",
          code: "cycle_detected",
          message: `Skipped already-visited Maps URL ${nextMaps}.`,
          recoverable: true,
        });
        continue;
      }
      markVisited(nextMaps);
      enrichmentHops++;
      attemptedStrategies.push("enrich_google_maps");

      const mapsRes = await extractMapsLink(nextMaps, subOpts());
      diagnostics.push(...mapsRes.diagnostics);
      if (mapsRes.ok && mapsRes.venue) {
        venue = smartMergeVenue(venue, mapsRes.venue, baseHasFallbackName);
        if (mapsRes.venue.name && !isGenericFallbackName(mapsRes.venue.name)) {
          baseHasFallbackName = false;
        }
        markVisited(mapsRes.venue.canonicalUrl);
        candidateMenuImages.push(...mapsRes.venue.gallery, ...mapsRes.venue.photos);

        // Enqueue newly discovered website/menu/linkinbio targets from Maps (only if unvisited)
        if (mapsRes.venue.menuUrl && !hasVisited(mapsRes.venue.menuUrl)) {
          if (isDriveDirectDownloadUrl(mapsRes.venue.menuUrl)) {
            enqueueUnique(menuAndWebQueue, mapsRes.venue.menuUrl, true);
          } else if (isLinkInBioUrl(mapsRes.venue.menuUrl)) {
            const dl = convertGoogleDriveToDownloadUrl(mapsRes.venue.menuUrl);
            if (dl) enqueueUnique(menuAndWebQueue, dl, true);
            else enqueueUnique(libQueue, mapsRes.venue.menuUrl);
          } else {
            enqueueUnique(menuAndWebQueue, mapsRes.venue.menuUrl, true);
          }
        }
        if (
          mapsRes.venue.socialLinks.website &&
          !hasVisited(mapsRes.venue.socialLinks.website)
        ) {
          if (isDriveDirectDownloadUrl(mapsRes.venue.socialLinks.website)) {
            enqueueUnique(menuAndWebQueue, mapsRes.venue.socialLinks.website, true);
          } else if (isLinkInBioUrl(mapsRes.venue.socialLinks.website)) {
            enqueueUnique(libQueue, mapsRes.venue.socialLinks.website);
          } else {
            enqueueUnique(menuAndWebQueue, mapsRes.venue.socialLinks.website);
          }
        }
        if (
          mapsRes.venue.socialLinks.linkinbio &&
          !hasVisited(mapsRes.venue.socialLinks.linkinbio)
        ) {
          if (isDriveDirectDownloadUrl(mapsRes.venue.socialLinks.linkinbio)) {
            enqueueUnique(menuAndWebQueue, mapsRes.venue.socialLinks.linkinbio, true);
          } else {
            enqueueUnique(libQueue, mapsRes.venue.socialLinks.linkinbio);
          }
        }
        break; // One Maps enrichment is enough
      }
    }

    // Drain any new Link-in-Bio discovered via Maps (bounded by hop budget)
    while (
      libQueue.length > 0 &&
      venue.menu.length === 0 &&
      enrichmentHops < MAX_ENRICHMENT_HOPS &&
      Date.now() < deadlineAt
    ) {
      const nextLib = libQueue.shift()!;
      if (hasVisited(nextLib)) {
        diagnostics.push({
          stage: "orchestrator",
          code: "cycle_detected",
          message: `Skipped cyclic Link-in-Bio URL ${nextLib}.`,
          recoverable: true,
        });
        continue;
      }
      markVisited(nextLib);
      enrichmentHops++;
      attemptedStrategies.push("enrich_linkinbio");
      const libRes = await extractLinkInBio(nextLib, subOpts());
      diagnostics.push(...libRes.diagnostics);
      for (const link of libRes.links) {
        if (link.kind === "pdf") enqueueUnique(menuAndWebQueue, link.url, true);
        else if (link.kind === "menu" || link.kind === "ordering" || link.kind === "website") {
          enqueueUnique(menuAndWebQueue, link.url);
        }
      }
    }

    // STEP 3C: Fetch Website / Menu URL / Direct PDF / FoodBooking when menu is still empty
    while (
      menuAndWebQueue.length > 0 &&
      venue.menu.length === 0 &&
      enrichmentHops < MAX_ENRICHMENT_HOPS &&
      Date.now() < deadlineAt
    ) {
      const targetUrl = menuAndWebQueue.shift()!;
      if (hasVisited(targetUrl)) continue;

      if (isLinkInBioUrl(targetUrl) && !isDriveDirectDownloadUrl(targetUrl)) {
        markVisited(targetUrl);
        const driveDl = convertGoogleDriveToDownloadUrl(targetUrl);
        if (driveDl && driveDl !== targetUrl) {
          if (!hasVisited(driveDl)) {
            enqueueUnique(menuAndWebQueue, driveDl, true);
          }
          continue;
        }
        enrichmentHops++;
        attemptedStrategies.push("enrich_linkinbio");
        const libRes = await extractLinkInBio(targetUrl, subOpts());
        diagnostics.push(...libRes.diagnostics);
        for (const link of libRes.links) {
          if (link.kind === "pdf") enqueueUnique(menuAndWebQueue, link.url, true);
          else if (link.kind === "menu" || link.kind === "ordering" || link.kind === "website") {
            enqueueUnique(menuAndWebQueue, link.url);
          }
        }
        continue;
      }

      markVisited(targetUrl);
      enrichmentHops++;
      attemptedStrategies.push("enrich_website_menu");

      const webRes = await websiteLoader.extractWebsite(targetUrl, visitedUrls);
      diagnostics.push(...webRes.diagnostics);
      if (webRes.menuImages.length > 0) {
        candidateMenuImages.push(...webRes.menuImages);
      }
      if (webRes.discoveredLibUrls.length > 0 && webRes.menu.length === 0) {
        for (const lUrl of webRes.discoveredLibUrls) {
          if (!hasVisited(lUrl)) enqueueUnique(menuAndWebQueue, lUrl);
        }
      }

      if (webRes.ok) {
        const builtWeb = buildVenueFromWebsite({
          sourceUrl: targetUrl,
          web: webRes,
        });
        venue = smartMergeVenue(
          venue,
          builtWeb.venue,
          baseHasFallbackName,
          builtWeb.hasFallbackName,
        );
        if (!builtWeb.hasFallbackName) baseHasFallbackName = false;
        if (webRes.menuUrl && !venue.menuUrl) venue.menuUrl = webRes.menuUrl;
        if (webRes.menu.length > 0) {
          if (webRes.menuUrl) venue.menuUrl = webRes.menuUrl;
          break;
        }
      }
    }

    // STEP 3D: Menu Photo Fallback (OCR vs Vision LLM)
    // Prioritize explicit menuImages (website/carousel), then Maps gallery/photos
    const allCandidateImages = uniqueStrings([
      ...candidateMenuImages,
      ...(platform === "google_maps" ? [...venue.gallery, ...venue.photos] : []),
    ]);

    const hasVisionTarget = Boolean(
      opts?.visionApiKey?.trim() || opts?.visionBaseUrl?.trim(),
    );
    const useHybridMode = opts?.extractionMode === "hybrid";
    const shouldRunPhotoStep =
      allCandidateImages.length > 0 &&
      Date.now() < deadlineAt &&
      (venue.menu.length === 0 ||
        (opts?.visionPreferExtraction === true &&
          (hasVisionTarget || useHybridMode)));

    if (shouldRunPhotoStep) {
      if (useHybridMode) {
        attemptedStrategies.push("enrich_hybrid_ocr_llm");
        const maxImages = Math.max(
          1,
          Math.min(opts?.visionMaxImages ?? 4, 8),
        );
        const ocrRunner = resolveInternalOcrRunner(opts);
        const hybridRes = await extractMenuHybrid(
          allCandidateImages.slice(0, maxImages),
          {
            ocrRunner,
            visionApiKey: opts?.visionApiKey,
            provider: opts?.visionProvider,
            model: opts?.visionModel,
            apiBaseUrl: opts?.visionBaseUrl,
            maxImages,
            menuLanguage: opts?.visionMenuLanguage,
            minConfidence: opts?.visionMinConfidence,
            fetch: opts?.fetch,
            resolveDns: opts?.resolveDns,
            timeoutMs: remainingMs(),
            defaultCurrency: venue.currency || "TND",
          },
        );
        diagnostics.push(...hybridRes.diagnostics);
        if (hybridRes.ocrPhotosProcessed > 0) {
          attemptedStrategies.push("enrich_ocr_menu");
        }
        if (hybridRes.textLlmCalls > 0) {
          attemptedStrategies.push("enrich_text_llm_menu");
        }
        if (hybridRes.visionPhotosAnalyzed > 0) {
          attemptedStrategies.push("enrich_vision_menu");
        }
        if (hybridRes.ok && hybridRes.items.length > 0) {
          const filteredHybrid = filterValidMenuItems(hybridRes.items);
          if (venue.menu.length === 0) {
            venue.menu = filteredHybrid.slice(0, MAX_MENU_ITEMS);
          } else {
            const seenKeys = new Set<string>();
            const mergedMenu = [];
            for (const item of [...filteredHybrid, ...venue.menu]) {
              const key = `${normalizeMultilingualText(item.name)}:${item.priceMillimes ?? ""}`;
              if (seenKeys.has(key)) continue;
              seenKeys.add(key);
              mergedMenu.push(item);
              if (mergedMenu.length >= MAX_MENU_ITEMS) break;
            }
            venue.menu = mergedMenu;
          }
          if (hybridRes.currency && !venue.currency) {
            venue.currency = hybridRes.currency;
          }
        }
      } else {
        // 1. OCR ONLY when opts?.enableOcr === true (NEVER call ocrRunner when enableOcr === false or undefined!)
        if (venue.menu.length === 0 && opts?.enableOcr === true) {
          attemptedStrategies.push("enrich_ocr_menu");
          const ocrItems = await runOcrOnCandidateImages(
            allCandidateImages,
            venue.currency,
            deadlineAt,
            opts,
            diagnostics,
            secrets,
          );
          if (ocrItems.length > 0) {
            venue.menu = ocrItems.slice(0, MAX_MENU_ITEMS);
          }
        }

        // 2. Vision LLM extraction when menu is empty (or visionPreferExtraction is enabled) and Vision LLM is configured
        if (
          (venue.menu.length === 0 || opts?.visionPreferExtraction === true) &&
          hasVisionTarget &&
          Date.now() < deadlineAt
        ) {
          attemptedStrategies.push("enrich_vision_menu");
          const maxImages = Math.max(
            1,
            Math.min(opts?.visionMaxImages ?? 4, 8),
          );
          const visionRes = await extractMenuWithVision(
            allCandidateImages.slice(0, maxImages),
            {
              visionApiKey: opts?.visionApiKey,
              provider: opts?.visionProvider,
              model: opts?.visionModel,
              apiBaseUrl: opts?.visionBaseUrl,
              maxImages,
              menuLanguage: opts?.visionMenuLanguage,
              minConfidence: opts?.visionMinConfidence,
              fetch: opts?.fetch,
              resolveDns: opts?.resolveDns,
              timeoutMs: remainingMs(),
              defaultCurrency: venue.currency || "TND",
            },
          );
          diagnostics.push(...visionRes.diagnostics);
          if (visionRes.ok && visionRes.items.length > 0) {
            const filteredVision = filterValidMenuItems(visionRes.items);
            if (venue.menu.length === 0) {
              venue.menu = filteredVision.slice(0, MAX_MENU_ITEMS);
            } else {
              const seenKeys = new Set<string>();
              const mergedMenu = [];
              for (const item of [...filteredVision, ...venue.menu]) {
                const key = `${normalizeMultilingualText(item.name)}:${item.priceMillimes ?? ""}`;
                if (seenKeys.has(key)) continue;
                seenKeys.add(key);
                mergedMenu.push(item);
                if (mergedMenu.length >= MAX_MENU_ITEMS) break;
              }
              venue.menu = mergedMenu;
            }
            if (visionRes.currency && !venue.currency) {
              venue.currency = visionRes.currency;
            }
          }
        }
      }
    }

    // STEP 4: Final Canonical Tunisia Normalization, Dedupe Keys & Strict Schema Validation
    const normalizedPhone = venue.phone
      ? normalizeTunisianPhone(venue.phone) ?? nonEmpty(venue.phone, 40)
      : undefined;

    const geo = detectTunisiaLocation({
      address: venue.address,
      text: [venue.name, venue.description, venue.address].filter(Boolean).join("\n"),
      latitude: venue.latitude,
      longitude: venue.longitude,
    });

    const langSample = [
      venue.name,
      venue.description,
      venue.address,
      ...venue.menu.slice(0, 10).map((m) => m.name),
    ]
      .filter(Boolean)
      .join(" ");
    let language: VenueLanguage = detectLanguage(langSample);
    if (htmlLangHint) {
      if (htmlLangHint === "ar" && ARABIC_CHAR_RE.test(langSample)) {
        language = "ar";
      } else if (htmlLangHint === "en" && !ARABIC_CHAR_RE.test(langSample)) {
        language = "en";
      } else if (htmlLangHint === "fr" && !ARABIC_CHAR_RE.test(langSample)) {
        language = "fr";
      }
    }

    const finalMenu = filterValidMenuItems(venue.menu).slice(0, MAX_MENU_ITEMS);
    const finalDiagnostics = dedupeDiagnostics(
      diagnostics.map((d) => sanitizeDiagnostic(d, secrets)),
    );

    const finalDraft = {
      name: nonEmpty(venue.name, 200) || fallbackNameFromUrl(rawInput, "Venue"),
      kind: venue.kind,
      sourceUrl: rawInput.trim().slice(0, 2048),
      canonicalUrl: nonEmpty(venue.canonicalUrl, 2048) || parsed.url.slice(0, 2048),
      platform: venue.platform,
      ...(nonEmpty(venue.placeId, 200) ? { placeId: nonEmpty(venue.placeId, 200) } : {}),
      ...(nonEmpty(venue.cid, 64) ? { cid: nonEmpty(venue.cid, 64) } : {}),
      ...(nonEmpty(venue.featureId, 128) ? { featureId: nonEmpty(venue.featureId, 128) } : {}),
      ...(nonEmpty(venue.description, 2000)
        ? { description: nonEmpty(venue.description, 2000) }
        : {}),
      ...(nonEmpty(venue.address, 500) ? { address: nonEmpty(venue.address, 500) } : {}),
      ...(nonEmpty(venue.governorate || geo.governorate || undefined, 80)
        ? { governorate: nonEmpty(venue.governorate || geo.governorate || undefined, 80) }
        : {}),
      ...(nonEmpty(venue.city || geo.city || undefined, 120)
        ? { city: nonEmpty(venue.city || geo.city || undefined, 120) }
        : {}),
      ...(typeof venue.latitude === "number" && Number.isFinite(venue.latitude)
        ? { latitude: venue.latitude }
        : {}),
      ...(typeof venue.longitude === "number" && Number.isFinite(venue.longitude)
        ? { longitude: venue.longitude }
        : {}),
      ...(normalizedPhone ? { phone: normalizedPhone } : {}),
      ...(typeof venue.rating === "number" && Number.isFinite(venue.rating)
        ? { rating: venue.rating }
        : {}),
      ...(typeof venue.reviewCount === "number" && Number.isFinite(venue.reviewCount)
        ? { reviewCount: Math.max(0, Math.round(venue.reviewCount)) }
        : {}),
      language,
      currency: normalizeCurrencyCode(venue.currency, "TND"),
      ...(venue.hours && venue.hours.length > 0 ? { hours: venue.hours } : {}),
      photos: uniqueStrings(
        venue.photos.map((p) => sanitizeHttpUrl(p, 2048)),
      ),
      gallery: uniqueStrings(
        venue.gallery.map((g) => sanitizeHttpUrl(g, 2048)),
      ),
      reviews: uniqueStrings(venue.reviews).map((r) => r.slice(0, 2000)),
      socialLinks: cleanSocialLinks(venue.socialLinks),
      ...(nonEmpty(venue.menuUrl, 2048) ? { menuUrl: nonEmpty(venue.menuUrl, 2048) } : {}),
      menu: finalMenu,
      dedupeKeys: [] as string[],
      diagnostics: finalDiagnostics,
    };

    finalDraft.dedupeKeys = computeDedupeKeys(finalDraft);

    const validated = ExtractedVenueSchema.safeParse(finalDraft);
    if (!validated.success) {
      diagnostics.push({
        stage: "validate",
        code: "venue_schema_validation_failed",
        message: validated.error.issues
          .map((i) => `${i.path.join(".")}: ${i.message}`)
          .join("; ")
          .slice(0, 500),
        recoverable: false,
      });
      return finish(false, null);
    }

    return finish(true, validated.data);
  } catch (error) {
    diagnostics.push({
      stage: "orchestrator",
      code: "unexpected_error",
      message:
        error instanceof Error && error.message
          ? redactSecrets(error.message, secrets).slice(0, 400)
          : "Unexpected error in extraction orchestrator.",
      recoverable: true,
    });
    return finish(false, null);
  }
}
