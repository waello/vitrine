import { parseHTML } from "linkedom";
import {
  ExtractedMenuItemSchema,
  ExtractedVenueSchema,
  ExtractionResultSchema,
  type ExtractedMenuItem,
  type ExtractionDiagnostic,
  type ExtractionResult,
  type SocialLinks,
  type TransportOptions,
} from "../schema/venue-ingestion";
import { computeDedupeKeys } from "../tunisia/dedupe";
import { detectTunisiaLocation } from "../tunisia/geography";
import {
  detectLanguage,
  extractTunisianPhones,
  normalizeDigits,
  normalizeTunisianPhone,
} from "../tunisia/normalize";
import { findPublicListing } from "../vitrine-listing";
import { classifyDestinationUrl, inferVenueKind } from "../vitrine-maps-public";
import {
  extractVariablePriceText,
  isMenuSectionHeading,
  MAX_MENU_DRAFT_ROWS,
  parseMenuTextToItems,
} from "../vitrine-menu-import";
import { inspectSource, type SourcePreview } from "../vitrine-source";
import { assertSafePublicUrl } from "../vitrine-source-resolve";
import { stripTrackingParams } from "../vitrine-website-url";
import {
  convertGoogleDriveToDownloadUrl,
  extractWhatsAppPhone,
  isLinkInBioUrl,
} from "./linkinbio";

const DEFAULT_TIMEOUT_MS = 12_000;
const MAX_HTML_BYTES = 1_600_000;
const MAX_REDIRECT_HOPS = 6;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const IG_WEB_APP_ID = "936619743392459";

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ACCEPT_LANGUAGE = "fr-TN,fr;q=0.9,ar;q=0.8,en;q=0.7";

const PRICE_HINT_RE =
  /(?:\d{1,4}(?:[.,]\d{1,3})?\s*(?:TND|DT|EUR|USD|GBP|€|£|\$|د\.?\s*ت\.?|دينار|مليم)|\d{1,4}\s*(?:d\.?t\.?|d|د)\s*\d{1,3})/i;
const LEADING_DECORATION_RE = /^[^A-Za-z0-9\u00C0-\u024F\u0600-\u06FF]+/;
const SKIP_CAPTION_LINE_RE =
  /^(?:#|https?:\/\/|www\.|tel\b|t[eé]l\b|phone\b|whatsapp\b|ig\b|insta(?:gram)?\b|tiktok\b|snap(?:chat)?\b|horaires?\b|ouvert\b|open\b|adresse\b|localisation\b|location\b)/i;
const URL_IN_TEXT_RE =
  /https?:\/\/[^\s<>"{}|\\^`[\]]+|(?:linktr\.ee|taplink\.ws|taplink\.cc|beacons\.ai|lnksy\.me|app\.linkmeasy\.com|linkmeasy\.com|me-qr\.com|bio\.site|heylink\.me|campsite\.bio|solo\.to|wa\.me|maps\.app\.goo\.gl|goo\.gl\/maps|g\.page|drive\.google\.com|[a-z0-9-]+\.canva\.site)\/[^\s<>"{}|\\^`[\]]+/gi;
const MAPS_URL_RE =
  /^(?:maps\.app\.goo\.gl|goo\.gl|share\.google|g\.page|g\.co|(?:www\.|maps\.)?google\.[a-z.]+)$/i;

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

function isDangerousScheme(raw: string): boolean {
  const trimmed = raw.trim();
  if (!/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return false;
  return !/^https?:/i.test(trimmed);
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
    env?.VITRINE_IG_SESSIONID,
    env?.GOOGLE_PLACES_API_KEY,
    env?.GEMINI_API_KEY,
    env?.OPENAI_API_KEY,
    env?.ANTHROPIC_API_KEY,
    ...collectUrlSecrets(opts?.socialProxyUrl),
    ...collectUrlSecrets(env?.VITRINE_SOCIAL_PROXY_URL),
    ...collectUrlSecrets(opts?.sidecarUrl),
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
  secrets: readonly string[] = [],
): ExtractionDiagnostic {
  const stage = (d.stage || "instagram").trim().slice(0, 80) || "instagram";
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

function remainingTimeoutMs(deadlineAt: number): number {
  return Math.max(50, deadlineAt - Date.now());
}

async function readBoundedText(
  response: Response,
  maxBytes: number,
): Promise<{ text: string; oversized: boolean }> {
  if (!response.body) return { text: "", oversized: false };
  const cl = Number(response.headers.get("content-length"));
  if (Number.isFinite(cl) && cl > maxBytes) {
    await response.body.cancel().catch(() => {});
    return { text: "", oversized: true };
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return { text: text + decoder.decode(), oversized: false };
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => {});
        return { text: "", oversized: true };
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    await reader.cancel().catch(() => {});
    return { text, oversized: false };
  }
}

/**
 * Bounded linear O(N) balanced-brace JSON object extractor starting from `startIdx`.
 */
function extractBalancedJsonObject(
  source: string,
  startIdx: number,
  maxScanChars: number,
): { json: string | null; scanned: number; endIdx: number } {
  const openIdx = source.indexOf("{", startIdx);
  if (openIdx === -1) {
    return {
      json: null,
      scanned: Math.max(0, source.length - startIdx),
      endIdx: source.length,
    };
  }

  const scanLimit = Math.min(source.length, openIdx + Math.max(0, maxScanChars));
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = openIdx; i < scanLimit; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) {
        return {
          json: source.slice(openIdx, i + 1),
          scanned: i - openIdx + 1,
          endIdx: i + 1,
        };
      }
    }
  }
  return {
    json: null,
    scanned: Math.max(1, scanLimit - openIdx),
    endIdx: scanLimit,
  };
}

function extractAdditionalDataJson(html: string): Record<string, unknown> | null {
  // Shorter markers match both `window.__additionalDataLoaded(...)` and bare calls
  const markers = [
    "__additionalDataLoaded('extra'",
    '__additionalDataLoaded("extra"',
  ];
  const MAX_MARKER_ATTEMPTS = 12;
  let attempts = 0;
  let remainingScanBudget = Math.min(html.length * 2, 2_000_000);

  for (const marker of markers) {
    let idx = html.indexOf(marker);
    while (idx !== -1 && attempts < MAX_MARKER_ATTEMPTS && remainingScanBudget > 0) {
      attempts++;
      const commaIdx = html.indexOf(",", idx + marker.length);
      if (commaIdx === -1) break;

      const scan = extractBalancedJsonObject(
        html,
        commaIdx + 1,
        remainingScanBudget,
      );
      remainingScanBudget -= scan.scanned;

      if (scan.json) {
        try {
          const parsed = JSON.parse(scan.json) as unknown;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            return parsed as Record<string, unknown>;
          }
        } catch {
          // Try next occurrence
        }
        idx = html.indexOf(marker, Math.max(idx + marker.length, scan.endIdx));
      } else {
        idx = html.indexOf(marker, idx + marker.length);
      }
    }
    if (attempts >= MAX_MARKER_ATTEMPTS || remainingScanBudget <= 0) break;
  }
  return null;
}

function isLoginWallResponse(status: number, location: string | null, body: string): boolean {
  if (status === 429) return true;
  if (REDIRECT_STATUSES.has(status) && location && /\/accounts\/login/i.test(location)) {
    return true;
  }
  if (!body) return false;
  const sample = body.slice(0, 8192);
  if (
    /<title[^>]*>\s*Login\s*[•·-]\s*Instagram\s*<\/title>/i.test(sample) ||
    /"require_login"\s*:\s*true/i.test(sample) ||
    (sample.includes("/accounts/login/") &&
      !sample.includes("__additionalDataLoaded") &&
      !sample.includes("EmbeddedMediaImage") &&
      !sample.includes("Caption"))
  ) {
    return true;
  }
  return false;
}

interface MinedSocialText {
  phones: string[];
  socialLinks: SocialLinks;
  menuUrl?: string;
  mapsUrl?: string;
  menuItems: ExtractedMenuItem[];
}

function splitCaptionSegments(line: string): string[] {
  const byBullet = line.split(/\s*•\s*/).filter(Boolean);
  if (byBullet.length >= 2) {
    return byBullet.flatMap((seg) => splitCaptionSegments(seg));
  }
  const byPipe = line.split(/\s*\|\s*/).filter(Boolean);
  if (
    byPipe.length >= 2 &&
    byPipe.filter((s) => PRICE_HINT_RE.test(normalizeDigits(s).replace(/\u066B/g, "."))).length >= 2
  ) {
    return byPipe;
  }
  return [line];
}

function extractCaptionMenuItems(text: string, sourceUrl: string): ExtractedMenuItem[] {
  if (!text.trim()) return [];
  const lines: string[] = [];

  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const segments = splitCaptionSegments(trimmed);
    for (const rawSeg of segments) {
      const cleaned = rawSeg
        .replace(LEADING_DECORATION_RE, "")
        .replace(/\s+/g, " ")
        .trim();
      if (!cleaned || cleaned.length < 2 || cleaned.length > 160) continue;
      if (SKIP_CAPTION_LINE_RE.test(cleaned)) continue;
      // Skip lines containing phone numbers or opening hour ranges
      if (/\+216\s*\d|\b\d{1,2}[h:]\d{2}\s*[-–]\s*\d{1,2}[h:]\d{2}\b/i.test(cleaned)) {
        continue;
      }

      if (isMenuSectionHeading(cleaned)) {
        lines.push(cleaned);
        continue;
      }
      const norm = normalizeDigits(cleaned).replace(/\u066B/g, ".");
      if (PRICE_HINT_RE.test(norm) || Boolean(extractVariablePriceText(cleaned))) {
        lines.push(cleaned);
      }
    }
  }

  if (!lines.length) return [];
  return parseMenuTextToItems(lines.join("\n"), {
    defaultCurrency: "TND",
    allowBare: false,
    sourceUrl,
    confidence: 0.75,
  }).slice(0, MAX_MENU_DRAFT_ROWS);
}

function mineUrlsFromText(text: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  URL_IN_TEXT_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = URL_IN_TEXT_RE.exec(text)) !== null) {
    const raw = match[0].replace(/[.,;:!?)\]}"']+$/, "");
    if (!raw) continue;
    const withProto = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    try {
      const u = stripTrackingParams(new URL(withProto));
      u.hash = "";
      if (!seen.has(u.href)) {
        seen.add(u.href);
        found.push(u.href);
      }
    } catch {
      // Ignore malformed token
    }
  }
  return found;
}

function classifyAndAttachLink(
  rawUrl: string,
  socialLinks: SocialLinks,
  out: { menuUrl?: string; mapsUrl?: string; phones: string[] },
) {
  const waPhone = extractWhatsAppPhone(rawUrl);
  if (waPhone && !out.phones.includes(waPhone)) {
    out.phones.push(waPhone);
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.replace(/^http:/i, "https:"));
  } catch {
    return;
  }

  const driveDownload = convertGoogleDriveToDownloadUrl(parsed);
  if (driveDownload) {
    if (!out.menuUrl) out.menuUrl = driveDownload;
    if (!socialLinks.linkinbio) socialLinks.linkinbio = parsed.href;
    return;
  }

  const host = parsed.hostname.toLowerCase();
  if (MAPS_URL_RE.test(host)) {
    const isGoogle = /^(?:www\.|maps\.)?google\.[a-z.]+$/i.test(host);
    if (
      !isGoogle ||
      parsed.pathname.toLowerCase().startsWith("/maps") ||
      parsed.searchParams.has("cid") ||
      parsed.searchParams.has("ftid")
    ) {
      if (!out.mapsUrl) out.mapsUrl = parsed.href;
      return;
    }
  }

  if (isLinkInBioUrl(parsed)) {
    if (!socialLinks.linkinbio) socialLinks.linkinbio = parsed.href;
    return;
  }

  const classified = classifyDestinationUrl(parsed.href);
  if (classified.kind === "none" || !classified.url) return;

  switch (classified.kind) {
    case "instagram":
      socialLinks.instagram ||= classified.url;
      break;
    case "tiktok":
      socialLinks.tiktok ||= classified.url;
      break;
    case "facebook":
      socialLinks.facebook ||= classified.url;
      break;
    case "whatsapp":
      socialLinks.whatsapp ||= classified.url;
      break;
    case "linkinbio":
      socialLinks.linkinbio ||= classified.url;
      break;
    case "website": {
      const pathLower = parsed.pathname.toLowerCase();
      if (
        pathLower.endsWith(".pdf") ||
        /(?:^|\/)(?:menu|menus|carte|tarifs)(?:\/|$)/i.test(pathLower)
      ) {
        if (!out.menuUrl) out.menuUrl = classified.url;
      }
      socialLinks.website ||= classified.url;
      break;
    }
  }
}

function mineSocialText(
  text: string,
  extraUrls: readonly string[],
  sourceUrl: string,
): MinedSocialText {
  const phones = extractTunisianPhones(text);
  const socialLinks: SocialLinks = {};
  const tracker: { menuUrl?: string; mapsUrl?: string; phones: string[] } = {
    phones: [...phones],
  };

  for (const rawUrl of [...extraUrls, ...mineUrlsFromText(text)]) {
    classifyAndAttachLink(rawUrl, socialLinks, tracker);
  }

  const menuItems = extractCaptionMenuItems(text, sourceUrl);

  return {
    phones: uniqueStrings(tracker.phones),
    socialLinks,
    menuUrl: tracker.menuUrl,
    mapsUrl: tracker.mapsUrl,
    menuItems,
  };
}

function nameFromHandle(handle: string): string {
  return handle
    .replace(/[._-]+/g, " ")
    .trim()
    .replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
}

async function resolveInstagramShareUrl(
  preview: SourcePreview,
  rawUrl: string,
  deadlineAt: number,
  opts?: TransportOptions,
  secrets: readonly string[] = [],
): Promise<{
  resolved: SourcePreview;
  diagnostics: ExtractionDiagnostic[];
  authWalled: boolean;
}> {
  const diagnostics: ExtractionDiagnostic[] = [];
  const fetchImpl = opts?.fetch ?? globalThis.fetch;

  let currentUrl: URL;
  try {
    currentUrl = new URL(
      /^https?:\/\/(?:www\.)?instagr\.am\//i.test(rawUrl.trim())
        ? rawUrl.trim()
        : preview.url,
    );
  } catch {
    return { resolved: preview, diagnostics, authWalled: false };
  }

  const seen = new Set<string>();
  let authWalled = false;

  for (let hop = 0; hop < MAX_REDIRECT_HOPS; hop++) {
    if (seen.has(currentUrl.href)) break;
    seen.add(currentUrl.href);

    const safety = await assertSafePublicUrl(currentUrl, opts);
    if (!safety.ok) {
      diagnostics.push({
        stage: "security",
        code: safety.reason?.includes("resolved to non-public IP")
          ? "dns_rebind_blocked"
          : "ssrf_blocked",
        message: safety.reason || "Blocked unsafe Instagram redirect target.",
        recoverable: false,
      });
      return { resolved: preview, diagnostics, authWalled: false };
    }

    let response: Response;
    try {
      response = await fetchImpl(currentUrl.href, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(remainingTimeoutMs(deadlineAt)),
        headers: {
          "User-Agent": BROWSER_UA,
          "Accept-Language": ACCEPT_LANGUAGE,
          Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
        },
      });
    } catch (error) {
      const isTimeout =
        error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError");
      diagnostics.push({
        stage: "instagram",
        code: isTimeout ? "timeout" : "resolve_failed",
        message:
          error instanceof Error && error.message
            ? redactSecrets(error.message, secrets).slice(0, 300)
            : "Failed to resolve Instagram share URL.",
        recoverable: true,
      });
      return { resolved: preview, diagnostics, authWalled: false };
    }

    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => {});
      if (!location || !location.trim()) break;

      if (isDangerousScheme(location)) {
        diagnostics.push({
          stage: "security",
          code: "ssrf_blocked",
          message: "Blocked unsafe Instagram redirect scheme.",
          recoverable: false,
        });
        return { resolved: preview, diagnostics, authWalled: false };
      }

      let nextUrl: URL;
      try {
        nextUrl = new URL(location.trim(), currentUrl);
      } catch {
        break;
      }

      // Enforce SSRF / DNS safety BEFORE checking /accounts/login/ so private-IP redirects emit ssrf_blocked
      const nextSafety = await assertSafePublicUrl(nextUrl, opts);
      if (!nextSafety.ok) {
        diagnostics.push({
          stage: "security",
          code: nextSafety.reason?.includes("resolved to non-public IP")
            ? "dns_rebind_blocked"
            : "ssrf_blocked",
          message: nextSafety.reason || "Blocked unsafe Instagram redirect target.",
          recoverable: false,
        });
        return { resolved: preview, diagnostics, authWalled: false };
      }

      // Stop BEFORE following into /accounts/login/, but inspect ?next= first!
      if (/\/accounts\/login/i.test(nextUrl.pathname)) {
        authWalled = true;
        const nextParam = nextUrl.searchParams.get("next");
        if (nextParam) {
          try {
            const candidate = new URL(nextParam, "https://www.instagram.com");
            const inspected = inspectSource(candidate.href);
            if (inspected.platform === "Instagram" && !inspected.short) {
              return { resolved: inspected, diagnostics, authWalled: false };
            }
          } catch {
            // Fall through
          }
        }
        break;
      }

      try {
        const inspected = inspectSource(nextUrl.href);
        if (inspected.platform === "Instagram" && !inspected.short) {
          return { resolved: inspected, diagnostics, authWalled: false };
        }
      } catch {
        // Keep following redirects
      }
      currentUrl = nextUrl;
      continue;
    }

    await response.body?.cancel().catch(() => {});
    if (response.status === 429) authWalled = true;
    break;
  }

  return { resolved: preview, diagnostics, authWalled };
}

interface ParsedIgEmbed {
  username?: string;
  fullName?: string;
  locationName?: string;
  caption?: string;
  photos: string[];
  canonicalUrl?: string;
}

function parseInstagramEmbedHtml(html: string): ParsedIgEmbed {
  let username: string | undefined;
  let fullName: string | undefined;
  let locationName: string | undefined;
  let caption: string | undefined;
  const photos: string[] = [];
  let canonicalUrl: string | undefined;

  // 1. Structured JSON in window.__additionalDataLoaded('extra', {...})
  const extra = extractAdditionalDataJson(html);
  if (extra) {
    const media = (extra.shortcode_media ??
      (extra.graphql as Record<string, unknown> | undefined)?.shortcode_media ??
      extra) as Record<string, unknown> | undefined;
    if (media && typeof media === "object") {
      const owner = media.owner as Record<string, unknown> | undefined;
      if (owner) {
        username = nonEmpty(owner.username as string | undefined, 80);
        fullName = nonEmpty(owner.full_name as string | undefined, 200);
      }
      const location = media.location as Record<string, unknown> | undefined;
      if (location) {
        locationName = nonEmpty(location.name as string | undefined, 200);
      }
      const captionEdges = (
        media.edge_media_to_caption as
          | { edges?: Array<{ node?: { text?: string } }> }
          | undefined
      )?.edges;
      const capText = captionEdges?.[0]?.node?.text;
      if (typeof capText === "string" && capText.trim()) {
        caption = capText.trim();
      }

      // Carousel slides first (edge_sidecar_to_children)
      const sidecarEdges = (
        media.edge_sidecar_to_children as
          | { edges?: Array<{ node?: { display_url?: string } }> }
          | undefined
      )?.edges;
      if (Array.isArray(sidecarEdges)) {
        for (const edge of sidecarEdges) {
          const slideUrl = sanitizeHttpUrl(edge?.node?.display_url, 2048);
          if (slideUrl) photos.push(slideUrl);
        }
      }
      const displayUrl = sanitizeHttpUrl(media.display_url as string | undefined, 2048);
      if (displayUrl) photos.push(displayUrl);
    }
  }

  // 2. DOM & meta fallback via linkedom
  const { document } = parseHTML(html);

  if (!username) {
    const userEl =
      document.querySelector(".UsernameText") ||
      document.querySelector(".Username") ||
      document.querySelector(".CaptionUsername") ||
      document.querySelector(".HoverCardProfileLink");
    const domUser = nonEmpty(userEl?.textContent, 80)?.replace(/^@/, "");
    if (domUser && /^[a-z0-9._]{1,30}$/i.test(domUser)) {
      username = domUser;
    }
  }
  if (!username) {
    const titleText = document.querySelector("title")?.textContent ?? "";
    const m = titleText.match(/\(@([a-z0-9._]{1,30})\)/i);
    if (m?.[1]) username = m[1];
  }

  if (!locationName) {
    locationName = nonEmpty(document.querySelector(".Location")?.textContent, 200);
  }

  if (!caption) {
    const capEl = document.querySelector(".Caption");
    if (capEl) {
      // Remove nested username & comments nodes from a clone or strip text cleanly
      const capUser = capEl.querySelector(".CaptionUsername")?.textContent ?? "";
      const capComments = capEl.querySelector(".CaptionComments")?.textContent ?? "";
      let rawCap = capEl.textContent ?? "";
      if (capUser && rawCap.trimStart().startsWith(capUser.trim())) {
        rawCap = rawCap.trimStart().slice(capUser.trim().length);
      }
      if (capComments && rawCap.includes(capComments)) {
        rawCap = rawCap.replace(capComments, "");
      }
      const trimmedCap = rawCap.trim();
      if (trimmedCap) caption = trimmedCap;
    }
  }
  if (!caption) {
    const ogDesc = document
      .querySelector('meta[property="og:description"]')
      ?.getAttribute("content");
    if (ogDesc?.trim()) caption = ogDesc.trim();
  }

  const embedImg = sanitizeHttpUrl(
    document.querySelector("img.EmbeddedMediaImage")?.getAttribute("src"),
    2048,
  );
  if (embedImg) photos.push(embedImg);
  const ogImg = sanitizeHttpUrl(
    document.querySelector('meta[property="og:image"]')?.getAttribute("content"),
    2048,
  );
  if (ogImg) photos.push(ogImg);

  const canon = sanitizeHttpUrl(
    document.querySelector('link[rel="canonical"]')?.getAttribute("href"),
    2048,
  );
  if (canon) canonicalUrl = canon;

  return {
    username,
    fullName,
    locationName,
    caption,
    photos: uniqueStrings(photos),
    canonicalUrl,
  };
}

interface ParsedIgUser {
  username?: string;
  fullName?: string;
  biography?: string;
  externalUrls: string[];
  businessPhone?: string;
  businessAddress?: string;
  categoryName?: string;
  photos: string[];
}

function parseWebProfileInfoJson(payload: unknown): ParsedIgUser | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const rec = payload as Record<string, unknown>;
  const data = (rec.data as Record<string, unknown> | undefined) ?? rec;
  const user = (data.user as Record<string, unknown> | undefined) ?? undefined;
  if (!user || typeof user !== "object") return null;

  const externalUrls: string[] = [];
  if (typeof user.external_url === "string" && user.external_url.trim()) {
    externalUrls.push(user.external_url.trim());
  }
  if (Array.isArray(user.bio_links)) {
    for (const bl of user.bio_links) {
      if (bl && typeof bl === "object" && typeof (bl as Record<string, unknown>).url === "string") {
        const u = ((bl as Record<string, unknown>).url as string).trim();
        if (u) externalUrls.push(u);
      }
    }
  }

  let businessAddress: string | undefined;
  if (typeof user.business_address_json === "string" && user.business_address_json.trim()) {
    try {
      const addrObj = JSON.parse(user.business_address_json) as {
        street_address?: string;
        city_name?: string;
        zip_code?: string;
      };
      const parts = [addrObj.street_address, addrObj.city_name, addrObj.zip_code].filter(
        (p): p is string => Boolean(p && p.trim()),
      );
      if (parts.length) businessAddress = parts.join(", ");
    } catch {
      // Ignore malformed business_address_json
    }
  }

  const photos: string[] = [];
  const hdPic = sanitizeHttpUrl(user.profile_pic_url_hd as string | undefined, 2048);
  const stdPic = sanitizeHttpUrl(user.profile_pic_url as string | undefined, 2048);
  if (hdPic) photos.push(hdPic);
  else if (stdPic) photos.push(stdPic);

  const timeline = (
    user.edge_owner_to_timeline_media as
      | { edges?: Array<{ node?: { display_url?: string } }> }
      | undefined
  )?.edges;
  if (Array.isArray(timeline)) {
    for (const edge of timeline.slice(0, 6)) {
      const img = sanitizeHttpUrl(edge?.node?.display_url, 2048);
      if (img) photos.push(img);
    }
  }

  return {
    username: nonEmpty(user.username as string | undefined, 80),
    fullName: nonEmpty(user.full_name as string | undefined, 200),
    biography: typeof user.biography === "string" ? user.biography.trim() : undefined,
    externalUrls: uniqueStrings(externalUrls),
    businessPhone: nonEmpty(user.business_phone_number as string | undefined, 40),
    businessAddress: nonEmpty(businessAddress, 500),
    categoryName: nonEmpty(user.category_name as string | undefined, 120),
    photos: uniqueStrings(photos),
  };
}

function lookupDirectoryByIgHandle(handle: string) {
  try {
    const profilePreview = inspectSource(`https://www.instagram.com/${handle}/`);
    return findPublicListing(profilePreview);
  } catch {
    return null;
  }
}

async function trySidecarRender(
  targetUrl: string,
  deadlineAt: number,
  opts?: TransportOptions,
  secrets: readonly string[] = [],
): Promise<{ html: string; diagnostics: ExtractionDiagnostic[] } | null> {
  const fetcher = opts?.sidecarFetcher;
  const sidecarUrl = opts?.sidecarUrl?.trim();
  if (!fetcher && !sidecarUrl) return null;

  const endpoint = fetcher
    ? "https://maps-import.invalid/render-page"
    : `${sidecarUrl!.replace(/\/+$/, "")}/render-page`;
  const effectiveSecrets = [endpoint, ...secrets].sort((a, b) => b.length - a.length);
  const fetchFn = fetcher
    ? (input: string, init: RequestInit) => fetcher.fetch(input, init)
    : (opts?.fetch ?? globalThis.fetch);

  const diagnostics: ExtractionDiagnostic[] = [];
  try {
    const res = await fetchFn(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: targetUrl,
        timeoutMs: Math.min(remainingTimeoutMs(deadlineAt), 15_000),
      }),
      signal: AbortSignal.timeout(remainingTimeoutMs(deadlineAt)),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      diagnostics.push({
        stage: "instagram_sidecar",
        code: `sidecar_http_${res.status}`,
        message: `Sidecar /render-page returned HTTP ${res.status}.`,
        recoverable: true,
      });
      return { html: "", diagnostics };
    }
    const payload = (await res.json()) as { html?: string };
    return {
      html: typeof payload?.html === "string" ? payload.html : "",
      diagnostics,
    };
  } catch (error) {
    diagnostics.push({
      stage: "instagram_sidecar",
      code: "sidecar_render_failed",
      message:
        error instanceof Error && error.message
          ? redactSecrets(error.message, effectiveSecrets).slice(0, 300)
          : "Sidecar render failed.",
      recoverable: true,
    });
    return { html: "", diagnostics };
  }
}

function buildInstagramVenue(params: {
  sourceUrl: string;
  canonicalUrl: string;
  handle?: string;
  name?: string;
  description?: string;
  address?: string;
  locationText?: string;
  phone?: string;
  categoryName?: string;
  photos: string[];
  extraUrls?: string[];
  diagnostics: ExtractionDiagnostic[];
  secrets: readonly string[];
}): ReturnType<typeof ExtractedVenueSchema.safeParse> {
  const listing = params.handle ? lookupDirectoryByIgHandle(params.handle) : null;
  const combinedText = [params.description, params.locationText, params.address]
    .filter(Boolean)
    .join("\n");
  const extraUrls = uniqueStrings([
    ...(params.extraUrls ?? []),
    listing?.website || undefined,
    listing?.tiktok || undefined,
  ]);

  const mined = mineSocialText(combinedText, extraUrls, params.canonicalUrl);

  const socialLinks: SocialLinks = { ...mined.socialLinks };
  if (params.handle) {
    socialLinks.instagram = `https://www.instagram.com/${params.handle}/`;
  }

  const rawPhone =
    params.phone || mined.phones[0] || (listing?.phone ? listing.phone : undefined);
  const tnPhone = rawPhone ? normalizeTunisianPhone(rawPhone) : null;
  const phone = tnPhone ?? nonEmpty(rawPhone, 40);

  const address = nonEmpty(
    params.address || params.locationText || listing?.address,
    500,
  );
  const geo = detectTunisiaLocation({
    address,
    text: [params.name, params.locationText, params.description, address]
      .filter(Boolean)
      .join("\n"),
  });

  const resolvedName =
    nonEmpty(params.name, 200) ||
    nonEmpty(listing?.name, 200) ||
    (params.handle ? nonEmpty(nameFromHandle(params.handle), 200) : undefined) ||
    "Instagram Venue";

  const categories = params.categoryName ? [params.categoryName] : [];
  const kind = inferVenueKind(
    categories,
    [resolvedName, params.description?.slice(0, 200)].filter(Boolean).join(" "),
  );

  const languageSample = [
    resolvedName,
    params.description,
    address,
    ...mined.menuItems.slice(0, 8).map((m) => m.name),
  ]
    .filter(Boolean)
    .join(" ");
  const language = detectLanguage(languageSample);

  const validatedMenu: ExtractedMenuItem[] = [];
  for (const item of mined.menuItems) {
    const res = ExtractedMenuItemSchema.safeParse(item);
    if (res.success) validatedMenu.push(res.data);
  }

  const photos = uniqueStrings(
    params.photos.map((p) => sanitizeHttpUrl(p, 2048)),
  ).slice(0, 12);
  let description = nonEmpty(params.description, 2000);
  // Surface Maps URL discovered from external_url / bio_links so orchestrator can follow it
  if (mined.mapsUrl && (!description || !description.includes(mined.mapsUrl))) {
    const safeMapsUrl = mined.mapsUrl.trim().slice(0, 500);
    if (safeMapsUrl) {
      const joined = description ? `${description} ${safeMapsUrl}` : safeMapsUrl;
      description = joined.slice(0, 2000);
    }
  }

  // Strip any empty optional keys from socialLinks and cap URL lengths to <= 2048
  const cleanSocialLinks: SocialLinks = {};
  if (socialLinks.instagram?.trim()) {
    cleanSocialLinks.instagram = socialLinks.instagram.trim().slice(0, 2048);
  }
  if (socialLinks.tiktok?.trim()) {
    cleanSocialLinks.tiktok = socialLinks.tiktok.trim().slice(0, 2048);
  }
  if (socialLinks.facebook?.trim()) {
    cleanSocialLinks.facebook = socialLinks.facebook.trim().slice(0, 2048);
  }
  if (socialLinks.whatsapp?.trim()) {
    cleanSocialLinks.whatsapp = socialLinks.whatsapp.trim().slice(0, 2048);
  }
  if (socialLinks.linkinbio?.trim()) {
    cleanSocialLinks.linkinbio = socialLinks.linkinbio.trim().slice(0, 2048);
  }
  if (socialLinks.website?.trim()) {
    cleanSocialLinks.website = socialLinks.website.trim().slice(0, 2048);
  }
  if (socialLinks.orderingUrls?.length) {
    const cleanedOrders = uniqueStrings(socialLinks.orderingUrls)
      .map((u) => u.slice(0, 2048))
      .filter(Boolean);
    if (cleanedOrders.length) cleanSocialLinks.orderingUrls = cleanedOrders;
  }

  const safeMenuUrl = mined.menuUrl?.trim()
    ? mined.menuUrl.trim().slice(0, 2048)
    : undefined;
  const safeSourceUrl =
    params.sourceUrl.trim().slice(0, 2048) || "https://www.instagram.com/";
  const safeCanonicalUrl =
    params.canonicalUrl.trim().slice(0, 2048) || safeSourceUrl;

  const draft = {
    name: resolvedName,
    kind,
    sourceUrl: safeSourceUrl,
    canonicalUrl: safeCanonicalUrl,
    platform: "instagram" as const,
    ...(description ? { description } : {}),
    ...(address ? { address } : {}),
    ...(geo.governorate ? { governorate: geo.governorate } : {}),
    ...(geo.city ? { city: geo.city } : {}),
    ...(phone ? { phone } : {}),
    language,
    currency: "TND",
    photos,
    gallery: photos.length > 1 ? photos : [],
    reviews: [] as string[],
    socialLinks: cleanSocialLinks,
    ...(safeMenuUrl ? { menuUrl: safeMenuUrl } : {}),
    menu: validatedMenu,
    dedupeKeys: [] as string[],
    diagnostics: params.diagnostics.map((d) => sanitizeDiagnostic(d, params.secrets)),
  };

  draft.dedupeKeys = computeDedupeKeys(draft);
  return ExtractedVenueSchema.safeParse(draft);
}

export async function extractInstagramLink(
  url: string,
  opts?: TransportOptions,
): Promise<ExtractionResult> {
  const startedAt = Date.now();
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const deadlineAt = startedAt + timeoutMs;
  const attemptedStrategies: string[] = [];
  const diagnostics: ExtractionDiagnostic[] = [];

  const envSessionId =
    typeof process !== "undefined" ? process.env?.VITRINE_IG_SESSIONID : undefined;
  const envProxyUrl =
    typeof process !== "undefined" ? process.env?.VITRINE_SOCIAL_PROXY_URL : undefined;
  const sessionId = (opts?.igSessionId ?? envSessionId ?? "").trim();
  const socialProxyUrl = (opts?.socialProxyUrl ?? envProxyUrl ?? "").trim();
  const secrets = collectSecretTokens(opts);

  const finish = (
    ok: boolean,
    venue: ExtractionResult["venue"],
  ): ExtractionResult => {
    const cleanDiags = diagnostics.map((d) => sanitizeDiagnostic(d, secrets));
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
    // 1. Parse raw URL
    let parsed: SourcePreview;
    try {
      parsed = inspectSource(url);
    } catch (error) {
      diagnostics.push({
        stage: "parse",
        code: "invalid_url",
        message:
          error instanceof Error && error.message
            ? redactSecrets(error.message, secrets).slice(0, 300)
            : "Invalid Instagram URL.",
        recoverable: false,
      });
      return finish(false, null);
    }

    if (parsed.platform !== "Instagram") {
      diagnostics.push({
        stage: "parse",
        code: "not_instagram",
        message: `URL is ${parsed.platform}, not Instagram.`,
        recoverable: false,
      });
      return finish(false, null);
    }

    // Mandatory SSRF check BEFORE any network request
    const initialSafety = await assertSafePublicUrl(new URL(parsed.url), opts);
    if (!initialSafety.ok) {
      diagnostics.push({
        stage: "security",
        code: initialSafety.reason?.includes("resolved to non-public IP")
          ? "dns_rebind_blocked"
          : "ssrf_blocked",
        message: initialSafety.reason || "Blocked unsafe Instagram URL.",
        recoverable: false,
      });
      return finish(false, null);
    }

    // 2. Resolve /share/ or instagr.am short links
    let resolved = parsed;
    const isInstagrAm = /^https?:\/\/(?:www\.)?instagr\.am\//i.test(url.trim());
    if (parsed.short || isInstagrAm) {
      attemptedStrategies.push("instagram_resolve_share");
      const shareRes = await resolveInstagramShareUrl(parsed, url, deadlineAt, opts, secrets);
      diagnostics.push(...shareRes.diagnostics);
      resolved = shareRes.resolved;

      if (shareRes.diagnostics.some((d) => d.code === "ssrf_blocked" || d.code === "dns_rebind_blocked")) {
        return finish(false, null);
      }
      if (resolved.short && shareRes.authWalled) {
        diagnostics.push({
          stage: "instagram",
          code: "instagram_auth_wall",
          message: "Instagram redirected share link to login wall.",
          recoverable: true,
          hint: "Use a direct public Instagram post or reel URL (/p/ or /reel/), or configure igSessionId / socialProxyUrl.",
        });
        return finish(false, null);
      }
    }

    const fetchImpl = opts?.fetch ?? globalThis.fetch;

    // 3. Strategy 1 — Zero-Auth Post / Reel Embed (/p/<shortcode>/embed/captioned/ or /reel/<shortcode>/embed/captioned/)
    if (resolved.shortcode && (resolved.subKind === "post" || resolved.subKind === "reel")) {
      attemptedStrategies.push("instagram_embed_captioned");
      const kindSeg = resolved.subKind === "reel" ? "reel" : "p";
      const embedUrl = new URL(
        `https://www.instagram.com/${kindSeg}/${encodeURIComponent(resolved.shortcode)}/embed/captioned/`,
      );
      const embedSafety = await assertSafePublicUrl(embedUrl, opts);
      if (!embedSafety.ok) {
        diagnostics.push({
          stage: "security",
          code: embedSafety.reason?.includes("resolved to non-public IP")
            ? "dns_rebind_blocked"
            : "ssrf_blocked",
          message: embedSafety.reason || "Blocked Instagram embed URL.",
          recoverable: false,
        });
        return finish(false, null);
      }

      try {
        const response = await fetchImpl(embedUrl.href, {
          method: "GET",
          redirect: "manual",
          signal: AbortSignal.timeout(remainingTimeoutMs(deadlineAt)),
          headers: {
            "User-Agent": BROWSER_UA,
            "Accept-Language": ACCEPT_LANGUAGE,
            Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
          },
        });

        const location = response.headers.get("location");
        if (isLoginWallResponse(response.status, location, "")) {
          await response.body?.cancel().catch(() => {});
          diagnostics.push({
            stage: "instagram",
            code: "instagram_auth_wall",
            message: `Instagram embed endpoint returned auth wall (HTTP ${response.status}).`,
            recoverable: true,
            hint: "Try another public post/reel URL or configure igSessionId (VITRINE_IG_SESSIONID) / socialProxyUrl.",
          });
          return finish(false, null);
        }

        if (REDIRECT_STATUSES.has(response.status)) {
          await response.body?.cancel().catch(() => {});
          const locLower = (location ?? "").toLowerCase();
          const isWallRedirect =
            /\/(?:accounts\/login|challenge|consent|checkpoint)/i.test(locLower);
          diagnostics.push({
            stage: "instagram",
            code: isWallRedirect ? "instagram_auth_wall" : `embed_redirect_${response.status}`,
            message: isWallRedirect
              ? `Instagram embed redirected to auth/challenge wall (HTTP ${response.status}).`
              : `Instagram embed returned unexpected redirect (HTTP ${response.status}).`,
            recoverable: true,
            ...(isWallRedirect
              ? {
                  hint: "Try another public post/reel URL or configure igSessionId (VITRINE_IG_SESSIONID) / socialProxyUrl.",
                }
              : {}),
          });
          return finish(false, null);
        }

        if (response.status >= 400) {
          await response.body?.cancel().catch(() => {});
          diagnostics.push({
            stage: "instagram",
            code: response.status === 404 ? "not_found" : `http_${response.status}`,
            message: `Instagram embed returned HTTP ${response.status}.`,
            recoverable: response.status >= 500 || response.status === 429,
          });
          return finish(false, null);
        }

        const { text: html, oversized } = await readBoundedText(response, MAX_HTML_BYTES);
        if (oversized) {
          diagnostics.push({
            stage: "instagram",
            code: "response_too_large",
            message: "Instagram embed response exceeded size limit.",
            recoverable: false,
          });
          return finish(false, null);
        }

        if (isLoginWallResponse(response.status, null, html)) {
          diagnostics.push({
            stage: "instagram",
            code: "instagram_auth_wall",
            message: "Instagram embed returned a login wall page.",
            recoverable: true,
            hint: "Configure igSessionId (VITRINE_IG_SESSIONID) or socialProxyUrl (VITRINE_SOCIAL_PROXY_URL).",
          });
          return finish(false, null);
        }

        const embed = parseInstagramEmbedHtml(html);
        const hasEmbedSignal = Boolean(
          embed.username ||
            embed.fullName ||
            embed.caption ||
            embed.locationName ||
            embed.photos.length > 0,
        );
        if (!hasEmbedSignal) {
          diagnostics.push({
            stage: "instagram",
            code: "instagram_embed_empty",
            message: "Instagram embed returned no extractable post metadata, caption, or media.",
            recoverable: true,
            hint: "The post may be unavailable or gated; try another public post/reel URL or configure igSessionId / socialProxyUrl.",
          });
          return finish(false, null);
        }

        const handle = embed.username || resolved.handle;
        const canonical =
          embed.canonicalUrl ||
          `https://www.instagram.com/${kindSeg}/${resolved.shortcode}/`;

        const venueRes = buildInstagramVenue({
          sourceUrl: url,
          canonicalUrl: canonical,
          handle,
          name: embed.fullName || (handle ? nameFromHandle(handle) : undefined),
          description: embed.caption,
          locationText: embed.locationName,
          photos: embed.photos,
          diagnostics,
          secrets,
        });

        if (venueRes.success) {
          return finish(true, venueRes.data);
        }
        diagnostics.push({
          stage: "validate",
          code: "venue_schema_validation_failed",
          message: venueRes.error.issues
            .map((i) => `${i.path.join(".")}: ${i.message}`)
            .join("; ")
            .slice(0, 400),
          recoverable: false,
        });
        return finish(false, null);
      } catch (error) {
        const isTimeout =
          error instanceof Error &&
          (error.name === "TimeoutError" || error.name === "AbortError");
        diagnostics.push({
          stage: "instagram",
          code: isTimeout ? "timeout" : "embed_fetch_failed",
          message:
            error instanceof Error && error.message
              ? redactSecrets(error.message, secrets).slice(0, 300)
              : "Failed to fetch Instagram embed.",
          recoverable: true,
        });
        return finish(false, null);
      }
    }

    // 4. Profile Extraction (Strategy 2: Authenticated / Proxy; Strategy 3: Public Probe + Auth Wall + Directory Bridge)
    const handle = resolved.handle;
    if (!handle) {
      diagnostics.push({
        stage: "instagram",
        code: "unresolved_instagram_url",
        message: "Instagram URL did not resolve to a profile handle or post shortcode.",
        recoverable: true,
      });
      return finish(false, null);
    }

    const profileUrl = `https://www.instagram.com/${handle}/`;

    // Strategy 2A: Authenticated web_profile_info API (+ authenticated HTML fallback)
    if (sessionId) {
      attemptedStrategies.push("instagram_authenticated_profile");
      const apiUrl = new URL("https://www.instagram.com/api/v1/users/web_profile_info/");
      apiUrl.searchParams.set("username", handle);
      const apiSafety = await assertSafePublicUrl(apiUrl, opts);
      if (!apiSafety.ok) {
        diagnostics.push({
          stage: "security",
          code: apiSafety.reason?.includes("resolved to non-public IP")
            ? "dns_rebind_blocked"
            : "ssrf_blocked",
          message: apiSafety.reason || "Blocked unsafe Instagram API URL.",
          recoverable: false,
        });
        return finish(false, null);
      }

      try {
        const res = await fetchImpl(apiUrl.href, {
          method: "GET",
          redirect: "manual",
          signal: AbortSignal.timeout(remainingTimeoutMs(deadlineAt)),
          headers: {
            "User-Agent": BROWSER_UA,
            "Accept-Language": ACCEPT_LANGUAGE,
            Accept: "application/json",
            "x-ig-app-id": IG_WEB_APP_ID,
            Cookie: `sessionid=${sessionId}`,
          },
        });
        if (res.ok) {
          const rawJson = await res.json().catch(() => null);
          const user = parseWebProfileInfoJson(rawJson);
          if (user) {
            const venueRes = buildInstagramVenue({
              sourceUrl: url,
              canonicalUrl: profileUrl,
              handle: user.username || handle,
              name: user.fullName || nameFromHandle(user.username || handle),
              description: user.biography,
              address: user.businessAddress,
              phone: user.businessPhone,
              categoryName: user.categoryName,
              photos: user.photos,
              extraUrls: user.externalUrls,
              diagnostics,
              secrets,
            });
            if (venueRes.success) return finish(true, venueRes.data);
          }
        } else {
          await res.body?.cancel().catch(() => {});
          diagnostics.push({
            stage: "instagram",
            code: res.status === 429 ? "instagram_auth_wall" : `api_http_${res.status}`,
            message: `Authenticated Instagram API returned HTTP ${res.status}.`,
            recoverable: true,
          });
        }
      } catch (error) {
        const isTimeout =
          error instanceof Error &&
          (error.name === "TimeoutError" || error.name === "AbortError");
        diagnostics.push({
          stage: "instagram",
          code: isTimeout ? "timeout" : "authenticated_api_failed",
          message:
            error instanceof Error && error.message
              ? redactSecrets(error.message, secrets).slice(0, 300)
              : "Authenticated Instagram profile fetch failed.",
          recoverable: true,
        });
      }

      // Authenticated HTML fallback if API did not succeed and time remains
      if (Date.now() < deadlineAt) {
        const authHtmlSafety = await assertSafePublicUrl(new URL(profileUrl), opts);
        if (!authHtmlSafety.ok) {
          diagnostics.push({
            stage: "security",
            code: authHtmlSafety.reason?.includes("resolved to non-public IP")
              ? "dns_rebind_blocked"
              : "ssrf_blocked",
            message: authHtmlSafety.reason || "Blocked unsafe Instagram profile URL.",
            recoverable: false,
          });
          return finish(false, null);
        }

        try {
          const htmlRes = await fetchImpl(profileUrl, {
            method: "GET",
            redirect: "manual",
            signal: AbortSignal.timeout(remainingTimeoutMs(deadlineAt)),
            headers: {
              "User-Agent": BROWSER_UA,
              "Accept-Language": ACCEPT_LANGUAGE,
              Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
              Cookie: `sessionid=${sessionId}`,
            },
          });
          if (htmlRes.ok) {
            const { text: html } = await readBoundedText(htmlRes, MAX_HTML_BYTES);
            if (html && !isLoginWallResponse(htmlRes.status, null, html)) {
              const { document } = parseHTML(html);
              const ogTitle = nonEmpty(
                document.querySelector('meta[property="og:title"]')?.getAttribute("content"),
                200,
              );
              const ogDesc = nonEmpty(
                document.querySelector('meta[property="og:description"]')?.getAttribute("content"),
                1000,
              );
              const ogImg = sanitizeHttpUrl(
                document.querySelector('meta[property="og:image"]')?.getAttribute("content"),
                2048,
              );
              if (ogTitle && !/login\s*[•·-]\s*instagram/i.test(ogTitle)) {
                const cleanName = ogTitle.replace(/\s*\(@[^)]+\).*$/, "").trim();
                const venueRes = buildInstagramVenue({
                  sourceUrl: url,
                  canonicalUrl: profileUrl,
                  handle,
                  name: cleanName || nameFromHandle(handle),
                  description: ogDesc,
                  photos: ogImg ? [ogImg] : [],
                  diagnostics,
                  secrets,
                });
                if (venueRes.success) return finish(true, venueRes.data);
              }
            }
          } else {
            await htmlRes.body?.cancel().catch(() => {});
          }
        } catch {
          // Proceed to proxy / Strategy 3
        }
      }
    }

    // Strategy 2B: Operator-configured socialProxyUrl (do NOT SSRF-block operator proxy URL)
    if (socialProxyUrl && Date.now() < deadlineAt) {
      attemptedStrategies.push("instagram_social_proxy");
      const proxyEndpoint = `${socialProxyUrl}${socialProxyUrl.includes("?") ? "&" : "?"}url=${encodeURIComponent(profileUrl)}`;
      if (!secrets.includes(proxyEndpoint)) {
        secrets.unshift(proxyEndpoint);
      }
      try {
        const proxyRes = await fetchImpl(proxyEndpoint, {
          method: "GET",
          redirect: "manual",
          signal: AbortSignal.timeout(remainingTimeoutMs(deadlineAt)),
          headers: {
            Accept: "application/json",
            "User-Agent": BROWSER_UA,
          },
        });
        if (proxyRes.ok) {
          const rawJson = await proxyRes.json().catch(() => null);
          const user = parseWebProfileInfoJson(rawJson);
          if (user) {
            const venueRes = buildInstagramVenue({
              sourceUrl: url,
              canonicalUrl: profileUrl,
              handle: user.username || handle,
              name: user.fullName || nameFromHandle(user.username || handle),
              description: user.biography,
              address: user.businessAddress,
              phone: user.businessPhone,
              categoryName: user.categoryName,
              photos: user.photos,
              extraUrls: user.externalUrls,
              diagnostics,
              secrets,
            });
            if (venueRes.success) return finish(true, venueRes.data);
          }
        } else {
          await proxyRes.body?.cancel().catch(() => {});
          diagnostics.push({
            stage: "instagram_proxy",
            code: `proxy_http_${proxyRes.status}`,
            message: `Configured socialProxyUrl returned HTTP ${proxyRes.status}.`,
            recoverable: true,
          });
        }
      } catch (error) {
        const isTimeout =
          error instanceof Error &&
          (error.name === "TimeoutError" || error.name === "AbortError");
        diagnostics.push({
          stage: "instagram_proxy",
          code: isTimeout ? "timeout" : "proxy_fetch_failed",
          message:
            error instanceof Error && error.message
              ? redactSecrets(error.message, secrets).slice(0, 300)
              : "Social proxy request failed.",
          recoverable: true,
        });
      }
    }

    // Strategy 3: Zero-Auth Public Probe + Auth Wall Detection + Directory Bridge
    attemptedStrategies.push("instagram_public_profile");
    let sawAuthWall = false;
    let timedOut = false;

    if (Date.now() < deadlineAt) {
      const publicSafety = await assertSafePublicUrl(new URL(profileUrl), opts);
      if (!publicSafety.ok) {
        diagnostics.push({
          stage: "security",
          code: publicSafety.reason?.includes("resolved to non-public IP")
            ? "dns_rebind_blocked"
            : "ssrf_blocked",
          message: publicSafety.reason || "Blocked unsafe Instagram profile URL.",
          recoverable: false,
        });
        return finish(false, null);
      }

      try {
        const probeRes = await fetchImpl(profileUrl, {
          method: "GET",
          redirect: "manual",
          signal: AbortSignal.timeout(remainingTimeoutMs(deadlineAt)),
          headers: {
            "User-Agent": BROWSER_UA,
            "Accept-Language": ACCEPT_LANGUAGE,
            Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
          },
        });
        const location = probeRes.headers.get("location");
        if (
          isLoginWallResponse(probeRes.status, location, "") ||
          (REDIRECT_STATUSES.has(probeRes.status) &&
            Boolean(location) &&
            /\/(?:accounts\/login|challenge|consent|checkpoint)/i.test(location ?? ""))
        ) {
          await probeRes.body?.cancel().catch(() => {});
          sawAuthWall = true;
        } else if (probeRes.status === 404) {
          await probeRes.body?.cancel().catch(() => {});
          diagnostics.push({
            stage: "instagram",
            code: "not_found",
            message: `Instagram profile @${handle} returned HTTP 404.`,
            recoverable: false,
          });
        } else if (probeRes.status >= 400) {
          await probeRes.body?.cancel().catch(() => {});
          diagnostics.push({
            stage: "instagram",
            code: `http_${probeRes.status}`,
            message: `Instagram profile returned HTTP ${probeRes.status}.`,
            recoverable: probeRes.status >= 500 || probeRes.status === 429,
          });
        } else {
          const { text: html } = await readBoundedText(probeRes, MAX_HTML_BYTES);
          if (isLoginWallResponse(probeRes.status, null, html)) {
            sawAuthWall = true;
          } else if (html) {
            const { document } = parseHTML(html);
            const ogTitle = nonEmpty(
              document.querySelector('meta[property="og:title"]')?.getAttribute("content"),
              200,
            );
            const ogDesc = nonEmpty(
              document.querySelector('meta[property="og:description"]')?.getAttribute("content"),
              1000,
            );
            const ogImg = sanitizeHttpUrl(
              document.querySelector('meta[property="og:image"]')?.getAttribute("content"),
              2048,
            );
            if (ogTitle && !/login\s*[•·-]\s*instagram/i.test(ogTitle)) {
              const cleanName = ogTitle.replace(/\s*\(@[^)]+\).*$/, "").trim();
              const venueRes = buildInstagramVenue({
                sourceUrl: url,
                canonicalUrl: profileUrl,
                handle,
                name: cleanName || nameFromHandle(handle),
                description: ogDesc,
                photos: ogImg ? [ogImg] : [],
                diagnostics,
                secrets,
              });
              if (venueRes.success) return finish(true, venueRes.data);
            } else {
              sawAuthWall = true;
            }
          }
        }
      } catch (error) {
        const isTimeout =
          error instanceof Error &&
          (error.name === "TimeoutError" || error.name === "AbortError");
        if (isTimeout) timedOut = true;
        diagnostics.push({
          stage: "instagram",
          code: isTimeout ? "timeout" : "profile_fetch_failed",
          message:
            error instanceof Error && error.message
              ? redactSecrets(error.message, secrets).slice(0, 300)
              : "Failed to probe Instagram profile.",
          recoverable: true,
        });
      }
    }

    // Optional sidecar fallback if walled and sidecar configured
    if (sawAuthWall && (opts?.sidecarFetcher || opts?.sidecarUrl) && Date.now() < deadlineAt) {
      attemptedStrategies.push("instagram_sidecar_render");
      const sidecarRes = await trySidecarRender(profileUrl, deadlineAt, opts, secrets);
      if (sidecarRes) {
        diagnostics.push(...sidecarRes.diagnostics);
        if (sidecarRes.html && !isLoginWallResponse(200, null, sidecarRes.html)) {
          const { document } = parseHTML(sidecarRes.html);
          const ogTitle = nonEmpty(
            document.querySelector('meta[property="og:title"]')?.getAttribute("content"),
            200,
          );
          const ogDesc = nonEmpty(
            document.querySelector('meta[property="og:description"]')?.getAttribute("content"),
            1000,
          );
          const ogImg = sanitizeHttpUrl(
            document.querySelector('meta[property="og:image"]')?.getAttribute("content"),
            2048,
          );
          if (ogTitle && !/login\s*[•·-]\s*instagram/i.test(ogTitle)) {
            const cleanName = ogTitle.replace(/\s*\(@[^)]+\).*$/, "").trim();
            const venueRes = buildInstagramVenue({
              sourceUrl: url,
              canonicalUrl: profileUrl,
              handle,
              name: cleanName || nameFromHandle(handle),
              description: ogDesc,
              photos: ogImg ? [ogImg] : [],
              diagnostics,
              secrets,
            });
            if (venueRes.success) return finish(true, venueRes.data);
          }
        }
      }
    }

    if (sawAuthWall) {
      diagnostics.push({
        stage: "instagram",
        code: "instagram_auth_wall",
        message: `Instagram profile @${handle} requires authentication or hit rate limiting (429/login wall).`,
        recoverable: true,
        hint: "Use a public Instagram post or reel URL (/p/ or /reel/), or configure igSessionId (VITRINE_IG_SESSIONID) or socialProxyUrl (VITRINE_SOCIAL_PROXY_URL).",
      });
    }

    // Directory cross-match bridge (Overture places index)
    if (!timedOut) {
      attemptedStrategies.push("instagram_directory_bridge");
      const listing = lookupDirectoryByIgHandle(handle);
      if (listing) {
        const venueRes = buildInstagramVenue({
          sourceUrl: url,
          canonicalUrl: profileUrl,
          handle,
          name: listing.name,
          address: listing.address || undefined,
          phone: listing.phone || undefined,
          photos: [],
          extraUrls: [listing.website, listing.tiktok].filter(Boolean),
          diagnostics,
          secrets,
        });
        if (venueRes.success) {
          return finish(true, venueRes.data);
        }
      }
    }

    if (diagnostics.length === 0) {
      diagnostics.push({
        stage: "instagram",
        code: "instagram_auth_wall",
        message: `Unable to extract Instagram profile @${handle} without authentication.`,
        recoverable: true,
        hint: "Use a public Instagram post or reel URL (/p/ or /reel/), or configure igSessionId (VITRINE_IG_SESSIONID) or socialProxyUrl (VITRINE_SOCIAL_PROXY_URL).",
      });
    }

    return finish(false, null);
  } catch (error) {
    diagnostics.push({
      stage: "instagram",
      code: "unexpected_error",
      message:
        error instanceof Error && error.message
          ? redactSecrets(error.message, secrets).slice(0, 300)
          : "Unexpected error extracting Instagram link.",
      recoverable: true,
    });
    return finish(false, null);
  }
}
