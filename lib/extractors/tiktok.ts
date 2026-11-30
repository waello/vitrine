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
import {
  assertSafePublicUrl,
  resolveSourceUrlWithDiagnostics,
} from "../vitrine-source-resolve";
import {
  parseTikTokOEmbedPayload,
  sanitizeTikTokLabel,
} from "../vitrine-tiktok";
import { stripTrackingParams } from "../vitrine-website-url";
import {
  convertGoogleDriveToDownloadUrl,
  extractWhatsAppPhone,
  isLinkInBioUrl,
} from "./linkinbio";

const DEFAULT_TIMEOUT_MS = 12_000;
const MAX_HTML_BYTES = 1_600_000;
const MAX_REDIRECT_HOPS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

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
const IG_MENTION_RE =
  /\b(?:ig|insta|instagram)\s*[:\-–]?\s*@([a-z0-9_][a-z0-9_.]{0,29})\b/i;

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
    // Keep trimmed token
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
  const stage = (d.stage || "tiktok").trim().slice(0, 80) || "tiktok";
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
 * Linear O(N) script-by-id JSON extractor operating directly on original HTML indices
 * (ES2017, ReDoS-proof, case-insensitive </script>, zero UTF-16 index drift for chars like İ).
 */
function extractJsonScriptById(html: string, scriptId: string): Record<string, unknown> | null {
  const markers = [`id="${scriptId}"`, `id='${scriptId}'`];
  const closeScriptRe = /<\/script>/gi;
  for (const marker of markers) {
    let searchFrom = 0;
    let attempts = 0;
    while (attempts < 8) {
      const idPos = html.indexOf(marker, searchFrom);
      if (idPos === -1) break;
      attempts++;
      searchFrom = idPos + marker.length;
      const tagEnd = html.indexOf(">", searchFrom);
      if (tagEnd === -1) break;
      closeScriptRe.lastIndex = tagEnd + 1;
      const closeMatch = closeScriptRe.exec(html);
      if (!closeMatch) break;
      const closeTag = closeMatch.index;
      searchFrom = closeTag + closeMatch[0].length;
      const rawJson = html.slice(tagEnd + 1, closeTag).trim();
      if (!rawJson) continue;
      try {
        const parsed = JSON.parse(rawJson) as unknown;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          return parsed as Record<string, unknown>;
        }
      } catch {
        continue;
      }
    }
  }
  return null;
}

function looksLikeTikTokChallenge(html: string): boolean {
  const sample = html.slice(0, 16_384);
  return (
    /verify\s+to\s+continue/i.test(sample) ||
    /captcha-verify/i.test(sample) ||
    /tiktok-verify-page/i.test(sample) ||
    /secsdk-captcha/i.test(sample)
  );
}

function nameFromHandle(handle: string): string {
  return handle
    .replace(/[._-]+/g, " ")
    .trim()
    .replace(/\b[a-z]/g, (ch) => ch.toUpperCase());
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

function extractInlineCaptionMenu(text: string, sourceUrl: string): ExtractedMenuItem[] {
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
      // Skip malformed
    }
  }
  return found;
}

function mineTikTokText(
  text: string,
  extraUrls: readonly string[],
  insId: string | undefined,
  sourceUrl: string,
): {
  phones: string[];
  socialLinks: SocialLinks;
  menuUrl?: string;
  menuItems: ExtractedMenuItem[];
} {
  const phones = extractTunisianPhones(text);
  const socialLinks: SocialLinks = {};
  let menuUrl: string | undefined;

  if (insId?.trim()) {
    const cleanIg = insId.trim().replace(/^@/, "");
    if (/^[a-z0-9_][a-z0-9_.]{0,29}$/i.test(cleanIg)) {
      socialLinks.instagram = `https://www.instagram.com/${cleanIg}/`;
    }
  }

  const igMention = text.match(IG_MENTION_RE);
  if (igMention?.[1] && !socialLinks.instagram) {
    socialLinks.instagram = `https://www.instagram.com/${igMention[1]}/`;
  }

  const allUrls = uniqueStrings([...extraUrls, ...mineUrlsFromText(text)]);
  for (const rawUrl of allUrls) {
    const waPhone = extractWhatsAppPhone(rawUrl);
    if (waPhone && !phones.includes(waPhone)) {
      phones.push(waPhone);
    }

    let parsed: URL;
    try {
      parsed = new URL(rawUrl.replace(/^http:/i, "https:"));
    } catch {
      continue;
    }

    const driveDownload = convertGoogleDriveToDownloadUrl(parsed);
    if (driveDownload) {
      menuUrl ||= driveDownload;
      socialLinks.linkinbio ||= parsed.href;
      continue;
    }

    if (isLinkInBioUrl(parsed)) {
      socialLinks.linkinbio ||= parsed.href;
      continue;
    }

    const classified = classifyDestinationUrl(parsed.href);
    if (classified.kind === "none" || !classified.url) continue;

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
          menuUrl ||= classified.url;
        }
        socialLinks.website ||= classified.url;
        break;
      }
    }
  }

  const menuItems = extractInlineCaptionMenu(text, sourceUrl);

  return {
    phones: uniqueStrings(phones),
    socialLinks,
    menuUrl,
    menuItems,
  };
}

interface ParsedTikTokRehydration {
  handle?: string;
  nickname?: string;
  signature?: string;
  caption?: string;
  bioLink?: string;
  insId?: string;
  photos: string[];
  carouselPhotos: string[];
  blockedByStatus: boolean;
}

function parseRehydrationHtml(html: string): ParsedTikTokRehydration | null {
  const universal = extractJsonScriptById(html, "__UNIVERSAL_DATA_FOR_REHYDRATION__");
  if (universal) {
    const scope = (universal.__DEFAULT_SCOPE__ ?? universal) as Record<string, unknown>;
    const userDetail = scope["webapp.user-detail"] as Record<string, unknown> | undefined;
    const videoDetail = scope["webapp.video-detail"] as Record<string, unknown> | undefined;

    // Video / Photo-carousel payload
    if (videoDetail && typeof videoDetail === "object") {
      const itemInfo = videoDetail.itemInfo as Record<string, unknown> | undefined;
      const itemStruct = itemInfo?.itemStruct as Record<string, unknown> | undefined;
      if (itemStruct && typeof itemStruct === "object") {
        const author = itemStruct.author as Record<string, unknown> | undefined;
        const video = itemStruct.video as Record<string, unknown> | undefined;
        const imagePost = itemStruct.imagePost as
          | {
              images?: Array<{
                imageURL?: { urlList?: string[] };
                displayImage?: { urlList?: string[] };
              }>;
            }
          | undefined;

        const carouselPhotos: string[] = [];
        if (Array.isArray(imagePost?.images)) {
          for (const img of imagePost.images) {
            const first =
              sanitizeHttpUrl(img?.imageURL?.urlList?.[0], 2048) ||
              sanitizeHttpUrl(img?.displayImage?.urlList?.[0], 2048);
            if (first) carouselPhotos.push(first);
          }
        }

        const cover =
          sanitizeHttpUrl(video?.cover as string | undefined, 2048) ||
          sanitizeHttpUrl(video?.dynamicCover as string | undefined, 2048);
        const avatar =
          sanitizeHttpUrl(author?.avatarLarger as string | undefined, 2048) ||
          sanitizeHttpUrl(author?.avatarMedium as string | undefined, 2048);
        const bioLinkObj = author?.bioLink as { link?: string } | undefined;

        return {
          handle: nonEmpty(author?.uniqueId as string | undefined, 80),
          nickname: nonEmpty(author?.nickname as string | undefined, 200),
          signature: typeof author?.signature === "string" ? author.signature.trim() : undefined,
          caption: typeof itemStruct.desc === "string" ? itemStruct.desc.trim() : undefined,
          bioLink: nonEmpty(bioLinkObj?.link, 2048),
          insId: nonEmpty(author?.ins_id as string | undefined, 80),
          photos: uniqueStrings([...carouselPhotos, cover, avatar]),
          carouselPhotos: uniqueStrings(carouselPhotos),
          blockedByStatus: false,
        };
      }
      if (typeof videoDetail.statusCode === "number" && videoDetail.statusCode !== 0) {
        return { photos: [], carouselPhotos: [], blockedByStatus: true };
      }
    }

    // User profile payload
    if (userDetail && typeof userDetail === "object") {
      const userInfo = userDetail.userInfo as Record<string, unknown> | undefined;
      const user = userInfo?.user as Record<string, unknown> | undefined;
      if (user && typeof user === "object") {
        const bioLinkObj = user.bioLink as { link?: string } | undefined;
        const avatar =
          sanitizeHttpUrl(user.avatarLarger as string | undefined, 2048) ||
          sanitizeHttpUrl(user.avatarMedium as string | undefined, 2048);
        return {
          handle: nonEmpty(user.uniqueId as string | undefined, 80),
          nickname: nonEmpty(user.nickname as string | undefined, 200),
          signature: typeof user.signature === "string" ? user.signature.trim() : undefined,
          bioLink: nonEmpty(bioLinkObj?.link, 2048),
          insId: nonEmpty(user.ins_id as string | undefined, 80),
          photos: uniqueStrings([avatar]),
          carouselPhotos: [],
          blockedByStatus: false,
        };
      }
      if (typeof userDetail.statusCode === "number" && userDetail.statusCode !== 0) {
        return { photos: [], carouselPhotos: [], blockedByStatus: true };
      }
    }
  }

  // SIGI_STATE legacy fallback
  const sigi = extractJsonScriptById(html, "SIGI_STATE");
  if (sigi) {
    const userModule = sigi.UserModule as
      | { users?: Record<string, Record<string, unknown>> }
      | undefined;
    const itemModule = sigi.ItemModule as
      | Record<string, Record<string, unknown>>
      | undefined;

    const firstItem = itemModule ? Object.values(itemModule)[0] : undefined;
    const firstUser = userModule?.users ? Object.values(userModule.users)[0] : undefined;

    if (firstUser || firstItem) {
      const bioLinkObj = firstUser?.bioLink as { link?: string } | undefined;
      const imagePost = firstItem?.imagePost as
        | {
            images?: Array<{
              imageURL?: { urlList?: string[] };
              displayImage?: { urlList?: string[] };
            }>;
          }
        | undefined;
      const carouselPhotos: string[] = [];
      if (Array.isArray(imagePost?.images)) {
        for (const img of imagePost.images) {
          const first =
            sanitizeHttpUrl(img?.imageURL?.urlList?.[0], 2048) ||
            sanitizeHttpUrl(img?.displayImage?.urlList?.[0], 2048);
          if (first) carouselPhotos.push(first);
        }
      }
      const avatar = sanitizeHttpUrl(
        firstUser?.avatarLarger as string | undefined,
        2048,
      );
      const cover = sanitizeHttpUrl(
        (firstItem?.video as Record<string, unknown> | undefined)?.cover as
          | string
          | undefined,
        2048,
      );
      return {
        handle: nonEmpty(
          (firstUser?.uniqueId ?? firstItem?.author) as string | undefined,
          80,
        ),
        nickname: nonEmpty(
          (firstUser?.nickname ?? firstItem?.nickname) as string | undefined,
          200,
        ),
        signature: typeof firstUser?.signature === "string" ? firstUser.signature.trim() : undefined,
        caption: typeof firstItem?.desc === "string" ? firstItem.desc.trim() : undefined,
        bioLink: nonEmpty(bioLinkObj?.link, 2048),
        insId: nonEmpty(firstUser?.ins_id as string | undefined, 80),
        photos: uniqueStrings([...carouselPhotos, cover, avatar]),
        carouselPhotos: uniqueStrings(carouselPhotos),
        blockedByStatus: false,
      };
    }
  }

  return null;
}

function lookupDirectoryByTikTokHandle(handle: string) {
  try {
    const profilePreview = inspectSource(`https://www.tiktok.com/@${handle}`);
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
        stage: "tiktok_sidecar",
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
      stage: "tiktok_sidecar",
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

function buildTikTokVenue(params: {
  sourceUrl: string;
  canonicalUrl: string;
  handle?: string;
  name?: string;
  description?: string;
  bioLink?: string;
  insId?: string;
  photos: string[];
  carouselPhotos?: string[];
  diagnostics: ExtractionDiagnostic[];
  secrets: readonly string[];
}): ReturnType<typeof ExtractedVenueSchema.safeParse> {
  const listing = params.handle ? lookupDirectoryByTikTokHandle(params.handle) : null;
  const extraUrls = uniqueStrings([
    params.bioLink,
    listing?.website || undefined,
    listing?.instagram || undefined,
  ]);
  const combinedText = [params.name, params.description, listing?.address]
    .filter(Boolean)
    .join("\n");

  const mined = mineTikTokText(
    combinedText,
    extraUrls,
    params.insId,
    params.canonicalUrl,
  );

  const socialLinks: SocialLinks = { ...mined.socialLinks };
  if (params.handle) {
    socialLinks.tiktok = `https://www.tiktok.com/@${params.handle}`;
  } else if (!socialLinks.tiktok && /^https:\/\/(?:www\.)?tiktok\.com\//i.test(params.canonicalUrl)) {
    socialLinks.tiktok = params.canonicalUrl;
  }

  const rawPhone = mined.phones[0] || (listing?.phone ? listing.phone : undefined);
  const tnPhone = rawPhone ? normalizeTunisianPhone(rawPhone) : null;
  const phone = tnPhone ?? nonEmpty(rawPhone, 40);

  const address = nonEmpty(listing?.address, 500);
  const geo = detectTunisiaLocation({
    address,
    text: combinedText,
  });

  const resolvedName =
    nonEmpty(params.name, 200) ||
    nonEmpty(listing?.name, 200) ||
    (params.handle ? nonEmpty(nameFromHandle(params.handle), 200) : undefined) ||
    "TikTok Venue";

  const kind = inferVenueKind(
    [],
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
  const gallery = uniqueStrings(
    (params.carouselPhotos && params.carouselPhotos.length > 0
      ? params.carouselPhotos
      : photos.length > 1
        ? photos
        : []
    ).map((p) => sanitizeHttpUrl(p, 2048)),
  ).slice(0, 12);
  const description = nonEmpty(params.description, 2000);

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
    params.sourceUrl.trim().slice(0, 2048) || "https://www.tiktok.com/";
  const safeCanonicalUrl =
    params.canonicalUrl.trim().slice(0, 2048) || safeSourceUrl;

  const draft = {
    name: resolvedName,
    kind,
    sourceUrl: safeSourceUrl,
    canonicalUrl: safeCanonicalUrl,
    platform: "tiktok" as const,
    ...(description ? { description } : {}),
    ...(address ? { address } : {}),
    ...(geo.governorate ? { governorate: geo.governorate } : {}),
    ...(geo.city ? { city: geo.city } : {}),
    ...(phone ? { phone } : {}),
    language,
    currency: "TND",
    photos,
    gallery,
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

export async function extractTikTokLink(
  url: string,
  opts?: TransportOptions,
): Promise<ExtractionResult> {
  const startedAt = Date.now();
  const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const deadlineAt = startedAt + timeoutMs;
  const attemptedStrategies: string[] = [];
  const diagnostics: ExtractionDiagnostic[] = [];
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
            : "Invalid TikTok URL.",
        recoverable: false,
      });
      return finish(false, null);
    }

    if (parsed.platform !== "TikTok") {
      diagnostics.push({
        stage: "parse",
        code: "not_tiktok",
        message: `URL is ${parsed.platform}, not TikTok.`,
        recoverable: false,
      });
      return finish(false, null);
    }

    const initialSafety = await assertSafePublicUrl(new URL(parsed.url), opts);
    if (!initialSafety.ok) {
      diagnostics.push({
        stage: "security",
        code: initialSafety.reason?.includes("resolved to non-public IP")
          ? "dns_rebind_blocked"
          : "ssrf_blocked",
        message: initialSafety.reason || "Blocked unsafe TikTok URL.",
        recoverable: false,
      });
      return finish(false, null);
    }

    // 2. Resolve short links (vm.tiktok.com, vt.tiktok.com, tiktok.com/t/, m.tiktok.com/v/)
    let resolved = parsed;
    if (parsed.short) {
      attemptedStrategies.push("tiktok_resolve_short");
      const res = await resolveSourceUrlWithDiagnostics(parsed, {
        ...opts,
        timeoutMs: remainingTimeoutMs(deadlineAt),
      });
      diagnostics.push(...res.diagnostics);
      if (res.diagnostics.some((d) => d.code === "ssrf_blocked" || d.code === "dns_rebind_blocked")) {
        return finish(false, null);
      }
      resolved = res.preview;
      if (resolved.platform !== "TikTok") {
        diagnostics.push({
          stage: "tiktok",
          code: "not_tiktok_after_redirect",
          message: `TikTok short link redirected to ${resolved.platform}.`,
          recoverable: false,
        });
        return finish(false, null);
      }
    }

    const canonicalUrl = resolved.url;
    const fetchImpl = opts?.fetch ?? globalThis.fetch;

    // 3. Strategy 1: Fetch HTML & parse __UNIVERSAL_DATA_FOR_REHYDRATION__ (or SIGI_STATE)
    attemptedStrategies.push("tiktok_rehydration");
    let sawChallenge = false;
    let hardFailure = false;
    let timedOut = false;

    let currentUrl = new URL(canonicalUrl);
    let html = "";
    const seen = new Set<string>();

    for (let hop = 0; hop < MAX_REDIRECT_HOPS; hop++) {
      if (Date.now() >= deadlineAt) {
        timedOut = true;
        diagnostics.push({
          stage: "tiktok",
          code: "timeout",
          message: `Timed out fetching ${currentUrl.href}.`,
          recoverable: true,
        });
        break;
      }

      if (seen.has(currentUrl.href)) break;
      seen.add(currentUrl.href);

      const safety = await assertSafePublicUrl(currentUrl, opts);
      if (!safety.ok) {
        diagnostics.push({
          stage: "security",
          code: safety.reason?.includes("resolved to non-public IP")
            ? "dns_rebind_blocked"
            : "ssrf_blocked",
          message: safety.reason || "Blocked unsafe TikTok redirect target.",
          recoverable: false,
        });
        return finish(false, null);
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
        if (isTimeout) timedOut = true;
        diagnostics.push({
          stage: "tiktok",
          code: isTimeout ? "timeout" : "fetch_failed",
          message:
            error instanceof Error && error.message
              ? redactSecrets(error.message, secrets).slice(0, 300)
              : "Failed to fetch TikTok page.",
          recoverable: true,
        });
        break;
      }

      if (REDIRECT_STATUSES.has(response.status)) {
        const location = response.headers.get("location");
        await response.body?.cancel().catch(() => {});
        if (!location || !location.trim()) break;
        if (isDangerousScheme(location)) {
          diagnostics.push({
            stage: "security",
            code: "ssrf_blocked",
            message: "Blocked TikTok redirect to dangerous URL scheme.",
            recoverable: false,
          });
          return finish(false, null);
        }
        let nextUrl: URL;
        try {
          nextUrl = new URL(location.trim(), currentUrl);
        } catch {
          break;
        }
        const nextSafety = await assertSafePublicUrl(nextUrl, opts);
        if (!nextSafety.ok) {
          diagnostics.push({
            stage: "security",
            code: nextSafety.reason?.includes("resolved to non-public IP")
              ? "dns_rebind_blocked"
              : "ssrf_blocked",
            message: nextSafety.reason || "Blocked unsafe TikTok redirect target.",
            recoverable: false,
          });
          return finish(false, null);
        }
        currentUrl = nextUrl;
        continue;
      }

      if (response.status === 404) {
        await response.body?.cancel().catch(() => {});
        hardFailure = true;
        diagnostics.push({
          stage: "tiktok",
          code: "not_found",
          message: `TikTok page returned HTTP 404 for ${currentUrl.href}.`,
          recoverable: false,
        });
        break;
      }

      if (response.status === 429 || response.status === 403) {
        await response.body?.cancel().catch(() => {});
        sawChallenge = true;
        break;
      }

      if (response.status >= 500) {
        await response.body?.cancel().catch(() => {});
        diagnostics.push({
          stage: "tiktok",
          code: `http_${response.status}`,
          message: `TikTok returned HTTP ${response.status}.`,
          recoverable: true,
        });
        break;
      }

      const readRes = await readBoundedText(response, MAX_HTML_BYTES);
      if (readRes.oversized) {
        diagnostics.push({
          stage: "tiktok",
          code: "response_too_large",
          message: "TikTok HTML exceeded size limit.",
          recoverable: false,
        });
        break;
      }
      html = readRes.text;
      break;
    }

    if (html) {
      const parsedData = parseRehydrationHtml(html);
      if (parsedData && !parsedData.blockedByStatus) {
        const combinedDesc = uniqueStrings([
          parsedData.caption,
          parsedData.signature,
        ]).join("\n");
        const handle = parsedData.handle || resolved.handle;
        const venueRes = buildTikTokVenue({
          sourceUrl: url,
          canonicalUrl: currentUrl.href,
          handle,
          name: parsedData.nickname || (handle ? nameFromHandle(handle) : undefined),
          description: combinedDesc || undefined,
          bioLink: parsedData.bioLink,
          insId: parsedData.insId,
          photos: parsedData.photos,
          carouselPhotos: parsedData.carouselPhotos,
          diagnostics,
          secrets,
        });
        if (venueRes.success) return finish(true, venueRes.data);
      } else if (parsedData?.blockedByStatus || looksLikeTikTokChallenge(html) || !parsedData) {
        sawChallenge = true;
      }
    }

    if (sawChallenge) {
      diagnostics.push({
        stage: "tiktok",
        code: "tiktok_challenge",
        message: "TikTok returned an anti-bot challenge or omitted rehydration data; attempting fallback.",
        recoverable: true,
      });
    }

    // 4. Strategy 2: Optional Playwright sidecar fallback when challenged
    if (
      sawChallenge &&
      !timedOut &&
      (opts?.sidecarFetcher || opts?.sidecarUrl) &&
      Date.now() < deadlineAt
    ) {
      attemptedStrategies.push("tiktok_sidecar_render");
      const sidecarRes = await trySidecarRender(currentUrl.href, deadlineAt, opts, secrets);
      if (sidecarRes) {
        diagnostics.push(...sidecarRes.diagnostics);
        if (sidecarRes.html) {
          const parsedSidecar = parseRehydrationHtml(sidecarRes.html);
          if (parsedSidecar && !parsedSidecar.blockedByStatus) {
            const combinedDesc = uniqueStrings([
              parsedSidecar.caption,
              parsedSidecar.signature,
            ]).join("\n");
            const handle = parsedSidecar.handle || resolved.handle;
            const venueRes = buildTikTokVenue({
              sourceUrl: url,
              canonicalUrl: currentUrl.href,
              handle,
              name: parsedSidecar.nickname || (handle ? nameFromHandle(handle) : undefined),
              description: combinedDesc || undefined,
              bioLink: parsedSidecar.bioLink,
              insId: parsedSidecar.insId,
              photos: parsedSidecar.photos,
              carouselPhotos: parsedSidecar.carouselPhotos,
              diagnostics,
              secrets,
            });
            if (venueRes.success) return finish(true, venueRes.data);
          }
        }
      }
    }

    // 5. Strategy 3: TikTok /oembed Fallback (always attempted on challenge or missing rehydration unless hard 404/timeout)
    if (!hardFailure && !timedOut && Date.now() < deadlineAt) {
      attemptedStrategies.push("tiktok_oembed");
      const oembedUrl = new URL("https://www.tiktok.com/oembed");
      oembedUrl.searchParams.set("url", currentUrl.href);

      const oembedSafety = await assertSafePublicUrl(oembedUrl, opts);
      if (!oembedSafety.ok) {
        diagnostics.push({
          stage: "security",
          code: oembedSafety.reason?.includes("resolved to non-public IP")
            ? "dns_rebind_blocked"
            : "ssrf_blocked",
          message: oembedSafety.reason || "Blocked unsafe TikTok oEmbed URL.",
          recoverable: false,
        });
        return finish(false, null);
      }

      try {
        const res = await fetchImpl(oembedUrl.href, {
          method: "GET",
          redirect: "manual",
          signal: AbortSignal.timeout(remainingTimeoutMs(deadlineAt)),
          headers: {
            "User-Agent": BROWSER_UA,
            Accept: "application/json",
          },
        });
        if (res.ok) {
          const rawJson = await res.json().catch(() => null);
          const payload = parseTikTokOEmbedPayload(rawJson);
          if (payload) {
            let authorHandle = payload.author_unique_id?.trim().replace(/^@/, "");
            if (!authorHandle && payload.author_url) {
              try {
                const inspectedAuthor = inspectSource(payload.author_url);
                if (inspectedAuthor.handle) authorHandle = inspectedAuthor.handle;
              } catch {
                // Ignore
              }
            }
            const handle = authorHandle || resolved.handle;
            const authorName = payload.author_name
              ? sanitizeTikTokLabel(payload.author_name, 160)
              : undefined;
            const titleText = payload.title
              ? sanitizeTikTokLabel(payload.title, 1000)
              : undefined;
            const thumbUrl = sanitizeHttpUrl(payload.thumbnail_url, 2048);

            const venueRes = buildTikTokVenue({
              sourceUrl: url,
              canonicalUrl: currentUrl.href,
              handle,
              name: authorName || (handle ? nameFromHandle(handle) : titleText?.slice(0, 100)),
              description: titleText,
              photos: thumbUrl ? [thumbUrl] : [],
              diagnostics,
              secrets,
            });
            if (venueRes.success) {
              return finish(true, venueRes.data);
            }
          }
        } else {
          await res.body?.cancel().catch(() => {});
          diagnostics.push({
            stage: "tiktok_oembed",
            code: res.status === 404 ? "not_found" : `oembed_http_${res.status}`,
            message: `TikTok oEmbed returned HTTP ${res.status}.`,
            recoverable: res.status >= 500 || res.status === 429,
          });
        }
      } catch (error) {
        const isTimeout =
          error instanceof Error &&
          (error.name === "TimeoutError" || error.name === "AbortError");
        diagnostics.push({
          stage: "tiktok_oembed",
          code: isTimeout ? "timeout" : "oembed_fetch_failed",
          message:
            error instanceof Error && error.message
              ? redactSecrets(error.message, secrets).slice(0, 300)
              : "TikTok oEmbed request failed.",
          recoverable: true,
        });
      }
    }

    if (diagnostics.length === 0) {
      diagnostics.push({
        stage: "tiktok",
        code: "tiktok_extraction_failed",
        message: "Could not extract venue data from TikTok URL.",
        recoverable: true,
      });
    }

    return finish(false, null);
  } catch (error) {
    diagnostics.push({
      stage: "tiktok",
      code: "unexpected_error",
      message:
        error instanceof Error && error.message
          ? redactSecrets(error.message, secrets).slice(0, 300)
          : "Unexpected error extracting TikTok link.",
      recoverable: true,
    });
    return finish(false, null);
  }
}
