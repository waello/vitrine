const ARABIC_INDIC_DIGIT_OFFSET = 0x0660;
const EXTENDED_ARABIC_INDIC_DIGIT_OFFSET = 0x06f0;

const BIDI_AND_ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
const ARABIC_TASHKEEL_RE = /[\u0610-\u061A\u064B-\u0653\u0656-\u065F\u0670\u06D6-\u06ED]/g;
const ARABIC_TATWEEL_RE = /\u0640/g;
const ARABIC_ALEF_RE = /[\u0622\u0623\u0625\u0671]/g;
const LATIN_COMBINING_MARKS_RE = /[\u0300-\u036f]/g;
const SMART_APOSTROPHE_RE = /[\u2018\u2019\u02BC]/g;

const ISO_DATE_EXACT_RE = /^\d{4}[-/.]\d{2}[-/.]\d{2}$/;
const DMY_DATE_EXACT_RE = /^\d{2}[-/.]\d{2}[-/.]\d{4}$/;
const ISO_DATE_EMBEDDED_RE = /\b\d{4}[-/.]\d{2}[-/.]\d{2}\b/g;
const DMY_DATE_EMBEDDED_RE = /\b\d{2}[-/.]\d{2}[-/.]\d{4}\b/g;
const TIME_RE = /^\d{1,2}:\d{2}(?::\d{2})?$/;

const FRENCH_ACCENTS_RE = /[àâäçéèêëîïôöùûüÿœæ]/gi;
const ARABIC_LETTER_RE = /[\u0621-\u063A\u0641-\u064A\u0671-\u06D3]/g;
const LATIN_LETTER_RE = /[A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u00FF]/g;

const FRENCH_WORDS = new Set([
  "le", "la", "les", "des", "du", "au", "aux", "un", "une", "et", "ou",
  "avec", "sans", "pour", "sur", "dans", "chez", "notre", "nos", "votre",
  "rue", "avenue", "boulevard", "route", "cite", "residence", "immeuble",
  "cafe", "salon", "the", "patisserie", "boulangerie", "brasserie",
  "boissons", "chaudes", "froides", "entrees", "plats", "desserts",
  "petit", "dejeuner", "diner", "ouvert", "ferme", "livraison",
  "commander", "bienvenue", "carte", "poissons", "grillades", "pates",
  "salades", "jus", "frais", "maison", "tunisien", "tunisienne", "tunisie",
  "creme", "glace", "specialites", "viennoiseries", "gateaux", "gateau",
  "jour", "tous", "les", "jours", "partir", "de",
]);

const ENGLISH_WORDS = new Set([
  "the", "and", "with", "without", "for", "from", "our", "your", "this",
  "open", "closed", "daily", "welcome", "coffee", "tea", "drinks",
  "starters", "mains", "breakfast", "lunch", "dinner", "food", "kitchen",
  "order", "delivery", "takeaway", "fresh", "homemade", "grilled",
  "roasted", "served", "street", "road", "best", "specialty", "roastery",
  "bakery", "plates", "house", "tunisia", "tunisian", "seasonal",
  "cooking", "courtyard", "small", "hot", "cold", "iced", "snacks",
  "hours", "enjoy", "craft", "organic",
]);

const PRICE_PREFIX_RE =
  /^(?:[àa]\s+partir\s+de|d[èe]s|from|starting\s+at|[اإأ]بتداءً?\s+من|بدءاً?\s+من)\s+/i;

const MEASUREMENT_UNIT_RE =
  /\b(?:ml|cl|dl|l|litres?|liters?|cm|mm|m|g|gr|kg|oz|h|hrs?|hours?|min|mins?|pers|personnes?|pcs?)\b/i;

const ARABIC_MEASUREMENT_UNIT_RE =
  /(?:^|[\s\d])(?:مل|لتر|غ|كغ|سم)(?:$|[\s.,،])/;

const EXPLICIT_MILLIMES_RE =
  /^(\d{1,3}(?:[\s.,]\d{3})+|\d{2,6})\s*(?:مليمات|مليم|millimes?|mill?)\.?$/i;

const INFIX_TUNISIAN_PRICE_RE =
  /^(\d{1,4})\s*(?:d\.?t\.?|t\.?n\.?d\.?|d|د\.?\s*ت?\.?)\s*(\d{1,3})$/i;

const PREFIX_CURRENCY_TOKEN =
  "(?:T\\.?N\\.?D\\.?|D\\.?T\\.?|DINARS?\\.?|د\\.?\\s*ت\\.?|دينارا?(?:\\s+تونسيا?)?\\.?|دنانير(?:\\s+تونسي[ةه]?)?\\.?|EUR|€|US\\$|USD|\\$|GBP|£|CA\\$|CAD|MAD|DHS?|AED)";

const SUFFIX_CURRENCY_TOKEN =
  "(?:T\\.?N\\.?D\\.?|D\\.?T\\.?|DINARS?\\.?|د\\.?\\s*ت\\.?|دينارا?(?:\\s+تونسيا?)?\\.?|دنانير(?:\\s+تونسي[ةه]?)?\\.?|(?:EUR|€|US\\$|USD|\\$|GBP|£|CA\\$|CAD|MAD|DHS?|AED)\\.?)";

const SUFFIX_CURRENCY_PRICE_RE = new RegExp(
  `^(\\d{1,4})(?:[.,](\\d{1,3}))?\\s*(${SUFFIX_CURRENCY_TOKEN})$`,
  "i",
);

const PREFIX_CURRENCY_PRICE_RE = new RegExp(
  `^(${PREFIX_CURRENCY_TOKEN})\\s*(\\d{1,4})(?:[.,](\\d{1,3}))?$`,
  "i",
);

export interface ParsedPrice {
  priceMillimes: number;
  currency: string;
  raw: string;
}

export interface ParsePriceOptions {
  defaultCurrency?: string;
  allowBare?: boolean;
}

/** Convert Arabic-Indic (٠-٩) and Persian (۰-۹) digits to ASCII 0-9. */
export function normalizeDigits(input: string): string {
  let out = "";
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code >= 0x0660 && code <= 0x0669) {
      out += String(code - ARABIC_INDIC_DIGIT_OFFSET);
    } else if (code >= 0x06f0 && code <= 0x06f9) {
      out += String(code - EXTENDED_ARABIC_INDIC_DIGIT_OFFSET);
    } else {
      out += input[i];
    }
  }
  return out;
}

/**
 * Normalize multilingual (Arabic / French / English / Darija) text for
 * comparison, search, and matching.
 */
export function normalizeMultilingualText(text: string): string {
  if (!text) return "";
  return normalizeDigits(text)
    .replace(BIDI_AND_ZERO_WIDTH_RE, "")
    .replace(ARABIC_TATWEEL_RE, "")
    .normalize("NFC")
    .replace(ARABIC_TASHKEEL_RE, "")
    .normalize("NFC")
    .replace(ARABIC_ALEF_RE, "ا")
    .replace(/\u0629/g, "ه")
    .replace(/\u0649/g, "ي")
    .replace(/[œŒ]/g, "oe")
    .replace(/[æÆ]/g, "ae")
    .normalize("NFD")
    .replace(LATIN_COMBINING_MARKS_RE, "")
    .normalize("NFC")
    .replace(SMART_APOSTROPHE_RE, "'")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Normalize a Tunisian phone number to canonical E.164 `"+216XXXXXXXX"`.
 * Accepts valid 8-digit Tunisian prefixes `[2, 3, 4, 5, 7, 9]` with optional
 * `+216`, `00216`, or `216` country prefix. Rejects foreign numbers, dates,
 * and invalid prefixes (`0, 1, 6, 8`).
 */
export function normalizeTunisianPhone(raw: string): string | null {
  if (!raw) return null;

  let cleaned = normalizeDigits(raw)
    .replace(BIDI_AND_ZERO_WIDTH_RE, "")
    .trim();

  if (!cleaned) return null;

  cleaned = cleaned.replace(/^tel:\s*/i, "").trim();
  if (!cleaned) return null;

  // Reject leading '-', en-dash, Unicode minus, spaced hyphens/en-dashes, letters, dates, single-dot decimals, and 4+4 year/price ranges
  if (/^[-\u2013\u2212]/.test(cleaned)) return null;
  if (/\s+[-\u2013]\s+/.test(cleaned)) return null;
  if (/[a-zA-Z\u0600-\u06FF]/.test(cleaned)) return null;
  if (ISO_DATE_EXACT_RE.test(cleaned) || DMY_DATE_EXACT_RE.test(cleaned)) return null;
  if (/^[+-]?\d+\.\d+$/.test(cleaned)) return null;
  if (/^\d{4}(?:\s*[-\u2013/]\s*|\s+)\d{4}$/.test(cleaned)) return null;

  // Only allow digits, '+', and standard phone punctuation (including tight internal en-dash)
  if (!/^[\d+\s().\-\u2013/·•]+$/.test(cleaned)) return null;

  const compact = cleaned.replace(/[\s().\-\u2013/·•]+/g, "");
  if (!compact) return null;

  // Reject multiple '+' or '+' not at the start
  const plusIndex = compact.indexOf("+");
  if (plusIndex > 0 || (plusIndex === 0 && compact.indexOf("+", 1) !== -1)) {
    return null;
  }

  let national = compact;
  if (national.startsWith("+")) {
    if (!national.startsWith("+216")) return null;
    national = national.slice(4);
  } else if (national.startsWith("00")) {
    if (!national.startsWith("00216")) return null;
    national = national.slice(5);
  } else if (national.length === 11 && national.startsWith("216")) {
    national = national.slice(3);
  }

  if (!/^[234579]\d{7}$/.test(national)) return null;
  return `+216${national}`;
}

function maskSpan(text: string, regex: RegExp): string {
  return text.replace(regex, (match) => " ".repeat(match.length));
}

function applyMaskRanges(
  text: string,
  ranges: ReadonlyArray<readonly [number, number]>,
): string {
  if (ranges.length === 0) return text;
  let out = "";
  let cursor = 0;
  for (const [rStart, rEnd] of ranges) {
    out += text.slice(cursor, rStart) + " ".repeat(rEnd - rStart);
    cursor = rEnd;
  }
  out += text.slice(cursor);
  return out;
}

const URL_PHASE_HOST = 0;
const URL_PHASE_PATH = 1;
const URL_PHASE_QUERY = 2;
const URL_PHASE_FRAGMENT = 3;

const URL_COORD_TUPLE_RE =
  /^[+-]?\d{1,3}\.\d{1,15},[+-]?\d{1,3}\.\d{1,15}(?!\.\d)(?:,\d{1,6}(?:\.\d{1,6})?[zmahyt](?![a-zA-Z0-9])){0,4}/;
const URL_CSV_PHONE_SHAPE_RE =
  /^(?:\([ \t]*)?(?:\+|00)?\d[\d.\-\u2013·•()]{6,24}$/;
const URL_COMMA_FILE_EXT_RE =
  /\.(?:html?|php|aspx?|jsp|xml|json|pdf|jpe?g|png|webp|gif|svg)$/i;
const URL_SCHEME_PREFIX_RE = /^(?:tel|mailto|whatsapp):/i;

function isUrlHardStopCode(code: number): boolean {
  if (code <= 0x20) return true;
  if (code <= 0x7f) {
    return (
      code === 0x22 || // "
      code === 0x27 || // '
      code === 0x29 || // )
      code === 0x3b || // ;
      code === 0x3c || // <
      code === 0x3e || // >
      code === 0x5d || // ]
      code === 0x7c || // |
      code === 0x7d // }
    );
  }
  return (
    code === 0x00a0 ||
    code === 0x061b || // Arabic semicolon
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000 ||
    code === 0xfeff
  );
}

function isUrlCommaCode(code: number): boolean {
  return code === 0x2c || code === 0x060c; // , or Arabic comma
}

function isUrlLetterCode(code: number): boolean {
  return (
    (code >= 0x41 && code <= 0x5a) ||
    (code >= 0x61 && code <= 0x7a) ||
    (code >= 0xc0 && code <= 0x024f && code !== 0xd7 && code !== 0xf7) ||
    (code >= 0x0621 && code <= 0x064a) ||
    (code >= 0x0671 && code <= 0x06d3)
  );
}

function isUrlPhoneToken(token: string): boolean {
  if (!URL_CSV_PHONE_SHAPE_RE.test(token)) return false;
  let digits = 0;
  for (let i = 0; i < token.length; i++) {
    const c = token.charCodeAt(i);
    if (c >= 0x30 && c <= 0x39) digits += 1;
  }
  if (
    token.startsWith("+") ||
    token.startsWith("00") ||
    token.startsWith("(+") ||
    token.startsWith("(00")
  ) {
    return digits >= 7 && digits <= 15;
  }
  return normalizeTunisianPhone(token) !== null;
}

function isCsvPhoneOrLabelSegment(seg: string): boolean {
  if (URL_SCHEME_PREFIX_RE.test(seg)) return true;
  if (isUrlPhoneToken(seg)) return true;
  const sepIdx = Math.max(seg.lastIndexOf(":"), seg.lastIndexOf("="));
  if (sepIdx !== -1 && isUrlPhoneToken(seg.slice(sepIdx + 1))) {
    return true;
  }
  return false;
}

function scanBalancedUrlParen(text: string, openIdx: number): number {
  const len = text.length;
  let j = openIdx + 1;
  let hasLetter = false;
  let hasColonOrEq = false;
  let digitCount = 0;
  while (j < len) {
    const code = text.charCodeAt(j);
    if (code === 0x29) {
      if (j === openIdx + 1 || !hasLetter) return -1;
      if (hasColonOrEq || digitCount >= 7) {
        if (isCsvPhoneOrLabelSegment(text.slice(openIdx + 1, j))) return -1;
      }
      return j + 1;
    }
    if (isUrlHardStopCode(code) || code === 0x28 || isUrlCommaCode(code)) {
      return -1;
    }
    if (code === 0x3a) {
      if (
        j + 2 < len &&
        text.charCodeAt(j + 1) === 0x2f &&
        text.charCodeAt(j + 2) === 0x2f
      ) {
        return -1;
      }
      hasColonOrEq = true;
    } else if (code === 0x3d) {
      hasColonOrEq = true;
    } else if (code >= 0x30 && code <= 0x39) {
      digitCount += 1;
    } else if (!hasLetter && isUrlLetterCode(code)) {
      hasLetter = true;
    }
    j += 1;
  }
  return -1;
}

function scanCommaContinuation(
  text: string,
  commaIdx: number,
  phase: number,
): number {
  const len = text.length;
  let j = commaIdx;
  while (j < len && isUrlCommaCode(text.charCodeAt(j))) {
    const segStart = j + 1;
    let k = segStart;
    let term = 0; // 0=STOP, 1=COMMA, 2=SLASH, 3=QMARK, 4=AMP, 5=HASH
    let hasColonOrEq = false;
    let hasDot = false;
    let digitCount = 0;
    while (k < len) {
      const code = text.charCodeAt(k);
      if (isUrlHardStopCode(code)) {
        term = 0;
        break;
      }
      if (isUrlCommaCode(code)) {
        term = 1;
        break;
      }
      if (code === 0x28) {
        const afterParen = scanBalancedUrlParen(text, k);
        if (afterParen === -1) {
          term = 0;
          break;
        }
        k = afterParen;
        continue;
      }
      if (code === 0x3a) {
        if (
          k + 2 < len &&
          text.charCodeAt(k + 1) === 0x2f &&
          text.charCodeAt(k + 2) === 0x2f
        ) {
          return -1;
        }
        hasColonOrEq = true;
        k += 1;
        continue;
      }
      if (code === 0x2f) {
        term = 2;
        break;
      }
      if (code === 0x3f) {
        term = 3;
        break;
      }
      if (code === 0x26) {
        term = 4;
        break;
      }
      if (code === 0x23) {
        term = 5;
        break;
      }
      if (code === 0x3d) {
        hasColonOrEq = true;
      } else if (code === 0x2e) {
        hasDot = true;
      } else if (code >= 0x30 && code <= 0x39) {
        digitCount += 1;
      }
      k += 1;
    }
    if (k === segStart) return -1;
    let seg: string | null = null;
    if (hasColonOrEq || digitCount >= 7) {
      seg = text.slice(segStart, k);
      if (isCsvPhoneOrLabelSegment(seg)) return -1;
    }

    if (term === 2 || term === 3) {
      if (phase === URL_PHASE_PATH || phase === URL_PHASE_FRAGMENT) return k;
      return -1;
    }
    if (term === 4) {
      if (phase === URL_PHASE_QUERY || phase === URL_PHASE_FRAGMENT) return k;
      return -1;
    }
    if (term === 5) {
      return k;
    }
    if (term === 1) {
      if (
        phase === URL_PHASE_PATH &&
        hasDot &&
        URL_COMMA_FILE_EXT_RE.test(seg ?? text.slice(segStart, k))
      ) {
        return k;
      }
      j = k;
      continue;
    }
    if (
      phase === URL_PHASE_PATH &&
      hasDot &&
      URL_COMMA_FILE_EXT_RE.test(seg ?? text.slice(segStart, k))
    ) {
      return k;
    }
    return -1;
  }
  return -1;
}

/**
 * Single-pass O(N) URL masker that preserves 1:1 character indices with `text`.
 * Keeps commas inside URL paths/queries (Google Maps `/maps/place/Name,+City/`,
 * `@lat,lng,17z`, Cloudinary `/f_auto,q_auto,w_800/`, `?fields=a,b&id=...`,
 * comma-extension filenames) while stopping cleanly at CSV delimiters, phones,
 * phone labels, and subsequent URLs.
 */
function maskUrlsInText(text: string): string {
  const urlStartRe = /https?:\/\//gi;
  const ranges: Array<[number, number]> = [];
  const len = text.length;
  let m: RegExpExecArray | null;
  while ((m = urlStartRe.exec(text)) !== null) {
    const start = m.index;
    let pos = start + m[0].length;
    let phase = URL_PHASE_HOST;
    let prevCode = 0x2f;
    while (pos < len) {
      const code = text.charCodeAt(pos);
      if (isUrlHardStopCode(code)) break;

      if (
        phase !== URL_PHASE_HOST &&
        (prevCode === 0x40 ||
          prevCode === 0x3d ||
          prevCode === 0x3a ||
          prevCode === 0x2f ||
          prevCode === 0x3f ||
          prevCode === 0x26 ||
          prevCode === 0x23) &&
        (code === 0x2b || code === 0x2d || (code >= 0x30 && code <= 0x39))
      ) {
        const coordMatch = URL_COORD_TUPLE_RE.exec(text.slice(pos, pos + 96));
        if (coordMatch) {
          pos += coordMatch[0].length;
          prevCode = text.charCodeAt(pos - 1);
          continue;
        }
      }

      if (code === 0x28) {
        if (phase === URL_PHASE_HOST) break;
        const afterParen = scanBalancedUrlParen(text, pos);
        if (afterParen === -1) break;
        pos = afterParen;
        prevCode = 0x29;
        continue;
      }

      if (isUrlCommaCode(code)) {
        if (
          phase === URL_PHASE_HOST ||
          prevCode === 0x2f ||
          prevCode === 0x3f ||
          prevCode === 0x26 ||
          prevCode === 0x3d ||
          prevCode === 0x23 ||
          isUrlCommaCode(prevCode)
        ) {
          break;
        }
        const nextPos = scanCommaContinuation(text, pos, phase);
        if (nextPos === -1) break;
        pos = nextPos;
        prevCode = text.charCodeAt(pos - 1);
        continue;
      }

      if (code === 0x2f && phase === URL_PHASE_HOST) {
        phase = URL_PHASE_PATH;
      } else if (code === 0x3f && phase < URL_PHASE_QUERY) {
        phase = URL_PHASE_QUERY;
      } else if (code === 0x23 && phase < URL_PHASE_FRAGMENT) {
        phase = URL_PHASE_FRAGMENT;
      }

      prevCode = code;
      pos += 1;
    }
    ranges.push([start, pos]);
    urlStartRe.lastIndex = pos;
  }
  return applyMaskRanges(text, ranges);
}

const TN_SEP = "(?:[ \\t]{1,2}|[.·•\\-\\u2013])";
const TN_NON_PAIR_BODY =
  "(?:(?:\\([234579]\\d\\)|[234579]\\d)[ \\t]{1,2}\\d{3}[ \\t]{1,2}\\d{3}|(?:\\([234579]\\d\\)(?:[ \\t]{1,2}|[.·•\\-\\u2013])|[234579]\\d[.·•\\-\\u2013])\\d{3}[.·•\\-\\u2013]\\d{3}|[234579]\\d{2}[ \\t]{1,2}\\d{3}[ \\t]{1,2}\\d{2}|[234579]\\d{2}[.·•\\-\\u2013]\\d{3}[.·•\\-\\u2013]\\d{2}|(?:\\([234579]\\d\\)(?:[ \\t]{1,2}|[.·•\\-\\u2013])?|[234579]\\d(?:[ \\t]{1,2}|[.·•\\-\\u2013]))\\d{6}|[234579]\\d{7})";
const TN_FOUR_PAIR_BODY =
  "(?:(?:\\([234579]\\d\\)|[234579]\\d)(?:[ \\t]{1,2}\\d{2}){3}|(?:\\([234579]\\d\\)(?:[ \\t]{1,2}|[.·•\\-\\u2013])|[234579]\\d[.·•\\-\\u2013])\\d{2}(?:[.·•\\-\\u2013]\\d{2}){2})";
const TN_PHONE_LOOKAHEAD_BODY = `(?:${TN_NON_PAIR_BODY}|${TN_FOUR_PAIR_BODY})(?!\\d)`;

const COMPLETED_NON_PAIR_PHONE_SUFFIX_RE = new RegExp(
  `(?:^|[^\\d])(${TN_NON_PAIR_BODY})$`,
);

const TIGHT_CHAIN_COUNTRY_PREFIX =
  "(?:(?:\\([ \\t]*)?(?:\\+|00)[ \\t]*216(?:[ \\t]*\\))?(?:[ \\t]{1,2}|[.·•\\-\\u2013])?|216(?:[ \\t]{1,2}|[.·•\\-\\u2013])?)";

const TIGHT_CHAIN_PHONE_SUFFIX_RE = new RegExp(
  `(?:^|[^\\d])((${TIGHT_CHAIN_COUNTRY_PREFIX})?(?:${TN_NON_PAIR_BODY}|${TN_FOUR_PAIR_BODY}))$`,
);

const TIGHT_CHAIN_FORWARD_SEGMENT_RE = new RegExp(
  `^[·•\\-\\u2013](?:${TIGHT_CHAIN_COUNTRY_PREFIX})?${TN_PHONE_LOOKAHEAD_BODY}`,
);

const PHONE_PARTITION_TN_RE = new RegExp(
  `^(?:${TIGHT_CHAIN_COUNTRY_PREFIX})?(?:${TN_NON_PAIR_BODY}|${TN_FOUR_PAIR_BODY})(?!\\d)`,
);
const PHONE_PARTITION_FR_RE =
  /^0[1-9](?:(?:[ \t]{1,2}|[.·•\-\u2013])\d{2}){4}(?!\d)/;
const PHONE_PARTITION_INTL_RE = new RegExp(
  `^(?:\\([ \\t]*)?(?:\\+|00)[ \\t]*(?!216)[1-9]\\d{0,2}(?:[ \\t]*\\))?(?:[ \\t]*\\(\\d{1,4}\\))?(?:(?:(?:[ \\t]{1,2}|[.·•\\-\\u2013])?\\d){7}(?:(?:(?:[ \\t]{1,2}|[.·•\\-\\u2013])(?!${TN_PHONE_LOOKAHEAD_BODY}))?\\d){0,7}|(?:(?:[ \\t]{1,2}|[.·•\\-\\u2013])?\\d){5,6})(?!\\d)`,
);
const PHONE_PARTITION_SEP_RE = /^(?:[ \t]{1,2}|[.·•\-\u2013])/;
const PHONE_PARTITION_CONTINUATION_RE =
  /^(?:[ \t]{1,2}|[.·•\-\u2013])(?:(?:\([ \t]*)?(?:\+|00)[ \t]*\d|\([234579]\d\)|\d{6,8}(?!\d)|\d{2,3}(?!\d)(?=(?:[ \t]{1,2}|[.·•\-\u2013])\d|$|[\r\n]|,(?!\d)|[^\w\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u017F\u0600-\u06FF \t,]))/;

const MAX_TIGHT_CHAIN_HOPS = 8;

/**
 * Deterministically check whether `slice` (starting with a Tunisian phone)
 * cleanly partitions a contiguous sequence of up to `maxHops` phones without
 * leaving dangling digit fragments. Strictly bounded O(1).
 */
function canPartitionAsPhones(slice: string, maxHops = 8): boolean {
  let pos = 0;
  let count = 0;
  while (count < maxHops && pos < slice.length) {
    const rest = slice.slice(pos);
    const m =
      PHONE_PARTITION_TN_RE.exec(rest) ??
      (count > 0 ? PHONE_PARTITION_FR_RE.exec(rest) : null) ??
      (count > 0 ? PHONE_PARTITION_INTL_RE.exec(rest) : null);
    if (!m) break;
    pos += m[0].length;
    count += 1;
    const after = slice.slice(pos);
    if (!PHONE_PARTITION_CONTINUATION_RE.test(after)) {
      return true;
    }
    const sepMatch = PHONE_PARTITION_SEP_RE.exec(after);
    if (!sepMatch) break;
    pos += sepMatch[0].length;
  }
  return false;
}

/**
 * Deterministically check whether the entirety of `slice` partitions cleanly
 * into up to `maxHops` complete phone numbers ending with a Tunisian phone,
 * leaving zero dangling trailing digit groups. Strictly bounded O(1).
 */
function canPartitionExactPhoneRun(slice: string, maxHops = 8): boolean {
  let pos = 0;
  let count = 0;
  let lastWasTn = false;
  while (count < maxHops && pos < slice.length) {
    const rest = slice.slice(pos);
    const tnMatch = PHONE_PARTITION_TN_RE.exec(rest);
    const m =
      tnMatch ??
      PHONE_PARTITION_FR_RE.exec(rest) ??
      PHONE_PARTITION_INTL_RE.exec(rest);
    if (!m) return false;
    lastWasTn = Boolean(tnMatch);
    pos += m[0].length;
    count += 1;
    if (pos === slice.length) {
      return lastWasTn;
    }
    const sepMatch = PHONE_PARTITION_SEP_RE.exec(slice.slice(pos));
    if (!sepMatch) return false;
    pos += sepMatch[0].length;
  }
  return false;
}

/**
 * Count how many 2-digit pairs of an incomplete Tunisian 4-pair phone precede
 * the separator at `sepIndex` (returns 0 if none or if the preceding phone is
 * already complete).
 */
function countIncompleteTnPairsBefore(
  str: string,
  sepIndex: number,
  minStart: number,
): number {
  if (sepIndex < minStart || sepIndex >= str.length) return 0;
  if (!/^[ \t.·•\-\u2013]$/.test(str[sepIndex])) return 0;
  let endIndex = sepIndex;
  if (
    (str[sepIndex] === " " || str[sepIndex] === "\t") &&
    endIndex > minStart &&
    (str[endIndex - 1] === " " || str[endIndex - 1] === "\t")
  ) {
    endIndex -= 1;
  }
  const slice = str.slice(Math.max(minStart, endIndex - 40), endIndex);
  if (COMPLETED_NON_PAIR_PHONE_SUFFIX_RE.test(slice)) return 0;
  if (
    /(?:^|[^\d])[234579]\d{2}(?:[ \t]{1,2}|[.·•\-\u2013])\d{3}$/.test(slice) &&
    !/(?:\+|00)[ \t]*216(?:[ \t]{1,2}|[.·•\-\u2013])\d{3}$/.test(slice)
  ) {
    return 3;
  }
  const m =
    /(?:^|[^\d])((?:\(\d{2}\)|\d{2})(?:(?:[ \t]{1,2}|[.·•\-\u2013])(?:\(\d{2}\)|\d{2}))*)$/.exec(
      slice,
    );
  if (!m) return 0;
  const pairs = m[1]
    .split(/[ \t]{1,2}|[.·•\-\u2013]/)
    .map((p) => p.replace(/[()]/g, ""));
  let idx = 0;
  while (idx + 4 <= pairs.length) {
    if (/^[234579]/.test(pairs[idx])) {
      idx += 4;
    } else {
      idx += 1;
    }
  }
  while (idx < pairs.length && !/^[234579]/.test(pairs[idx])) {
    idx += 1;
  }
  return pairs.length - idx;
}

/**
 * Extract deduplicated canonical `"+216XXXXXXXX"` Tunisian phone numbers
 * from free text, social bios, and WhatsApp links.
 */
export function extractTunisianPhones(text: string): string[] {
  if (!text) return [];

  const normalized = normalizeDigits(text)
    .replace(BIDI_AND_ZERO_WIDTH_RE, "")
    .normalize("NFC")
    .replace(/[\u00A0\u202F\u2009\u2007]/g, " ");
  const results: string[] = [];
  const seen = new Set<string>();

  const addPhone = (candidate: string) => {
    const phone = normalizeTunisianPhone(candidate);
    if (phone && !seen.has(phone)) {
      seen.add(phone);
      results.push(phone);
    }
  };

  // 1. Extract WhatsApp URLs first before masking generic URLs
  const waRe =
    /(?:wa\.me\/|whatsapp\.com\/send\/?\?[^#\s]{0,256}?phone=)(?:%2B|\+|00)?(216[234579]\d{7})(?!\d)/gi;
  let waMatch: RegExpExecArray | null;
  while ((waMatch = waRe.exec(normalized)) !== null) {
    addPhone(`+${waMatch[1]}`);
  }

  // 2. Mask non-phone structured tokens with equal-length spaces (preserving 1:1 indices with `normalized`)
  let masked = normalized;
  masked = maskUrlsInText(masked);
  masked = maskSpan(masked, /\b\d{1,2}:\d{2}(?::\d{2})?\b/g);
  masked = maskSpan(
    masked,
    /\b(?:0?\d|1\d|2[0-4])(?:h[0-5]\d(?:[-\u2013](?:0?\d|1\d|2[0-4])(?:h(?:[0-5]\d)?)?)?|h[-\u2013](?:0?\d|1\d|2[0-4])(?:h(?:[0-5]\d)?)?)\b/gi,
  );
  masked = maskSpan(
    masked,
    /\b(?:7j?\/7j?|24h?\/(?:24h?|7j?)|\d{1,2}[ \t]*jours?\/7)\b/gi,
  );
  masked = maskSpan(masked, ISO_DATE_EMBEDDED_RE);
  masked = maskSpan(masked, DMY_DATE_EMBEDDED_RE);
  const CURRENCY_NUM =
    "(?:\\d{1,3}(?:,\\d{3}){1,3}(?:\\.\\d{1,3})?|\\d{1,3}(?:\\.\\d{3}){1,3}(?:,\\d{1,3})?|\\d{1,4}(?:[.,]\\d{1,3})?)";

  // Mask review rating fractions (e.g. 4.8/5, 4.8 / 5, 4,8/5, 9.5/10) BEFORE decimal masking
  masked = masked.replace(
    /(^|[^\d/])((\d{1,2}(?:[.,]\d{1,2})?)[ \t]?\/[ \t]?(5|10|20|100))(?![\d/])/g,
    (
      full: string,
      prefix: string,
      rating: string,
      numStr: string,
      denStr: string,
      offset: number,
      str: string,
    ) => {
      const numVal = Number(numStr.replace(",", "."));
      const denVal = Number(denStr);
      if (numVal > denVal) return full;
      if (denStr === "20") {
        const afterDen = str.slice(
          offset + full.length,
          offset + full.length + 128,
        );
        const leadingSep = PHONE_PARTITION_SEP_RE.exec(afterDen);
        if (leadingSep) {
          const startsWith20 = canPartitionAsPhones(`20${afterDen}`);
          const startsAfter20 = canPartitionAsPhones(
            afterDen.slice(leadingSep[0].length),
          );
          if (startsWith20 && !startsAfter20) {
            return full;
          }
        }
      }
      return prefix + " ".repeat(rating.length);
    },
  );
  // Mask standalone opening-hour ranges (e.g. 08-22, 7-23, 08-00, 08h30-22) and year-season ranges (e.g. 2024-25)
  // when immediately followed by horizontal space and a valid Tunisian phone
  const benignLeadingRangeRe =
    /(?:^|[^\w\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u017F\u0600-\u06FF.·•\-\u2013])((?:(?:0?\d|1\d|2[0-4])(?:h[0-5]\d)?[-\u2013](?:0?\d|1\d|2[0-4])|(?:19\d{2}|20[0-3]\d)[-\u2013]\d{2})[ \t]{1,2})$/i;
  const isPrecededByIncompletePhone = (
    str: string,
    rangeStart: number,
  ): boolean => {
    if (rangeStart <= 0) return false;
    if (countIncompleteTnPairsBefore(str, rangeStart - 1, 0) === 0) {
      return false;
    }
    const prevStart = Math.max(0, rangeStart - 16);
    const prevSlice =
      (prevStart > 0 ? "a" : "") + str.slice(prevStart, rangeStart);
    return !benignLeadingRangeRe.test(prevSlice);
  };
  masked = masked.replace(
    /(^|[^\w\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u017F\u0600-\u06FF.·•\-\u2013])((?:(?:0?\d|1\d|2[0-4])(?:h[0-5]\d)?[-\u2013](?:0?\d|1\d|2[0-4])|(?:19\d{2}|20[0-3]\d)[-\u2013]\d{2}))(?=(?:[ \t]{1,2}|,)(?:\(|\+|\d))/gi,
    (
      full: string,
      prefix: string,
      range: string,
      offset: number,
      str: string,
    ) => {
      const rangeStart = offset + prefix.length;
      if (isPrecededByIncompletePhone(str, rangeStart)) {
        return full;
      }
      const afterRange = str.slice(
        rangeStart + range.length,
        rangeStart + range.length + 36,
      );
      const sep = /^(?:[ \t]{1,2}|,)/.exec(afterRange);
      if (sep && PHONE_PARTITION_TN_RE.test(afterRange.slice(sep[0].length))) {
        return prefix + " ".repeat(range.length);
      }
      return full;
    },
  );
  // Mask prefix currency amounts BEFORE suffix currency/percent amounts,
  // skipping spaced prefix symbols immediately followed by a valid Tunisian 8-digit phone
  masked = maskSpan(
    masked,
    new RegExp(
      `[€$£](?:${CURRENCY_NUM}|[ \\t]{1,2}(?!(?:216${TN_SEP}?)?${TN_PHONE_LOOKAHEAD_BODY})${CURRENCY_NUM})(?!\\d)`,
      "g",
    ),
  );
  masked = masked.replace(
    new RegExp(`(^|[^\\d])(${CURRENCY_NUM}[ \\t]{0,2}[€$£%])(?!\\d)`, "g"),
    (_full, prefix: string, num: string) => prefix + " ".repeat(num.length),
  );
  masked = masked.replace(
    /(^|[^\d.])(\d+\.\d+)(?![\d.])/g,
    (_full, prefix: string, num: string) => prefix + " ".repeat(num.length),
  );
  const isCompletedTunisianPhoneBeforeComma = (
    str: string,
    commaIdx: number,
    minStart = 0,
  ): boolean => {
    const leftWinStart = Math.max(minStart, commaIdx - 32);
    const beforeComma = str.slice(leftWinStart, commaIdx);
    const leftPhoneMatch = TIGHT_CHAIN_PHONE_SUFFIX_RE.exec(beforeComma);
    if (!leftPhoneMatch) return false;
    if (
      leftPhoneMatch[2] &&
      /^(?:\([ \t]*)?(?:\+|00)/.test(leftPhoneMatch[2])
    ) {
      return true;
    }

    const scanFloor = Math.max(minStart, commaIdx - 96);
    let idx = commaIdx - 1;
    let consecutiveSpaces = 0;
    while (idx >= scanFloor) {
      const ch = str[idx];
      if (ch === " " || ch === "\t") {
        consecutiveSpaces += 1;
        if (consecutiveSpaces > 2) {
          idx += consecutiveSpaces;
          break;
        }
        idx -= 1;
        continue;
      }
      if (
        /[.·•\-\u2013]/.test(ch) &&
        (consecutiveSpaces > 0 ||
          (idx > scanFloor && (str[idx - 1] === " " || str[idx - 1] === "\t")))
      ) {
        idx += 1;
        break;
      }
      consecutiveSpaces = 0;
      if (ch === "(") {
        const ahead = str.slice(idx, Math.min(commaIdx, idx + 12));
        if (!/^\((?:\d{1,4}\)|[ \t]*(?:\+|00)[ \t]*\d)/.test(ahead)) {
          idx += 1;
          break;
        }
        idx -= 1;
        continue;
      }
      if (ch === ")") {
        const behind = str.slice(Math.max(scanFloor, idx - 10), idx + 1);
        if (!/\((?:[ \t]*(?:\+|00)[ \t]*\d{1,3}[ \t]*|\d{1,4})\)$/.test(behind)) {
          idx += 1;
          break;
        }
        idx -= 1;
        continue;
      }
      if (/[\d+.·•\-\u2013]/.test(ch)) {
        idx -= 1;
        continue;
      }
      idx += 1;
      break;
    }
    if (idx < scanFloor) {
      idx = scanFloor;
    }
    const stopIdx = idx - 1;
    let runStart = idx;
    while (runStart < commaIdx && /[ \t.·•\-\u2013]/.test(str[runStart])) {
      runStart += 1;
    }
    const run = str.slice(runStart, commaIdx);
    if (canPartitionExactPhoneRun(run)) {
      return true;
    }
    if (/^\d{4}(?:[ \t]{1,2}|[-\u2013])/.test(run)) {
      if (
        canPartitionExactPhoneRun(
          run.replace(/^\d{4}(?:[ \t]{1,2}|[-\u2013])/, ""),
        )
      ) {
        return true;
      }
    }
    if (
      runStart > minStart &&
      /[A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u017F\u0600-\u06FF][ \t]+$/.test(
        str.slice(Math.max(minStart, runStart - 8), runStart),
      ) &&
      /^\d[ \t]{1,2}/.test(run)
    ) {
      if (canPartitionExactPhoneRun(run.replace(/^\d[ \t]{1,2}/, ""))) {
        return true;
      }
    }
    if (
      stopIdx >= minStart &&
      str[stopIdx] === "," &&
      stopIdx > 0 &&
      /(?:^|[^\d,])\d{1,4}$/.test(str.slice(Math.max(0, stopIdx - 5), stopIdx)) &&
      /^\d{1,3}[ \t]{1,2}/.test(run) &&
      !PHONE_PARTITION_TN_RE.test(run)
    ) {
      if (canPartitionExactPhoneRun(run.replace(/^\d{1,3}[ \t]{1,2}/, ""))) {
        return true;
      }
    }
    return false;
  };

  const isTunisianPhoneAfterComma = (
    str: string,
    commaIdx: number,
    leftPart: string,
    rightPart: string,
    hasCsvCommaBefore: boolean,
  ): boolean => {
    const afterComma = str.slice(commaIdx + 1, commaIdx + 64);
    const tnMatch = PHONE_PARTITION_TN_RE.exec(afterComma);
    if (!tnMatch) return false;

    const matchedPhone = tnMatch[0];
    const afterTail = afterComma.slice(matchedPhone.length);
    const isPostalCodeLeft = /^[1-9]\d{3}$/.test(leftPart);
    const hasCsvCommaAfter = /^,[^\s]/.test(afterTail);
    const hasCountryPrefix = /^(?:00[ \t]*216|216)/.test(matchedPhone);
    const hasNonSpaceSep = /[.·•\-\u2013]/.test(matchedPhone);

    if (
      !hasCountryPrefix &&
      !hasNonSpaceSep &&
      !isPostalCodeLeft &&
      !hasCsvCommaAfter &&
      !(hasCsvCommaBefore && !/^,\s/.test(afterTail))
    ) {
      return false;
    }
    if (
      leftPart.length <= 3 &&
      Number(leftPart) <= 180 &&
      /^[234579]\d{7}$/.test(matchedPhone) &&
      /^,-?\d{1,3},\d+/.test(afterTail)
    ) {
      return false;
    }
    if (!canPartitionAsPhones(afterComma)) {
      return false;
    }
    if (/^[234579]\d(?:[ \t]{1,2}\d{2}){3}$/.test(matchedPhone)) {
      const restAfterFirstGroup = afterComma.slice(rightPart.length);
      const sepMatch = PHONE_PARTITION_SEP_RE.exec(restAfterFirstGroup);
      if (sepMatch) {
        const afterFirstGroup = restAfterFirstGroup.slice(sepMatch[0].length);
        if (canPartitionAsPhones(afterFirstGroup)) {
          return false;
        }
      }
    }
    return true;
  };

  masked = masked.replace(
    /(^|[^\d,])(\d{1,3}(?:,\d{3}){2,})(?![\d,])/g,
    (full: string, prefix: string, num: string, offset: number, str: string) => {
      const firstCommaIdx = offset + prefix.length + num.indexOf(",");
      if (isCompletedTunisianPhoneBeforeComma(str, firstCommaIdx, 0)) {
        return full;
      }
      return prefix + " ".repeat(num.length);
    },
  );
  const decimalCommaRe = /(^|[^\d])(\d{1,4},\d+)(?!\d)/g;
  const decimalCommaMaskRanges: Array<[number, number]> = [];
  let lastMaskedWasCoordPairStart: boolean = false;
  let prevSkippedPhoneCommaIdx: number = -1;
  let dcm: RegExpExecArray | null;
  while ((dcm = decimalCommaRe.exec(masked)) !== null) {
    const prefix = dcm[1];
    const num = dcm[2];
    const commaPos = num.indexOf(",");
    const leftPart = num.slice(0, commaPos);
    const rightPart = num.slice(commaPos + 1);
    const commaIdx = dcm.index + prefix.length + commaPos;
    const lastMaskedEnd =
      decimalCommaMaskRanges.length > 0
        ? decimalCommaMaskRanges[decimalCommaMaskRanges.length - 1][1]
        : 0;
    const isCoordPairSecondHalf: boolean =
      lastMaskedWasCoordPairStart &&
      leftPart.length <= 3 &&
      Number(leftPart) <= 180 &&
      rightPart.length >= 4 &&
      ((dcm.index === lastMaskedEnd && prefix === ",") ||
        (dcm.index === lastMaskedEnd + 1 &&
          masked[lastMaskedEnd] === "," &&
          (prefix === "-" || prefix === " " || prefix === "\t")) ||
        (dcm.index === lastMaskedEnd + 2 &&
          masked[lastMaskedEnd] === "," &&
          (masked[lastMaskedEnd + 1] === " " ||
            masked[lastMaskedEnd + 1] === "\t") &&
          prefix === "-"));
    const hasCsvCommaBefore: boolean =
      prefix === "," &&
      dcm.index > 0 &&
      !/\s/.test(normalized[dcm.index - 1]) &&
      (!/\d/.test(masked[dcm.index - 1]) ||
        dcm.index === prevSkippedPhoneCommaIdx ||
        (lastMaskedEnd > 0 &&
          dcm.index === lastMaskedEnd &&
          !lastMaskedWasCoordPairStart) ||
        /\d{5}$/.test(
          masked.slice(Math.max(lastMaskedEnd, dcm.index - 5), dcm.index),
        ));
    const completedPhoneBefore: boolean =
      !isCoordPairSecondHalf &&
      isCompletedTunisianPhoneBeforeComma(masked, commaIdx, lastMaskedEnd);
    const maskStart = dcm.index + prefix.length;
    const maskEnd = maskStart + num.length;
    const isRightPartCoordPairStart: boolean =
      !isCoordPairSecondHalf &&
      !completedPhoneBefore &&
      rightPart.length <= 3 &&
      Number(rightPart) <= 180 &&
      /^,\d{4,},[ \t]?-?\d{1,3},\d{4,}/.test(
        masked.slice(maskEnd, maskEnd + 36),
      );
    if (
      isCoordPairSecondHalf ||
      (!completedPhoneBefore &&
        !isRightPartCoordPairStart &&
        !isTunisianPhoneAfterComma(
          masked,
          commaIdx,
          leftPart,
          rightPart,
          hasCsvCommaBefore,
        ))
    ) {
      decimalCommaMaskRanges.push([maskStart, maskEnd]);
      lastMaskedWasCoordPairStart =
        !isCoordPairSecondHalf &&
        leftPart.length <= 3 &&
        Number(leftPart) <= 180 &&
        rightPart.length >= 4 &&
        /^,[ \t]?-?\d{1,3},\d{4,}/.test(
          masked.slice(maskEnd, maskEnd + 22),
        );
      prevSkippedPhoneCommaIdx = -1;
    } else {
      lastMaskedWasCoordPairStart = false;
      prevSkippedPhoneCommaIdx = completedPhoneBefore ? commaIdx : -1;
      decimalCommaRe.lastIndex = commaIdx;
    }
  }
  masked = applyMaskRanges(masked, decimalCommaMaskRanges);
  // Mask foreign international numbers using an explicit loop so bailouts rewind past only 1 char
  const foreignRe = new RegExp(
    `(^|[^\\d])((?:\\(\\s*)?(?:\\+|00)[ \\t]*(?!216)[1-9]\\d{0,2}(?:\\s*\\))?(?:[ \\t]*\\(\\d{1,4}\\))?(?:(?:(?:[ \\t]+|[.·•\\-\\u2013])?\\d){7}(?:(?:(?:[ \\t]+|[-\\u2013])(?!(?:${TIGHT_CHAIN_COUNTRY_PREFIX})?${TN_PHONE_LOOKAHEAD_BODY})|[.·•])?\\d){0,7}|(?:(?:[ \\t]+|[.·•\\-\\u2013])?\\d){5,6}))`,
    "g",
  );
  const foreignMaskRanges: Array<[number, number]> = [];
  let fm: RegExpExecArray | null;
  while ((fm = foreignRe.exec(masked)) !== null) {
    const prefix = fm[1];
    const num = fm[2];
    const offset = fm.index;
    if (/^(?:\(\s*)?00/.test(num)) {
      if (
        /[A-Za-z\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u017F\u0600-\u06FF]/.test(
          prefix,
        )
      ) {
        foreignRe.lastIndex = offset + 1;
        continue;
      }
      const isDotOrCommaAfterDigit =
        (prefix === "." || prefix === ",") &&
        offset > 0 &&
        /\d/.test(masked[offset - 1]);
      let isTunisianZeroZeroBlock = false;
      if (!isDotOrCommaAfterDigit && /^[ \t.·•\-\u2013]$/.test(prefix)) {
        const lastForeignEnd =
          foreignMaskRanges.length > 0
            ? foreignMaskRanges[foreignMaskRanges.length - 1][1]
            : 0;
        let beforeEnd = offset;
        if (
          (prefix === " " || prefix === "\t") &&
          beforeEnd > lastForeignEnd &&
          (masked[beforeEnd - 1] === " " || masked[beforeEnd - 1] === "\t")
        ) {
          beforeEnd -= 1;
        }
        const beforeSlice = masked.slice(
          Math.max(lastForeignEnd, beforeEnd - 28),
          beforeEnd,
        );
        const isCompletedNonPair =
          COMPLETED_NON_PAIR_PHONE_SUFFIX_RE.test(beforeSlice);

        if (!isCompletedNonPair) {
          const incompletePairs = countIncompleteTnPairsBefore(
            masked,
            offset,
            lastForeignEnd,
          );

          if (incompletePairs === 1) {
            isTunisianZeroZeroBlock =
              /^00[1-9](?:[ \t]{1,2}|[.·•\-\u2013])\d{3}(?!\d)/.test(num) ||
              /^00(?:[ \t]{1,2}|[.·•\-\u2013])\d{2}(?:[ \t]{1,2}|[.·•\-\u2013])\d{2}(?!\d)/.test(
                num,
              ) ||
              /^00[1-9]\d{3}(?!\d)/.test(num);
          } else if (incompletePairs === 2) {
            isTunisianZeroZeroBlock =
              /^00(?:[ \t]{1,2}|[.·•\-\u2013])\d{2}(?!\d)/.test(num);
          } else if (incompletePairs === 3) {
            isTunisianZeroZeroBlock = /^00(?!\d)/.test(num);
          }

          if (!isTunisianZeroZeroBlock) {
            if (
              /(?:^|[^\d])(?:\([234579]\d\)|[234579]\d)(?:[ \t]{1,2}|[.·•\-\u2013])\d{3}$/.test(
                beforeSlice,
              ) &&
              /^00[1-9](?!\d)/.test(num)
            ) {
              isTunisianZeroZeroBlock = true;
            } else if (
              /(?:^|[^\d])[234579]\d{2}$/.test(beforeSlice) &&
              !/(?:\+|00)[ \t]*216$/.test(beforeSlice) &&
              /^00[1-9](?:[ \t]{1,2}|[.·•\-\u2013])\d{2}(?!\d)/.test(num)
            ) {
              isTunisianZeroZeroBlock = true;
            } else if (
              /(?:^|[^\d])[234579]\d{2}(?:[ \t]{1,2}|[.·•\-\u2013])\d{3}$/.test(
                beforeSlice,
              ) &&
              /^00(?!\d)/.test(num)
            ) {
              isTunisianZeroZeroBlock = true;
            }
          }
        }
      }
      if (isDotOrCommaAfterDigit || isTunisianZeroZeroBlock) {
        foreignRe.lastIndex = offset + 1;
        continue;
      }
    }
    const maskStart = offset + prefix.length;
    foreignMaskRanges.push([maskStart, maskStart + num.length]);
  }
  masked = applyMaskRanges(masked, foreignMaskRanges);

  // Mask French 10-digit national numbers while skipping 01-09 pairs embedded inside incomplete 4-pair Tunisian phones
  const frRe = /\b0[1-9](?:(?:[ \t]{1,2}\d{2}){4}|(?:[.·•\-\u2013]\d{2}){4})\b/g;
  const frMaskRanges: Array<[number, number]> = [];
  let fr: RegExpExecArray | null;
  while ((fr = frRe.exec(masked)) !== null) {
    const lastFrEnd =
      frMaskRanges.length > 0 ? frMaskRanges[frMaskRanges.length - 1][1] : 0;
    if (
      fr.index > 0 &&
      countIncompleteTnPairsBefore(masked, fr.index - 1, lastFrEnd) > 0
    ) {
      frRe.lastIndex = fr.index + 1;
      continue;
    }
    frMaskRanges.push([fr.index, fr.index + fr[0].length]);
  }
  masked = applyMaskRanges(masked, frMaskRanges);

  masked = masked.replace(
    /(^|[^\d/])((?:0?[1-9]|[12]\d|3[01])\/(?:0?[1-9]|1[0-2])(?:\/\d{2,4})?)(?![\d/])/g,
    (_full, prefix: string, date: string) => prefix + " ".repeat(date.length),
  );
  const bankAccountLabelRe =
    /(?:^|[^\w\u0600-\u06FF])(?:(?:RIB|IBAN|COMPTE(?:[ \t]{1,4}(?:bancaire|postal|courant))?|CARTE|CCP|RIP)(?:[ \t]{1,4}(?:n[°\u00BA.]|no\.?))?|(?:رقم[ \t]{1,4})?(?:ال)?حساب(?:[ \t]{1,4}(?:ال)?(?:بنك[ي\u0649]|بريد[ي\u0649]|جار[ي\u0649]))?)(?:[ \t]{0,4}(?:[:#][ \t]{0,2}[-\u2013\u2014]?|[-\u2013\u2014]))?(?:[ \t]{0,4}\r?\n)?[ \t]{0,4}$/i;
  masked = masked.replace(
    /\b(?:\d{2}[ \t]+){5,}\d{2}\b/g,
    (full: string, offset: number, str: string) => {
      const groups = full.split(/[ \t]+/);
      let startIdx = 0;
      let endIdx = groups.length;
      let labelStart = offset;

      // Check if groups[0] completes a preceding 3-3-2 Tunisian phone
      const before332Slice = str.slice(Math.max(0, offset - 28), offset);
      const match332 =
        /(?:^|[^\d])([234579]\d{2}[ \t]{1,2}\d{3}[ \t]{1,2})$/.exec(
          before332Slice,
        );
      if (
        match332 &&
        !COMPLETED_NON_PAIR_PHONE_SUFFIX_RE.test(
          before332Slice.replace(/[ \t]{1,2}$/, ""),
        ) &&
        !/(?:\+|00)[ \t]*216(?:[ \t]*\))?[ \t]{1,2}\d{3}[ \t]{1,2}$/.test(
          before332Slice,
        )
      ) {
        startIdx = 1;
        labelStart = offset - match332[1].length;
      }

      // Check if groups[groups.length - 1] opens a following 2-3-3 or 2-6 Tunisian phone
      const lastGroup = groups[groups.length - 1];
      if (/^[234579]/.test(lastGroup)) {
        const afterTail = str.slice(
          offset + full.length,
          offset + full.length + 14,
        );
        if (
          /^(?:[ \t]{1,2}\d{3}[ \t]{1,2}\d{3}|[ \t]{1,2}\d{6})(?!\d)/.test(
            afterTail,
          )
        ) {
          endIdx = groups.length - 1;
        }
      }

      const trimmed = groups.slice(startIdx, endIdx);
      if (trimmed.length >= 4 && trimmed.length % 4 === 0) {
        let allValidPrefixes = true;
        for (let i = 0; i < trimmed.length; i += 4) {
          if (!/^[234579]/.test(trimmed[i])) {
            allValidPrefixes = false;
            break;
          }
        }
        if (allValidPrefixes) {
          const labelBefore = str.slice(Math.max(0, labelStart - 40), labelStart);
          if (!bankAccountLabelRe.test(labelBefore)) {
            return full;
          }
        }
      }
      if (
        startIdx === 0 &&
        trimmed.length >= 7 &&
        (trimmed.length + 1) % 4 === 0
      ) {
        let allValidPrefixes = true;
        for (let i = 3; i < trimmed.length; i += 4) {
          if (!/^[234579]/.test(trimmed[i])) {
            allValidPrefixes = false;
            break;
          }
        }
        if (allValidPrefixes) {
          const parenBefore = str.slice(Math.max(0, offset - 10), offset);
          const parenMatch = /\([234579]\d\)[ \t]{1,2}$/.exec(parenBefore);
          if (parenMatch) {
            const parenStart = offset - parenMatch[0].length;
            const labelBefore = str.slice(
              Math.max(0, parenStart - 40),
              parenStart,
            );
            if (!bankAccountLabelRe.test(labelBefore)) {
              return full;
            }
          }
        }
      }
      return " ".repeat(full.length);
    },
  );
  const trailing332PairRe = new RegExp(
    `^[ \\t]+\\d{2}(?!\\d)(?:(?![ \\t]+\\d{2}(?!\\d))|(?=[ \\t]+${TN_PHONE_LOOKAHEAD_BODY}))`,
  );
  masked = masked.replace(
    /\b\d{2,3}(?:[ \t]+\d{3}){4,}\b/g,
    (full: string, offset: number, str: string) => {
      const groups = full.split(/[ \t]+/);
      if (
        groups.length === 5 &&
        groups[0].length === 2 &&
        /^[234579]/.test(groups[0]) &&
        /^[234579]/.test(groups[3])
      ) {
        const after = str.slice(
          offset + full.length,
          offset + full.length + 24,
        );
        const labelBefore = str.slice(Math.max(0, offset - 40), offset);
        if (
          trailing332PairRe.test(after) &&
          !bankAccountLabelRe.test(labelBefore)
        ) {
          return full;
        }
      }
      return " ".repeat(full.length);
    },
  );
  masked = maskSpan(masked, /\bTN\d{2}(?:[ \t.\-\u2013]+\d{2,4}){4,7}\b/gi);
  masked = masked.replace(
    /(^|[^\w\u0600-\u06FF])((?:(?:RIB|IBAN|COMPTE(?:[ \t]{1,4}(?:bancaire|postal|courant))?|CCP|RIP)(?:[ \t]{1,4}(?:n[°\u00BA.]|no\.?))?|(?:رقم[ \t]{1,4})?(?:ال)?حساب(?:[ \t]{1,4}(?:ال)?(?:بنك[ي\u0649]|بريد[ي\u0649]|جار[ي\u0649]))?)(?![A-Za-z\u0600-\u06FF])(?:[ \t]{0,4}(?:[:#][ \t]{0,2}[-\u2013\u2014]?|[-\u2013\u2014]))?(?:[ \t]{0,4}\r?\n)?[ \t]{0,4}(?:[A-Z]{2}\d{2}[ \t.\-\u2013]{0,4})?\d{2,4}(?:[ \t.\-\u2013]+\d{2,4}){4,9})\b/gi,
    (_full, prefix: string, span: string) => prefix + " ".repeat(span.length),
  );
  masked = maskSpan(
    masked,
    /\b\d{2}[ \t.\-\u2013]+\d{3}[ \t.\-\u2013]+\d{3}(?:[ \t.\-\u2013]+\d{4}){3}\b/g,
  );

  // 3. Scan remaining text using realistic Tunisian phone groupings & horizontal-only separators
  const phoneRe = new RegExp(
    `(${TIGHT_CHAIN_COUNTRY_PREFIX})?(?:${TN_NON_PAIR_BODY}|${TN_FOUR_PAIR_BODY})`,
    "g",
  );
  const leadingSpaceStrayRe =
    /(?:^|[\r\n]|[^\w\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u017F\u0600-\u06FF \t.·•\-\u2013][ \t]*)\d{1,3}[ \t]{1,2}$/;
  const leadingTightStrayRe =
    /(?:(?:^|[^\d])(?:\d{1,3}|\d{5,})|\d[.·•\-\u2013]\d{4})[.·•\-\u2013]$/;
  const leadingSepSpaceStrayRe = /\d[.·•\-\u2013]\d{1,3}([ \t]{1,2})$/;
  const isBenignLeadingRangeAt = (
    str: string,
    slice: string,
    endPos: number,
  ): boolean => {
    const m = benignLeadingRangeRe.exec(slice);
    if (!m) return false;
    return !isPrecededByIncompletePhone(str, endPos - m[1].length);
  };
  const trailingStrayGroupRe =
    /^(?:\.\d+|[ \t]+\d{1,3}(?!\d|[.·•\-\u2013]\d)(?=[ \t]*(?:$|[\r\n]|[^\w\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u017F\u0600-\u06FF \t])))/;

  // Walk forward up to MAX_TIGHT_CHAIN_HOPS tight-chained phone segments in O(1)
  const hasTrailingTightChainStray = (str: string, endIdx: number): boolean => {
    const head = str.slice(endIdx, endIdx + 16);
    if (
      !/^[·•\-\u2013](?:\d|(?:\([ \t]*)?(?:\+|00)[ \t]*216|\([234579]\d\))/.test(
        head,
      )
    ) {
      return false;
    }
    let cursor = endIdx;
    let hops = 0;
    while (hops < MAX_TIGHT_CHAIN_HOPS && cursor < str.length) {
      const segSlice = str.slice(cursor, cursor + 36);
      const segMatch = TIGHT_CHAIN_FORWARD_SEGMENT_RE.exec(segSlice);
      if (!segMatch) break;
      cursor += segMatch[0].length;
      hops += 1;
    }
    if (hops === 0) return true;
    const tail = str.slice(cursor, cursor + 4);
    return /^[.·•\-\u2013]\d/.test(tail);
  };

  // Peel up to MAX_TIGHT_CHAIN_HOPS completed phones backward in O(1)
  const isValidCompletedPhoneChainAt = (
    str: string,
    endIdx: number,
  ): boolean => {
    let cursor = endIdx;
    for (let hop = 0; hop < MAX_TIGHT_CHAIN_HOPS; hop++) {
      const winStart = Math.max(0, cursor - 28);
      const slice = (winStart > 0 ? "a" : "") + str.slice(winStart, cursor);
      const completedMatch = TIGHT_CHAIN_PHONE_SUFFIX_RE.exec(slice);
      if (!completedMatch) {
        return false;
      }
      const hasCompletedExplicitPrefix = Boolean(
        completedMatch[2] &&
          /^(?:\([ \t]*)?(?:\+|00)/.test(completedMatch[2]),
      );
      if (hasCompletedExplicitPrefix) {
        return true;
      }
      const completedStart = cursor - completedMatch[1].length;
      const prefixStart = Math.max(0, completedStart - 16);
      const prefixSlice =
        (prefixStart > 0 ? "a" : "") + str.slice(prefixStart, completedStart);
      if (leadingSpaceStrayRe.test(prefixSlice)) {
        return false;
      }
      const sepSpaceMatch = leadingSepSpaceStrayRe.exec(prefixSlice);
      if (sepSpaceMatch) {
        if (isBenignLeadingRangeAt(str, prefixSlice, completedStart)) {
          return true;
        }
        cursor = completedStart - sepSpaceMatch[1].length;
        continue;
      }
      if (!leadingTightStrayRe.test(prefixSlice)) {
        return true;
      }
      if (completedStart <= 0 || !/[·•\-\u2013]/.test(str[completedStart - 1])) {
        return false;
      }
      cursor = completedStart - 1;
    }
    return false;
  };

  let match: RegExpExecArray | null;
  while ((match = phoneRe.exec(masked)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    const prevChar = start > 0 ? masked[start - 1] : "";
    const nextChar = end < masked.length ? masked[end] : "";
    const hasCountryPrefix = Boolean(match[1]);

    // Reject if embedded inside a longer number, prefixed by a letter (e.g. "v22.123.456"), or prefixed by '+'
    if (prevChar && /[A-Za-z\d+]/.test(prevChar)) {
      phoneRe.lastIndex = start + 1;
      continue;
    }
    if (nextChar && /\d/.test(nextChar)) {
      phoneRe.lastIndex = start + 1;
      continue;
    }

    // Reject unary minus / Unicode minus / en-dash before bare numbers (e.g. "-22123456", "−22123456", "–22123456")
    // while preserving separator dashes after digits/letters/masked tokens (e.g. "+33 ... 78-22 123 456", "2070-22 123 456")
    if (
      (prevChar === "-" || prevChar === "\u2212" || prevChar === "\u2013") &&
      !hasCountryPrefix &&
      (start === 1 || /[\s:,([={;"']/.test(normalized[start - 2]))
    ) {
      phoneRe.lastIndex = start + 1;
      continue;
    }

    // Reject decimal-attached numbers like "1.22123456"
    if (
      prevChar === "." &&
      start >= 2 &&
      /\d/.test(masked[start - 2])
    ) {
      phoneRe.lastIndex = start + 1;
      continue;
    }

    // For bare 8-digit or bare 216-prefixed matches (without explicit + or 00),
    // reject stray leading/trailing digit groups using bounded context windows
    const hasExplicitCountryPrefix =
      hasCountryPrefix && /^(?:\(\s*)?(?:\+|00)/.test(match[1]);
    if (!hasExplicitCountryPrefix) {
      const beforeStart = Math.max(0, start - 40);
      const beforeStr =
        (beforeStart > 0 ? "a" : "") + masked.slice(beforeStart, start);
      const afterStr = masked.slice(end, Math.min(masked.length, end + 32));
      let hasLeadingStray = leadingSpaceStrayRe.test(beforeStr);
      if (!hasLeadingStray && leadingTightStrayRe.test(beforeStr)) {
        if (start <= 0 || !/[·•\-\u2013]/.test(masked[start - 1])) {
          hasLeadingStray = true;
        } else if (!isValidCompletedPhoneChainAt(masked, start - 1)) {
          hasLeadingStray = true;
        }
      }
      if (!hasLeadingStray) {
        const sepSpaceMatch = leadingSepSpaceStrayRe.exec(beforeStr);
        if (
          sepSpaceMatch &&
          !isBenignLeadingRangeAt(masked, beforeStr, start) &&
          !isValidCompletedPhoneChainAt(masked, start - sepSpaceMatch[1].length)
        ) {
          hasLeadingStray = true;
        }
      }
      if (
        hasLeadingStray ||
        trailingStrayGroupRe.test(afterStr) ||
        hasTrailingTightChainStray(masked, end)
      ) {
        phoneRe.lastIndex = start + 1;
        continue;
      }
    }

    addPhone(match[0]);
  }

  return results;
}

function resolveCurrencyCode(marker: string): string {
  const clean = marker.replace(/[\s.]+/g, "").toUpperCase();
  if (
    clean === "TND" ||
    clean === "DT" ||
    clean.startsWith("DINAR") ||
    marker.includes("د")
  ) {
    return "TND";
  }
  if (clean === "EUR" || clean === "€") return "EUR";
  if (clean === "GBP" || clean === "£") return "GBP";
  if (clean === "CAD" || clean === "CA$") return "CAD";
  if (clean === "USD" || clean === "US$" || clean === "$") return "USD";
  if (clean === "MAD" || clean === "DH" || clean === "DHS") return "MAD";
  if (clean === "AED") return "AED";
  return clean;
}

function toMillimes(intPart: string, fracPart?: string): number {
  const whole = Number(intPart);
  const fraction = fracPart ? Number(fracPart.padEnd(3, "0")) : 0;
  return whole * 1000 + fraction;
}

/**
 * Parse a Tunisian or international menu price string into integer millimes
 * (`1 TND = 1000` millimes). Rejects years, dates, times, phones, and
 * measurement units.
 */
export function parseTunisianPrice(
  raw: string,
  opts?: ParsePriceOptions,
): ParsedPrice | null {
  if (!raw) return null;

  const defaultCurrency = (opts?.defaultCurrency ?? "TND").toUpperCase();
  const allowBare = opts?.allowBare ?? false;

  let s = normalizeDigits(raw)
    .replace(BIDI_AND_ZERO_WIDTH_RE, "")
    .replace(ARABIC_TATWEEL_RE, "")
    .normalize("NFC")
    .replace(ARABIC_TASHKEEL_RE, "")
    .replace(/\u066B/g, ".")
    .replace(/\u066C/g, ",")
    .replace(/\s+/g, " ")
    .trim();

  if (!s || s.length > 40) return null;

  s = s.replace(PRICE_PREFIX_RE, "").trim();
  if (!s) return null;

  // Reject price ranges, dates, times, phones, negative values, and measurement units
  if (s.startsWith("-") || s.includes("/") || /\s-\s/.test(s)) return null;
  if (ISO_DATE_EXACT_RE.test(s) || DMY_DATE_EXACT_RE.test(s)) return null;
  if (TIME_RE.test(s)) return null;
  if (normalizeTunisianPhone(s) !== null) return null;
  if (MEASUREMENT_UNIT_RE.test(s) || ARABIC_MEASUREMENT_UNIT_RE.test(s)) return null;

  // Pattern 1: Explicit millimes ("6500 مليم", "٦٥٠٠ مليم", "6500 millimes", "500 mil")
  const millimesMatch = EXPLICIT_MILLIMES_RE.exec(s);
  if (millimesMatch) {
    const millimes = Number(millimesMatch[1].replace(/[\s.,]/g, ""));
    if (Number.isInteger(millimes) && millimes > 0 && millimes <= 10_000_000) {
      return { priceMillimes: millimes, currency: "TND", raw };
    }
    return null;
  }

  // Pattern 2: Infix Tunisian shorthand ("12d500", "12dt500", "12D5", "١٢د٥٠٠")
  const infixMatch = INFIX_TUNISIAN_PRICE_RE.exec(s);
  if (infixMatch) {
    const priceMillimes = toMillimes(infixMatch[1], infixMatch[2]);
    if (priceMillimes > 0) {
      return { priceMillimes, currency: "TND", raw };
    }
    return null;
  }

  // Pattern 3: Explicit currency suffix or prefix ("12 DT", "12,500 TND", "١٢٫٥ د.ت", "€12.50")
  const suffixMatch = SUFFIX_CURRENCY_PRICE_RE.exec(s);
  if (suffixMatch) {
    const priceMillimes = toMillimes(suffixMatch[1], suffixMatch[2]);
    if (priceMillimes > 0) {
      return {
        priceMillimes,
        currency: resolveCurrencyCode(suffixMatch[3]),
        raw,
      };
    }
    return null;
  }

  const prefixMatch = PREFIX_CURRENCY_PRICE_RE.exec(s);
  if (prefixMatch) {
    if (prefixMatch[1].endsWith(".") && s[prefixMatch[1].length] !== " ") {
      return null;
    }
    const priceMillimes = toMillimes(prefixMatch[2], prefixMatch[3]);
    if (priceMillimes > 0) {
      return {
        priceMillimes,
        currency: resolveCurrencyCode(prefixMatch[1]),
        raw,
      };
    }
    return null;
  }

  // Pattern 4: Bare millimes (3-6 digit integer multiple of 50, excluding years 1900..2099)
  const bareIntMatch = /^(\d{3,6})$/.exec(s);
  if (bareIntMatch) {
    const n = Number(bareIntMatch[1]);
    if (n >= 1900 && n <= 2099) return null;
    if (n >= 500 && n <= 250_000 && n % 50 === 0) {
      if (n >= 1000 || allowBare) {
        return { priceMillimes: n, currency: defaultCurrency, raw };
      }
    }
    if (!allowBare) return null;
  }

  // Pattern 5a: Bare 3-decimal TND format ("12,500", "4.800")
  const bareThreeDecMatch = /^(\d{1,3})[.,](\d{3})$/.exec(s);
  if (bareThreeDecMatch && (allowBare || defaultCurrency === "TND")) {
    const priceMillimes = toMillimes(bareThreeDecMatch[1], bareThreeDecMatch[2]);
    if (priceMillimes > 0) {
      return { priceMillimes, currency: defaultCurrency, raw };
    }
    return null;
  }

  // Pattern 5b: Bare dinars when allowBare is true ("12" -> 12000, "6.5" -> 6500)
  if (allowBare) {
    const bareDinarMatch = /^(\d{1,3})(?:[.,](\d{1,2}))?$/.exec(s);
    if (bareDinarMatch) {
      const whole = Number(bareDinarMatch[1]);
      if (whole <= 499) {
        const priceMillimes = toMillimes(bareDinarMatch[1], bareDinarMatch[2]);
        if (priceMillimes > 0) {
          return { priceMillimes, currency: defaultCurrency, raw };
        }
      }
    }
  }

  return null;
}

/**
 * Detect primary venue/menu language among `"ar"`, `"fr"`, and `"en"`.
 * Defaults to `"fr"` (Tunisia hospitality default) on ties or empty input.
 */
export function detectLanguage(text: string): "ar" | "fr" | "en" {
  if (!text || !text.trim()) return "fr";

  const nfc = text.normalize("NFC");
  const arabicCount = (nfc.match(ARABIC_LETTER_RE) ?? []).length;
  const latinCount = (nfc.match(LATIN_LETTER_RE) ?? []).length;

  if (arabicCount > 0 && latinCount === 0) return "ar";
  if (
    arabicCount >= 2 &&
    arabicCount / (arabicCount + latinCount) >= 0.35
  ) {
    return "ar";
  }

  let frenchScore = (nfc.match(FRENCH_ACCENTS_RE) ?? []).length * 1.5;
  let englishScore = 0;

  const normalized = normalizeMultilingualText(nfc);
  const words = normalized.split(/[^a-z0-9']+/).filter(Boolean);

  for (const rawWord of words) {
    // Handle French elisions like "l'aouina", "d'orange"
    if (/^[ldcjnmst]'[a-z]+$/.test(rawWord)) {
      frenchScore += 1.5;
    }
    const word = rawWord.replace(/^'+|'+$/g, "");
    if (!word) continue;
    if (FRENCH_WORDS.has(word)) frenchScore += 1;
    if (ENGLISH_WORDS.has(word)) englishScore += 1;
  }

  return englishScore > frenchScore ? "en" : "fr";
}
