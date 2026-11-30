const domainPattern = /^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z][a-z\d-]{1,62}$/i;
const blocked = /(?:^|\.)(?:localhost|local|internal|test|invalid|example|onion|arpa|example\.com|example\.net|example\.org|chatgpt\.site|workers\.dev|google\.[a-z.]+|goo\.gl|instagram\.com|tiktok\.com|facebook\.com|restaurantguru\.com|yelp\.com|tripadvisor\.[a-z.]+)$/i;
const privatePath = /(?:^|\/)(?:api|admin|auth|login|logout|wp-admin|wp-json|cart|checkout|account|cdn-cgi)(?:\/|$)/i;

export function publicWebsiteUrl(input: string, origin?: URL) {
  try {
    if (!input || input.length > 2048) return null;
    const url = new URL(input, origin);
    if (url.protocol !== "https:" || url.username || url.password || url.port ||
        !domainPattern.test(url.hostname) || blocked.test(url.hostname) ||
        privatePath.test(decodeURIComponent(url.pathname))) return null;
    url.search = "";
    url.hash = "";
    return url;
  } catch { return null; }
}

export function sameWebsite(left: URL, right: URL) {
  return left.hostname.replace(/^www\./, "") === right.hostname.replace(/^www\./, "");
}

export const externalLink = (input: unknown, origin: URL) => {
  if (typeof input !== "string" || !input.trim() || input.length > 2048) return "";
  try {
    const url = new URL(input, origin);
    return url.protocol === "https:" && !url.username && !url.password && !url.port &&
      domainPattern.test(url.hostname) ? url.href : "";
  } catch { return ""; }
};
