import { promises as dns } from "node:dns";
import type {
  ExtractedMenuItem,
  ExtractionDiagnostic,
  SocialLinks,
  TransportOptions,
} from "./schema/venue-ingestion";
import {
  normalizeDigits,
  normalizeMultilingualText,
  parseTunisianPrice,
} from "./tunisia/normalize";
import {
  MAX_MENU_DRAFT_ROWS,
  extractVariablePriceText,
  isMenuSectionHeading,
  parseMenuVariants,
  toExtractedMenuItem,
  type MenuDraftRow,
} from "./vitrine-menu-import";
import type { WebsiteImport } from "./vitrine-website-data";
import { extractWebsitePage, priceFor } from "./vitrine-website-extract";
import {
  isPrivateOrBlockedHost,
  isPublicIpAddress,
  publicWebsiteUrl,
  sameWebsite,
} from "./vitrine-website-url";

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const USER_AGENT = "VitrineImport/1.0";
const HTML_BYTE_LIMIT = 1_600_000;
const PDF_BYTE_LIMIT = 4_000_000;
const ROBOTS_BYTE_LIMIT = 128_000;
const MAX_REDIRECT_HOPS = 5;

export interface WebsiteFetchOptions {
  mapsReader?: Pick<Fetcher, "fetch">;
  transport?: TransportOptions;
  timeoutMs?: number;
  allowOffDomainMenuHops?: boolean;
}

class SsrfBlockedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SsrfBlockedError";
  }
}

class RobotsDisallowedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RobotsDisallowedError";
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function resolveViaNodeDns(host: string): Promise<string[] | null> {
  try {
    const responses = await Promise.allSettled([
      dns.resolve4(host),
      dns.resolve6(host),
    ]);
    return responses.flatMap((result) =>
      result.status === "fulfilled" ? result.value : [],
    );
  } catch {
    return null;
  }
}

async function assertPublicHost(
  hostname: string,
  cache: Map<string, Promise<boolean>>,
  transport?: TransportOptions,
): Promise<boolean> {
  const host = hostname.trim().toLowerCase().replace(/\.+$/, "");
  if (!host || isPrivateOrBlockedHost(host)) return false;

  const existing = cache.get(host);
  if (existing) return existing;

  const check = (async (): Promise<boolean> => {
    if (transport?.resolveDns) {
      let records: string[];
      try {
        records = await transport.resolveDns(host);
      } catch {
        return false;
      }
      if (!Array.isArray(records) || records.length === 0) return false;
      return records.every((ip) => isPublicIpAddress(ip));
    }

    const records = await resolveViaNodeDns(host);
    if (records === null) {
      // Inside a Worker where node:dns is unavailable, rely on literal checks + global_fetch_strictly_public
      return true;
    }
    if (records.length > 0) {
      return records.every((ip) => isPublicIpAddress(ip));
    }
    // Fail closed in live network mode; allow offline mock tests when fetch is explicitly injected without resolveDns
    return Boolean(transport?.fetch);
  })();

  cache.set(host, check);
  return check;
}

function matchesRobotsRule(rule: string, pathWithQuery: string): boolean {
  const whole = rule.endsWith("$");
  const pattern = whole ? rule.slice(0, -1) : rule;
  const pLen = pattern.length;
  const tLen = pathWithQuery.length;
  let pi = 0;
  let ti = 0;
  let starPi = -1;
  let starTi = -1;

  while (ti < tLen) {
    if (pi < pLen && pattern[pi] === "*") {
      starPi = pi++;
      starTi = ti;
    } else if (pi < pLen && pattern[pi] === pathWithQuery[ti]) {
      pi++;
      ti++;
    } else if (starPi !== -1) {
      pi = starPi + 1;
      ti = ++starTi;
    } else {
      if (!whole && pi === pLen) return true;
      return false;
    }
    if (!whole && pi === pLen) return true;
  }

  while (pi < pLen && pattern[pi] === "*") {
    pi++;
  }
  return pi === pLen;
}

export function allowedByRobots(text: string, pathWithQuery: string): boolean {
  if (!text || !text.trim()) return true;
  const groups: {
    agents: string[];
    rules: { allow: boolean; rule: string }[];
    hasRuleLine: boolean;
  }[] = [];
  let group = {
    agents: [] as string[],
    rules: [] as { allow: boolean; rule: string }[],
    hasRuleLine: false,
  };

  for (const line of text.split(/\r?\n/)) {
    const value = line
      .replace(/#.*$/, "")
      .match(/^\s*(user-agent|allow|disallow)\s*:\s*(.*?)\s*$/i);
    if (!value) continue;
    const [, key, field] = value;
    const lowerKey = key.toLowerCase();
    if (lowerKey === "user-agent") {
      if (group.hasRuleLine) {
        groups.push(group);
        group = { agents: [], rules: [], hasRuleLine: false };
      }
      group.agents.push(field.toLowerCase());
    } else if (group.agents.length) {
      group.hasRuleLine = true;
      if (field && field.length <= 200) {
        group.rules.push({ allow: lowerKey === "allow", rule: field });
      }
    }
  }
  groups.push(group);

  const named = groups.filter((g) => g.agents.includes("vitrineimport"));
  const selected = named.length
    ? named
    : groups.filter((g) => g.agents.includes("*"));

  const matchingRules = selected
    .flatMap((g) => g.rules)
    .filter(({ rule }) => matchesRobotsRule(rule, pathWithQuery));

  matchingRules.sort(
    (left, right) =>
      right.rule.length - left.rule.length ||
      Number(right.allow) - Number(left.allow),
  );
  return !matchingRules.length || matchingRules[0].allow;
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

interface RobotsPolicy {
  allowAll: boolean;
  text: string;
  canonicalOrigin: string;
}

type WebsiteTransport = (url: URL, options: RequestInit) => Promise<Response>;

interface FetchedDocument {
  url: URL;
  text: string;
  bytes: Uint8Array | null;
  type: string;
  status: number;
}

async function readStreamBounded(
  response: Response,
  maxBytes: number,
  binary: boolean,
): Promise<{ text: string; bytes: Uint8Array | null; oversized: boolean }> {
  if (!response.body) return { text: "", bytes: null, oversized: false };
  const contentLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    await response.body.cancel().catch(() => {});
    return { text: "", bytes: null, oversized: true };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  const parts: Uint8Array[] = [];

  while (true) {
    const result = await reader.read();
    if (result.done) {
      let bytesOut: Uint8Array | null = null;
      if (binary) {
        bytesOut = new Uint8Array(size);
        let offset = 0;
        for (const part of parts) {
          bytesOut.set(part, offset);
          offset += part.length;
        }
      }
      return {
        text: binary ? "" : text + decoder.decode(),
        bytes: bytesOut,
        oversized: false,
      };
    }
    size += result.value.byteLength;
    if (size > maxBytes) {
      await reader.cancel().catch(() => {});
      return { text: "", bytes: null, oversized: true };
    }
    if (binary) parts.push(result.value);
    else text += decoder.decode(result.value, { stream: true });
  }
}

async function fetchRobotsPolicy(
  originUrl: URL,
  signal: AbortSignal,
  transport: WebsiteTransport,
  hostCheck: (host: string) => Promise<boolean>,
  diagnostics: ExtractionDiagnostic[],
): Promise<RobotsPolicy> {
  const initialRobots = new URL("/robots.txt", originUrl.origin);
  let current = initialRobots;
  const seen = new Set<string>();

  for (let hop = 0; hop < MAX_REDIRECT_HOPS; hop++) {
    signal.throwIfAborted();
    if (seen.has(current.href)) {
      return { allowAll: true, text: "", canonicalOrigin: originUrl.origin };
    }
    seen.add(current.href);

    if (!(await hostCheck(current.hostname))) {
      throw new SsrfBlockedError(
        `Blocked non-public address during robots.txt check: ${current.hostname}`,
      );
    }

    let response: Response;
    try {
      response = await transport(current, {
        headers: { Accept: "text/plain,*/*;q=0.1", "User-Agent": USER_AGENT },
        redirect: "manual",
        signal,
      });
    } catch (error) {
      if (error instanceof SsrfBlockedError) throw error;
      diagnostics.push({
        stage: "robots",
        code: "robots_unreachable",
        message: "robots.txt fetch failed; proceeding per RFC 9309 tolerance.",
        recoverable: true,
      });
      return { allowAll: true, text: "", canonicalOrigin: originUrl.origin };
    }

    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => {});
      if (!location) {
        return { allowAll: true, text: "", canonicalOrigin: originUrl.origin };
      }
      const next = publicWebsiteUrl(location, current);
      if (!next) {
        throw new SsrfBlockedError(
          "Blocked redirect to non-public URL while fetching robots.txt.",
        );
      }
      if (!(await hostCheck(next.hostname))) {
        throw new SsrfBlockedError(
          `Blocked SSRF redirect target in robots.txt: ${next.hostname}`,
        );
      }
      // If redirected to a non-robots path (e.g., homepage HTML), treat as allow-all without rewriting origin
      if (next.pathname !== "/robots.txt") {
        return { allowAll: true, text: "", canonicalOrigin: originUrl.origin };
      }
      current = next;
      continue;
    }

    // RFC 9309 §2.3.1: 4xx -> allow-all; 5xx -> graceful tolerance
    if (response.status >= 400 && response.status < 500) {
      await response.body?.cancel().catch(() => {});
      return { allowAll: true, text: "", canonicalOrigin: originUrl.origin };
    }
    if (response.status >= 500) {
      await response.body?.cancel().catch(() => {});
      diagnostics.push({
        stage: "robots",
        code: `robots_http_${response.status}`,
        message: `robots.txt returned HTTP ${response.status}; tolerating gracefully.`,
        recoverable: true,
      });
      return { allowAll: true, text: "", canonicalOrigin: originUrl.origin };
    }

    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    // Misconfigured SPA returning 200 text/html for /robots.txt -> allow-all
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
      return { allowAll: true, text: "", canonicalOrigin: originUrl.origin };
    }

    const { text, oversized } = await readStreamBounded(
      response,
      ROBOTS_BYTE_LIMIT,
      false,
    );
    if (oversized || looksLikeHtmlBody(text)) {
      return { allowAll: true, text: "", canonicalOrigin: originUrl.origin };
    }

    const isCanonicalRedirect =
      sameWebsite(current, originUrl) ||
      current.hostname.endsWith("." + originUrl.hostname.replace(/^www\./i, ""));
    return {
      allowAll: false,
      text,
      canonicalOrigin: isCanonicalRedirect ? current.origin : originUrl.origin,
    };
  }

  return { allowAll: true, text: "", canonicalOrigin: originUrl.origin };
}

async function getDocument(
  url: URL,
  signal: AbortSignal,
  mode: "page" | "image",
  transport: WebsiteTransport,
  hostCheck: (host: string) => Promise<boolean>,
  checkRobots: (target: URL) => Promise<boolean>,
  diagnostics: ExtractionDiagnostic[],
): Promise<FetchedDocument | null> {
  const image = mode === "image";
  let href = url;
  const seen = new Set<string>();

  for (let hop = 0; hop < MAX_REDIRECT_HOPS; hop++) {
    signal.throwIfAborted();
    if (seen.has(href.href)) {
      diagnostics.push({
        stage: "website_fetch",
        code: "redirect_loop",
        message: `Redirect loop detected at ${href.href}.`,
        recoverable: true,
      });
      return null;
    }
    seen.add(href.href);

    // Mandatory SSRF check BEFORE every fetch
    if (!(await hostCheck(href.hostname))) {
      throw new SsrfBlockedError(
        `Blocked non-public website host: ${href.hostname}`,
      );
    }

    // Check RFC 9309 robots for the target origin
    const permitted = await checkRobots(href);
    if (!permitted) {
      throw new RobotsDisallowedError(
        "This website does not allow automatic import. Upload its menu or use an export.",
      );
    }

    const options: RequestInit = {
      headers: {
        Accept: image
          ? "image/jpeg,image/png,image/webp"
          : "text/html,application/xhtml+xml,application/pdf,application/json;q=0.8",
        "User-Agent": USER_AGENT,
      },
      redirect: "manual",
      signal,
    };

    let response: Response;
    try {
      response = await transport(href, options);
    } catch (error) {
      if (error instanceof SsrfBlockedError) throw error;
      diagnostics.push({
        stage: "website_fetch",
        code: "fetch_network_error",
        message:
          error instanceof Error ? error.message : "Failed to fetch website page.",
        recoverable: true,
      });
      return null;
    }

    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => {});
      if (!location) return null;
      const next = publicWebsiteUrl(location, href);
      if (!next) {
        throw new SsrfBlockedError(
          "Blocked redirect to non-public or invalid website URL.",
        );
      }
      if (!(await hostCheck(next.hostname))) {
        throw new SsrfBlockedError(
          `Blocked SSRF redirect to ${next.hostname}.`,
        );
      }
      href = next;
      continue;
    }

    const rawType = response.headers.get("content-type") ?? "";
    const mime = rawType.split(";")[0].trim().toLowerCase();
    const isPdf = mode === "page" && /^application\/pdf$/i.test(mime);
    const isJson = mode === "page" && /^application\/json$/i.test(mime);
    const isHtml =
      mode === "page" &&
      (mime === "" || /^(?:text\/html|application\/xhtml\+xml)$/i.test(mime));
    const isPicture = image && /^image\/(?:jpeg|png|webp)$/i.test(mime);
    const binary = isPdf || isPicture;

    if (!response.ok || !response.body || !(isPdf || isJson || isHtml || isPicture)) {
      await response.body?.cancel().catch(() => {});
      if (response.status >= 400) {
        diagnostics.push({
          stage: "website_fetch",
          code: `http_${response.status}`,
          message: `Website returned HTTP ${response.status} for ${href.href}.`,
          recoverable: response.status >= 500 || response.status === 429,
        });
      }
      return null;
    }

    const maxBytes = isPdf ? PDF_BYTE_LIMIT : HTML_BYTE_LIMIT;
    const { text, bytes, oversized } = await readStreamBounded(
      response,
      maxBytes,
      binary,
    );
    if (oversized) {
      diagnostics.push({
        stage: "website_fetch",
        code: "response_too_large",
        message: `Response from ${href.href} exceeded ${maxBytes} byte limit and was aborted.`,
        recoverable: true,
      });
      return null;
    }

    return { url: href, text, bytes, type: mime || "text/html", status: response.status };
  }

  diagnostics.push({
    stage: "website_fetch",
    code: "max_redirects_exceeded",
    message: `Exceeded ${MAX_REDIRECT_HOPS} redirects fetching ${url.href}.`,
    recoverable: true,
  });
  return null;
}

function splitMultiColumnLine(line: string): string[] {
  const columns = line.split(/\t+|\s{3,}/).map((c) => c.trim()).filter(Boolean);
  if (columns.length < 2) return [line];
  // Only split into separate items if at least two segments look like dish + price
  const priceLike = columns.filter((col) => {
    const normalized = normalizeDigits(col).replace(/\u066B/g, ".");
    return /(?:\d{1,4}(?:[.,]\d{1,3})?\s*(?:TND|DT|EUR|USD|GBP|€|£|\$|د\.?\s*ت|دينار|مليم)|\d\s*(?:d\.?t\.?|d|د)\s*\d)/i.test(
      normalized,
    );
  });
  return priceLike.length >= 2 ? columns : [line];
}

export async function parsePublicMenuPdf(
  bytes: Uint8Array,
  currency = "",
): Promise<{ menu: MenuDraftRow[]; currency: string }> {
  let pdf: Awaited<ReturnType<typeof import("unpdf")["getDocumentProxy"]>>;
  let extractTextFn: typeof import("unpdf")["extractText"];
  try {
    const unpdf = await import("unpdf");
    extractTextFn = unpdf.extractText;
    pdf = await unpdf.getDocumentProxy(new Uint8Array(bytes), {
      disableFontFace: true,
      isEvalSupported: false,
      useWorkerFetch: false,
    });
  } catch {
    return { menu: [], currency };
  }

  try {
    if (pdf.numPages > 20) return { menu: [], currency };
    const { text } = await extractTextFn(pdf);
    const pages = Array.isArray(text) ? text : [String(text ?? "")];
    const declaredTnd = pages.some((page) =>
      /(?:prix|tarifs|الأسعار)[^\r\n]{0,60}(?:dinars? tunisiens?|\bTND\b|\bDT\b|د\.?\s*ت)/i.test(
        page,
      ) || /\b(?:TND|DT)\b|د\.?\s*ت|دينار|مليم/i.test(page),
    );
    const unique = new Set<string>();
    const menu: MenuDraftRow[] = [];
    let resolvedCurrency = currency || (declaredTnd ? "TND" : "");

    const pushRow = (row: MenuDraftRow, itemCurrency: string) => {
      if (menu.length >= MAX_MENU_DRAFT_ROWS) return;
      const dedupe = `${normalizeMultilingualText(row.name)}:${row.price}:${row.priceText ?? ""}`;
      if (unique.has(dedupe)) return;
      if (menu.length && resolvedCurrency && itemCurrency && resolvedCurrency !== itemCurrency) {
        return;
      }
      unique.add(dedupe);
      if (itemCurrency) resolvedCurrency = itemCurrency;
      menu.push(row);
    };

    for (const page of pages) {
      let category = "Menu";
      for (const rawLine of page.split(/\r?\n/)) {
        if (menu.length >= MAX_MENU_DRAFT_ROWS) break;
        const segments = splitMultiColumnLine(rawLine.trim());
        for (const seg of segments) {
          if (menu.length >= MAX_MENU_DRAFT_ROWS) break;
          const line = normalizeDigits(seg)
            .replace(/\u066B/g, ".")
            .replace(/\s+/g, " ")
            .trim();
          if (!line) continue;

          if (isMenuSectionHeading(line)) {
            category = line
              .replace(/^[-–—•*:#\[\]()\s]+|[-–—•*:#\[\]()\s]+$/g, "")
              .trim();
            continue;
          }

          // 1. Multi-variant line
          const variantMatch = parseMenuVariants(line, resolvedCurrency || "TND");
          if (variantMatch) {
            const minPrice = Math.min(
              ...variantMatch.variants.map((v) => v.priceMillimes),
            );
            pushRow(
              {
                name: variantMatch.name,
                price: minPrice,
                category,
                details: "",
                variants: variantMatch.variants,
              },
              variantMatch.currency,
            );
            continue;
          }

          // 2. Variable price ("selon arrivage" / "au poids" / "حسب السوق")
          const variablePrice = extractVariablePriceText(line);
          if (variablePrice) {
            const varName = line
              .replace(/\bselon\s+arrivage\b|\bau\s+poids\b|\bprix\s+du\s+jour\b|\bmarket\s+price\b|حسب\s+السوق|حسب\s+الوزن/gi, "")
              .replace(/[\s\-–—:|·•.\/]+$/, "")
              .trim();
            if (varName.length >= 2 && varName.length <= 100 && /\p{L}/u.test(varName)) {
              pushRow(
                {
                  name: varName,
                  price: 0,
                  priceText: variablePrice,
                  category,
                  details: "",
                },
                resolvedCurrency || "TND",
              );
              continue;
            }
          }

          // 3. Explicit currency or Tunisian infix or Arabic price (LTR trailing or RTL leading, or bare TND when declaredTnd)
          const explicitTrailing = line.match(
            /^(.{2,100}?)\s*((?:[£€$]\s*\d{1,4}(?:[.,]\d{1,3})?|\d{1,4}(?:[.,]\d{1,3})?\s*(?:TND|DT|EUR|GBP|USD|[£€$]|د\.?\s*ت\.?|دينار|مليم)|\d{1,4}\s*(?:d\.?t\.?|d|د)\s*\d{1,3}))(?:\s*\((?:V|VE|GF|VG|DF)\))*$/iu,
          );
          const explicitLeading = !explicitTrailing
            ? line.match(
                /^((?:[£€$]\s*\d{1,4}(?:[.,]\d{1,3})?|\d{1,4}(?:[.,]\d{1,3})?\s*(?:TND|DT|EUR|GBP|USD|[£€$]|د\.?\s*ت\.?|دينار|مليم)|\d{1,4}\s*(?:d\.?t\.?|d|د)\s*\d{1,3}))(?:\s+|[\s\-–—:|·•]+)(.{2,100})$/iu,
              )
            : null;
          const bareMatch =
            !explicitTrailing && !explicitLeading && declaredTnd
              ? line.match(/^(.{2,100}?)\s+(\d{1,4}(?:[.,]\d{1,3})?)$/)
              : null;

          const isExplicit = Boolean(explicitTrailing || explicitLeading);
          let rawTitle = "";
          let rawPrice = "";
          if (explicitTrailing) {
            rawTitle = explicitTrailing[1];
            rawPrice = explicitTrailing[2];
          } else if (explicitLeading) {
            rawPrice = explicitLeading[1];
            rawTitle = explicitLeading[2];
          } else if (bareMatch) {
            rawTitle = bareMatch[1];
            rawPrice = bareMatch[2];
          } else {
            continue;
          }

          if (
            /(?:^(?:add|extra|upgrade|from)\b|[£€$]|\d\s*(?:DT|TND|EUR|GBP|USD)\b)/i.test(
              rawTitle,
            )
          ) {
            continue;
          }

          let title = rawTitle.replace(/^[.·–—:\-\s]+|[.·–—:\-\s]+$/g, "").trim();
          if (!isExplicit && /(?:^|\s)\d+(?:[.,]\d+)?(?:\s|$)/.test(title)) continue;
          if (!/\p{L}/u.test(title)) continue;

          if (!isExplicit) {
            if (/^(?:19|20)\d{2}$/.test(rawPrice)) continue;
            if (
              /^(?:menu|carte|[eé]dition|edition|avenue|av\.?|rue|boulevard|bd\.?|tel|t[eé]l\.?|page|adresse|horaires?)(?:[\s:.-]|$)/i.test(
                title,
              ) ||
              /[-\s](?:carte|menu|edition|[eé]dition)$/i.test(title)
            ) {
              continue;
            }
          }

          const parsed = parseTunisianPrice(rawPrice, {
            defaultCurrency: resolvedCurrency || "TND",
            allowBare: !isExplicit && declaredTnd,
          });
          const amount = parsed
            ? { price: parsed.priceMillimes, currency: parsed.currency }
            : isExplicit
              ? priceFor(rawPrice, resolvedCurrency, false)
              : null;
          if (!amount || amount.price <= 0) continue;
          if (!isExplicit && (amount.price < 500 || amount.price > 500_000)) {
            continue;
          }

          if (title.toUpperCase() === title && /[A-Z]/.test(title)) {
            const normalized = title.toLowerCase();
            title = normalized[0].toUpperCase() + normalized.slice(1);
          }

          pushRow(
            { name: title, price: amount.price, category, details: "" },
            amount.currency,
          );
        }
      }
    }

    return { menu, currency: resolvedCurrency };
  } catch {
    return { menu: [], currency };
  } finally {
    await pdf.destroy().catch(() => {});
  }
}

function parseJsonMenuPayload(
  rawJson: string,
  base: URL,
  knownName: string,
  knownCurrency: string,
): WebsiteImport | null {
  try {
    const data = JSON.parse(rawJson);
    const items: MenuDraftRow[] = [];
    const seen = new Set<string>();
    let currency = knownCurrency || "TND";

    const visit = (node: unknown, currentCategory: string, depth: number) => {
      if (depth > 8 || items.length >= MAX_MENU_DRAFT_ROWS || node == null) return;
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
          const itemCurrency =
            typeof rec.currency === "string" && rec.currency.trim()
              ? rec.currency.trim().toUpperCase()
              : currency;
          const parsed = parseTunisianPrice(String(rec.price), {
            defaultCurrency: itemCurrency,
            allowBare: true,
          });
          if (parsed && parsed.priceMillimes > 0) {
            const key = `${normalizeMultilingualText(rec.name)}:${parsed.priceMillimes}`;
            if (!seen.has(key)) {
              seen.add(key);
              currency = parsed.currency;
              items.push({
                name: rec.name.trim().slice(0, 100),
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
          (Array.isArray(rec.items) || Array.isArray(rec.products) || Array.isArray(rec.dishes))
            ? rec.name.trim()
            : cat;
        for (const val of Object.values(rec)) {
          if (val && typeof val === "object") visit(val, nextCat, depth + 1);
        }
      }
    };

    visit(data, "Menu", 0);
    if (!items.length) return null;
    return {
      source: base.href,
      name: knownName,
      address: "",
      phone: "",
      description: "",
      currency,
      menu: items,
      menuUrl: base.href,
      photos: [],
      reviews: [],
      reviewUrl: "",
    };
  } catch {
    return null;
  }
}

function normalizeWebsiteArgs(
  mapsReaderOrOptions?: Pick<Fetcher, "fetch"> | WebsiteFetchOptions,
  transportArg?: TransportOptions,
): {
  mapsReader?: Pick<Fetcher, "fetch">;
  transport?: TransportOptions;
  timeoutMs: number;
  allowOffDomainMenuHops: boolean;
} {
  if (
    mapsReaderOrOptions &&
    "fetch" in mapsReaderOrOptions &&
    typeof mapsReaderOrOptions.fetch === "function"
  ) {
    return {
      mapsReader: mapsReaderOrOptions,
      transport: transportArg,
      timeoutMs: transportArg?.timeoutMs ?? 12_000,
      allowOffDomainMenuHops: true,
    };
  }
  const opts = mapsReaderOrOptions as WebsiteFetchOptions | undefined;
  const transport = opts?.transport ?? transportArg;
  return {
    mapsReader: opts?.mapsReader,
    transport,
    timeoutMs: opts?.timeoutMs ?? transport?.timeoutMs ?? 12_000,
    allowOffDomainMenuHops: opts?.allowOffDomainMenuHops ?? true,
  };
}

async function importPublicWebsiteInternal(
  url: URL,
  mapsReaderOrOptions?: Pick<Fetcher, "fetch"> | WebsiteFetchOptions,
  transportArg?: TransportOptions,
): Promise<{
  website: WebsiteImport;
  socialLinks: SocialLinks;
  diagnostics: ExtractionDiagnostic[];
}> {
  const { mapsReader, transport, timeoutMs, allowOffDomainMenuHops } =
    normalizeWebsiteArgs(mapsReaderOrOptions, transportArg);
  const diagnostics: ExtractionDiagnostic[] = [];

  // Mandatory upfront URL & SSRF validation (ZERO fetches on invalid/private target!)
  const validatedUrl = publicWebsiteUrl(url.href);
  if (!validatedUrl) {
    throw new SsrfBlockedError("This website URL is not a public address.");
  }

  const dnsCache = new Map<string, Promise<boolean>>();
  const hostCheck = (host: string) => assertPublicHost(host, dnsCache, transport);

  if (!(await hostCheck(validatedUrl.hostname))) {
    throw new SsrfBlockedError("This website URL is not a public address.");
  }

  const signal = AbortSignal.timeout(timeoutMs);
  const fetchImpl = transport?.fetch ?? globalThis.fetch;

  const transportFn: WebsiteTransport = async (href, options) => {
    if (mapsReader && href.hostname === "order.online") {
      const endpoint = new URL("https://maps-import.invalid/storefront");
      endpoint.searchParams.set("path", href.pathname);
      return mapsReader.fetch(endpoint.href, options);
    }
    // Defense-in-depth SSRF check right before calling fetch
    if (!(await hostCheck(href.hostname))) {
      throw new SsrfBlockedError(
        `Blocked fetch to non-public host: ${href.hostname}`,
      );
    }
    return fetchImpl(href.href, options);
  };

  // Per-origin cached RFC 9309 robots policy
  const robotsCache = new Map<string, Promise<RobotsPolicy>>();
  const getRobotsForOrigin = (target: URL): Promise<RobotsPolicy> => {
    const key = target.origin;
    let cached = robotsCache.get(key);
    if (!cached) {
      cached = fetchRobotsPolicy(target, signal, transportFn, hostCheck, diagnostics);
      robotsCache.set(key, cached);
    }
    return cached;
  };

  const checkRobots = async (target: URL): Promise<boolean> => {
    const policy = await getRobotsForOrigin(target);
    if (policy.allowAll) return true;
    return allowedByRobots(policy.text, target.pathname + target.search);
  };

  const rootRobots = await getRobotsForOrigin(validatedUrl);
  if (
    !rootRobots.allowAll &&
    !allowedByRobots(rootRobots.text, validatedUrl.pathname + validatedUrl.search)
  ) {
    throw new RobotsDisallowedError(
      "This website does not allow automatic import. Upload its menu or use an export.",
    );
  }

  const canonical = new URL(
    validatedUrl.pathname + validatedUrl.search,
    rootRobots.canonicalOrigin,
  );
  const home = await getDocument(
    canonical,
    signal,
    "page",
    transportFn,
    hostCheck,
    checkRobots,
    diagnostics,
  );
  if (!home) {
    throw new Error("This website did not return a readable public page.");
  }

  // Direct PDF target
  if (home.bytes) {
    const rows = await parsePublicMenuPdf(home.bytes, "");
    return {
      website: {
        source: home.url.href,
        name: "",
        address: "",
        phone: "",
        description: "",
        currency: rows.currency || "TND",
        menu: rows.menu,
        menuUrl: home.url.href,
        photos: [],
        reviews: [],
        reviewUrl: "",
      },
      socialLinks: {},
      diagnostics,
    };
  }

  // Direct JSON menu API (e.g. foodbooking.com/api/fb/*)
  if (home.type === "application/json") {
    const jsonImport = parseJsonMenuPayload(home.text, home.url, "", "TND");
    if (jsonImport) {
      return { website: jsonImport, socialLinks: {}, diagnostics };
    }
  }

  const page = extractWebsitePage(home.text, home.url);
  const gallery = page.photos.length < 4 ? page.galleryLinks.slice(0, 1) : [];

  const sameOriginCandidateHrefs = [
    ...new Set([
      ...page.menuLinks.slice(0, 3),
      ...(!page.menu.length &&
      !page.menuImages.length &&
      home.url.pathname !== "/"
        ? [`${home.url.origin}/`]
        : []),
      ...page.reviewLinks.slice(0, 1),
      ...gallery,
    ]),
  ];

  // Bounded 1-hop off-domain menu/PDF/QR-hub links
  const offDomainCandidateHrefs = allowOffDomainMenuHops
    ? page.offDomainMenuLinks.slice(0, 3)
    : [];

  const allCandidates = [
    ...sameOriginCandidateHrefs.map((href) => ({ href, offDomain: false })),
    ...offDomainCandidateHrefs.map((href) => ({ href, offDomain: true })),
  ];

  const results = await Promise.allSettled(
    allCandidates.map(async ({ href, offDomain }) => {
      const candidateUrl = publicWebsiteUrl(href);
      if (!candidateUrl) return null;
      const result = await getDocument(
        candidateUrl,
        signal,
        "page",
        transportFn,
        hostCheck,
        checkRobots,
        diagnostics,
      ).catch((err) => {
        if (err instanceof SsrfBlockedError) {
          diagnostics.push({
            stage: "website_fetch",
            code: "ssrf_blocked",
            message: err.message,
            recoverable: false,
          });
        } else if (err instanceof RobotsDisallowedError) {
          diagnostics.push({
            stage: "robots",
            code: "robots_disallowed",
            message: `robots.txt disallowed secondary link ${candidateUrl.href}.`,
            recoverable: true,
          });
        }
        return null;
      });
      if (!result) return null;

      if (result.bytes) {
        const rows = await parsePublicMenuPdf(result.bytes, page.currency);
        return {
          ...page,
          ...rows,
          menuUrl: result.url.href,
          photos: [],
          reviews: [],
          fromGallery: false,
        };
      }

      if (result.type === "application/json") {
        const jsonImport = parseJsonMenuPayload(
          result.text,
          result.url,
          page.name,
          page.currency,
        );
        if (jsonImport) {
          return {
            ...page,
            ...jsonImport,
            menuUrl: result.url.href,
            fromGallery: false,
          };
        }
        return null;
      }

      const extracted = extractWebsitePage(
        result.text,
        result.url,
        page.name,
        page.currency,
      );
      return {
        ...extracted,
        fromGallery: !offDomain && gallery.includes(href),
      };
    }),
  );

  const pages = [
    page,
    ...results.flatMap((result) =>
      result.status === "fulfilled" && result.value ? [result.value] : [],
    ),
  ];

  const bestMenuPage = pages.reduce(
    (previous, current) =>
      current.menu.length > previous.menu.length ? current : previous,
    page,
  );

  const orderingLink = pages.find((result) => result.orderingLink)?.orderingLink;
  const reviewTexts = new Set<string>();
  const photos = [
    ...pages.filter((result) => "fromGallery" in result && result.fromGallery),
    ...pages,
  ]
    .flatMap((result) => result.photos)
    .filter((photo, i, all) => all.findIndex((item) => item.url === photo.url) === i)
    .slice(0, 5);

  const reviews = pages
    .flatMap((result) => result.reviews)
    .filter((review) => {
      if (reviewTexts.has(review.excerpt)) return false;
      reviewTexts.add(review.excerpt);
      return true;
    })
    .slice(0, 3);

  const allMenuImages = [
    ...new Set(pages.flatMap((result) => result.menuImages)),
  ].slice(0, 8);
  const menuPages: string[] = [];
  for (const href of allMenuImages) {
    const imgUrl = publicWebsiteUrl(href);
    if (!imgUrl) continue;
    const ok = await checkRobots(imgUrl).catch(() => false);
    if (ok) menuPages.push(imgUrl.href);
  }

  let menuImage: WebsiteImport["menuImage"];
  if (!bestMenuPage.menu.length && menuPages[0]) {
    const imgUrl = new URL(menuPages[0]);
    const image = await getDocument(
      imgUrl,
      signal,
      "image",
      transportFn,
      hostCheck,
      checkRobots,
      diagnostics,
    ).catch(() => null);
    if (image?.bytes) {
      menuImage = {
        url: image.url.href,
        data: bytesToBase64(image.bytes),
        type: image.type,
      };
    }
  }

  const website: WebsiteImport = {
    source: page.source,
    mapsCid: page.mapsCid,
    name: page.name,
    address: page.address,
    phone: page.phone,
    description: page.description,
    currency: bestMenuPage.currency || page.currency || "TND",
    menu: bestMenuPage.menu,
    menuUrl:
      bestMenuPage.menuUrl ||
      menuImage?.url ||
      menuPages[0] ||
      page.menuLinks[0] ||
      page.offDomainMenuLinks[0] ||
      "",
    menuPages: menuPages.length ? menuPages : undefined,
    menuImage,
    photos,
    reviews,
    reviewUrl: reviews[0]?.source || page.reviewLinks[0] || "",
    orderingLink,
  };

  return { website, socialLinks: page.socialLinks, diagnostics };
}

export async function importPublicWebsite(
  url: URL,
  mapsReaderOrOptions?: Pick<Fetcher, "fetch"> | WebsiteFetchOptions,
  transportArg?: TransportOptions,
): Promise<WebsiteImport> {
  const { website } = await importPublicWebsiteInternal(
    url,
    mapsReaderOrOptions,
    transportArg,
  );
  return website;
}

export async function extractPublicWebsite(
  url: string | URL,
  opts?: WebsiteFetchOptions & TransportOptions,
): Promise<{
  website: WebsiteImport | null;
  menu: ExtractedMenuItem[];
  socialLinks: SocialLinks;
  diagnostics: ExtractionDiagnostic[];
}> {
  const targetUrl =
    typeof url === "string" ? publicWebsiteUrl(url) : publicWebsiteUrl(url.href);
  if (!targetUrl) {
    return {
      website: null,
      menu: [],
      socialLinks: {},
      diagnostics: [
        {
          stage: "website_fetch",
          code: "ssrf_blocked",
          message: "Website URL is invalid or points to a non-public address.",
          recoverable: false,
        },
      ],
    };
  }

  const transport: TransportOptions | undefined = opts?.transport ?? opts;
  try {
    const { website, socialLinks, diagnostics } = await importPublicWebsiteInternal(
      targetUrl,
      {
        mapsReader: opts?.mapsReader,
        transport,
        timeoutMs: opts?.timeoutMs,
        allowOffDomainMenuHops: opts?.allowOffDomainMenuHops,
      },
    );
    const menu = website.menu.map((row) =>
      toExtractedMenuItem(row, {
        currency: website.currency || "TND",
        sourceUrl: website.menuUrl || website.source,
      }),
    );
    return { website, menu, socialLinks, diagnostics };
  } catch (error) {
    const code =
      error instanceof SsrfBlockedError
        ? "ssrf_blocked"
        : error instanceof RobotsDisallowedError
          ? "robots_disallowed"
          : error instanceof Error &&
              (error.name === "TimeoutError" || error.name === "AbortError")
            ? "timeout"
            : "website_fetch_failed";
    return {
      website: null,
      menu: [],
      socialLinks: {},
      diagnostics: [
        {
          stage: code === "robots_disallowed" ? "robots" : "website_fetch",
          code,
          message:
            error instanceof Error ? error.message : "Failed to extract website.",
          recoverable: code !== "ssrf_blocked" && code !== "robots_disallowed",
        },
      ],
    };
  }
}
