import ipaddr from "ipaddr.js";

const domainPattern = /^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z][a-z\d-]{1,62}$/i;
const blockedHostSuffix =
  /(?:^|\.)(?:localhost|local|internal|test|invalid|example|onion|arpa|example\.com|example\.net|example\.org|chatgpt\.site|workers\.dev|google\.[a-z.]+|goo\.gl|instagram\.com|instagr\.am|tiktok\.com|facebook\.com|fb\.com|restaurantguru\.com|yelp\.com|tripadvisor\.[a-z.]+)$/i;
const localOrInternalHost =
  /(?:^|\.)(?:localhost|local|internal|test|invalid|example|onion|arpa|home\.arpa|localdomain|metadata\.google\.internal)$/i;
const privatePath =
  /(?:^|\/)(?:api|admin|auth|login|logout|wp-admin|wp-json|cart|checkout|account|cdn-cgi)(?:\/|$)/i;
const nonApiPrivatePath =
  /(?:^|\/)(?:admin|auth|login|logout|wp-admin|wp-json|cart|checkout|account|cdn-cgi)(?:\/|$)/i;

const TRACKING_PARAM_EXACT = new Set([
  "fbclid",
  "gclid",
  "gbraid",
  "wbraid",
  "dclid",
  "msclkid",
  "yclid",
  "igshid",
  "ttclid",
  "ref",
  "ref_src",
  "ref_url",
  "si",
  "_ga",
  "_gl",
  "spm",
  "hsctatracking",
  "mkt_tok",
  "sxsrf",
  "ved",
  "ei",
  "oq",
  "gs_lcrp",
]);

const QR_AND_LINK_HUB_HOSTS = [
  "linktr.ee",
  "taplink.ws",
  "beacons.ai",
  "lnksy.me",
  "linkmeasy.com",
  "me-qr.com",
  "bio.site",
  "heylink.me",
  "canva.site",
  "drive.google.com",
  "solo.to",
  "campsite.bio",
  "flowcode.com",
  "menuqrcode.tn",
  "digiresto.tn",
  "ola.click",
  "foodbooking.com",
  "order.online",
];

function stripBrackets(host: string): string {
  return host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
}

/**
 * Returns true iff `ip` is a syntactically valid IPv4/IPv6 address in the
 * public unicast range (automatically unmapping IPv4-mapped IPv6 addresses
 * such as `::ffff:127.0.0.1` or `::ffff:169.254.169.254`).
 */
export function isPublicIpAddress(ip: string): boolean {
  const clean = stripBrackets(ip.trim());
  if (!clean || !ipaddr.isValid(clean)) return false;
  try {
    return ipaddr.process(clean).range() === "unicast";
  } catch {
    return false;
  }
}

/**
 * Returns true when a hostname is a raw non-public IP literal, localhost,
 * or private/reserved internal hostname.
 */
export function isPrivateOrBlockedHost(hostname: string): boolean {
  const host = stripBrackets(hostname.trim().toLowerCase()).replace(/\.+$/, "");
  if (!host) return true;
  if (localOrInternalHost.test(host)) return true;
  if (ipaddr.isValid(host)) {
    return !isPublicIpAddress(host);
  }
  // Catch integer/octal/hex obfuscated IPv4 literals (e.g. 2130706433, 0x7f000001)
  if (/^(?:0x[\da-f]+|\d+)$/i.test(host)) return true;
  return false;
}

export function isQrOrLinkHubHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/\.+$/, "");
  return QR_AND_LINK_HUB_HOSTS.some(
    (domain) => host === domain || host.endsWith(`.${domain}`),
  );
}

/**
 * Remove known analytics/tracking query parameters while preserving functional
 * query parameters such as `?menu=1`, `?menu_id=42`, `?lang=fr`, or Drive `?id=...`.
 */
export function stripTrackingParams(input: URL): URL {
  const url = new URL(input.href);
  const toDelete: string[] = [];
  for (const key of url.searchParams.keys()) {
    const lower = key.toLowerCase();
    if (
      lower.startsWith("utm_") ||
      lower.startsWith("mc_") ||
      TRACKING_PARAM_EXACT.has(lower)
    ) {
      toDelete.push(key);
    }
  }
  for (const key of toDelete) {
    url.searchParams.delete(key);
  }
  return url;
}

function isAllowedGoogleDriveMenu(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  if (host === "drive.google.com") {
    return /^\/(?:file\/d\/[^/]+|uc(?:\/|$))/i.test(url.pathname);
  }
  if (host === "drive.usercontent.google.com") {
    return /^\/download(?:\/|$)/i.test(url.pathname);
  }
  return false;
}

function isAllowedFoodBookingApi(url: URL, decodedPath: string): boolean {
  return (
    /(?:^|\.)foodbooking\.com$/i.test(url.hostname) &&
    /^\/api\/fb(?:\/|$)/i.test(decodedPath) &&
    /^\/api\/fb(?:\/|$)/i.test(url.pathname) &&
    !nonApiPrivatePath.test(decodedPath) &&
    !nonApiPrivatePath.test(url.pathname)
  );
}

export function publicWebsiteUrl(input: string, origin?: URL): URL | null {
  try {
    if (typeof input !== "string" || !input.trim() || input.length > 2048) return null;
    const url = new URL(input.trim(), origin);
    if (url.protocol !== "https:" || url.username || url.password || url.port) return null;
    const host = url.hostname.toLowerCase();
    if (isPrivateOrBlockedHost(host) || !domainPattern.test(host)) return null;

    const allowDrive = isAllowedGoogleDriveMenu(url);
    if (!allowDrive && blockedHostSuffix.test(host)) return null;

    let decodedPath: string;
    try {
      decodedPath = decodeURIComponent(url.pathname);
    } catch {
      return null;
    }

    const allowFoodBooking = isAllowedFoodBookingApi(url, decodedPath);
    if (!allowFoodBooking) {
      if (privatePath.test(decodedPath) || privatePath.test(url.pathname)) return null;
    }

    const cleaned = stripTrackingParams(url);
    cleaned.hash = "";
    return cleaned;
  } catch {
    return null;
  }
}

export function sameWebsite(left: URL, right: URL): boolean {
  return left.hostname.replace(/^www\./i, "").toLowerCase() ===
    right.hostname.replace(/^www\./i, "").toLowerCase();
}

export const externalLink = (input: unknown, origin: URL): string => {
  if (typeof input !== "string" || !input.trim() || input.length > 2048) return "";
  try {
    const url = new URL(input.trim(), origin);
    const host = url.hostname.toLowerCase();
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      !isPrivateOrBlockedHost(host) &&
      domainPattern.test(host)
      ? url.href
      : "";
  } catch {
    return "";
  }
};
