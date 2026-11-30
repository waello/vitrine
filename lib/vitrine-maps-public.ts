import type {
  ExtractionDiagnostic,
  OpeningHoursEntry,
  SocialLinks,
  TransportOptions,
} from "./schema/venue-ingestion";
import { normalizeMultilingualText } from "./tunisia/normalize";
import { isQrOrLinkHubHost, publicWebsiteUrl } from "./vitrine-website-url";

const GOOGLE_ORIGIN = "https://www.google.com";
const MAX_GOOGLE_BYTES = 2_000_000;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const GOOGLE_SOCS_COOKIE =
  "SOCS=CAESHAgBEhJnd3NfMjAyMzA4MTAtMF9SQzIaAmVuIAEaBgiAo_CmBg";

export const ALLOWED_MAPS_PHOTO_RE =
  /^https:\/\/lh[0-9]+\.googleusercontent\.com\/(?:grass-cs(?:-s)?|gps-cs(?:-s)?|gps-proxy|geougc(?:-content|-cs)?|places(?:-api)?|proxy|p|ci|pw|a-?)\/[\w-]{1,1024}(?:\/[\w-]{1,256}){0,2}(?:=[a-z0-9_-]{1,64})?$/i;

export function isAllowedMapsPhotoUrl(url: string): boolean {
  return ALLOWED_MAPS_PHOTO_RE.test(url);
}

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const str = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
const num = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) ? value : null;

function field(value: unknown, ...path: number[]): unknown {
  return path.reduce<unknown>((parent, index) => list(parent)[index], value);
}

export interface PublicPlacePayload {
  featureId?: string;
  cid?: string;
  placeId?: string;
  menuUrl?: string;
  orderUrls: string[];
  source: string;
  name: string;
  address: string;
  phone: string;
  website?: string;
  rating: number | null;
  reviewCount: number | null;
  priceLevel?: string;
  latitude?: number;
  longitude?: number;
  categories: string[];
  kind: "cafe" | "restaurant";
  description?: string;
  hours?: OpeningHoursEntry[];
  ownerPosts?: string[];
  socialLinks: SocialLinks;
  reviews: string[];
  photoUrls: string[];
  galleryUrls: string[];
  galleryTotal?: number;
}

export interface PublicPlaceDetailedResult {
  place: PublicPlacePayload | null;
  attemptedStrategies: string[];
  diagnostics: ExtractionDiagnostic[];
}

function unwrapGoogleRedirectUrl(raw: unknown): string {
  const s = str(raw);
  if (!s) return "";
  if (s.startsWith("/url?")) {
    try {
      const u = new URL(s, GOOGLE_ORIGIN);
      const q = u.searchParams.get("q") || u.searchParams.get("url") || "";
      return q.trim();
    } catch {
      return "";
    }
  }
  try {
    const u = new URL(s);
    if (
      /^(?:www\.)?google\./i.test(u.hostname) &&
      u.pathname === "/url" &&
      (u.searchParams.has("q") || u.searchParams.has("url"))
    ) {
      return (u.searchParams.get("q") || u.searchParams.get("url") || "").trim();
    }
    return u.href;
  } catch {
    if (/^[a-z0-9][a-z0-9.-]+\.[a-z]{2,}/i.test(s)) {
      try {
        return new URL(`https://${s}`).href;
      } catch {
        return "";
      }
    }
    return "";
  }
}

export type ClassifiedDestination = {
  kind:
    | "instagram"
    | "tiktok"
    | "facebook"
    | "whatsapp"
    | "linkinbio"
    | "website"
    | "none";
  url: string;
};

export function classifyDestinationUrl(raw: unknown): ClassifiedDestination {
  const unwrapped = unwrapGoogleRedirectUrl(raw);
  if (!unwrapped || unwrapped.length > 2048) return { kind: "none", url: "" };
  let parsed: URL;
  try {
    parsed = new URL(unwrapped.replace(/^http:/i, "https:"));
  } catch {
    return { kind: "none", url: "" };
  }
  if (
    parsed.href.length > 2048 ||
    parsed.protocol !== "https:" ||
    parsed.username ||
    parsed.password ||
    parsed.port
  ) {
    return { kind: "none", url: "" };
  }
  const host = parsed.hostname.toLowerCase();

  if (
    host === "instagram.com" ||
    host.endsWith(".instagram.com") ||
    host === "instagr.am" ||
    host.endsWith(".instagr.am")
  ) {
    return { kind: "instagram", url: parsed.href };
  }
  if (host === "tiktok.com" || host.endsWith(".tiktok.com")) {
    return { kind: "tiktok", url: parsed.href };
  }
  if (
    host === "facebook.com" ||
    host.endsWith(".facebook.com") ||
    host === "fb.com" ||
    host.endsWith(".fb.com") ||
    host === "fb.me"
  ) {
    return { kind: "facebook", url: parsed.href };
  }
  if (
    host === "wa.me" ||
    host === "api.whatsapp.com" ||
    host === "chat.whatsapp.com" ||
    host === "whatsapp.com"
  ) {
    return { kind: "whatsapp", url: parsed.href };
  }
  if (isQrOrLinkHubHost(host)) {
    // Distinguish ordering platforms from link-in-bio
    if (
      host === "order.online" ||
      host.endsWith(".order.online") ||
      host === "foodbooking.com" ||
      host.endsWith(".foodbooking.com")
    ) {
      return { kind: "website", url: parsed.href };
    }
    return { kind: "linkinbio", url: parsed.href };
  }
  const website = publicWebsiteUrl(parsed.href);
  if (website) {
    return { kind: "website", url: website.href };
  }
  return { kind: "none", url: "" };
}

function mergeClassifiedIntoSocials(
  socials: SocialLinks,
  rawUrl: unknown,
  asOrdering = false,
): string | undefined {
  const classified = classifyDestinationUrl(rawUrl);
  if (classified.kind === "none" || !classified.url) return undefined;
  switch (classified.kind) {
    case "instagram":
      socials.instagram ||= classified.url;
      return undefined;
    case "tiktok":
      socials.tiktok ||= classified.url;
      return undefined;
    case "facebook":
      socials.facebook ||= classified.url;
      return undefined;
    case "whatsapp":
      socials.whatsapp ||= classified.url;
      return undefined;
    case "linkinbio":
      socials.linkinbio ||= classified.url;
      return classified.url;
    case "website":
      if (asOrdering) {
        const current = socials.orderingUrls ?? [];
        if (!current.includes(classified.url)) {
          socials.orderingUrls = [...current, classified.url];
        }
      } else {
        socials.website ||= classified.url;
      }
      return classified.url;
  }
}

const CAFE_CATEGORY_RE =
  /\b(?:cafes?|coffee(?:\s+shop|\s+house|\s+roaster)?|espresso|tea(?:\s+house|\s+room)?|salon\s+de\s+the|patisserie|bakery|boulangerie|roaster|chicha|glacier|ice\s+cream|creperie|juice\s+bar)\b|مقهي|قهوه|كافيه|صالون\s+شاي|حلويات|مخبز/i;

export function inferVenueKind(
  categories: readonly string[],
  name = "",
): "cafe" | "restaurant" {
  const joined = normalizeMultilingualText(categories.join(" "));
  if (joined && CAFE_CATEGORY_RE.test(joined)) return "cafe";
  const normName = normalizeMultilingualText(name);
  if (!joined && normName && CAFE_CATEGORY_RE.test(normName)) return "cafe";
  return "restaurant";
}

const DAY_NAME_MAP: Record<string, number> = {
  sunday: 0,
  sun: 0,
  dimanche: 0,
  dim: 0,
  "الأحد": 0,
  "الاحد": 0,
  monday: 1,
  mon: 1,
  lundi: 1,
  lun: 1,
  "الاثنين": 1,
  "الإثنين": 1,
  tuesday: 2,
  tue: 2,
  mardi: 2,
  mar: 2,
  "الثلاثاء": 2,
  wednesday: 3,
  wed: 3,
  mercredi: 3,
  mer: 3,
  "الأربعاء": 3,
  "الاربعاء": 3,
  thursday: 4,
  thu: 4,
  jeudi: 4,
  jeu: 4,
  "الخميس": 4,
  friday: 5,
  fri: 5,
  vendredi: 5,
  ven: 5,
  "الجمعة": 5,
  "الجمعه": 5,
  saturday: 6,
  sat: 6,
  samedi: 6,
  sam: 6,
  "السبت": 6,
};

function normalizeDayIndex(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isInteger(raw)) {
    // Google Maps [203] uses 1=Mon..7=Sun -> convert to 0=Sun..6=Sat
    if (raw >= 1 && raw <= 7) return raw % 7;
    if (raw === 0) return 0;
    return null;
  }
  if (typeof raw === "string") {
    const key = raw.trim().toLowerCase();
    if (key in DAY_NAME_MAP) return DAY_NAME_MAP[key];
  }
  return null;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function formatNumericTime(hourRaw: unknown, minuteRaw?: unknown): string | null {
  const h = num(hourRaw);
  const m = minuteRaw === undefined || minuteRaw === null ? 0 : num(minuteRaw);
  if (h === null || m === null || !Number.isInteger(h) || !Number.isInteger(m)) {
    return null;
  }
  if (h === 24 && m === 0) return "24:00";
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return `${pad2(h)}:${pad2(m)}`;
}

function parseClockToken(token: string, fallbackMeridiem?: string): string | null {
  const clean = token
    .replace(/[\u202f\u00a0]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const m = clean.match(/^(\d{1,2})(?:[:hH.](\d{2}))?\s*(AM|PM)?$/i);
  if (!m) return null;
  let hour = Number(m[1]);
  const minute = m[2] ? Number(m[2]) : 0;
  const meridiem = (m[3] || fallbackMeridiem || "").toUpperCase();
  if (minute < 0 || minute > 59) return null;
  if (meridiem === "AM") {
    if (hour === 12) hour = 0;
  } else if (meridiem === "PM") {
    if (hour >= 1 && hour < 12) hour += 12;
  }
  if (hour === 24 && minute === 0) return "24:00";
  if (hour < 0 || hour > 23) return null;
  return `${pad2(hour)}:${pad2(minute)}`;
}

function parseTimeRangeText(
  day: number,
  rawText: string,
): OpeningHoursEntry | null {
  const text = rawText.replace(/[\u202f\u00a0]/g, " ").trim();
  if (!text) return null;
  if (/^(?:closed|ferm[eé]|مغلق)$/i.test(text)) {
    return { day, open: "", close: "", closed: true };
  }
  if (/24\s*(?:hours?|h)/i.test(text) || /24\s*ساعة/.test(text)) {
    return { day, open: "00:00", close: "24:00" };
  }
  const parts = text.split(/\s*[–—\-]\s*|\s+to\s+|\s+[àa]\s+/i);
  if (parts.length !== 2) return null;
  const closeMeridiem = parts[1].match(/\b(AM|PM)\b/i)?.[1];
  const open = parseClockToken(parts[0], closeMeridiem);
  const close = parseClockToken(parts[1]);
  if (!open || !close) return null;
  return { day, open, close };
}

export function parseOpeningHours(
  place203: unknown,
  place34?: unknown,
): OpeningHoursEntry[] {
  const entries: OpeningHoursEntry[] = [];
  const seen = new Set<string>();

  const pushEntry = (entry: OpeningHoursEntry | null) => {
    if (!entry) return;
    const key = `${entry.day}:${entry.open}:${entry.close}:${Boolean(entry.closed)}`;
    if (seen.has(key)) return;
    seen.add(key);
    entries.push(entry);
  };

  // Primary: place[203][0] structured rows
  const rows203 = list(field(place203, 0));
  for (const row of rows203) {
    const r = list(row);
    // Google Maps [203][0] row formats:
    // Format A: [dayName, dayIndex(1..7), [y,m,d], [[textRange, [[openH, openM?], [closeH, closeM?]]], ...]]
    // Format B: [dayIndex(1..7), [[openH, openM], [closeH, closeM]]] or [dayName, ["08:00–22:00"]]
    const day =
      normalizeDayIndex(r[1]) ??
      normalizeDayIndex(r[0]);
    if (day === null) continue;

    const slotsContainer = list(r[3]).length ? list(r[3]) : list(r[2]).length ? list(r[2]) : list(r[1]);
    const isDirectNumericPair =
      slotsContainer.length >= 2 &&
      Array.isArray(slotsContainer[0]) &&
      typeof slotsContainer[0][0] === "number" &&
      Array.isArray(slotsContainer[1]) &&
      typeof slotsContainer[1][0] === "number";
    const normalizedSlots = isDirectNumericPair ? [slotsContainer] : slotsContainer;
    let addedForDay = false;
    for (const slot of normalizedSlots) {
      if (typeof slot === "string") {
        const parsed = parseTimeRangeText(day, slot);
        if (parsed) {
          pushEntry(parsed);
          addedForDay = true;
        }
        continue;
      }
      const s = list(slot);
      // Numeric pair [[openH, openM?], [closeH, closeM?]] at s[1] or directly in s
      const pairCandidate =
        Array.isArray(s[1]) && Array.isArray(s[1][0])
          ? list(s[1])
          : Array.isArray(s[0]) && typeof s[0][0] === "number"
            ? s
            : [];
      if (pairCandidate.length >= 2) {
        const openArr = list(pairCandidate[0]);
        const closeArr = list(pairCandidate[1]);
        const open = formatNumericTime(openArr[0], openArr[1]);
        const close = formatNumericTime(closeArr[0], closeArr[1]);
        if (open && close) {
          pushEntry({ day, open, close });
          addedForDay = true;
          continue;
        }
      }
      // Text fallback at s[0]
      if (typeof s[0] === "string") {
        const parsed = parseTimeRangeText(day, s[0]);
        if (parsed) {
          pushEntry(parsed);
          addedForDay = true;
        }
      }
    }

    // Closed indicator when row has no slots or explicit closed string
    if (!addedForDay) {
      const flatStrings = r.flatMap((el) => (typeof el === "string" ? [el] : []));
      if (flatStrings.some((s) => /closed|ferm[eé]|مغلق/i.test(s))) {
        pushEntry({ day, open: "", close: "", closed: true });
      }
    }
  }

  if (entries.length > 0) return entries;

  // Fallback: place[34][1] legacy [dayName, [timeRangeStr...]]
  const rows34 = list(field(place34, 1));
  for (const row of rows34) {
    const r = list(row);
    const day = normalizeDayIndex(r[0]);
    if (day === null) continue;
    const ranges = list(r[1]);
    for (const range of ranges) {
      if (typeof range === "string") {
        pushEntry(parseTimeRangeText(day, range));
      }
    }
  }

  return entries;
}

function scanStringsRecursive(
  node: unknown,
  out: string[],
  depth = 0,
  limit = 60,
): void {
  if (depth > 8 || out.length >= limit || node == null) return;
  if (typeof node === "string") {
    const cleaned = node.trim();
    if (cleaned) out.push(cleaned);
    return;
  }
  if (Array.isArray(node)) {
    for (const child of node) {
      if (out.length >= limit) break;
      scanStringsRecursive(child, out, depth + 1, limit);
    }
  }
}

export function parsePlacePayload(
  placeRaw: unknown,
  sourceHref: string,
): PublicPlacePayload | null {
  if (!Array.isArray(placeRaw)) return null;
  const place = placeRaw as unknown[];
  const name = str(place[11]);
  if (!name) return null;

  // [2] Address lines fallback & [39] full formatted address
  const addressLines = list(place[2])
    .filter((line): line is string => typeof line === "string" && Boolean(line.trim()))
    .map((line) => line.trim())
    .join(", ");
  const address = str(place[39]) || addressLines;

  // [4] Rating summary
  const ratingRaw = num(field(place, 4, 7));
  const rating =
    ratingRaw !== null && ratingRaw >= 0 && ratingRaw <= 5 ? ratingRaw : null;
  const reviewCountRaw = num(field(place, 4, 8));
  const reviewCount =
    reviewCountRaw !== null && Number.isInteger(reviewCountRaw) && reviewCountRaw >= 0
      ? reviewCountRaw
      : null;
  const priceLevel = str(field(place, 4, 2)) || undefined;

  // [9] Coordinates
  const latRaw = num(field(place, 9, 2));
  const lngRaw = num(field(place, 9, 3));
  const validGeo =
    latRaw !== null &&
    lngRaw !== null &&
    Math.abs(latRaw) <= 90 &&
    Math.abs(lngRaw) <= 180 &&
    !(latRaw === 0 && lngRaw === 0);
  const latitude = validGeo ? latRaw : undefined;
  const longitude = validGeo ? lngRaw : undefined;

  // [10] Feature ID & CID
  const featureIdCandidate = str(place[10]);
  const featureId = /^0x[\da-f]+:0x[\da-f]+$/i.test(featureIdCandidate)
    ? featureIdCandidate
    : undefined;
  let cid: string | undefined;
  if (featureId) {
    try {
      cid = BigInt(featureId.split(":")[1]).toString();
    } catch {
      cid = undefined;
    }
  }

  // [13] Categories & inferred kind
  const categories = [
    ...new Set(
      list(place[13])
        .filter((c): c is string => typeof c === "string" && Boolean(c.trim()))
        .map((c) => c.trim()),
    ),
  ];
  const kind = inferVenueKind(categories, name);

  // [78] Google Place ID
  const placeIdCandidate = str(place[78]);
  const placeId = /^[A-Za-z0-9_-]{10,200}$/.test(placeIdCandidate)
    ? placeIdCandidate
    : undefined;

  // [154] Owner business description & [32] editorial summary
  const ownerDesc = str(field(place, 154, 0, 0));
  const editorialDesc =
    str(field(place, 32, 1, 1)) || str(field(place, 32, 1, 0));
  const description = (ownerDesc || editorialDesc || "").slice(0, 2000) || undefined;

  // [178] Phone numbers
  const phone = str(field(place, 178, 0, 0)) || str(field(place, 178, 0, 3));

  // [203] Structured opening hours (with [34] fallback)
  const hours = parseOpeningHours(place[203], place[34]);

  // [7] Website, [38] Menu URL, [75] Ordering providers, [190] Extended links, [122] Owner posts
  const socialLinks: SocialLinks = {};
  const websiteCandidate = mergeClassifiedIntoSocials(
    socialLinks,
    field(place, 7, 0),
    false,
  );

  const rawMenuUrl = unwrapGoogleRedirectUrl(field(place, 38, 0));
  if (rawMenuUrl) {
    mergeClassifiedIntoSocials(socialLinks, rawMenuUrl, false);
  }
  const menuUrl = rawMenuUrl || undefined;

  const preferredOrders = list(field(place, 75, 0, 1, 2));
  const providers = preferredOrders.length
    ? preferredOrders
    : list(field(place, 75, 0, 0, 2));
  const orderUrls: string[] = [];
  for (const provider of providers) {
    const unwrapped = unwrapGoogleRedirectUrl(field(provider, 1, 2, 0));
    if (!unwrapped) continue;
    if (!orderUrls.includes(unwrapped)) orderUrls.push(unwrapped);
    mergeClassifiedIntoSocials(socialLinks, unwrapped, true);
  }

  // [122] Owner posts / updates
  const postStrings: string[] = [];
  scanStringsRecursive(place[122], postStrings, 0, 80);
  const ownerPosts: string[] = [];
  const seenPosts = new Set<string>();
  for (const candidate of postStrings) {
    if (/^https?:\/\//i.test(candidate)) {
      mergeClassifiedIntoSocials(socialLinks, candidate, false);
      continue;
    }
    if (candidate.length >= 12 && candidate.length <= 400 && !seenPosts.has(candidate)) {
      seenPosts.add(candidate);
      ownerPosts.push(candidate);
      if (ownerPosts.length >= 5) break;
    }
  }

  // [190] Extended links / attributes (social profiles)
  const extendedStrings: string[] = [];
  scanStringsRecursive(place[190], extendedStrings, 0, 100);
  for (const candidate of extendedStrings) {
    if (
      /^https?:\/\//i.test(candidate) ||
      /(?:instagram\.com|tiktok\.com|facebook\.com|wa\.me|linktr\.ee|taplink\.ws|me-qr\.com)/i.test(
        candidate,
      )
    ) {
      mergeClassifiedIntoSocials(socialLinks, candidate, false);
    }
  }

  // [175] Reviews + review photos
  const reviews: string[] = [];
  const seenReviews = new Set<string>();
  for (const row of list(field(place, 175, 9, 0, 0))) {
    const review = field(row, 0, 2, 15, 0, 0);
    if (typeof review !== "string" || !review.trim()) continue;
    const excerpt = review.trim().replace(/\s+/g, " ").slice(0, 220);
    if (!seenReviews.has(excerpt)) {
      seenReviews.add(excerpt);
      reviews.push(excerpt);
    }
  }

  // [37], [51], [72] Photos & menu-prioritized gallery
  const photoUrls = [
    ...new Set(
      [37, 51]
        .flatMap((index) =>
          list(field(place, index, 0)).map((row) => field(row, 6, 0)),
        )
        .filter((u): u is string => typeof u === "string" && u.startsWith("https://")),
    ),
  ];

  const menuWords = /\b(?:menus?|carte|tarifs?|price lists?)\b|قائمة|الأسعار/iu;
  const candidates: Array<{ url: string; priority: number }> = [];
  const addPhotoCandidate = (row: unknown, reviewText = "") => {
    const u = field(row, 6, 0);
    if (typeof u !== "string" || !u.startsWith("https://")) return;
    const caption = [field(row, 6, 1), field(row, 20)]
      .filter((v): v is string => typeof v === "string")
      .join(" ");
    const priority = menuWords.test(caption) ? 2 : menuWords.test(reviewText) ? 1 : 0;
    candidates.push({ url: u, priority });
  };

  for (const index of [51, 37, 72]) {
    for (const row of list(field(place, index, 0))) addPhotoCandidate(row);
  }
  for (const review of list(field(place, 175, 9, 0, 0))) {
    const comment = field(review, 0, 2, 15, 0, 0);
    for (const attachment of list(field(review, 0, 2, 2))) {
      addPhotoCandidate(
        field(attachment, 1),
        typeof comment === "string" ? comment : "",
      );
    }
  }

  const galleryUrls = [
    ...new Set(
      candidates
        .sort((a, b) => b.priority - a.priority)
        .map((c) => c.url),
    ),
  ];
  const galleryTotalRaw = num(field(place, 37, 1));
  const galleryTotal =
    galleryTotalRaw !== null && Number.isInteger(galleryTotalRaw)
      ? galleryTotalRaw
      : undefined;

  return {
    featureId,
    cid,
    placeId,
    menuUrl,
    orderUrls,
    source: sourceHref,
    name,
    address,
    phone,
    website: websiteCandidate || socialLinks.website,
    rating,
    reviewCount,
    priceLevel,
    latitude,
    longitude,
    categories,
    kind,
    description,
    hours: hours.length ? hours : undefined,
    ownerPosts: ownerPosts.length ? ownerPosts : undefined,
    socialLinks,
    reviews,
    photoUrls,
    galleryUrls,
    galleryTotal,
  };
}

/**
 * Extract `window.APP_INITIALIZATION_STATE` JSON array using a linear
 * balanced-bracket scanner (ES2017-safe, immune to regex backtracking).
 */
export function extractAppInitState(html: string): unknown[] | null {
  const marker = "APP_INITIALIZATION_STATE=";
  const idx = html.indexOf(marker);
  if (idx === -1) return null;
  let start = idx + marker.length;
  while (start < html.length && /\s/.test(html[start])) start++;
  if (html[start] !== "[") return null;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < html.length; i++) {
    const ch = html[i];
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
    } else if (ch === "[") {
      depth++;
    } else if (ch === "]") {
      depth--;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(html.slice(start, i + 1));
          return Array.isArray(parsed) ? parsed : null;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function findPlaceInAppInitState(
  state: unknown[],
  sourceHref: string,
  expected: { feature?: string | null; cid?: string | null; placeId?: string | null },
): PublicPlacePayload | null {
  const strings: string[] = [];
  scanStringsRecursive(state, strings, 0, 200);
  for (const raw of strings) {
    if (!raw.startsWith(")]}'")) continue;
    try {
      const parsed = JSON.parse(raw.slice(4));
      if (!Array.isArray(parsed)) continue;
      // Place payload at parsed[6]
      const direct = parsePlacePayload(parsed[6], sourceHref);
      if (direct && matchesExpectedIdentity(direct, expected)) return direct;
      // Search results list at parsed[0][1]
      const searchRows = list(field(parsed, 0, 1));
      for (const row of searchRows) {
        const candidate = parsePlacePayload(field(row, 14), sourceHref);
        if (candidate && matchesExpectedIdentity(candidate, expected)) {
          return candidate;
        }
      }
    } catch {
      // Skip malformed inner payload
    }
  }
  return null;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .trim();
}

function readMetaTag(html: string, attrName: string, attrValue: string): string {
  const targetName = attrName.toLowerCase();
  const targetVal = attrValue.toLowerCase();
  const tagRe = /<meta\b[^<>]*>/gi;
  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = tagRe.exec(html)) !== null) {
    const tag = tagMatch[0];
    const attrRe =
      /\b([a-z][a-z0-9:_-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
    let matchedAttr = false;
    let contentVal = "";
    let am: RegExpExecArray | null;
    while ((am = attrRe.exec(tag)) !== null) {
      const name = am[1].toLowerCase();
      const val = am[2] ?? am[3] ?? am[4] ?? "";
      if (name === targetName && val.toLowerCase() === targetVal) {
        matchedAttr = true;
      } else if (name === "content") {
        contentVal = val;
      }
    }
    if (matchedAttr && contentVal) {
      return decodeHtmlEntities(contentVal);
    }
  }
  return "";
}

function findPreviewLinkHref(
  html: string,
  prefix: "/maps/preview/place?" | "/maps/preview/search?",
): string {
  const tagRe = /<link\b[^<>]*>/gi;
  let tagMatch: RegExpExecArray | null;
  while ((tagMatch = tagRe.exec(html)) !== null) {
    const tag = tagMatch[0];
    const hrefMatch = tag.match(/\shref\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const href = hrefMatch?.[1] ?? hrefMatch?.[2] ?? "";
    if (href.toLowerCase().startsWith(prefix)) {
      return href;
    }
  }
  return "";
}

export function extractOgFallback(
  html: string,
  sourceHref: string,
): PublicPlacePayload | null {
  if (!html) return null;
  const ogTitle =
    readMetaTag(html, "property", "og:title") ||
    readMetaTag(html, "itemprop", "name") ||
    decodeHtmlEntities(html.match(/<title\b[^<>]*>([^<]+)<\/title>/i)?.[1] ?? "");

  const cleanedTitle = ogTitle
    .replace(/\s*[-–—|]\s*Google Maps\s*$/i, "")
    .trim();
  if (!cleanedTitle || /^google maps$/i.test(cleanedTitle)) return null;

  const titleParts = cleanedTitle.split(/\s*[·•]\s*/);
  const name = titleParts[0]?.trim() ?? "";
  const address = titleParts.slice(1).join(", ").trim();
  if (!name) return null;

  const ogDesc =
    readMetaTag(html, "property", "og:description") ||
    readMetaTag(html, "itemprop", "description");
  const ogImage =
    readMetaTag(html, "property", "og:image") ||
    readMetaTag(html, "itemprop", "image");

  // Parse rating stars & category from og:description (e.g. "★★★★☆ · Cafe" or "4.6 · Restaurant")
  let rating: number | null = null;
  const numRatingMatch = ogDesc.match(/\b([1-5](?:[.,]\d)?)\s*(?:★|stars?|\/5)/i);
  if (numRatingMatch) {
    rating = Number(numRatingMatch[1].replace(",", "."));
  } else {
    const filledStars = (ogDesc.match(/★/g) ?? []).length;
    if (filledStars >= 1 && filledStars <= 5) rating = filledStars;
  }

  const descParts = ogDesc
    .split(/\s*[·•]\s*/)
    .map((p) => p.trim())
    .filter((p) => p && !/^[★☆\d.,\s()]+$/.test(p));
  const categories = descParts.slice(0, 2);
  const photoUrls =
    ogImage && /^https:\/\/(?:lh\d+\.googleusercontent\.com|maps\.gstatic\.com)/i.test(ogImage)
      ? [ogImage]
      : [];

  return {
    source: sourceHref,
    name,
    address,
    phone: "",
    rating,
    reviewCount: null,
    categories,
    kind: inferVenueKind(categories, name),
    description: ogDesc || undefined,
    socialLinks: {},
    orderUrls: [],
    reviews: [],
    photoUrls,
    galleryUrls: photoUrls.filter(isAllowedMapsPhotoUrl),
  };
}

function featureIdsCompatible(expectedFeature: string, actualFeature: string): boolean {
  const exp = expectedFeature.toLowerCase();
  const act = actualFeature.toLowerCase();
  if (exp === act) return true;
  const [expLeft, expRight] = exp.split(":");
  const [actLeft, actRight] = act.split(":");
  return Boolean(
    expRight &&
      actRight &&
      expRight === actRight &&
      (expLeft === "0x0" || actLeft === "0x0"),
  );
}

function matchesExpectedIdentity(
  place: PublicPlacePayload,
  expected: { feature?: string | null; cid?: string | null; placeId?: string | null },
): boolean {
  if (
    expected.feature &&
    place.featureId &&
    !featureIdsCompatible(expected.feature, place.featureId)
  ) {
    return false;
  }
  if (expected.placeId && place.placeId && expected.placeId !== place.placeId) {
    return false;
  }
  if (expected.cid && place.cid && expected.cid !== place.cid) {
    return false;
  }
  return true;
}

function isAllowedGoogleFetchHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    /^consent\.google\.(?:com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2,3})$/i.test(host) ||
    /^(?:(?:www|maps|m|mobile)\.)?google\.(?:com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2,3})$/i.test(
      host,
    )
  );
}

function isAllowedGoogleFetchUrl(url: URL): boolean {
  return (
    url.protocol === "https:" &&
    !url.port &&
    !url.username &&
    !url.password &&
    isAllowedGoogleFetchHost(url.hostname)
  );
}

function safeErrorMessage(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message.trim() : "";
  return (raw || fallback).slice(0, 1000);
}

async function readGooglePage(
  initialUrl: URL,
  signal: AbortSignal,
  fetchImpl: typeof fetch,
  diagnostics: ExtractionDiagnostic[],
): Promise<{ body: string; finalUrl: URL; status: number } | null> {
  let current = initialUrl;
  const seen = new Set<string>();
  let consentCount = 0;

  for (let hop = 0; hop < 5; hop++) {
    signal.throwIfAborted();
    if (!isAllowedGoogleFetchUrl(current)) {
      diagnostics.push({
        stage: "maps_public",
        code: "non_google_redirect",
        message: `Blocked unsafe or non-Google Maps URL (${current.protocol}//${current.hostname}${current.port ? `:${current.port}` : ""}).`,
        recoverable: false,
      });
      return null;
    }
    if (seen.has(current.href)) {
      const isConsent =
        /^consent\.google\./i.test(current.hostname) || consentCount > 0;
      diagnostics.push({
        stage: "maps_public",
        code: isConsent ? "consent_loop" : "redirect_loop",
        message: isConsent
          ? `Google consent redirect loop detected while fetching ${current.href}.`
          : `Redirect loop detected while fetching ${current.href}.`,
        recoverable: true,
      });
      return null;
    }
    seen.add(current.href);

    if (/^consent\.google\./i.test(current.hostname)) {
      consentCount++;
      if (consentCount > 2) {
        diagnostics.push({
          stage: "maps_public",
          code: "consent_loop",
          message: "Google consent interstitial loop blocked Maps fetch.",
          recoverable: true,
        });
        return null;
      }
      const cont = current.searchParams.get("continue");
      if (cont && /^https?:\/\//i.test(cont)) {
        try {
          const contUrl = new URL(cont);
          if (!isAllowedGoogleFetchUrl(contUrl)) {
            diagnostics.push({
              stage: "maps_public",
              code: "non_google_redirect",
              message: `Blocked unsafe consent continue URL (${contUrl.protocol}//${contUrl.hostname}).`,
              recoverable: false,
            });
            return null;
          }
          current = contUrl;
          continue;
        } catch {
          return null;
        }
      }
    }

    const isPreviewApi =
      current.pathname.startsWith("/maps/preview/") ||
      (current.pathname === "/search" &&
        current.searchParams.get("tbm") === "map");
    const headers: Record<string, string> = {
      "User-Agent": BROWSER_UA,
      Accept: isPreviewApi
        ? "*/*"
        : "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      "Accept-Language": "en,fr;q=0.9,ar;q=0.7",
      Cookie: GOOGLE_SOCS_COOKIE,
    };
    if (isPreviewApi) {
      headers.Referer = "https://www.google.com/maps/";
    }

    let response: Response;
    try {
      response = await fetchImpl(current.href, {
        redirect: "manual",
        signal,
        headers,
      });
    } catch (error) {
      const isTimeout =
        error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError");
      diagnostics.push({
        stage: "maps_public",
        code: isTimeout ? "timeout" : "network_error",
        message: safeErrorMessage(error, "Failed to fetch Google Maps page."),
        recoverable: true,
      });
      return null;
    }

    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel().catch(() => {});
      if (!location) return null;
      try {
        const next = new URL(location, current);
        if (!isAllowedGoogleFetchUrl(next)) {
          diagnostics.push({
            stage: "maps_public",
            code: "non_google_redirect",
            message: `Blocked redirect to unsafe or non-Google URL (${next.protocol}//${next.hostname}${next.port ? `:${next.port}` : ""}).`,
            recoverable: false,
          });
          return null;
        }
        if (/^consent\.google\./i.test(next.hostname)) {
          consentCount++;
          if (consentCount > 2) {
            diagnostics.push({
              stage: "maps_public",
              code: "consent_loop",
              message: "Google consent interstitial loop blocked Maps fetch.",
              recoverable: true,
            });
            return null;
          }
          const cont = next.searchParams.get("continue");
          if (cont && /^https?:\/\//i.test(cont)) {
            const contUrl = new URL(cont);
            if (!isAllowedGoogleFetchUrl(contUrl)) {
              diagnostics.push({
                stage: "maps_public",
                code: "non_google_redirect",
                message: `Blocked unsafe consent continue URL (${contUrl.protocol}//${contUrl.hostname}).`,
                recoverable: false,
              });
              return null;
            }
            current = contUrl;
            continue;
          }
        }
        current = next;
        continue;
      } catch {
        return null;
      }
    }

    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => {});
      if (response.status === 429) {
        if (!diagnostics.some((d) => d.code === "http_429_rate_limited")) {
          diagnostics.push({
            stage: "maps_public",
            code: "http_429_rate_limited",
            message: "Google Maps returned HTTP 429 rate limit.",
            recoverable: true,
          });
        }
      } else if (response.status === 404 && !isPreviewApi) {
        diagnostics.push({
          stage: "maps_public",
          code: "http_404_not_found",
          message: "Google Maps listing returned HTTP 404 not found.",
          recoverable: false,
        });
      } else if (response.status >= 500) {
        diagnostics.push({
          stage: "maps_public",
          code: `http_${response.status}`,
          message: `Google Maps returned HTTP ${response.status}.`,
          recoverable: true,
        });
      }
      return { body: "", finalUrl: current, status: response.status };
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let size = 0;
    let body = "";
    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) {
          return { body: body + decoder.decode(), finalUrl: current, status: response.status };
        }
        size += chunk.value.byteLength;
        if (size > MAX_GOOGLE_BYTES) {
          await reader.cancel().catch(() => {});
          return { body, finalUrl: current, status: response.status };
        }
        body += decoder.decode(chunk.value, { stream: true });
      }
    } catch (error) {
      await reader.cancel().catch(() => {});
      const isTimeout =
        error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError");
      diagnostics.push({
        stage: "maps_public",
        code: isTimeout ? "timeout" : "read_error",
        message: safeErrorMessage(error, "Error reading response body."),
        recoverable: true,
      });
      return null;
    }
  }

  diagnostics.push({
    stage: "maps_public",
    code: "max_redirects_exceeded",
    message: "Too many redirects while loading Google Maps page.",
    recoverable: true,
  });
  return null;
}

function buildDirectPbUrl(
  ftid: string,
  coords?: { lat: number; lng: number } | null,
): URL {
  const lat = coords?.lat ?? 36.8065;
  const lng = coords?.lng ?? 10.1815;
  const pb = `!1m13!1s${ftid}!3m8!1m3!1d3000!2d${lng}!3d${lat}!3m2!1i1024!2i768!4f13.1!4m2!3d${lat}!4d${lng}!12m4!2m3!1i360!2i120!4i8!13m57!2m2!1i203!2i100!3m2!2i10!5b1!6m6!1m2!1i86!2i86!1m2!1i408!2i240!7m33!1m3!1e1!2b0!3e3!1m3!1e2!2b1!3e2!1m3!1e2!2b0!3e3!1m3!1e8!2b0!3e3!1m3!1e10!2b0!3e3!1m3!1e10!2b1!3e2!1m3!1e10!2b0!3e4!1m3!1e9!2b1!3e2!2b1!9b0!15m8!1m7!1m2!1m1!1e2!2m2!1i195!2i195!3i20`;
  const url = new URL("/maps/preview/place", GOOGLE_ORIGIN);
  url.searchParams.set("authuser", "0");
  url.searchParams.set("hl", "en");
  url.searchParams.set("pb", pb);
  return url;
}

function buildMapsSearchTbmUrl(
  query: string,
  coords?: { lat: number; lng: number } | null,
): URL {
  const lat = coords?.lat ?? 36.8065;
  const lng = coords?.lng ?? 10.1815;
  const pb = `!4m12!1m3!1d3000!2d${lng}!3d${lat}!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!7i20!10b1`;
  const url = new URL("/search", GOOGLE_ORIGIN);
  url.searchParams.set("tbm", "map");
  url.searchParams.set("authuser", "0");
  url.searchParams.set("hl", "en");
  url.searchParams.set("gl", "tn");
  url.searchParams.set("q", query.trim());
  url.searchParams.set("pb", pb);
  return url;
}

function approxDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const dx = (lng2 - lng1) * Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180);
  return 111_200 * Math.hypot(lat2 - lat1, dx);
}

const KNOWN_MAPS_CATEGORY_RE =
  /\b(?:[a-z]+_)?(?:restaurant|cafe|coffee_shop|coffee_house|coffee_roasters|bakery|patisserie|pizzeria|bistro|brasserie|tea_house|tea_room|ice_cream_shop|fast_food|bar|lounge|diner|steak_house|sushi|seafood|grill|creperie|juice_shop|sandwich_shop|burger|kebab|tacos)\b/gi;

/**
 * Decode optional category hints embedded in Google Maps `!15s<base64url>`
 * parameters (e.g. `fish_restaurant`, `coffee_shop`) for fallback inference
 * when Google Maps rate-limits HTML/PB fetches.
 */
export function extractMapsUrlCategoryHints(rawUrl: string): string[] {
  let decodedPath = rawUrl;
  try {
    decodedPath = decodeURIComponent(rawUrl);
  } catch {
    // Keep raw string
  }
  const match = decodedPath.match(/!15s([A-Za-z0-9_-]{8,512})/);
  if (!match?.[1]) return [];

  try {
    const b64 = match[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const binary = atob(padded);
    let ascii = "";
    for (let i = 0; i < binary.length; i++) {
      const code = binary.charCodeAt(i);
      ascii += code >= 32 && code <= 126 ? binary[i] : " ";
    }
    const found = ascii.match(KNOWN_MAPS_CATEGORY_RE) ?? [];
    return [
      ...new Set(
        found
          .map((token) => token.replace(/_/g, " ").trim().toLowerCase())
          .filter(Boolean),
      ),
    ];
  } catch {
    return [];
  }
}

function parsePbJson(
  raw: string,
  diagnostics: ExtractionDiagnostic[],
): unknown[] | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const body = trimmed.startsWith(")]}'") ? trimmed.slice(4) : trimmed;
  try {
    const parsed = JSON.parse(body);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    diagnostics.push({
      stage: "maps_public",
      code: "malformed_json",
      message: "Google Maps preview payload contained malformed JSON.",
      recoverable: true,
    });
    return null;
  }
}

export async function readPublicPlaceDetailed(
  source: string,
  signal: AbortSignal,
  opts?: TransportOptions,
): Promise<PublicPlaceDetailedResult> {
  const attemptedStrategies: string[] = [];
  const diagnostics: ExtractionDiagnostic[] = [];
  const fetchImpl = opts?.fetch ?? globalThis.fetch;

  let url: URL;
  try {
    url = new URL(source);
  } catch {
    diagnostics.push({
      stage: "maps_public",
      code: "invalid_url",
      message: "Invalid Google Maps URL.",
      recoverable: false,
    });
    return { place: null, attemptedStrategies, diagnostics };
  }

  if (
    !isAllowedGoogleFetchHost(url.hostname) ||
    !/^\/maps(?:\/|$)/.test(url.pathname)
  ) {
    return { place: null, attemptedStrategies, diagnostics };
  }

  const decodedPath = (() => {
    try {
      return decodeURIComponent(url.pathname);
    } catch {
      return url.pathname;
    }
  })();

  const feature =
    decodedPath.match(/!1s(0x[\da-f]+:0x[\da-f]+)/i)?.[1] ||
    url.searchParams.get("ftid") ||
    null;
  const cidParam = url.searchParams.get("cid");
  const placeIdParam =
    url.searchParams.get("query_place_id") || url.searchParams.get("place_id");

  const expected = {
    feature: feature && /^0x[\da-f]+:0x[\da-f]+$/i.test(feature) ? feature : null,
    cid: cidParam && /^\d{5,25}$/.test(cidParam) ? cidParam : null,
    placeId: placeIdParam || null,
  };

  const derivedFtid =
    expected.feature ||
    (expected.cid ? `0x0:0x${BigInt(expected.cid).toString(16)}` : null);

  const pinMatch = decodedPath.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
  const vpMatch = decodedPath.match(/\/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  const pt = pinMatch ?? vpMatch;
  const coords = pt ? { lat: Number(pt[1]), lng: Number(pt[2]) } : null;

  const pageTimeoutMs = Math.min(opts?.timeoutMs ?? 15_000, 20_000);
  const attemptSignal = () =>
    AbortSignal.any([signal, AbortSignal.timeout(pageTimeoutMs)]);

  let fetchedHtml = "";
  let fetchedSearchLink = "";
  let htmlRateLimited = false;
  let pbRateLimited = false;

  // Strategy 1 (Fast Path): Direct /maps/preview/place PB lookup when ftid or cid is in URL
  // Runs BEFORE heavy 210 KB HTML shell to cut latency & avoid HTML 429s blocking PB lookups.
  if (derivedFtid && !signal.aborted) {
    attemptedStrategies.push("direct_pb_lookup", "maps_preview_place");
    const directUrl = buildDirectPbUrl(derivedFtid, coords);
    const pbRes = await readGooglePage(
      directUrl,
      attemptSignal(),
      fetchImpl,
      diagnostics,
    );
    if (pbRes?.status === 429) {
      pbRateLimited = true;
    }
    if (pbRes?.body) {
      const json = parsePbJson(pbRes.body, diagnostics);
      const place = json ? parsePlacePayload(json[6], url.href) : null;
      if (place && matchesExpectedIdentity(place, expected)) {
        return { place, attemptedStrategies, diagnostics };
      }
    }
  }

  // Strategy 2: Fetch main Maps HTML page once and reuse across preload link, APP_INIT & OG fallback
  const pagesToFetch: URL[] = [url];
  if (expected.feature && !expected.cid && !pbRateLimited) {
    try {
      const derivedCid = BigInt(expected.feature.split(":")[1]).toString();
      pagesToFetch.push(new URL(`/maps?cid=${derivedCid}`, GOOGLE_ORIGIN));
    } catch {
      // ignore invalid hex
    }
  }

  if (!attemptedStrategies.includes("maps_preview_place")) {
    attemptedStrategies.push("maps_preview_place");
  }
  for (const pageUrl of pagesToFetch) {
    if (signal.aborted) break;
    const pageRes = await readGooglePage(
      pageUrl,
      attemptSignal(),
      fetchImpl,
      diagnostics,
    );
    if (!pageRes) continue;
    if (pageRes.status === 429) {
      htmlRateLimited = true;
      break;
    }
    if (!pageRes.body) continue;
    if (!fetchedHtml) fetchedHtml = pageRes.body;

    if (!pbRateLimited) {
      const previewHref = findPreviewLinkHref(
        pageRes.body,
        "/maps/preview/place?",
      );
      if (previewHref) {
        const detailsUrl = new URL(
          previewHref.replace(/&amp;/g, "&"),
          GOOGLE_ORIGIN,
        );
        const pb = detailsUrl.searchParams.get("pb");
        if (pb?.includes("!3m2!2i4!5b1")) {
          detailsUrl.searchParams.set(
            "pb",
            pb.replace("!3m2!2i4!5b1", "!3m2!2i10!5b1"),
          );
        }
        const pbRes = await readGooglePage(
          detailsUrl,
          attemptSignal(),
          fetchImpl,
          diagnostics,
        );
        if (pbRes?.status === 429) {
          pbRateLimited = true;
          break;
        }
        if (pbRes?.body) {
          const json = parsePbJson(pbRes.body, diagnostics);
          const place = json ? parsePlacePayload(json[6], url.href) : null;
          if (place && matchesExpectedIdentity(place, expected)) {
            return { place, attemptedStrategies, diagnostics };
          }
        }
      }
    }

    if (!fetchedSearchLink) {
      fetchedSearchLink = findPreviewLinkHref(
        pageRes.body,
        "/maps/preview/search?",
      );
    }
  }

  // Strategy 3: window.APP_INITIALIZATION_STATE balanced JSON extraction
  if (fetchedHtml && !signal.aborted) {
    attemptedStrategies.push("app_initialization_state");
    const appState = extractAppInitState(fetchedHtml);
    if (appState) {
      const place = findPlaceInAppInitState(appState, url.href, expected);
      if (place) {
        return { place, attemptedStrategies, diagnostics };
      }
    }
  }

  // Strategy 4: Live /search?tbm=map PB search (plus preload/legacy /maps/preview/search)
  const explicitSearchQuery = (
    url.searchParams.get("query") ||
    url.searchParams.get("q") ||
    (decodedPath.startsWith("/maps/search/")
      ? decodedPath.slice("/maps/search/".length).split("/")[0].replace(/\+/g, " ")
      : "")
  ).trim();

  const rawPlaceSlug = decodedPath.startsWith("/maps/place/")
    ? decodedPath.slice("/maps/place/".length).split("/")[0].replace(/\+/g, " ").trim()
    : "";
  const placeSlugQuery =
    rawPlaceSlug && !/^-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?$/.test(rawPlaceSlug)
      ? rawPlaceSlug
      : "";

  const searchQuery =
    explicitSearchQuery ||
    (htmlRateLimited || pbRateLimited || !fetchedHtml ? placeSlugQuery : "");

  const extractMatchingSearchPlace = (
    body: string,
    diagSink: ExtractionDiagnostic[],
    requireProximityIfNoId: boolean,
  ): PublicPlacePayload | null => {
    const json = parsePbJson(body, diagSink);
    const rows = json ? list(field(json, 0, 1)) : [];
    for (const row of rows) {
      const candidate = parsePlacePayload(field(row, 14), url.href);
      if (!candidate || !matchesExpectedIdentity(candidate, expected)) {
        continue;
      }
      if (
        requireProximityIfNoId &&
        !expected.feature &&
        !expected.cid &&
        !expected.placeId &&
        coords &&
        typeof candidate.latitude === "number" &&
        typeof candidate.longitude === "number"
      ) {
        const dist = approxDistanceMeters(
          coords.lat,
          coords.lng,
          candidate.latitude,
          candidate.longitude,
        );
        if (dist > 1_500) continue;
      }
      return candidate;
    }
    return null;
  };

  if (fetchedSearchLink && !signal.aborted) {
    attemptedStrategies.push("maps_preview_search");
    const searchUrl = new URL(
      fetchedSearchLink.replace(/&amp;/g, "&"),
      GOOGLE_ORIGIN,
    );
    const searchRes = await readGooglePage(
      searchUrl,
      attemptSignal(),
      fetchImpl,
      diagnostics,
    );
    if (searchRes?.body) {
      const matched = extractMatchingSearchPlace(
        searchRes.body,
        diagnostics,
        false,
      );
      if (matched) {
        return { place: matched, attemptedStrategies, diagnostics };
      }
    }
  }

  if (searchQuery && !signal.aborted) {
    // 4a. Live Google Maps /search?tbm=map endpoint (independent rate-limit bucket from /maps/place)
    attemptedStrategies.push("maps_search_tbm");
    const tbmUrl = buildMapsSearchTbmUrl(searchQuery, coords);
    const tbmRes = await readGooglePage(
      tbmUrl,
      attemptSignal(),
      fetchImpl,
      diagnostics,
    );
    if (tbmRes?.body) {
      const tbmDiags: ExtractionDiagnostic[] = [];
      const matched = extractMatchingSearchPlace(
        tbmRes.body,
        tbmDiags,
        !explicitSearchQuery,
      );
      if (matched) {
        return { place: matched, attemptedStrategies, diagnostics };
      }
    }

    // 4b. Legacy /maps/preview/search fallback for explicit search URLs
    if (
      explicitSearchQuery &&
      !fetchedSearchLink &&
      !pbRateLimited &&
      !signal.aborted
    ) {
      attemptedStrategies.push("maps_preview_search");
      const previewSearchUrl = new URL("/maps/preview/search", GOOGLE_ORIGIN);
      previewSearchUrl.searchParams.set("authuser", "0");
      previewSearchUrl.searchParams.set("hl", "en");
      previewSearchUrl.searchParams.set("q", explicitSearchQuery);
      const searchRes = await readGooglePage(
        previewSearchUrl,
        attemptSignal(),
        fetchImpl,
        diagnostics,
      );
      if (searchRes?.body) {
        const matched = extractMatchingSearchPlace(
          searchRes.body,
          diagnostics,
          false,
        );
        if (matched) {
          return { place: matched, attemptedStrategies, diagnostics };
        }
      }
    }
  }

  // Strategy 5: Open Graph / meta tag fallback from fetched HTML
  if (fetchedHtml) {
    attemptedStrategies.push("og_meta_fallback");
    const ogPlace = extractOgFallback(fetchedHtml, url.href);
    if (ogPlace) {
      diagnostics.push({
        stage: "maps_public",
        code: "og_fallback_only",
        message:
          "Extracted minimal venue metadata from Open Graph tags; structured Maps payload was unavailable.",
        recoverable: true,
      });
      return { place: ogPlace, attemptedStrategies, diagnostics };
    }
  }

  return { place: null, attemptedStrategies, diagnostics };
}

export async function readPublicPlace(
  source: string,
  signal: AbortSignal,
  opts?: TransportOptions,
): Promise<PublicPlacePayload | null> {
  const { place } = await readPublicPlaceDetailed(source, signal, opts);
  return place;
}
