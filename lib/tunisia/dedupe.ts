import type {
  ExtractedMenuItem,
  ExtractedVenue,
  ExtractionDiagnostic,
  MenuVariant,
  OpeningHoursEntry,
  SocialLinks,
} from "../schema/venue-ingestion";
import { normalizeMultilingualText, normalizeTunisianPhone } from "./normalize";

const GENERIC_MENU_CATEGORIES = new Set([
  "menu",
  "autres",
  "autre",
  "other",
  "uncategorized",
  "divers",
  "general",
  "items",
  "plats",
]);

const RESERVED_IG_SEGMENTS = new Set([
  "p",
  "reel",
  "reels",
  "stories",
  "explore",
  "share",
  "tv",
  "accounts",
  "direct",
  "about",
  "developer",
]);

const RESERVED_TT_SEGMENTS = new Set([
  "t",
  "video",
  "photo",
  "discover",
  "explore",
  "music",
  "tag",
  "live",
  "login",
]);

// Ordered longest-first so multi-word prefixes strip cleanly before single words
const HOSPITALITY_PREFIXES = [
  "salon de the",
  "coffee shop",
  "fast food",
  "صالون شاي",
  "قاعه شاي",
  "restaurant",
  "patisserie",
  "boulangerie",
  "brasserie",
  "pizzeria",
  "creperie",
  "بيتزيريا",
  "caffee",
  "coffee",
  "bistro",
  "lounge",
  "caffe",
  "kahwa",
  "resto",
  "snack",
  "cafe",
  "chez",
  "مخبزه",
  "حلويات",
  "كافيه",
  "مطاعم",
  "مقاهي",
  "مقهي",
  "قهوه",
  "مطعم",
  "قاعه",
  "كافي",
  "محل",
  "dar",
  "دار",
  "les",
  "the",
  "le",
  "la",
  "el",
  "al",
];

const GENERIC_HOSPITALITY_WORDS = new Set([
  "cafe",
  "caffe",
  "caffee",
  "coffee",
  "kahwa",
  "restaurant",
  "resto",
  "pizzeria",
  "salon",
  "the",
  "de",
  "du",
  "des",
  "le",
  "la",
  "les",
  "el",
  "al",
  "et",
  "&",
  "patisserie",
  "boulangerie",
  "bistro",
  "brasserie",
  "lounge",
  "snack",
  "creperie",
  "dar",
  "chez",
  "fast",
  "food",
  "shop",
  "بيتزيريا",
  "مطاعم",
  "مقاهي",
  "مقهي",
  "قهوه",
  "مطعم",
  "قاعه",
  "كافيه",
  "كافي",
  "حلويات",
  "مخبزه",
  "دار",
  "صالون",
  "شاي",
  "محل",
  "و",
]);

const BARE_DOMAIN_SUFFIX_RE = /\.(?:com|net|org|am|tn|fr|io)$/i;

function isBareDomainLike(trimmed: string): boolean {
  const withoutAt = trimmed.replace(/^@/, "").toLowerCase();
  if (
    withoutAt === "instagram.com" ||
    withoutAt.endsWith(".instagram.com") ||
    withoutAt === "instagr.am" ||
    withoutAt.endsWith(".instagr.am") ||
    withoutAt === "tiktok.com" ||
    withoutAt.endsWith(".tiktok.com")
  ) {
    return true;
  }
  if (!trimmed.startsWith("@") && BARE_DOMAIN_SUFFIX_RE.test(withoutAt)) {
    return true;
  }
  return false;
}

function normalizeCid(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^(?:0x[\da-f]+|\d+)$/i.test(trimmed)) {
    try {
      return BigInt(trimmed).toString();
    } catch {
      return null;
    }
  }
  return null;
}

function extractCidFromFeatureId(featureId?: string): string | null {
  if (!featureId) return null;
  const match = /^0x[\da-f]+:(0x[\da-f]+)$/i.exec(featureId.trim());
  if (!match) return null;
  try {
    return BigInt(match[1]).toString();
  } catch {
    return null;
  }
}

function extractInstagramHandle(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Bare @handle or handle without protocol/slash (rejecting bare social/generic domains)
  if (/^@?[a-zA-Z0-9._]{1,30}$/.test(trimmed) && !isBareDomainLike(trimmed)) {
    const handle = trimmed.replace(/^@/, "").toLowerCase();
    return RESERVED_IG_SEGMENTS.has(handle) ? null : handle;
  }

  try {
    const url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    const host = url.hostname.toLowerCase();
    const isInstagramHost =
      host === "instagram.com" ||
      host.endsWith(".instagram.com") ||
      host === "instagr.am" ||
      host.endsWith(".instagr.am");
    if (!isInstagramHost) {
      return null;
    }
    const segments = url.pathname.split("/").filter(Boolean);
    if (segments.length === 0) return null;
    const first = segments[0].replace(/^@/, "").toLowerCase();
    if (!first || RESERVED_IG_SEGMENTS.has(first)) return null;
    if (!/^[a-z0-9._]{1,30}$/.test(first)) return null;
    return first;
  } catch {
    return null;
  }
}

function extractTikTokHandle(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (/^@?[a-zA-Z0-9._]{1,30}$/.test(trimmed) && !isBareDomainLike(trimmed)) {
    const handle = trimmed.replace(/^@/, "").toLowerCase();
    return RESERVED_TT_SEGMENTS.has(handle) ? null : handle;
  }

  try {
    const url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    const host = url.hostname.toLowerCase();
    const isTikTokHost =
      host === "tiktok.com" || host.endsWith(".tiktok.com");
    if (!isTikTokHost || host === "vm.tiktok.com" || host === "vt.tiktok.com") {
      return null;
    }
    const segments = url.pathname.split("/").filter(Boolean);
    if (segments.length === 0) return null;
    const atSegment = segments.find((s) => s.startsWith("@"));
    if (!atSegment) return null;
    const candidate = atSegment.slice(1).toLowerCase();
    if (!candidate || RESERVED_TT_SEGMENTS.has(candidate)) return null;
    if (!/^[a-z0-9._]{1,30}$/.test(candidate)) return null;
    return candidate;
  } catch {
    return null;
  }
}

function isHospitalityToken(token: string): boolean {
  if (GENERIC_HOSPITALITY_WORDS.has(token)) return true;
  if (
    token.startsWith("وال") &&
    token.length > 5 &&
    GENERIC_HOSPITALITY_WORDS.has(token.slice(3))
  ) {
    return true;
  }
  if (
    token.startsWith("ال") &&
    token.length > 4 &&
    GENERIC_HOSPITALITY_WORDS.has(token.slice(2))
  ) {
    return true;
  }
  if (
    token.startsWith("و") &&
    token.length > 3 &&
    GENERIC_HOSPITALITY_WORDS.has(token.slice(1))
  ) {
    return true;
  }
  return false;
}

function isOnlyHospitalityWords(text: string): boolean {
  const tokens = text.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;
  return tokens.every((token) => isHospitalityToken(token));
}

const ARTICLE_ONLY_PREFIXES = new Set(["les", "the", "le", "la", "el", "al"]);

function matchesNonArticleHospitalityPrefix(text: string): boolean {
  for (const prefix of HOSPITALITY_PREFIXES) {
    if (ARTICLE_ONLY_PREFIXES.has(prefix)) continue;
    if (text.startsWith(`${prefix} `)) {
      const remainder = text.slice(prefix.length).trim();
      if (remainder.length >= 2 && !isOnlyHospitalityWords(remainder)) {
        return true;
      }
    }
  }
  return false;
}

function hasChainedHospitalityPrefix(afterConj: string): boolean {
  if (matchesNonArticleHospitalityPrefix(afterConj)) return true;
  const spaceIdx = afterConj.indexOf(" ");
  if (spaceIdx !== -1) {
    const nextToken = afterConj.slice(0, spaceIdx);
    if (nextToken.startsWith("ال") && nextToken.length > 4) {
      return matchesNonArticleHospitalityPrefix(afterConj.slice(2));
    }
  }
  return false;
}

function stripHospitalityPrefixes(rawName: string): string {
  const normalized = normalizeMultilingualText(rawName)
    .replace(/[^a-z0-9\u0621-\u064A\u0671-\u06D3'\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!normalized || isOnlyHospitalityWords(normalized)) return "";

  let current = normalized;
  let changed = true;

  while (changed) {
    changed = false;

    // Strip French elided leading "l'" (e.g., "l'escale" -> "escale")
    if (current.startsWith("l'") && current.length > 3) {
      current = current.slice(2).trim();
      changed = true;
      continue;
    }

    // Strip attached Arabic conjunction + hospitality prefix/word (e.g., "وصالون شاي النخيل",
    // "والقاعة شاي النخيل", "ومقهى الياسمين", "والمطعم ...") and detached Arabic "و " or
    // French "et " before a chained hospitality prefix
    const firstSpaceIdx = current.indexOf(" ");
    if (firstSpaceIdx !== -1) {
      const firstToken = current.slice(0, firstSpaceIdx);
      const restAfterFirst = current.slice(firstSpaceIdx + 1).trim();
      if (
        firstToken.startsWith("و") &&
        hasChainedHospitalityPrefix(current.slice(1))
      ) {
        current = current.slice(1);
        changed = true;
        continue;
      }
      if (
        restAfterFirst.length >= 2 &&
        ((firstToken.startsWith("وال") &&
          firstToken.length > 5 &&
          GENERIC_HOSPITALITY_WORDS.has(firstToken.slice(3))) ||
          (firstToken.startsWith("و") &&
            firstToken.length > 3 &&
            GENERIC_HOSPITALITY_WORDS.has(firstToken.slice(1))))
      ) {
        current = restAfterFirst;
        changed = true;
        continue;
      }
      if (
        (firstToken === "و" || firstToken === "et") &&
        hasChainedHospitalityPrefix(restAfterFirst)
      ) {
        current = restAfterFirst;
        changed = true;
        continue;
      }
    }

    // Strip Arabic definite article "ال" on the first token if token length > 4
    if (current.startsWith("ال")) {
      const firstSpace = current.indexOf(" ");
      const firstWord = firstSpace === -1 ? current : current.slice(0, firstSpace);
      if (firstWord.length > 4) {
        current = current.slice(2).trim();
        changed = true;
        continue;
      }
    }

    for (const prefix of HOSPITALITY_PREFIXES) {
      if (current.startsWith(`${prefix} `)) {
        const rest = current.slice(prefix.length).trim();
        if (rest.length >= 2) {
          current = rest;
          changed = true;
          break;
        }
      }
    }
  }

  if (!current || isOnlyHospitalityWords(current)) return "";

  const compactLength = current.replace(/\s+/g, "").length;
  return compactLength >= 2 ? current : "";
}

function slugifyName(stripped: string): string {
  return stripped
    .replace(/'/g, "")
    .replace(/\s+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const clampedA = Math.min(1, Math.max(0, a));
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(clampedA), Math.sqrt(1 - clampedA));
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);

  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + cost,
      );
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

function normalizedLevenshtein(a: string, b: string): number {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return 1 - levenshtein(a, b) / maxLen;
}

const ARABIC_SCRIPT_RE = /[\u0621-\u064A\u0671-\u06D3]/;
const LATIN_SCRIPT_RE = /[a-z]/;

function transliterateArabicToLatin(arabic: string): string {
  const words = arabic.split(/\s+/).filter(Boolean);
  const mappedWords = words.map((rawWord) => {
    const word = rawWord.startsWith("ال") && rawWord.length > 4 ? rawWord.slice(2) : rawWord;
    let out = "";
    for (let i = 0; i < word.length; i++) {
      const ch = word[i];
      const isStart = i === 0;
      const isEnd = i === word.length - 1;
      switch (ch) {
        case "ا":
          out += "a";
          break;
        case "ب":
          out += "b";
          break;
        case "ت":
          out += "t";
          break;
        case "ث":
          out += "th";
          break;
        case "ج":
          out += "j";
          break;
        case "ح":
          out += "h";
          break;
        case "خ":
          out += "kh";
          break;
        case "د":
          out += "d";
          break;
        case "ذ":
          out += "dh";
          break;
        case "ر":
          out += "r";
          break;
        case "ز":
          out += "z";
          break;
        case "س":
          out += "s";
          break;
        case "ش":
          out += "sh";
          break;
        case "ص":
          out += "s";
          break;
        case "ض":
          out += "d";
          break;
        case "ط":
          out += "t";
          break;
        case "ظ":
          out += "z";
          break;
        case "ع":
          out += isStart ? "a" : "a";
          break;
        case "غ":
          out += "gh";
          break;
        case "ف":
          out += "f";
          break;
        case "ق":
          out += "k";
          break;
        case "ك":
          out += "k";
          break;
        case "ل":
          out += "l";
          break;
        case "م":
          out += "m";
          break;
        case "ن":
          out += "n";
          break;
        case "ه":
          out += isEnd ? "a" : "h";
          break;
        case "و":
          out += isStart ? "w" : "ou";
          break;
        case "ي":
          out += isStart ? "y" : "i";
          break;
        default:
          if (/[a-z0-9]/.test(ch)) out += ch;
          break;
      }
    }
    return out;
  });
  return mappedWords.join(" ");
}

function normalizePhoneticLatin(str: string): string {
  return str
    .replace(/ph/g, "f")
    .replace(/ch/g, "sh")
    .replace(/ou/g, "u")
    .replace(/q/g, "k")
    .replace(/([a-z])\1+/g, "$1")
    .replace(/\s+/g, "");
}

function areNamesSimilar(rawA: string, rawB: string): boolean {
  const a = stripHospitalityPrefixes(rawA);
  const b = stripHospitalityPrefixes(rawB);
  if (!a || !b) return false;
  if (a === b) return true;

  const tokensA = a.split(/\s+/).filter(Boolean);
  const tokensB = b.split(/\s+/).filter(Boolean);

  // Token subset / whole-token prefix containment when shorter name has >= 4 chars
  const shorter = a.length <= b.length ? a : b;
  const longer = a.length <= b.length ? b : a;
  const shorterTokens = a.length <= b.length ? tokensA : tokensB;
  const longerTokens = a.length <= b.length ? tokensB : tokensA;

  if (shorter.replace(/\s+/g, "").length >= 4) {
    const longerSet = new Set(longerTokens);
    if (shorterTokens.every((t) => longerSet.has(t))) {
      return true;
    }
    if (longer.startsWith(`${shorter} `) || longer.endsWith(` ${shorter}`)) {
      return true;
    }
  }

  // Token Jaccard >= 0.6
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let intersection = 0;
  for (const token of setA) {
    if (setB.has(token)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  if (union > 0 && intersection / union >= 0.6) {
    return true;
  }

  // Normalized Levenshtein >= 0.78
  if (normalizedLevenshtein(a, b) >= 0.78) {
    return true;
  }

  // Cross-script Arabic <-> Latin transliteration similarity >= 0.72
  const aIsArabic = ARABIC_SCRIPT_RE.test(a) && !LATIN_SCRIPT_RE.test(a);
  const bIsArabic = ARABIC_SCRIPT_RE.test(b) && !LATIN_SCRIPT_RE.test(b);
  const aIsLatin = LATIN_SCRIPT_RE.test(a) && !ARABIC_SCRIPT_RE.test(a);
  const bIsLatin = LATIN_SCRIPT_RE.test(b) && !ARABIC_SCRIPT_RE.test(b);

  if ((aIsArabic && bIsLatin) || (bIsArabic && aIsLatin)) {
    const latinFromArabic = normalizePhoneticLatin(
      transliterateArabicToLatin(aIsArabic ? a : b),
    );
    const latinTarget = normalizePhoneticLatin(aIsArabic ? b : a);
    if (
      Math.min(latinFromArabic.length, latinTarget.length) >= 3 &&
      normalizedLevenshtein(latinFromArabic, latinTarget) >= 0.72
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Compute deterministic, ordered, deduplicated canonical dedupe keys for a venue:
 * `place_id:`, `cid:`, `ftid:`, `phone:`, `ig:`, `tt:`, `geo_name:`.
 */
export function computeDedupeKeys(venue: Partial<ExtractedVenue>): string[] {
  const keys: string[] = [];
  const seen = new Set<string>();
  const add = (key: string | null | undefined) => {
    if (key && !seen.has(key)) {
      seen.add(key);
      keys.push(key);
    }
  };

  if (venue.placeId && venue.placeId.trim()) {
    add(`place_id:${venue.placeId.trim()}`);
  }

  const explicitCid = normalizeCid(venue.cid);
  const derivedCid = extractCidFromFeatureId(venue.featureId);
  if (explicitCid) {
    add(`cid:${explicitCid}`);
  } else if (derivedCid) {
    add(`cid:${derivedCid}`);
  }

  if (venue.featureId && venue.featureId.trim()) {
    add(`ftid:${venue.featureId.trim().toLowerCase()}`);
  }

  if (venue.phone && venue.phone.trim()) {
    const tnPhone = normalizeTunisianPhone(venue.phone);
    if (tnPhone) {
      add(`phone:${tnPhone}`);
    } else {
      const compact = venue.phone.replace(/[\s().\-/]+/g, "");
      if (/^\+\d{7,15}$/.test(compact) && !compact.startsWith("+216")) {
        add(`phone:${compact}`);
      }
    }
  }

  const igFromSocial = extractInstagramHandle(venue.socialLinks?.instagram);
  const igFromSource =
    venue.platform === "instagram"
      ? extractInstagramHandle(venue.canonicalUrl) ??
        extractInstagramHandle(venue.sourceUrl)
      : null;
  if (igFromSocial || igFromSource) {
    add(`ig:${igFromSocial ?? igFromSource}`);
  }

  const ttFromSocial = extractTikTokHandle(venue.socialLinks?.tiktok);
  const ttFromSource =
    venue.platform === "tiktok"
      ? extractTikTokHandle(venue.canonicalUrl) ??
        extractTikTokHandle(venue.sourceUrl)
      : null;
  if (ttFromSocial || ttFromSource) {
    add(`tt:${ttFromSocial ?? ttFromSource}`);
  }

  if (
    typeof venue.latitude === "number" &&
    typeof venue.longitude === "number" &&
    Number.isFinite(venue.latitude) &&
    Number.isFinite(venue.longitude) &&
    venue.name &&
    venue.name.trim()
  ) {
    const slug = slugifyName(stripHospitalityPrefixes(venue.name));
    if (slug) {
      add(
        `geo_name:${venue.latitude.toFixed(3)},${venue.longitude.toFixed(3)}:${slug}`,
      );
    }
  }

  return keys;
}

function collectAllKeys(venue: Partial<ExtractedVenue>): Set<string> {
  const keys = new Set<string>(computeDedupeKeys(venue));
  if (venue.dedupeKeys) {
    for (const k of venue.dedupeKeys) {
      if (k && k.trim()) keys.add(k.trim());
    }
  }
  return keys;
}

function hasFiniteCoords(
  v: Partial<ExtractedVenue>,
): v is Partial<ExtractedVenue> & { latitude: number; longitude: number } {
  return (
    typeof v.latitude === "number" &&
    typeof v.longitude === "number" &&
    Number.isFinite(v.latitude) &&
    Number.isFinite(v.longitude)
  );
}

/**
 * Determine whether two venue records represent the same physical venue using
 * strong IDs, contact/social handles (with >500m multi-branch guard), or
 * geo-proximity (<=150m) + bilingual name similarity.
 */
export function isSameVenue(
  a: Partial<ExtractedVenue>,
  b: Partial<ExtractedVenue>,
): boolean {
  const keysA = collectAllKeys(a);
  const keysB = collectAllKeys(b);

  const bothHaveCoords = hasFiniteCoords(a) && hasFiniteCoords(b);
  const distanceMeters = bothHaveCoords
    ? haversineMeters(a.latitude, a.longitude, b.latitude, b.longitude)
    : null;

  // Rule 1: Unconditional strong Maps IDs
  for (const key of keysA) {
    if (
      (key.startsWith("place_id:") ||
        key.startsWith("cid:") ||
        key.startsWith("ftid:")) &&
      keysB.has(key)
    ) {
      return true;
    }
  }

  // Rule 2: Contact / social strong keys with multi-branch distance guard (> 500m)
  for (const key of keysA) {
    if (
      (key.startsWith("phone:") ||
        key.startsWith("ig:") ||
        key.startsWith("tt:")) &&
      keysB.has(key)
    ) {
      if (distanceMeters !== null && distanceMeters > 500) {
        continue;
      }
      return true;
    }
  }

  // Rule 3: Geo-proximity <= 150m + bilingual name similarity
  if (
    distanceMeters !== null &&
    distanceMeters <= 150 &&
    a.name &&
    b.name &&
    areNamesSimilar(a.name, b.name)
  ) {
    return true;
  }

  return false;
}

function dedupeStrings(a: readonly string[], b: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of [...a, ...b]) {
    const trimmed = item.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

function mergeDiagnostics(
  a: readonly ExtractionDiagnostic[],
  b: readonly ExtractionDiagnostic[],
): ExtractionDiagnostic[] {
  const out: ExtractionDiagnostic[] = [];
  const seen = new Set<string>();
  for (const diag of [...a, ...b]) {
    const key = `${diag.stage}:${diag.code}:${diag.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ ...diag });
    }
  }
  return out;
}

function mergeHours(
  a?: readonly OpeningHoursEntry[],
  b?: readonly OpeningHoursEntry[],
): OpeningHoursEntry[] | undefined {
  if (!a?.length && !b?.length) return undefined;
  const byDay = new Map<number, OpeningHoursEntry>();
  for (const entry of a ?? []) {
    byDay.set(entry.day, { ...entry });
  }
  for (const entry of b ?? []) {
    if (!byDay.has(entry.day)) {
      byDay.set(entry.day, { ...entry });
    }
  }
  return Array.from(byDay.values()).sort((x, y) => x.day - y.day);
}

function mergeSocialLinks(a: SocialLinks, b: SocialLinks): SocialLinks {
  const orderingUrls = dedupeStrings(a.orderingUrls ?? [], b.orderingUrls ?? []);
  const merged: SocialLinks = {};
  if (a.instagram || b.instagram) merged.instagram = a.instagram || b.instagram;
  if (a.tiktok || b.tiktok) merged.tiktok = a.tiktok || b.tiktok;
  if (a.facebook || b.facebook) merged.facebook = a.facebook || b.facebook;
  if (a.whatsapp || b.whatsapp) merged.whatsapp = a.whatsapp || b.whatsapp;
  if (a.linkinbio || b.linkinbio) merged.linkinbio = a.linkinbio || b.linkinbio;
  if (a.website || b.website) merged.website = a.website || b.website;
  if (orderingUrls.length > 0) merged.orderingUrls = orderingUrls;
  return merged;
}

function isGenericCategory(category: string): boolean {
  return GENERIC_MENU_CATEGORIES.has(normalizeMultilingualText(category));
}

function mergeVariants(
  a?: readonly MenuVariant[],
  b?: readonly MenuVariant[],
): MenuVariant[] | undefined {
  if (!a?.length && !b?.length) return undefined;
  const map = new Map<string, MenuVariant>();
  for (const variant of [...(a ?? []), ...(b ?? [])]) {
    const key = normalizeMultilingualText(variant.label);
    if (!key) continue;
    if (!map.has(key)) {
      map.set(key, { ...variant });
    }
  }
  return Array.from(map.values());
}

function mergeTags(
  a?: readonly string[],
  b?: readonly string[],
): string[] | undefined {
  if (!a?.length && !b?.length) return undefined;
  const out: string[] = [];
  const seen = new Set<string>();
  for (const tag of [...(a ?? []), ...(b ?? [])]) {
    const key = normalizeMultilingualText(tag);
    if (key && !seen.has(key)) {
      seen.add(key);
      out.push(tag.trim());
    }
  }
  return out.length > 0 ? out : undefined;
}

function cloneMenuItem(item: ExtractedMenuItem): ExtractedMenuItem {
  return {
    ...item,
    variants: item.variants ? item.variants.map((v) => ({ ...v })) : undefined,
    tags: item.tags ? [...item.tags] : undefined,
  };
}

function mergeMenuItem(
  base: ExtractedMenuItem,
  incoming: ExtractedMenuItem,
): ExtractedMenuItem {
  const baseConf = base.confidence ?? 0.5;
  const incomingConf = incoming.confidence ?? 0.5;

  let priceMillimes = base.priceMillimes;
  let currency = base.currency;
  if (base.priceMillimes === null && incoming.priceMillimes !== null) {
    priceMillimes = incoming.priceMillimes;
    currency = incoming.currency || base.currency;
  } else if (
    base.priceMillimes !== null &&
    incoming.priceMillimes !== null &&
    incomingConf > baseConf
  ) {
    priceMillimes = incoming.priceMillimes;
    currency = incoming.currency || base.currency;
  }

  let category = base.category;
  if (isGenericCategory(base.category) && !isGenericCategory(incoming.category)) {
    category = incoming.category;
  }

  const baseDetails = base.details?.trim() ?? "";
  const incomingDetails = incoming.details?.trim() ?? "";
  const details =
    incomingDetails.length > baseDetails.length
      ? incomingDetails
      : baseDetails || undefined;

  const variants = mergeVariants(base.variants, incoming.variants);
  const tags = mergeTags(base.tags, incoming.tags);
  const confidence =
    base.confidence !== undefined || incoming.confidence !== undefined
      ? Math.max(base.confidence ?? 0, incoming.confidence ?? 0)
      : undefined;

  return {
    name: base.name,
    category,
    ...(details !== undefined ? { details } : {}),
    priceMillimes,
    ...(base.priceText || incoming.priceText
      ? { priceText: base.priceText || incoming.priceText }
      : {}),
    currency,
    ...(variants ? { variants } : {}),
    ...(tags ? { tags } : {}),
    ...(base.photoUrl || incoming.photoUrl
      ? { photoUrl: base.photoUrl || incoming.photoUrl }
      : {}),
    ...(base.sourceUrl || incoming.sourceUrl
      ? { sourceUrl: base.sourceUrl || incoming.sourceUrl }
      : {}),
    ...(confidence !== undefined ? { confidence } : {}),
  };
}

function mergeMenuLists(
  baseMenu: readonly ExtractedMenuItem[],
  incomingMenu: readonly ExtractedMenuItem[],
): ExtractedMenuItem[] {
  const order: string[] = [];
  const byName = new Map<string, ExtractedMenuItem>();

  for (const item of baseMenu) {
    const key = normalizeMultilingualText(item.name);
    if (!key) continue;
    const existing = byName.get(key);
    if (existing) {
      byName.set(key, mergeMenuItem(existing, item));
    } else {
      order.push(key);
      byName.set(key, cloneMenuItem(item));
    }
  }

  for (const item of incomingMenu) {
    const key = normalizeMultilingualText(item.name);
    if (!key) continue;
    const existing = byName.get(key);
    if (existing) {
      byName.set(key, mergeMenuItem(existing, item));
    } else {
      order.push(key);
      byName.set(key, cloneMenuItem(item));
    }
  }

  return order.map((key) => byName.get(key)!);
}

function pickBetterPhone(basePhone?: string, incomingPhone?: string): string | undefined {
  const baseTn = basePhone ? normalizeTunisianPhone(basePhone) : null;
  const incomingTn = incomingPhone ? normalizeTunisianPhone(incomingPhone) : null;
  if (baseTn) return baseTn;
  if (incomingTn) return incomingTn;
  return basePhone || incomingPhone || undefined;
}

function pickLongerText(a?: string, b?: string): string | undefined {
  const trimA = a?.trim() ?? "";
  const trimB = b?.trim() ?? "";
  if (!trimA && !trimB) return undefined;
  return trimB.length > trimA.length ? trimB : trimA;
}

/**
 * Pure, immutable, non-destructive canonical merge of two `ExtractedVenue`
 * records representing the same physical venue.
 */
export function mergeVenues(
  base: ExtractedVenue,
  incoming: ExtractedVenue,
): ExtractedVenue {
  const baseReviews = base.reviewCount ?? -1;
  const incomingReviews = incoming.reviewCount ?? -1;
  const preferIncomingRating =
    (base.rating === undefined && incoming.rating !== undefined) ||
    (incoming.rating !== undefined && incomingReviews > baseReviews);

  const rating = preferIncomingRating ? incoming.rating : base.rating;
  const reviewCount =
    base.reviewCount !== undefined && incoming.reviewCount !== undefined
      ? Math.max(base.reviewCount, incoming.reviewCount)
      : (base.reviewCount ?? incoming.reviewCount);

  const description = pickLongerText(base.description, incoming.description);
  const address = pickLongerText(base.address, incoming.address);
  const phone = pickBetterPhone(base.phone, incoming.phone);
  const hours = mergeHours(base.hours, incoming.hours);
  const socialLinks = mergeSocialLinks(base.socialLinks, incoming.socialLinks);
  const photos = dedupeStrings(base.photos, incoming.photos);
  const gallery = dedupeStrings(base.gallery, incoming.gallery);
  const reviews = dedupeStrings(base.reviews, incoming.reviews);
  const menu = mergeMenuLists(base.menu, incoming.menu);
  const diagnostics = mergeDiagnostics(base.diagnostics, incoming.diagnostics);

  const coords = hasFiniteCoords(base)
    ? { latitude: base.latitude, longitude: base.longitude }
    : hasFiniteCoords(incoming)
      ? { latitude: incoming.latitude, longitude: incoming.longitude }
      : {};

  const merged: ExtractedVenue = {
    name: base.name || incoming.name,
    kind: base.kind,
    sourceUrl: base.sourceUrl,
    canonicalUrl: base.canonicalUrl,
    platform: base.platform,
    ...(base.placeId || incoming.placeId
      ? { placeId: base.placeId || incoming.placeId }
      : {}),
    ...(base.cid || incoming.cid ? { cid: base.cid || incoming.cid } : {}),
    ...(base.featureId || incoming.featureId
      ? { featureId: base.featureId || incoming.featureId }
      : {}),
    ...(description !== undefined ? { description } : {}),
    ...(address !== undefined ? { address } : {}),
    ...(base.governorate || incoming.governorate
      ? { governorate: base.governorate || incoming.governorate }
      : {}),
    ...(base.city || incoming.city ? { city: base.city || incoming.city } : {}),
    ...coords,
    ...(phone !== undefined ? { phone } : {}),
    ...(rating !== undefined ? { rating } : {}),
    ...(reviewCount !== undefined ? { reviewCount } : {}),
    language: base.language || incoming.language || "fr",
    currency: base.currency || incoming.currency || "TND",
    ...(hours ? { hours } : {}),
    photos,
    gallery,
    reviews,
    socialLinks,
    ...(base.menuUrl || incoming.menuUrl
      ? { menuUrl: base.menuUrl || incoming.menuUrl }
      : {}),
    menu,
    dedupeKeys: [],
    diagnostics,
  };

  merged.dedupeKeys = dedupeStrings(
    computeDedupeKeys(merged),
    dedupeStrings(base.dedupeKeys, incoming.dedupeKeys),
  );

  return merged;
}
