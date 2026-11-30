import type {
  ExtractionDiagnostic,
  SourcePlatform as CanonicalSourcePlatform,
} from "./schema/venue-ingestion";
import { normalizeMultilingualText } from "./tunisia/normalize";
import {
  isPrivateOrBlockedHost,
  publicWebsiteUrl,
  stripTrackingParams,
} from "./vitrine-website-url";

export type SourcePlatform =
  | "Google Maps"
  | "Instagram"
  | "TikTok"
  | "Link-in-Bio"
  | "Website";

export type SourceSubKind =
  | "place"
  | "search"
  | "directions"
  | "embed"
  | "coords"
  | "short"
  | "profile"
  | "post"
  | "reel"
  | "share"
  | "video"
  | "photo"
  | "linkinbio"
  | "website";

export type SourcePreview = {
  platform: SourcePlatform;
  url: string;
  name: string;
  address?: string;
  handle?: string;
  short: boolean;
  subKind?: SourceSubKind;
  shortcode?: string;
  videoId?: string;
  placeId?: string;
  cid?: string;
  featureId?: string;
  coordinates?: { latitude: number; longitude: number };
  latitude?: number;
  longitude?: number;
  canonicalPlatform?: CanonicalSourcePlatform;
  redirectChain?: string[];
  diagnostics?: ExtractionDiagnostic[];
};

const unsupported =
  "Paste a business website, Google Maps listing, Instagram profile, TikTok link, or Link-in-Bio URL.";
const mapsListingError =
  "Open the business listing in Google Maps and copy its share link.";

const instagramHosts = new Set([
  "instagram.com",
  "www.instagram.com",
  "m.instagram.com",
  "instagr.am",
  "www.instagr.am",
]);
const tiktokHosts = new Set(["tiktok.com", "www.tiktok.com", "m.tiktok.com"]);
const reservedInstagram = new Set([
  "accounts",
  "about",
  "direct",
  "explore",
  "legal",
  "p",
  "reel",
  "reels",
  "stories",
  "share",
  "tv",
  "web",
  "developer",
  "developers",
  "api",
  "privacy",
  "terms",
  "directory",
]);
const instagramProfileTabs = new Set(["reels", "tagged", "channel", "saved"]);
const validHandle = /^[a-z0-9_][a-z0-9_.]{0,29}$/i;
const shortToken = /^[a-z0-9_-]{3,120}$/i;
const shortcodePattern = /^[a-z0-9_-]{4,64}$/i;
const ftidPattern = /^0x[\da-f]+:0x[\da-f]+$/i;
const placeIdPattern = /^[A-Za-z0-9_-]{10,200}$/;

const LINK_IN_BIO_DOMAINS = [
  "linktr.ee",
  "taplink.ws",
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
];

const HOSPITALITY_STOP_WORDS = new Set([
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
  "patisserie",
  "boulangerie",
  "bistro",
  "brasserie",
  "lounge",
  "snack",
  "creperie",
  "dar",
  "chez",
  "le",
  "la",
  "les",
  "el",
  "al",
  "de",
  "du",
  "des",
  "et",
  "en",
  "au",
  "aux",
  "fast",
  "food",
  "shop",
  "bar",
  "grill",
  "tea",
  "house",
  "مقهي",
  "قهوه",
  "مطعم",
  "بيتزيريا",
  "دار",
  "صالون",
  "شاي",
  "كافيه",
  "كافي",
  "مخبزه",
  "حلويات",
  "قاعه",
  "و",
]);

const GENERIC_SINGLE_WORD_BLOCKLIST = new Set([
  "tunis",
  "tunisie",
  "tunisia",
  "sousse",
  "sfax",
  "marsa",
  "nabeul",
  "hammamet",
  "bizerte",
  "monastir",
  "mahdia",
  "ariana",
  "djerba",
  "gabes",
  "gafsa",
  "kairouan",
  "carthage",
  "gammarth",
  "ennasr",
  "soukra",
  "menu",
  "home",
  "shop",
  "store",
  "official",
  "officiel",
  "page",
  "place",
  "centre",
  "center",
  "ville",
  "nord",
  "sud",
  "pub",
  "ice",
  "new",
  "old",
  "big",
  "top",
  "bio",
  "ben",
  "sidi",
  // Arabic city & generic terms normalized to match stripNameStopWords(tokenizeName(...))
  "تونس",
  "سوسه",
  "صفاقس",
  "مرسي",
  "نابل",
  "حمامات",
  "بنزرت",
  "منستير",
  "جربه",
  "قابس",
  "قفصه",
  "قيروان",
  "اريانه",
  "منوبه",
  "بنعروس",
  "مهديه",
  "قرطاج",
  "قمرت",
  "نصر",
  "سكره",
]);

export function toCanonicalPlatform(
  platform: SourcePlatform,
): CanonicalSourcePlatform {
  switch (platform) {
    case "Google Maps":
      return "google_maps";
    case "Instagram":
      return "instagram";
    case "TikTok":
      return "tiktok";
    case "Link-in-Bio":
      return "linkinbio";
    case "Website":
      return "website";
  }
}

function isGoogleHostname(host: string): boolean {
  const bare = host.toLowerCase().replace(/^(?:www|maps|m|mobile)\./, "");
  return /^google\.(?:com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2,3})$/i.test(bare);
}

function isLinkInBioHost(host: string): boolean {
  const lower = host.toLowerCase();
  if (lower === "drive.google.com") return true;
  return LINK_IN_BIO_DOMAINS.some(
    (domain) => lower === domain || lower.endsWith(`.${domain}`),
  );
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return "";
  }
}

function readable(value: string, limit = 75): string {
  const cleaned = value
    .replace(/[\x00-\x1f\x7f\u200e\u200f\u202a-\u202e]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!/[\p{L}]/u.test(cleaned)) return "";
  return [...cleaned].slice(0, limit).join("").trimEnd();
}

function placeDetails(label: string): { name: string; address?: string } {
  const parts = label.split(",").map((part) => part.trim());
  const street = parts.findIndex(
    (part, index) => index > 0 && /^\d{1,6}\p{L}?\s+\p{L}/u.test(part),
  );
  if (street > 0) {
    return {
      name: readable(parts.slice(0, street).join(", ")),
      address: readable(parts.slice(street).join(", "), 200),
    };
  }
  const locality = parts.findIndex(
    (part, index) =>
      index > 0 &&
      (/\p{L}.*\s\d{4,6}(?:-\d{4})?$/u.test(part) ||
        /^(?:[A-Z]{1,2}-)?\d{4,6}\s+\p{L}/u.test(part)),
  );
  if (locality < 1) return { name: readable(label) };

  const preceding = parts[locality - 1];
  const startsWithStreet =
    /^\d+\p{L}?\s+|^(?:rue|avenue|av\.?|boulevard|place|route|street)\s+/iu.test(
      preceding,
    );
  const start = locality > 1 && startsWithStreet ? locality - 1 : locality;
  return {
    name: readable(parts.slice(0, start).join(", ")),
    address: readable(parts.slice(start).join(", "), 200),
  };
}

function nameFromHandle(handle: string): string {
  const words = handle.split(/[_.]+/).filter(Boolean);
  return readable(
    words
      .map((word) => word[0].toUpperCase() + word.slice(1))
      .join(" "),
  );
}

function validCoords(
  lat: number,
  lng: number,
): { latitude: number; longitude: number } | null {
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180 ||
    (lat === 0 && lng === 0)
  ) {
    return null;
  }
  return { latitude: lat, longitude: lng };
}

function parseCoordPair(
  raw: string,
): { coords: { latitude: number; longitude: number }; label: string } | null {
  const match = raw
    .trim()
    .match(
      /^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)(?:\s*\(([^)]{1,120})\))?$/,
    );
  if (!match) return null;
  const coords = validCoords(Number(match[1]), Number(match[2]));
  if (!coords) return null;
  return { coords, label: match[3] ? match[3].trim() : "" };
}

function cidFromFeatureId(featureId: string): string {
  if (!ftidPattern.test(featureId)) return "";
  try {
    return BigInt(featureId.split(":")[1]).toString();
  } catch {
    return "";
  }
}

function stripTrailingSharePunctuation(raw: string): string {
  let out = raw.replace(/&amp;/gi, "&").trim();
  // Strip unbalanced trailing brackets/quotes/punctuation iteratively
  let changed = true;
  while (changed && out.length > 0) {
    changed = false;
    const trimmed = out.replace(/[.,;!?'"»”’…،؛]+$/, "");
    if (trimmed !== out) {
      out = trimmed;
      changed = true;
    }
    const pairs: Array<[string, string]> = [
      ["(", ")"],
      ["[", "]"],
      ["<", ">"],
    ];
    for (const [open, close] of pairs) {
      if (out.endsWith(close)) {
        let openCount = 0;
        let closeCount = 0;
        for (let i = 0; i < out.length; i++) {
          if (out[i] === open) openCount++;
          else if (out[i] === close) closeCount++;
        }
        if (closeCount > openCount) {
          out = out.slice(0, -1);
          changed = true;
        }
      }
    }
  }
  return out;
}

function convertMobileDeepLink(text: string): string | null {
  // 1. Android intent:// URI
  const intentMatch = text.match(/intent:\/\/[^\s<>"]+#Intent;[^\s<>"]*;end/i);
  if (intentMatch) {
    const rawIntent = intentMatch[0];
    const hashIdx = rawIntent.indexOf("#Intent;");
    const body = rawIntent.slice("intent://".length, hashIdx);
    const paramsPart = rawIntent.slice(hashIdx + "#Intent;".length);
    const fallbackMatch = paramsPart.match(/(?:^|;)S\.browser_fallback_url=([^;]+)/);
    if (fallbackMatch) {
      const decodedFallback = decode(fallbackMatch[1]);
      if (/^https?:\/\//i.test(decodedFallback)) {
        return decodedFallback;
      }
      throw new Error(unsupported);
    }
    const schemeMatch = paramsPart.match(/(?:^|;)scheme=([^;]+)/);
    const scheme = (schemeMatch?.[1] || "https").toLowerCase();
    if (scheme !== "https" && scheme !== "http") {
      throw new Error(unsupported);
    }
    return `https://${body}`;
  }

  // 2. iOS comgooglemapsurl:// URI
  const iOSUrlMatch = text.match(/comgooglemapsurl:\/\/[^\s<>"]+/i);
  if (iOSUrlMatch) {
    const body = stripTrailingSharePunctuation(
      iOSUrlMatch[0].slice("comgooglemapsurl://".length),
    );
    return `https://${body.replace(/^https?:\/\//i, "")}`;
  }

  // 3. iOS comgooglemaps:// URI
  const iOSAppMatch = text.match(/comgooglemaps:\/\/[^\s<>"]+/i);
  if (iOSAppMatch) {
    const raw = stripTrailingSharePunctuation(iOSAppMatch[0]);
    const queryIdx = raw.indexOf("?");
    const params = new URLSearchParams(queryIdx >= 0 ? raw.slice(queryIdx + 1) : "");
    const mapped = new URL("https://www.google.com/maps");
    const q = params.get("q") || params.get("daddr") || "";
    const center = params.get("center") || params.get("ll") || "";
    const cid = params.get("cid") || "";
    const ftid = params.get("ftid") || "";
    const placeId = params.get("query_place_id") || params.get("place_id") || "";
    if (q) mapped.searchParams.set("q", q);
    if (center) mapped.searchParams.set("ll", center);
    if (cid) mapped.searchParams.set("cid", cid);
    if (ftid) mapped.searchParams.set("ftid", ftid);
    if (placeId) mapped.searchParams.set("query_place_id", placeId);
    return mapped.href;
  }

  // 4. Standard geo:lat,lng(?q=...) URI
  const geoMatch = text.match(
    /geo:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:;[^\s?<>"]*)?(?:\?([^\s<>"]+))?/i,
  );
  if (geoMatch) {
    const coords = validCoords(Number(geoMatch[1]), Number(geoMatch[2]));
    if (!coords) throw new Error(mapsListingError);
    const mapped = new URL("https://www.google.com/maps");
    const queryStr = geoMatch[3]
      ? stripTrailingSharePunctuation(geoMatch[3])
      : "";
    const params = new URLSearchParams(queryStr);
    const rawQ = params.get("q");
    if (rawQ) {
      mapped.searchParams.set("q", rawQ);
    } else {
      mapped.searchParams.set("q", `${coords.latitude},${coords.longitude}`);
    }
    mapped.searchParams.set("ll", `${coords.latitude},${coords.longitude}`);
    return mapped.href;
  }

  return null;
}

const SCHEMELESS_HOST_RE =
  /(?:^|[\s([{"'«:])((?:maps\.app\.goo\.gl|goo\.gl\/maps|share\.google|g\.page|g\.co\/kgs|maps\.google\.(?:com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2,3})(?:\/|\?)|(?:(?:www|maps|m|mobile)\.)?google\.(?:com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2,3})\/(?:maps|search|url)|(?:(?:www|m)\.)?(?:instagram\.com|instagr\.am|tiktok\.com)|(?:vm|vt)\.tiktok\.com|linktr\.ee|(?:[a-z0-9-]+\.)?taplink\.ws|beacons\.ai|lnksy\.me|(?:app\.)?linkmeasy\.com|(?:[a-z0-9-]+\.)?me-qr\.com|bio\.site|heylink\.me|(?:[a-z0-9-]+\.)?canva\.site|drive\.google\.com|www\.[a-z0-9][a-z0-9-]*\.[a-z]{2,})[^\s<>"]*)/i;

function extractRawUrl(input: string): { url: URL; lrdFeatureId: string } {
  if (typeof input !== "string") throw new Error(unsupported);
  const text = input.trim();
  if (!text || text.length > 2048) throw new Error(unsupported);

  // Reject explicit dangerous schemes immediately
  if (/^(?:javascript|file|data|ftp|mailto|tel|vbscript|blob):/i.test(text)) {
    throw new Error(unsupported);
  }

  const deepLink = convertMobileDeepLink(text);
  let candidate = deepLink ?? "";

  if (!candidate) {
    const httpMatch = text.match(/https?:\/\/[^\s<>"]+/i);
    if (httpMatch?.[0]) {
      candidate = stripTrailingSharePunctuation(httpMatch[0]);
    } else {
      const bareMatch = text.match(SCHEMELESS_HOST_RE);
      if (bareMatch?.[1]) {
        candidate = stripTrailingSharePunctuation(bareMatch[1]);
      } else {
        candidate = stripTrailingSharePunctuation(text);
      }
    }
  }

  if (!candidate || candidate.length > 2048 || /\s/.test(candidate)) {
    throw new Error(unsupported);
  }

  // Reject non-http(s) explicit schemes
  if (/^[a-z][a-z\d+.-]*:/i.test(candidate) && !/^https?:/i.test(candidate)) {
    throw new Error(unsupported);
  }

  let url: URL;
  try {
    url = new URL(
      /^https?:\/\//i.test(candidate) ? candidate : `https://${candidate}`,
    );
  } catch {
    throw new Error(unsupported);
  }

  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.username ||
    url.password ||
    url.port
  ) {
    throw new Error(unsupported);
  }

  // Extract #lrd=0x...:0x... before clearing hash
  const lrdMatch = decode(url.hash).match(/lrd=(0x[\da-f]+:0x[\da-f]+)/i);
  const lrdFeatureId = lrdMatch?.[1] ?? "";

  url.protocol = "https:";
  url.hash = "";
  return { url, lrdFeatureId };
}

function parseEmbedPb(pb: string): {
  name: string;
  featureId: string;
  cid: string;
  placeId: string;
  coords: { latitude: number; longitude: number } | null;
} {
  const decodedPb = decode(pb) || pb;
  const featureId = decodedPb.match(/!1s(0x[\da-f]+:0x[\da-f]+)/i)?.[1] ?? "";
  const placeId = decodedPb.match(/!1s(ChIJ[A-Za-z0-9_-]{6,})/i)?.[1] ?? "";
  const rawName = decodedPb.match(/!2s([^!]+)/)?.[1] ?? "";
  const name = readable(decode(rawName).replace(/\+/g, " ") || rawName.replace(/\+/g, " "));
  const lngMatch = decodedPb.match(/!2d(-?\d+(?:\.\d+)?)/);
  const latMatch = decodedPb.match(/!3d(-?\d+(?:\.\d+)?)/);
  const coords =
    latMatch && lngMatch
      ? validCoords(Number(latMatch[1]), Number(lngMatch[1]))
      : null;
  const cid = featureId ? cidFromFeatureId(featureId) : "";
  return { name, featureId, cid, placeId, coords };
}

function attachCoords(
  preview: SourcePreview,
  coords: { latitude: number; longitude: number } | null,
): SourcePreview {
  if (coords) {
    preview.coordinates = coords;
    preview.latitude = coords.latitude;
    preview.longitude = coords.longitude;
  }
  return preview;
}

function inspectWrapperTarget(
  wrapperUrl: URL,
  innerRaw: string,
  depth: number,
): SourcePreview {
  if (depth >= 3) throw new Error(unsupported);
  const cleaned = innerRaw.trim();
  if (!cleaned || !/^https?:\/\//i.test(cleaned)) {
    throw new Error(unsupported);
  }
  // Validate inner target by inspecting it (also blocks javascript:/file:/credentials/ports)
  const innerPreview = inspectSourceInternal(cleaned, depth + 1);
  if (innerPreview.platform === "Google Maps") {
    return {
      ...innerPreview,
      url: wrapperUrl.href,
      short: true,
      subKind: "short",
      canonicalPlatform: "google_maps",
    };
  }
  return {
    ...innerPreview,
    url: wrapperUrl.href,
    short: true,
  };
}

function inspectSourceInternal(input: string, depth: number): SourcePreview {
  const { url, lrdFeatureId } = extractRawUrl(input);
  const host = url.hostname.toLowerCase();
  const path = url.pathname.split("/").filter(Boolean);

  // 1. Wrapper links: consent.google.*, google.*/url, Firebase Dynamic Links
  if (/^consent\.google\.(?:com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2,3})$/i.test(host)) {
    const cont = url.searchParams.get("continue") ?? "";
    if (!cont) throw new Error(mapsListingError);
    return inspectWrapperTarget(url, cont, depth);
  }

  if (
    (host === "maps.app.goo.gl" || host.endsWith(".page.link")) &&
    url.searchParams.has("link")
  ) {
    const inner = url.searchParams.get("link") ?? "";
    return inspectWrapperTarget(url, inner, depth);
  }

  if (isGoogleHostname(host) && path[0] === "url") {
    const target = url.searchParams.get("q") || url.searchParams.get("url") || "";
    if (!target) throw new Error(unsupported);
    return inspectWrapperTarget(url, target, depth);
  }

  // 2. Google Maps shorteners
  if (
    (host === "maps.app.goo.gl" || host === "share.google") &&
    path.length === 1 &&
    shortToken.test(path[0])
  ) {
    return {
      platform: "Google Maps",
      canonicalPlatform: "google_maps",
      url: `https://${host}/${path[0]}`,
      name: "",
      short: true,
      subKind: "short",
    };
  }

  if (
    host === "goo.gl" &&
    path[0] === "maps" &&
    path.length === 2 &&
    shortToken.test(path[1])
  ) {
    return {
      platform: "Google Maps",
      canonicalPlatform: "google_maps",
      url: `https://goo.gl/maps/${path[1]}`,
      name: "",
      short: true,
      subKind: "short",
    };
  }

  if (host === "g.page") {
    if (
      path[0] === "r" &&
      path.length >= 2 &&
      path.length <= 3 &&
      shortToken.test(path[1]) &&
      (path.length === 2 || path[2] === "review")
    ) {
      return {
        platform: "Google Maps",
        canonicalPlatform: "google_maps",
        url: `https://g.page/r/${path[1]}`,
        name: "",
        short: true,
        subKind: "short",
      };
    }
    if (
      path.length >= 1 &&
      path.length <= 2 &&
      shortToken.test(path[0]) &&
      (path.length === 1 || path[1] === "review")
    ) {
      return {
        platform: "Google Maps",
        canonicalPlatform: "google_maps",
        url: `https://g.page/${path[0]}`,
        name: "",
        short: true,
        subKind: "short",
      };
    }
    throw new Error(mapsListingError);
  }

  if (
    host === "g.co" &&
    path[0] === "kgs" &&
    path.length === 2 &&
    shortToken.test(path[1])
  ) {
    return {
      platform: "Google Maps",
      canonicalPlatform: "google_maps",
      url: `https://g.co/kgs/${path[1]}`,
      name: "",
      short: true,
      subKind: "short",
    };
  }

  // 3. Google Search local business links (ludocid / #lrd / kgmid)
  const google = isGoogleHostname(host);
  if (google && path[0] === "search") {
    const ludocid = url.searchParams.get("ludocid") ?? "";
    const q = url.searchParams.get("q") ?? "";
    const kgmid = url.searchParams.get("kgmid") ?? "";

    if (/^\d{5,25}$/.test(ludocid)) {
      const fixed = new URL("https://www.google.com/maps");
      fixed.searchParams.set("cid", ludocid);
      const details = q ? placeDetails(q) : { name: "" };
      return {
        platform: "Google Maps",
        canonicalPlatform: "google_maps",
        url: fixed.href,
        ...details,
        cid: ludocid,
        short: false,
        subKind: "place",
      };
    }

    if (lrdFeatureId && ftidPattern.test(lrdFeatureId)) {
      const fixed = new URL("https://www.google.com/maps");
      fixed.searchParams.set("ftid", lrdFeatureId);
      const cid = cidFromFeatureId(lrdFeatureId);
      const details = q ? placeDetails(q) : { name: "" };
      return {
        platform: "Google Maps",
        canonicalPlatform: "google_maps",
        url: fixed.href,
        ...details,
        featureId: lrdFeatureId,
        cid: cid || undefined,
        short: false,
        subKind: "place",
      };
    }

    if (kgmid && /^\/(?:g|m)\/[a-z0-9_]+$/i.test(kgmid)) {
      const fixed = new URL("https://www.google.com/search");
      if (q) fixed.searchParams.set("q", q);
      fixed.searchParams.set("kgmid", kgmid);
      const details = q ? placeDetails(q) : { name: "" };
      return {
        platform: "Google Maps",
        canonicalPlatform: "google_maps",
        url: fixed.href,
        ...details,
        short: true,
        subKind: "short",
      };
    }
  }

  // 4. Google Maps full URLs
  if (google && (path[0] === "maps" || host.startsWith("maps."))) {
    // Normalize virtual pathname when maps.google.<tld> omits leading /maps
    const normalizedPathname =
      host.startsWith("maps.") && !/^\/maps(?:\/|$)/i.test(url.pathname)
        ? `/maps${url.pathname === "/" ? "" : url.pathname}`
        : url.pathname;
    const rawSegs = normalizedPathname.replace(/^\/+/, "").split("/");
    const action = (rawSegs[1] ?? "").toLowerCase();

    if (action === "view") {
      throw new Error(mapsListingError);
    }

    // 4a. /maps/embed?... or /maps/embed/v1/(place|search)?q=...
    if (action === "embed") {
      const pb = url.searchParams.get("pb") ?? "";
      if (pb) {
        const parsedPb = parseEmbedPb(pb);
        if (
          !parsedPb.name &&
          !parsedPb.featureId &&
          !parsedPb.placeId &&
          !parsedPb.coords
        ) {
          throw new Error(mapsListingError);
        }
        const fixed = new URL("https://www.google.com/maps");
        if (parsedPb.featureId && parsedPb.name && parsedPb.coords) {
          fixed.pathname = `/maps/place/${encodeURIComponent(parsedPb.name).replace(/%20/g, "+")}/@${parsedPb.coords.latitude},${parsedPb.coords.longitude},17z/data=!4m2!3m1!1s${parsedPb.featureId}`;
        } else if (parsedPb.featureId) {
          fixed.searchParams.set("ftid", parsedPb.featureId);
        } else if (parsedPb.placeId) {
          fixed.pathname = "/maps/search/";
          fixed.searchParams.set("api", "1");
          fixed.searchParams.set("query", parsedPb.name || "place");
          fixed.searchParams.set("query_place_id", parsedPb.placeId);
        } else if (parsedPb.name) {
          fixed.searchParams.set("q", parsedPb.name);
        } else if (parsedPb.coords) {
          fixed.searchParams.set(
            "q",
            `${parsedPb.coords.latitude},${parsedPb.coords.longitude}`,
          );
        }
        return attachCoords(
          {
            platform: "Google Maps",
            canonicalPlatform: "google_maps",
            url: fixed.href,
            name: parsedPb.name,
            placeId: parsedPb.placeId || undefined,
            featureId: parsedPb.featureId || undefined,
            cid: parsedPb.cid || undefined,
            short: false,
            subKind: "embed",
          },
          parsedPb.coords,
        );
      }

      const rawQ = url.searchParams.get("q") ?? "";
      if (!rawQ) throw new Error(mapsListingError);
      const placeIdMatch = rawQ.match(/^place_id:([A-Za-z0-9_-]{10,200})$/i);
      const fixed = new URL("https://www.google.com/maps/search/");
      fixed.searchParams.set("api", "1");
      if (placeIdMatch) {
        fixed.searchParams.set("query", "place");
        fixed.searchParams.set("query_place_id", placeIdMatch[1]);
        return {
          platform: "Google Maps",
          canonicalPlatform: "google_maps",
          url: fixed.href,
          name: "",
          placeId: placeIdMatch[1],
          short: false,
          subKind: "embed",
        };
      }
      const qCoords = parseCoordPair(rawQ);
      fixed.searchParams.set("query", rawQ);
      return attachCoords(
        {
          platform: "Google Maps",
          canonicalPlatform: "google_maps",
          url: fixed.href,
          name: qCoords ? readable(qCoords.label) : placeDetails(rawQ).name,
          short: false,
          subKind: "embed",
        },
        qCoords?.coords ?? null,
      );
    }

    // 4b. /maps/dir/<origin>/<destination>/@lat,lng/data=...
    if (action === "dir") {
      const decodedPath = decode(normalizedPathname);
      const waypointSegs: string[] = [];
      for (let i = 2; i < rawSegs.length; i++) {
        const seg = rawSegs[i];
        if (!seg) continue;
        if (seg.startsWith("@") || seg.startsWith("data=")) break;
        waypointSegs.push(decode(seg).replace(/\+/g, " "));
      }
      const destRaw = waypointSegs.at(-1) ?? url.searchParams.get("destination") ?? "";
      const destCoord = parseCoordPair(destRaw);
      const destDetails = destCoord
        ? { name: readable(destCoord.label) }
        : placeDetails(destRaw);

      const ftMatches = [...decodedPath.matchAll(/!1s(0x[\da-f]+:0x[\da-f]+)/gi)];
      const featureId = ftMatches.at(-1)?.[1] ?? "";
      const cid = featureId ? cidFromFeatureId(featureId) : "";
      const pinMatches = [
        ...decodedPath.matchAll(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)(?=!|\/|$)/g),
      ];
      const vpMatch = decodedPath.match(/\/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?=,|\/|$)/);
      const pt = pinMatches.at(-1) ?? vpMatch;
      const coords =
        destCoord?.coords ??
        (pt ? validCoords(Number(pt[1]), Number(pt[2])) : null);

      if (!destDetails.name && !featureId && !coords) {
        throw new Error(mapsListingError);
      }

      const fixed = new URL("https://www.google.com/maps");
      if (featureId && destDetails.name) {
        const coordSeg = coords ? `/@${coords.latitude},${coords.longitude},17z` : "";
        fixed.pathname = `/maps/place/${encodeURIComponent(destDetails.name).replace(/%20/g, "+")}${coordSeg}/data=!4m2!3m1!1s${featureId}`;
      } else if (featureId) {
        fixed.searchParams.set("ftid", featureId);
      } else if (destDetails.name) {
        fixed.pathname = "/maps/search/";
        fixed.searchParams.set("api", "1");
        fixed.searchParams.set("query", destRaw);
      } else if (coords) {
        fixed.searchParams.set("q", `${coords.latitude},${coords.longitude}`);
      }

      return attachCoords(
        {
          platform: "Google Maps",
          canonicalPlatform: "google_maps",
          url: fixed.href,
          ...destDetails,
          featureId: featureId || undefined,
          cid: cid || undefined,
          short: false,
          subKind: "directions",
        },
        coords,
      );
    }

    // 4c. Standard /maps/place, /maps/search, /maps?cid=..., /maps?ftid=..., /maps?q=..., /maps/@lat,lng
    const decodedPath = decode(normalizedPathname);
    const rawLabelSeg = rawSegs[2] ?? "";
    const validLabelSeg =
      rawLabelSeg &&
      !rawLabelSeg.startsWith("@") &&
      !rawLabelSeg.startsWith("data=") &&
      !rawLabelSeg.startsWith("!")
        ? decode(rawLabelSeg).replace(/\+/g, " ")
        : "";

    const rawQuery = url.searchParams.get("query") ?? url.searchParams.get("q") ?? "";
    const qPlaceIdMatch = rawQuery.match(/^place_id:([A-Za-z0-9_-]{10,200})$/i);
    const qCoordMatch = qPlaceIdMatch ? null : parseCoordPair(rawQuery);
    const effectiveQuery = qPlaceIdMatch
      ? ""
      : qCoordMatch
        ? qCoordMatch.label
        : rawQuery;

    const placeIdCandidate =
      qPlaceIdMatch?.[1] ||
      url.searchParams.get("query_place_id") ||
      url.searchParams.get("place_id") ||
      "";
    const placeId = placeIdPattern.test(placeIdCandidate) ? placeIdCandidate : "";

    const rawFeature =
      url.searchParams.get("ftid") ||
      decodedPath.match(/!1s(0x[\da-f]+:0x[\da-f]+)/i)?.[1] ||
      lrdFeatureId ||
      "";
    const featureId = ftidPattern.test(rawFeature) ? rawFeature : "";

    const rawCid =
      url.searchParams.get("cid") ||
      url.searchParams.get("ludocid") ||
      (featureId ? cidFromFeatureId(featureId) : "");
    const cid = /^\d{5,25}$/.test(rawCid) ? rawCid : "";

    const pinMatches = [
      ...decodedPath.matchAll(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)(?=!|\/|$)/g),
    ];
    const vpMatch = decodedPath.match(/\/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?=,|\/|$)/);
    const llParam =
      url.searchParams.get("ll") ||
      url.searchParams.get("sll") ||
      url.searchParams.get("center") ||
      "";
    const llCoord = llParam ? parseCoordPair(llParam)?.coords ?? null : null;

    const pathPoint = pinMatches.at(-1) ?? vpMatch;
    const pathCoords = pathPoint
      ? validCoords(Number(pathPoint[1]), Number(pathPoint[2]))
      : null;
    const coords = pathCoords ?? qCoordMatch?.coords ?? llCoord;

    const labelSource =
      (action === "place" ? validLabelSeg : "") ||
      effectiveQuery ||
      (action === "search" ? validLabelSeg : "");
    const labelCoord = labelSource ? parseCoordPair(labelSource) : null;
    const details = labelCoord
      ? { name: readable(labelCoord.label) }
      : placeDetails(labelSource);
    const finalCoords = coords ?? labelCoord?.coords ?? null;

    const hasValidSignal = Boolean(
      details.name ||
        placeId ||
        cid ||
        featureId ||
        effectiveQuery ||
        finalCoords,
    );
    if (!hasValidSignal) {
      throw new Error(mapsListingError);
    }

    const fixed = new URL("https://www.google.com");
    fixed.pathname = normalizedPathname || "/maps";
    for (const key of ["api", "query", "query_place_id", "q", "cid", "ll", "sll", "center"]) {
      const value = url.searchParams.get(key);
      if (value) fixed.searchParams.set(key, value);
    }
    if (qPlaceIdMatch) {
      fixed.searchParams.delete("q");
      fixed.searchParams.set("query_place_id", qPlaceIdMatch[1]);
    }
    if (placeId && !fixed.searchParams.has("query_place_id")) {
      fixed.searchParams.set("query_place_id", placeId);
    }
    const hasPathFeature = decodedPath.includes("!1s");
    if (cid && !fixed.searchParams.has("cid") && !featureId && !hasPathFeature) {
      fixed.searchParams.set("cid", cid);
    }
    if (
      featureId &&
      !fixed.searchParams.has("ftid") &&
      (!hasPathFeature || url.searchParams.has("ftid"))
    ) {
      fixed.searchParams.set("ftid", featureId);
    }

    const subKind: SourceSubKind =
      action === "place" || Boolean(featureId || cid || placeId)
        ? "place"
        : action === "search" || Boolean(effectiveQuery)
          ? "search"
          : "coords";

    return attachCoords(
      {
        platform: "Google Maps",
        canonicalPlatform: "google_maps",
        url: fixed.href,
        ...details,
        placeId: placeId || undefined,
        cid: cid || undefined,
        featureId: featureId || undefined,
        short: false,
        subKind,
      },
      finalCoords,
    );
  }

  // 5. Instagram (profiles, posts, reels, shares, instagr.am)
  if (instagramHosts.has(host)) {
    const seg0 = (path[0] ?? "").toLowerCase();
    const seg1 = path[1] ?? "";
    const seg2 = path[2] ?? "";

    // /share/<token> or /share/(p|reel)/<token>
    if (seg0 === "share" && path.length >= 2 && path.length <= 3) {
      const tokenVal = path.length === 3 ? seg2 : seg1;
      if (shortToken.test(tokenVal)) {
        return {
          platform: "Instagram",
          canonicalPlatform: "instagram",
          url: `https://www.instagram.com/${path.join("/")}/`,
          name: "",
          short: true,
          subKind: "share",
        };
      }
      throw new Error(
        "Paste a valid Instagram profile, post, reel, or share link.",
      );
    }

    // /p/<shortcode>
    if (seg0 === "p" && path.length === 2 && shortcodePattern.test(seg1)) {
      return {
        platform: "Instagram",
        canonicalPlatform: "instagram",
        url: `https://www.instagram.com/p/${seg1}/`,
        name: "",
        shortcode: seg1,
        short: false,
        subKind: "post",
      };
    }

    // /reel/<shortcode> or /reels/<shortcode>
    if (
      (seg0 === "reel" || seg0 === "reels") &&
      path.length === 2 &&
      shortcodePattern.test(seg1)
    ) {
      return {
        platform: "Instagram",
        canonicalPlatform: "instagram",
        url: `https://www.instagram.com/reel/${seg1}/`,
        name: "",
        shortcode: seg1,
        short: false,
        subKind: "reel",
      };
    }

    const rawHandle = path[0] ?? "";
    if (!validHandle.test(rawHandle) || reservedInstagram.has(seg0)) {
      throw new Error(
        "Paste the Instagram profile, post, or reel link, such as instagram.com/yourbusiness.",
      );
    }

    // /<handle>/p/<shortcode> or /<handle>/reel(s)/<shortcode>
    if (
      path.length === 3 &&
      (seg1.toLowerCase() === "p" ||
        seg1.toLowerCase() === "reel" ||
        seg1.toLowerCase() === "reels") &&
      shortcodePattern.test(seg2)
    ) {
      const isPost = seg1.toLowerCase() === "p";
      return {
        platform: "Instagram",
        canonicalPlatform: "instagram",
        url: `https://www.instagram.com/${isPost ? "p" : "reel"}/${seg2}/`,
        name: nameFromHandle(rawHandle),
        handle: rawHandle,
        shortcode: seg2,
        short: false,
        subKind: isPost ? "post" : "reel",
      };
    }

    // /<handle> or /<handle>/(reels|tagged|channel|saved)
    if (
      path.length === 1 ||
      (path.length === 2 && instagramProfileTabs.has(seg1.toLowerCase()))
    ) {
      return {
        platform: "Instagram",
        canonicalPlatform: "instagram",
        url: `https://www.instagram.com/${rawHandle}/`,
        name: nameFromHandle(rawHandle),
        handle: rawHandle,
        short: false,
        subKind: "profile",
      };
    }

    throw new Error(
      "Paste the Instagram profile, post, or reel link, such as instagram.com/yourbusiness.",
    );
  }

  // 6. TikTok (short links, video, photo, profile)
  if (
    (host === "vm.tiktok.com" || host === "vt.tiktok.com") &&
    path.length === 1 &&
    shortToken.test(path[0])
  ) {
    return {
      platform: "TikTok",
      canonicalPlatform: "tiktok",
      url: `https://${host}/${path[0]}/`,
      name: "",
      short: true,
      subKind: "short",
    };
  }

  if (tiktokHosts.has(host)) {
    if (path[0] === "t" && path.length === 2 && shortToken.test(path[1])) {
      return {
        platform: "TikTok",
        canonicalPlatform: "tiktok",
        url: `https://www.tiktok.com/t/${path[1]}/`,
        name: "",
        short: true,
        subKind: "short",
      };
    }

    if (path[0] === "v" && path.length === 2) {
      const idMatch = path[1].match(/^(\d{6,25})(?:\.html)?$/i);
      if (idMatch) {
        return {
          platform: "TikTok",
          canonicalPlatform: "tiktok",
          url: `https://m.tiktok.com/v/${idMatch[1]}.html`,
          name: "",
          videoId: idMatch[1],
          short: true,
          subKind: "video",
        };
      }
    }

    const profile = decode(path[0] ?? "");
    const handle = profile.startsWith("@") ? profile.slice(1) : "";
    if (!validHandle.test(handle)) {
      throw new Error(
        "Paste the TikTok profile, video, or photo link, such as tiktok.com/@yourbusiness.",
      );
    }

    if (
      path.length >= 3 &&
      (path[1] === "video" || path[1] === "photo") &&
      /^\d{6,25}$/.test(path[2])
    ) {
      const kind = path[1];
      return {
        platform: "TikTok",
        canonicalPlatform: "tiktok",
        url: `https://www.tiktok.com/@${handle}/${kind}/${path[2]}`,
        name: nameFromHandle(handle),
        handle,
        videoId: path[2],
        short: false,
        subKind: kind,
      };
    }

    return {
      platform: "TikTok",
      canonicalPlatform: "tiktok",
      url: `https://www.tiktok.com/@${handle}`,
      name: nameFromHandle(handle),
      handle,
      short: false,
      subKind: "profile",
    };
  }

  // 7. Link-in-Bio & QR Menu Hubs (before generic Website)
  if (isLinkInBioHost(host) && !isPrivateOrBlockedHost(host)) {
    if (
      host === "drive.google.com" &&
      !/^\/(?:file\/d\/[^/]+|uc(?:\/|$)|drive\/)/i.test(url.pathname)
    ) {
      throw new Error(unsupported);
    }
    const cleaned = stripTrackingParams(url);
    return {
      platform: "Link-in-Bio",
      canonicalPlatform: "linkinbio",
      url: cleaned.href,
      name: "",
      short: false,
      subKind: "linkinbio",
    };
  }

  // 8. Public Website fallback
  const website = publicWebsiteUrl(url.href);
  if (website) {
    return {
      platform: "Website",
      canonicalPlatform: "website",
      url: website.href,
      name: "",
      short: false,
      subKind: "website",
    };
  }

  throw new Error(unsupported);
}

export function inspectSource(input: string): SourcePreview {
  return inspectSourceInternal(input, 0);
}

export function draftSource(value: string): string {
  return value.trim() ? inspectSource(value).url : "";
}

export function googleMapsListing(source: string): string {
  try {
    const details = inspectSource(source);
    if (details.platform !== "Google Maps" || details.short) return "";
    const url = new URL(details.url);
    return url.pathname.startsWith("/maps/place/") ||
      url.searchParams.has("query_place_id") ||
      url.searchParams.has("cid") ||
      url.searchParams.has("ftid")
      ? details.url
      : "";
  } catch {
    return "";
  }
}

export function mapsPin(
  source: SourcePreview,
): { latitude: number; longitude: number } | null {
  if (source.platform !== "Google Maps" || source.short) return null;
  try {
    const url = new URL(source.url);
    const path = decode(url.pathname);

    // 1. Last !3d<lat>!4d<lng>
    const pins = [
      ...path.matchAll(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)(?=!|\/|$)/g),
    ];
    if (pins.length) {
      const last = pins[pins.length - 1];
      const coords = validCoords(Number(last[1]), Number(last[2]));
      if (coords) return coords;
    }

    // 2. /@<lat>,<lng>
    const viewport = path.match(/\/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?=,|\/|$)/);
    if (viewport) {
      const coords = validCoords(Number(viewport[1]), Number(viewport[2]));
      if (coords) return coords;
    }

    // 3. ?q= or ?query= coordinates
    for (const key of ["q", "query", "ll", "sll", "center"]) {
      const param = url.searchParams.get(key);
      if (param) {
        const parsed = parseCoordPair(param);
        if (parsed) return parsed.coords;
      }
    }

    // 4. ?pb= !2d<lng>!3d<lat>
    const pb = url.searchParams.get("pb");
    if (pb) {
      const parsedPb = parseEmbedPb(pb);
      if (parsedPb.coords) return parsedPb.coords;
    }

    // 5. Structured coordinates on SourcePreview
    if (source.coordinates) {
      return validCoords(source.coordinates.latitude, source.coordinates.longitude);
    }
    if (typeof source.latitude === "number" && typeof source.longitude === "number") {
      return validCoords(source.latitude, source.longitude);
    }
  } catch {
    return null;
  }
  return null;
}

function tokenizeName(value: string): string[] {
  const normalized = normalizeMultilingualText(value).replace(/'/g, " ");
  return normalized.match(/[a-z0-9\u0621-\u064a\u0671-\u06d3]+/g) ?? [];
}

function stripNameStopWords(tokens: string[]): string[] {
  const stripped = tokens
    .map((token) => {
      if (token.startsWith("ال") && token.length > 4) {
        const inner = token.slice(2);
        return HOSPITALITY_STOP_WORDS.has(inner) ? "" : inner;
      }
      return HOSPITALITY_STOP_WORDS.has(token) ? "" : token;
    })
    .filter(Boolean);
  return stripped.length ? stripped : tokens;
}

export function consistentBusinessName(first: string, second: string): boolean {
  const rawA = tokenizeName(first);
  const rawB = tokenizeName(second);
  if (!rawA.length || !rawB.length) return false;
  if (rawA.join("") === rawB.join("")) return true;

  const strippedA = stripNameStopWords(rawA);
  const strippedB = stripNameStopWords(rawB);
  if (
    strippedA.join("") === strippedB.join("") &&
    !(strippedA.length === 1 && GENERIC_SINGLE_WORD_BLOCKLIST.has(strippedA[0]))
  ) {
    return true;
  }

  const shorter = strippedA.length <= strippedB.length ? strippedA : strippedB;
  const longer = shorter === strippedA ? strippedB : strippedA;
  const longerSet = new Set(longer);

  // Single distinctive brand token match (e.g. "Savorino" vs "Savorino La Marsa", "Café El Ali" vs "El Ali - Tunis")
  if (shorter.length === 1) {
    const token = shorter[0];
    if (
      token.length >= 3 &&
      !GENERIC_SINGLE_WORD_BLOCKLIST.has(token) &&
      !HOSPITALITY_STOP_WORDS.has(token) &&
      longerSet.has(token)
    ) {
      return true;
    }
    return false;
  }

  // Unordered subset match when shorter has >= 2 meaningful tokens
  if (shorter.every((word) => longerSet.has(word))) {
    return true;
  }

  // Jaccard >= 0.6 on stripped tokens (tolerates city suffix or reordered words)
  const setA = new Set(strippedA);
  const setB = new Set(strippedB);
  let intersection = 0;
  for (const word of setA) {
    if (setB.has(word)) intersection++;
  }
  const union = setA.size + setB.size - intersection;
  if (union > 0 && intersection / union >= 0.6) {
    return true;
  }

  return false;
}
