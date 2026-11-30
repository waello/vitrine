import { parseHTML } from "linkedom";
import type {
  ExtractedMenuItem,
  ExtractionDiagnostic,
  TransportOptions,
} from "../schema/venue-ingestion";
import { detectTunisiaLocation } from "../tunisia/geography";
import {
  extractTunisianPhones,
  normalizeDigits,
  normalizeTunisianPhone,
} from "../tunisia/normalize";
import {
  extractVariablePriceText,
  isMenuSectionHeading,
  parseMenuTextToItems,
} from "../vitrine-menu-import";
import { assertSafePublicUrl } from "../vitrine-source-resolve";
import {
  isPrivateOrBlockedHost,
  stripTrackingParams,
} from "../vitrine-website-url";

export type DiscoveredLinkKind =
  | "menu"
  | "pdf"
  | "maps"
  | "ordering"
  | "whatsapp"
  | "instagram"
  | "tiktok"
  | "facebook"
  | "linkinbio"
  | "website"
  | "other";

export interface DiscoveredLink {
  url: string;
  label?: string;
  kind: DiscoveredLinkKind;
}

export interface LinkInBioResult {
  links: DiscoveredLink[];
  phones: string[];
  addressHints: string[];
  diagnostics: ExtractionDiagnostic[];
  title?: string;
  description?: string;
  menuItems?: ExtractedMenuItem[];
  canonicalUrl?: string;
}

const DEFAULT_TIMEOUT_MS = 12_000;
const MAX_HTML_BYTES = 1_600_000;
const MAX_REDIRECT_HOPS = 6;
const MAX_RECURSIVE_DEPTH = 2;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const ACCEPT_LANGUAGE = "fr-TN,fr;q=0.9,ar;q=0.8,en;q=0.7";

const LINK_IN_BIO_HOSTS = [
  "linktr.ee",
  "taplink.ws",
  "taplink.cc",
  "beacons.ai",
  "lnksy.me",
  "linkmeasy.com",
  "me-qr.com",
  "bio.site",
  "heylink.me",
  "canva.site",
  "solo.to",
  "campsite.bio",
  "flowcode.com",
  "menuqrcode.tn",
  "digiresto.tn",
  "ola.click",
  "msha.ke",
  "hoo.be",
  "snipfeed.co",
  "lnk.bio",
  "carrd.co",
];

const ORDERING_HOSTS = [
  "foodbooking.com",
  "order.online",
  "glovoapp.com",
  "yassir.com",
  "jumia.com.tn",
  "ubereats.com",
  "deliveroo.com",
  "deliveroo.fr",
  "just-eat.fr",
  "takeaway.com",
  "talabat.com",
];

const MAPS_HOST_RE =
  /^(?:maps\.app\.goo\.gl|goo\.gl|share\.google|g\.page|g\.co|(?:www\.|maps\.)?google\.[a-z.]+)$/i;

const MENU_PATH_OR_LABEL_RE =
  /(?:^|[\s/_.-])(?:menu|menus|carte|la-carte|tarifs|boissons|plats|patisserie|patisseries|carte-des-vins|nos-plats)(?:$|[\s/_.-])|قائمة|المنيو|الأسعار/i;

const ORDER_PATH_OR_LABEL_RE =
  /(?:^|[\s/_.-])(?:order|order-online|commander|commande|livraison|delivery|api\/fb)(?:$|[\s/_.-])|طلب|توصيل/i;

const ADDRESS_MARKER_RE =
  /(?:^|\b)(?:av\.?|avenue|rue|bd\.?|boulevard|route|impasse|place|corniche|lac\s*\d|centre\s+urbain|zone\s+touristique|ميدان|شارع|نهج|طريق|ساحة|تونس|المرسى|سوسة|صفاقس|الحمامات|نابل|بنزرت|جربة|المنستير|المهدية|قرطاج|قمرت|أريانة|المنزه|البحيرة)/i;

const PRICE_HINT_RE =
  /(?:\d{1,4}(?:[.,]\d{1,3})?\s*(?:TND|DT|EUR|USD|GBP|€|£|\$|د\.?\s*ت\.?|دينار|مليم)|\d{1,4}\s*(?:d\.?t\.?|d|د)\s*\d{1,3})/i;

const LEADING_DECORATION_RE = /^[^A-Za-z0-9\u00C0-\u024F\u0600-\u06FF]+/;

function matchesDomain(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

export function isLinkInBioUrl(rawUrl: string | URL): boolean {
  let parsed: URL;
  try {
    parsed = typeof rawUrl === "string" ? new URL(rawUrl) : rawUrl;
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (host === "drive.google.com") {
    return /^\/(?:file\/d\/[^/]+|uc(?:\/|$)|drive\/)/i.test(parsed.pathname);
  }
  return LINK_IN_BIO_HOSTS.some((domain) => matchesDomain(host, domain));
}

export function convertGoogleDriveToDownloadUrl(rawUrl: string | URL): string | null {
  let parsed: URL;
  try {
    parsed = typeof rawUrl === "string" ? new URL(rawUrl) : rawUrl;
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== "drive.google.com") return null;

  const fileMatch = parsed.pathname.match(/^\/file\/d\/([a-zA-Z0-9_-]{8,128})(?:\/|$)/);
  if (fileMatch?.[1]) {
    return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(fileMatch[1])}`;
  }
  if (/^\/uc(?:\/|$)/i.test(parsed.pathname) && parsed.searchParams.get("id")) {
    const id = parsed.searchParams.get("id")!.trim();
    if (/^[a-zA-Z0-9_-]{8,128}$/.test(id)) {
      return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`;
    }
  }
  return null;
}

export function extractWhatsAppPhone(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  if (/^tel:/i.test(trimmed)) {
    const rawPart = trimmed.slice(4);
    let decoded = rawPart;
    try {
      decoded = decodeURIComponent(rawPart);
    } catch {
      // Malformed %-encoding in tel: URI; fall back to raw substring
    }
    const rawNum = decoded.split(/[;?]/)[0] ?? "";
    return normalizeTunisianPhone(rawNum);
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  if (host === "wa.me") {
    const seg = parsed.pathname.split("/").filter(Boolean)[0] ?? "";
    return normalizeTunisianPhone(seg);
  }
  if (
    host === "api.whatsapp.com" ||
    host === "web.whatsapp.com" ||
    host === "whatsapp.com" ||
    host === "www.whatsapp.com"
  ) {
    const phoneParam = parsed.searchParams.get("phone") ?? "";
    if (phoneParam) return normalizeTunisianPhone(phoneParam);
  }
  return null;
}

function normalizeVisitKey(url: URL): string {
  const cleaned = stripTrackingParams(url);
  cleaned.hash = "";
  const pathname = cleaned.pathname.replace(/\/+$/, "") || "/";
  return `${cleaned.hostname.toLowerCase()}${pathname}${cleaned.search}`;
}

function isDangerousScheme(raw: string): boolean {
  const trimmed = raw.trim();
  if (!/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return false;
  return !/^https?:/i.test(trimmed);
}

function uniqueStrings(items: readonly (string | undefined | null)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const trimmed = typeof item === "string" ? item.trim() : "";
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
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
  const stage = (d.stage || "linkinbio").trim().slice(0, 80) || "linkinbio";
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

function cleanText(raw: string | null | undefined, maxLen = 400): string {
  if (!raw) return "";
  return raw
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function classifyUrl(
  url: URL,
  label = "",
): { kind: DiscoveredLinkKind; normalizedUrl: string } {
  const host = url.hostname.toLowerCase().replace(/\.+$/, "");

  const driveDownload = convertGoogleDriveToDownloadUrl(url);
  if (driveDownload) {
    return { kind: "pdf", normalizedUrl: driveDownload };
  }

  const cleaned = stripTrackingParams(url);
  cleaned.hash = "";
  const href = cleaned.href;
  const pathLower = cleaned.pathname.toLowerCase();
  const labelLower = label.toLowerCase();

  if (
    host === "wa.me" ||
    host === "api.whatsapp.com" ||
    host === "web.whatsapp.com" ||
    host === "chat.whatsapp.com" ||
    host === "whatsapp.com" ||
    host === "www.whatsapp.com"
  ) {
    return { kind: "whatsapp", normalizedUrl: href };
  }

  if (
    matchesDomain(host, "instagram.com") ||
    matchesDomain(host, "instagr.am")
  ) {
    return { kind: "instagram", normalizedUrl: href };
  }

  if (matchesDomain(host, "tiktok.com")) {
    return { kind: "tiktok", normalizedUrl: href };
  }

  if (
    matchesDomain(host, "facebook.com") ||
    matchesDomain(host, "fb.com") ||
    host === "fb.me"
  ) {
    return { kind: "facebook", normalizedUrl: href };
  }

  if (MAPS_HOST_RE.test(host)) {
    const isGoogleDomain = /^(?:www\.|maps\.)?google\.[a-z.]+$/i.test(host);
    if (
      !isGoogleDomain ||
      pathLower.startsWith("/maps") ||
      cleaned.searchParams.has("cid") ||
      cleaned.searchParams.has("ftid") ||
      cleaned.searchParams.has("ludocid") ||
      cleaned.searchParams.has("kgmid")
    ) {
      return { kind: "maps", normalizedUrl: href };
    }
  }

  if (
    pathLower.endsWith(".pdf") ||
    /\.pdf(?:$|\?)/i.test(href) ||
    (host === "drive.usercontent.google.com" && pathLower.startsWith("/download"))
  ) {
    return { kind: "pdf", normalizedUrl: href };
  }

  if (ORDERING_HOSTS.some((d) => matchesDomain(host, d))) {
    return { kind: "ordering", normalizedUrl: href };
  }

  if (isLinkInBioUrl(cleaned)) {
    return { kind: "linkinbio", normalizedUrl: href };
  }

  if (MENU_PATH_OR_LABEL_RE.test(pathLower) || MENU_PATH_OR_LABEL_RE.test(labelLower)) {
    return { kind: "menu", normalizedUrl: href };
  }

  if (ORDER_PATH_OR_LABEL_RE.test(pathLower) || ORDER_PATH_OR_LABEL_RE.test(labelLower)) {
    return { kind: "ordering", normalizedUrl: href };
  }

  return { kind: "website", normalizedUrl: href };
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

function extractInlineMenuItemsFromText(
  lines: string[],
  sourceUrl: string,
): ExtractedMenuItem[] {
  const candidates: string[] = [];
  for (const rawLine of lines) {
    const segments = rawLine
      .split(/\r?\n|\s+[|•]\s+/)
      .map((s) => s.replace(LEADING_DECORATION_RE, "").replace(/\s+/g, " ").trim())
      .filter((s) => s.length >= 2 && s.length <= 160);

    for (const seg of segments) {
      if (/^https?:\/\//i.test(seg)) continue;
      if (isMenuSectionHeading(seg)) {
        candidates.push(seg);
        continue;
      }
      const norm = normalizeDigits(seg).replace(/\u066B/g, ".");
      if (PRICE_HINT_RE.test(norm) || Boolean(extractVariablePriceText(seg))) {
        candidates.push(seg);
      }
    }
  }
  if (!candidates.length) return [];
  return parseMenuTextToItems(candidates.join("\n"), {
    defaultCurrency: "TND",
    allowBare: false,
    sourceUrl,
    confidence: 0.72,
  });
}

function extractAddressHintsFromLines(lines: string[]): string[] {
  const hints: string[] = [];
  const seen = new Set<string>();
  for (const raw of lines) {
    const line = cleanText(raw, 200);
    if (line.length < 6 || line.length > 180) continue;
    if (/^https?:\/\//i.test(line)) continue;
    if (PRICE_HINT_RE.test(normalizeDigits(line))) continue;
    const geo = detectTunisiaLocation({ address: line, text: line });
    const hasMarker = ADDRESS_MARKER_RE.test(line);
    if ((geo.inTunisia && (geo.city || geo.governorate)) || hasMarker) {
      const key = line.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        hints.push(line);
      }
    }
  }
  return hints.slice(0, 6);
}

function isHubSelfLink(candidate: URL, current: URL): boolean {
  const cHost = candidate.hostname.toLowerCase().replace(/^www\./, "");
  const curHost = current.hostname.toLowerCase().replace(/^www\./, "");
  if (cHost !== curHost) return false;
  const cPath = candidate.pathname.replace(/\/+$/, "") || "/";
  const curPath = current.pathname.replace(/\/+$/, "") || "/";
  if (cPath === curPath) return true;
  // Ignore platform boilerplate links (privacy, terms, login, signup, pricing)
  if (
    /^\/(?:privacy|terms|login|signup|register|pricing|about|help|support|s\/|discover|blog)(?:\/|$)/i.test(
      cPath,
    )
  ) {
    return true;
  }
  return false;
}

interface InternalCrawlState {
  visited: Set<string>;
  links: DiscoveredLink[];
  seenLinkKeys: Set<string>;
  phones: string[];
  seenPhones: Set<string>;
  addressHints: string[];
  seenAddresses: Set<string>;
  menuItems: ExtractedMenuItem[];
  seenMenuKeys: Set<string>;
  diagnostics: ExtractionDiagnostic[];
  title?: string;
  description?: string;
  canonicalUrl?: string;
  deadlineAt: number;
  secrets: readonly string[];
}

function addPhone(state: InternalCrawlState, phone: string | null) {
  if (!phone || state.seenPhones.has(phone)) return;
  state.seenPhones.add(phone);
  state.phones.push(phone);
}

function addAddress(state: InternalCrawlState, hint: string) {
  const cleaned = cleanText(hint, 200);
  if (!cleaned) return;
  const key = cleaned.toLowerCase();
  if (state.seenAddresses.has(key)) return;
  state.seenAddresses.add(key);
  state.addressHints.push(cleaned);
}

function addMenuItems(state: InternalCrawlState, items: ExtractedMenuItem[]) {
  for (const item of items) {
    const key = `${item.name.toLowerCase()}:${item.priceMillimes ?? item.priceText ?? ""}`;
    if (state.seenMenuKeys.has(key)) continue;
    state.seenMenuKeys.add(key);
    state.menuItems.push(item);
  }
}

function addLink(state: InternalCrawlState, link: DiscoveredLink) {
  const safeUrl = link.url.trim().slice(0, 2048);
  if (!safeUrl) return;
  const key = `${link.kind}:${safeUrl}`;
  if (state.seenLinkKeys.has(key)) return;
  state.seenLinkKeys.add(key);
  state.links.push({ ...link, url: safeUrl });
}

function remainingTimeoutMs(deadlineAt: number): number {
  return Math.max(50, deadlineAt - Date.now());
}

async function crawlHub(
  rawUrl: string,
  depth: number,
  state: InternalCrawlState,
  opts?: TransportOptions,
): Promise<void> {
  if (depth > MAX_RECURSIVE_DEPTH) return;

  let currentUrl: URL;
  try {
    currentUrl = new URL(rawUrl.trim());
  } catch {
    state.diagnostics.push({
      stage: "linkinbio",
      code: "invalid_url",
      message: `Invalid Link-in-Bio URL: ${rawUrl.slice(0, 120)}`,
      recoverable: false,
    });
    return;
  }

  // Always check SSRF/DNS BEFORE any fetch
  const initialSafety = await assertSafePublicUrl(currentUrl, opts);
  if (!initialSafety.ok) {
    state.diagnostics.push({
      stage: "security",
      code: initialSafety.reason?.includes("resolved to non-public IP")
        ? "dns_rebind_blocked"
        : "ssrf_blocked",
      message: initialSafety.reason || "Blocked non-public Link-in-Bio URL.",
      recoverable: false,
    });
    return;
  }

  const initialKey = normalizeVisitKey(currentUrl);
  if (state.visited.has(initialKey)) {
    state.diagnostics.push({
      stage: "linkinbio",
      code: "cycle_detected",
      message: `Cycle detected while unwrapping Link-in-Bio hub ${currentUrl.href}.`,
      recoverable: true,
    });
    return;
  }
  state.visited.add(initialKey);

  // Special case: Google Drive share link -> synthesize direct download link immediately
  const directDriveDownload = convertGoogleDriveToDownloadUrl(currentUrl);
  if (directDriveDownload) {
    addLink(state, {
      url: directDriveDownload,
      label: "Google Drive PDF",
      kind: "pdf",
    });
    if (!state.canonicalUrl) state.canonicalUrl = currentUrl.href;
    // If it's already a /uc download URL, no HTML page to inspect
    if (/^\/uc(?:\/|$)/i.test(currentUrl.pathname)) {
      return;
    }
  }

  const fetchImpl = opts?.fetch ?? globalThis.fetch;
  let response: Response | null = null;
  let redirectedOutOfHub = false;

  for (let hop = 0; hop < MAX_REDIRECT_HOPS; hop++) {
    if (Date.now() >= state.deadlineAt) {
      state.diagnostics.push({
        stage: "linkinbio",
        code: "timeout",
        message: `Timed out while fetching ${currentUrl.href}.`,
        recoverable: true,
      });
      return;
    }

    if (hop > 0) {
      const hopSafety = await assertSafePublicUrl(currentUrl, opts);
      if (!hopSafety.ok) {
        state.diagnostics.push({
          stage: "security",
          code: hopSafety.reason?.includes("resolved to non-public IP")
            ? "dns_rebind_blocked"
            : "ssrf_blocked",
          message: hopSafety.reason || "Blocked SSRF redirect target.",
          recoverable: false,
        });
        return;
      }
      const hopKey = normalizeVisitKey(currentUrl);
      if (state.visited.has(hopKey)) {
        state.diagnostics.push({
          stage: "linkinbio",
          code: "cycle_detected",
          message: `Redirect cycle detected at ${currentUrl.href}.`,
          recoverable: true,
        });
        return;
      }
      state.visited.add(hopKey);
    }

    try {
      response = await fetchImpl(currentUrl.href, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(remainingTimeoutMs(state.deadlineAt)),
        headers: {
          "User-Agent": BROWSER_UA,
          "Accept-Language": ACCEPT_LANGUAGE,
          Accept: "text/html,application/xhtml+xml,application/pdf,*/*;q=0.8",
        },
      });
    } catch (error) {
      const isTimeout =
        error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError");
      state.diagnostics.push({
        stage: "linkinbio",
        code: isTimeout ? "timeout" : "fetch_failed",
        message:
          error instanceof Error && error.message
            ? redactSecrets(error.message, state.secrets).slice(0, 300)
            : `Network error fetching ${currentUrl.href}.`,
        recoverable: true,
      });
      return;
    }

    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => {});
      if (!location || !location.trim()) {
        return;
      }
      if (isDangerousScheme(location)) {
        state.diagnostics.push({
          stage: "security",
          code: "ssrf_blocked",
          message: "Blocked redirect to dangerous URL scheme.",
          recoverable: false,
        });
        return;
      }
      let nextUrl: URL;
      try {
        nextUrl = new URL(location.trim(), currentUrl);
      } catch {
        return;
      }
      const nextSafety = await assertSafePublicUrl(nextUrl, opts);
      if (!nextSafety.ok) {
        state.diagnostics.push({
          stage: "security",
          code: nextSafety.reason?.includes("resolved to non-public IP")
            ? "dns_rebind_blocked"
            : "ssrf_blocked",
          message: nextSafety.reason || "Blocked SSRF redirect target.",
          recoverable: false,
        });
        return;
      }

      // Check WhatsApp phone in redirect
      const waPhone = extractWhatsAppPhone(nextUrl.href);
      if (waPhone) addPhone(state, waPhone);

      const cleanedNext = stripTrackingParams(nextUrl);
      cleanedNext.hash = "";

      // Check Google Drive /file/d/<id>/view or /uc redirect BEFORE isLinkInBioUrl so PDF rewrite is preserved
      const redirectDriveDownload = convertGoogleDriveToDownloadUrl(cleanedNext);
      if (redirectDriveDownload) {
        addLink(state, {
          url: redirectDriveDownload,
          label: "Google Drive PDF",
          kind: "pdf",
        });
        if (!state.canonicalUrl) state.canonicalUrl = cleanedNext.href.slice(0, 2048);
        redirectedOutOfHub = true;
        break;
      }

      // If a QR/Link-in-Bio hub redirects directly to a non-hub destination (PDF, menu page, Maps, website, WhatsApp)
      if (!isLinkInBioUrl(cleanedNext)) {
        const classified = classifyUrl(cleanedNext);
        addLink(state, {
          url: classified.normalizedUrl,
          kind: classified.kind,
        });
        if (!state.canonicalUrl) {
          state.canonicalUrl = classified.normalizedUrl.slice(0, 2048);
        }
        redirectedOutOfHub = true;
        break;
      }

      currentUrl = cleanedNext;
      continue;
    }

    break;
  }

  if (redirectedOutOfHub || !response) return;

  if (!state.canonicalUrl) {
    state.canonicalUrl = stripTrackingParams(currentUrl).href.slice(0, 2048);
  }

  if (response.status >= 400) {
    await response.body?.cancel().catch(() => {});
    // For Google Drive share pages, we already synthesized the /uc?export=download link
    if (!directDriveDownload) {
      state.diagnostics.push({
        stage: "linkinbio",
        code: response.status === 404 ? "not_found" : `http_${response.status}`,
        message: `Link-in-Bio host returned HTTP ${response.status} for ${currentUrl.href}.`,
        recoverable: response.status === 429 || response.status >= 500,
      });
    }
    return;
  }

  const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
  if (contentType.includes("application/pdf")) {
    await response.body?.cancel().catch(() => {});
    addLink(state, {
      url: stripTrackingParams(currentUrl).href,
      kind: "pdf",
    });
    return;
  }

  const { text: html, oversized } = await readBoundedText(response, MAX_HTML_BYTES);
  if (oversized) {
    state.diagnostics.push({
      stage: "linkinbio",
      code: "response_too_large",
      message: `Link-in-Bio page ${currentUrl.href} exceeded ${MAX_HTML_BYTES} byte limit.`,
      recoverable: false,
    });
    return;
  }
  if (!html.trim()) return;

  const { document } = parseHTML(html);
  const rawCandidates: Array<{ url: string; label?: string }> = [];

  // 1. Metadata: title & description
  const ogTitle = cleanText(
    document.querySelector('meta[property="og:title"]')?.getAttribute("content"),
    200,
  );
  const h1Title = cleanText(document.querySelector("h1")?.textContent, 200);
  const docTitle = cleanText(document.querySelector("title")?.textContent, 200);
  const metaDesc = cleanText(
    document.querySelector('meta[property="og:description"]')?.getAttribute("content") ||
      document.querySelector('meta[name="description"]')?.getAttribute("content"),
    600,
  );

  // 2. Linktree __NEXT_DATA__ structured payload
  const nextDataEl = document.querySelector("script#__NEXT_DATA__");
  if (nextDataEl?.textContent) {
    try {
      const parsed = JSON.parse(nextDataEl.textContent) as {
        props?: {
          pageProps?: {
            account?: {
              pageTitle?: string;
              description?: string;
              username?: string;
            };
            links?: Array<{ title?: string; url?: string }>;
            socialLinks?: Array<{ type?: string; url?: string }>;
          };
        };
      };
      const pageProps = parsed?.props?.pageProps;
      if (pageProps?.account) {
        if (!state.title && pageProps.account.pageTitle) {
          state.title = cleanText(pageProps.account.pageTitle, 200);
        }
        if (!state.description && pageProps.account.description) {
          state.description = cleanText(pageProps.account.description, 1000);
        }
      }
      for (const item of pageProps?.links ?? []) {
        if (typeof item?.url === "string" && item.url.trim()) {
          rawCandidates.push({
            url: item.url.trim(),
            label: cleanText(item.title, 120) || undefined,
          });
        }
      }
      for (const social of pageProps?.socialLinks ?? []) {
        if (typeof social?.url === "string" && social.url.trim()) {
          rawCandidates.push({
            url: social.url.trim(),
            label: cleanText(social.type, 80) || undefined,
          });
        }
      }
    } catch {
      // Fall back cleanly to DOM anchors
    }
  }

  if (!state.title) {
    const candidateTitle = h1Title || ogTitle || docTitle;
    if (candidateTitle && !/^google drive$/i.test(candidateTitle)) {
      state.title = candidateTitle;
    }
  }
  if (!state.description && metaDesc) {
    state.description = metaDesc;
  }

  // 3. DOM anchors <a href="..."> and iframes <iframe src="...">
  for (const anchor of document.querySelectorAll("a[href]")) {
    const href = anchor.getAttribute("href")?.trim();
    if (!href || href.startsWith("#") || /^javascript:/i.test(href)) continue;
    const label =
      cleanText(anchor.textContent, 120) ||
      cleanText(anchor.getAttribute("aria-label"), 120) ||
      cleanText(anchor.getAttribute("title"), 120) ||
      undefined;
    rawCandidates.push({ url: href, label });
  }

  for (const iframe of document.querySelectorAll("iframe[src]")) {
    const src = iframe.getAttribute("src")?.trim();
    if (!src || /^about:/i.test(src) || /^javascript:/i.test(src)) continue;
    const label = cleanText(iframe.getAttribute("title"), 120) || "Embedded Menu";
    rawCandidates.push({ url: src, label });
  }

  // 4. Extract phones, address hints, and inline menu items from visible text
  const textBlocks: string[] = [];
  if (state.description) textBlocks.push(state.description);
  for (const el of document.querySelectorAll("p, li, span, div, h1, h2, h3, h4, td, address")) {
    // Only take leaf-ish elements to avoid duplicating entire body blocks
    if (el.children && el.children.length > 3) continue;
    const txt = cleanText(el.textContent, 300);
    if (txt) textBlocks.push(txt);
  }
  const combinedText = textBlocks.join("\n");
  for (const phone of extractTunisianPhones(combinedText)) {
    addPhone(state, phone);
  }
  for (const addr of extractAddressHintsFromLines(textBlocks)) {
    addAddress(state, addr);
  }
  const inlineMenu = extractInlineMenuItemsFromText(textBlocks, currentUrl.href);
  if (inlineMenu.length > 0) {
    addMenuItems(state, inlineMenu);
  }

  // 5. Validate, classify, and collect discovered links + nested hubs
  const nestedHubs: string[] = [];
  const seenRaw = new Set<string>();

  for (const candidate of rawCandidates) {
    if (seenRaw.has(candidate.url)) continue;
    seenRaw.add(candidate.url);

    // Handle tel: links -> extract normalized phone
    if (/^tel:/i.test(candidate.url)) {
      addPhone(state, extractWhatsAppPhone(candidate.url));
      continue;
    }

    if (isDangerousScheme(candidate.url)) continue;

    let resolved: URL;
    try {
      resolved = new URL(candidate.url, currentUrl);
    } catch {
      continue;
    }

    // Ignore mailto / non-http(s)
    if (resolved.protocol !== "https:" && resolved.protocol !== "http:") continue;

    // Skip self-links and platform boilerplate links
    if (isHubSelfLink(resolved, currentUrl)) continue;

    // Check WhatsApp phone before/with classification
    const waPhone = extractWhatsAppPhone(resolved.href);
    if (waPhone) addPhone(state, waPhone);

    // SSRF guard on emitted link host (fast static check + DNS check for non-social targets)
    if (isPrivateOrBlockedHost(resolved.hostname)) {
      state.diagnostics.push({
        stage: "security",
        code: "ssrf_blocked",
        message: `Filtered private/internal link target: ${resolved.hostname}`,
        recoverable: true,
      });
      continue;
    }

    const classified = classifyUrl(resolved, candidate.label ?? "");

    // Full SSRF + DNS check on discovered target URL
    let targetUrlObj: URL;
    try {
      targetUrlObj = new URL(classified.normalizedUrl);
    } catch {
      continue;
    }
    const targetSafety = await assertSafePublicUrl(targetUrlObj, opts);
    if (!targetSafety.ok) {
      state.diagnostics.push({
        stage: "security",
        code: targetSafety.reason?.includes("resolved to non-public IP")
          ? "dns_rebind_blocked"
          : "ssrf_blocked",
        message: targetSafety.reason || `Filtered unsafe link target: ${targetUrlObj.hostname}`,
        recoverable: true,
      });
      continue;
    }

    addLink(state, {
      url: classified.normalizedUrl,
      ...(candidate.label ? { label: candidate.label } : {}),
      kind: classified.kind,
    });

    if (classified.kind === "linkinbio") {
      nestedHubs.push(classified.normalizedUrl);
    }
  }

  // 6. Recursively unwrap nested Link-in-Bio hubs with cycle protection
  for (const nestedUrl of nestedHubs) {
    if (Date.now() >= state.deadlineAt) break;
    let nestedParsed: URL;
    try {
      nestedParsed = new URL(nestedUrl);
    } catch {
      continue;
    }
    const nestedKey = normalizeVisitKey(nestedParsed);
    if (state.visited.has(nestedKey)) {
      state.diagnostics.push({
        stage: "linkinbio",
        code: "cycle_detected",
        message: `Detected mutual Link-in-Bio cycle back to ${nestedUrl}.`,
        recoverable: true,
      });
      continue;
    }
    if (depth < MAX_RECURSIVE_DEPTH) {
      await crawlHub(nestedUrl, depth + 1, state, opts);
    }
  }
}

export async function extractLinkInBio(
  url: string,
  opts?: TransportOptions,
): Promise<LinkInBioResult> {
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const secrets = collectSecretTokens(opts);
  const state: InternalCrawlState = {
    visited: new Set<string>(),
    links: [],
    seenLinkKeys: new Set<string>(),
    phones: [],
    seenPhones: new Set<string>(),
    addressHints: [],
    seenAddresses: new Set<string>(),
    menuItems: [],
    seenMenuKeys: new Set<string>(),
    diagnostics: [],
    deadlineAt: Date.now() + timeoutMs,
    secrets,
  };

  try {
    await crawlHub(url, 0, state, opts);
  } catch (error) {
    state.diagnostics.push({
      stage: "linkinbio",
      code: "unexpected_error",
      message:
        error instanceof Error && error.message
          ? redactSecrets(error.message, secrets).slice(0, 300)
          : "Unexpected error unwrapping Link-in-Bio hub.",
      recoverable: true,
    });
  }

  return {
    links: state.links,
    phones: state.phones,
    addressHints: state.addressHints,
    diagnostics: state.diagnostics.map((d) => sanitizeDiagnostic(d, secrets)),
    ...(state.title ? { title: state.title } : {}),
    ...(state.description ? { description: state.description } : {}),
    ...(state.menuItems.length > 0 ? { menuItems: state.menuItems } : {}),
    ...(state.canonicalUrl ? { canonicalUrl: state.canonicalUrl } : {}),
  };
}
