import { publicWebsiteUrl } from "./vitrine-website-url";

export type SourcePlatform = "Google Maps" | "Instagram" | "TikTok" | "Website";
export type SourcePreview = {
  platform: SourcePlatform;
  url: string;
  name: string;
  address?: string;
  handle?: string;
  short: boolean;
};

const unsupported = "Paste a business website, Google Maps listing, Instagram profile, or TikTok profile link.";
const googleDomains = new Set([
  "google.com", "google.tn", "google.fr", "google.co.uk", "google.de", "google.it", "google.es",
  "google.ca", "google.com.au", "google.co.in", "google.com.br", "google.com.mx", "google.co.jp",
  "google.com.eg", "google.ae", "google.com.sa", "google.ma", "google.dz", "google.co.za",
]);
const instagramHosts = new Set(["instagram.com", "www.instagram.com", "m.instagram.com"]);
const tiktokHosts = new Set(["tiktok.com", "www.tiktok.com", "m.tiktok.com"]);
const reservedInstagram = new Set(["accounts", "about", "direct", "explore", "legal", "p", "reel", "reels", "stories", "share", "tv", "web"]);
const validHandle = /^[a-z0-9_][a-z0-9_.]{0,29}$/i;

function toUrl(input: string) {
  const text = input.trim();
  const match = text.match(/https?:\/\/[^\s<>"]+/i);
  const found = match?.[0];
  const wrapped = match?.index && text[match.index - 1] === "'" && found?.endsWith("'");
  const value = found ? (wrapped ? found.slice(0, -1) : found).replace(/[)>\]]+$/, "") : text;
  if (!value || value.length > 2048 || /\s/.test(value)) throw new Error(unsupported);
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z\d+.-]*:/i.test(value) ? value : `https://${value}`);
  } catch { throw new Error(unsupported); }
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password || url.port) throw new Error(unsupported);
  url.protocol = "https:";
  url.hash = "";
  return url;
}

function readable(value: string, limit = 75) {
  const cleaned = value.replace(/[\x00-\x1f\x7f\u200e\u200f\u202a-\u202e]/g, "").replace(/\s+/g, " ").trim();
  if (!/[\p{L}]/u.test(cleaned)) return "";
  return [...cleaned].slice(0, limit).join("").trimEnd();
}

function placeDetails(label: string) {
  const parts = label.split(",").map(part => part.trim());
  const street = parts.findIndex((part, index) => index > 0 && /^\d{1,6}\p{L}?\s+\p{L}/u.test(part));
  if (street > 0) return {
    name: readable(parts.slice(0, street).join(", ")),
    address: readable(parts.slice(street).join(", "), 200),
  };
  const locality = parts.findIndex((part, index) => index > 0 && (
    /\p{L}.*\s\d{4,6}(?:-\d{4})?$/u.test(part) ||
    /^(?:[A-Z]{1,2}-)?\d{4,6}\s+\p{L}/u.test(part)
  ));
  if (locality < 1) return { name: readable(label) };

  const preceding = parts[locality - 1];
  const startsWithStreet = /^\d+\p{L}?\s+|^(?:rue|avenue|av\.?|boulevard|place|route|street)\s+/iu.test(preceding);
  const start = locality > 1 && startsWithStreet ? locality - 1 : locality;
  return {
    name: readable(parts.slice(0, start).join(", ")),
    address: readable(parts.slice(start).join(", "), 200),
  };
}

function decode(value: string) {
  try { return decodeURIComponent(value); } catch { return ""; }
}

function nameFromHandle(handle: string) {
  const words = handle.split(/[_.]+/).filter(Boolean);
  return readable(words.map(word => word[0].toUpperCase() + word.slice(1)).join(" "));
}

export function inspectSource(input: string): SourcePreview {
  const url = toUrl(input);
  const host = url.hostname;
  const path = url.pathname.split("/").filter(Boolean);
  const token = /^[a-z0-9_-]{3,80}$/i;

  if ((host === "maps.app.goo.gl" || host === "share.google") && path.length === 1 && token.test(path[0])) {
    return { platform: "Google Maps", url: `https://${host}/${path[0]}`, name: "", short: true };
  }
  if (host === "goo.gl" && path[0] === "maps" && path.length === 2 && token.test(path[1])) {
    return { platform: "Google Maps", url: `https://goo.gl/maps/${path[1]}`, name: "", short: true };
  }

  const google = googleDomains.has(host.replace(/^(www|maps)\./, ""));
  if (google && (path[0] === "maps" || host.startsWith("maps."))) {
    if (path[1] === "dir" || path[1] === "view" || path[1] === "embed") throw new Error("Open the business listing in Google Maps and copy its share link.");
    const label = decode(path[2] ?? "").replace(/\+/g, " ");
    const query = url.searchParams.get("query") ?? url.searchParams.get("q") ?? "";
    const placeId = url.searchParams.get("query_place_id") ?? "";
    const cid = url.searchParams.get("cid") ?? "";
    const details = placeDetails((path[1] === "place" ? label : "") || query || (path[1] === "search" ? label : ""));
    const hasPoint = path.some(part => part.startsWith("@"));
    if (!details.name && !placeId && !cid && !query && !hasPoint && !path[2]) throw new Error("Open the business listing in Google Maps and copy its share link.");
    const fixed = new URL("https://www.google.com");
    fixed.pathname = path[0] === "maps" ? url.pathname : "/maps";
    for (const key of ["api", "query", "query_place_id", "q", "cid"]) {
      const value = url.searchParams.get(key);
      if (value) fixed.searchParams.set(key, value);
    }
    const feature = url.searchParams.get("ftid") ?? "";
    if (/^0x[\da-f]+:0x[\da-f]+$/i.test(feature)) fixed.searchParams.set("ftid", feature);
    return { platform: "Google Maps", url: fixed.href, ...details, short: false };
  }

  if (instagramHosts.has(host)) {
    const handle = path[0] ?? "";
    if (path.length !== 1 || !validHandle.test(handle) || reservedInstagram.has(handle.toLowerCase())) {
      throw new Error("Paste the Instagram profile link, such as instagram.com/yourbusiness.");
    }
    return { platform: "Instagram", url: `https://www.instagram.com/${handle}/`, name: nameFromHandle(handle), handle, short: false };
  }

  if ((host === "vm.tiktok.com" || host === "vt.tiktok.com") && path.length === 1 && token.test(path[0])) {
    return { platform: "TikTok", url: `https://${host}/${path[0]}/`, name: "", short: true };
  }
  if (tiktokHosts.has(host)) {
    if (path[0] === "t" && path.length === 2 && token.test(path[1])) {
      return { platform: "TikTok", url: `https://www.tiktok.com/t/${path[1]}/`, name: "", short: true };
    }
    const profile = decode(path[0] ?? "");
    const handle = profile.startsWith("@") ? profile.slice(1) : "";
    if (!validHandle.test(handle)) throw new Error("Paste the TikTok profile link, such as tiktok.com/@yourbusiness.");
    return { platform: "TikTok", url: `https://www.tiktok.com/@${handle}`, name: nameFromHandle(handle), handle, short: false };
  }

  const website = publicWebsiteUrl(url.href);
  if (website) return { platform: "Website", url: website.href, name: "", short: false };

  throw new Error(unsupported);
}

export function draftSource(value: string) {
  return value.trim() ? inspectSource(value).url : "";
}

export function googleMapsListing(source: string) {
  try {
    const details = inspectSource(source);
    if (details.platform !== "Google Maps" || details.short) return "";
    const url = new URL(details.url);
    return url.pathname.startsWith("/maps/place/") || url.searchParams.has("query_place_id") || url.searchParams.has("cid") || url.searchParams.has("ftid")
      ? details.url : "";
  } catch {
    return "";
  }
}

export function mapsPin(source: SourcePreview) {
  if (source.platform !== "Google Maps" || source.short) return null;
  const url = new URL(source.url);
  const path = decode(url.pathname);
  const pins = [...path.matchAll(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)(?=!|\/|$)/g)];
  const viewport = path.match(/\/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?=,|\/|$)/);
  const point = pins.at(-1) ?? viewport;
  const latitude = Number(point?.[1]);
  const longitude = Number(point?.[2]);
  return Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 ? { latitude, longitude } : null;
}

export function consistentBusinessName(first: string, second: string) {
  const words = (value: string) => value.normalize("NFKD").toLowerCase()
    .replace(/\p{M}/gu, "").replace(/[’']/g, "").match(/[\p{L}\p{N}]+/gu) ?? [];
  const listing = words(first);
  const website = words(second);
  if (!listing.length || !website.length) return false;
  if (listing.join("") === website.join("")) return true;
  const shorter = listing.length <= website.length ? listing : website;
  const longer = shorter === listing ? website : listing;
  if (shorter.length < 2) return false;
  let next = 0;
  for (const word of longer) {
    if (word === shorter[next]) next++;
    if (next === shorter.length) return true;
  }
  return false;
}
