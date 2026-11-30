import { promises as dns } from "node:dns";
import ipaddr from "ipaddr.js";
import { extractWebsitePage, priceFor } from "./vitrine-website-extract";
import { publicWebsiteUrl, sameWebsite } from "./vitrine-website-url";
import { MAX_MENU_DRAFT_ROWS } from "./vitrine-menu-import";
import type { WebsiteImport } from "./vitrine-website-data";

const redirects = new Set([301, 302, 303, 307, 308]);
const agent = "VitrineImport/1.0";
const limit = 1_600_000;

async function publicAddress(host: string) {
  const responses = await Promise.allSettled([dns.resolve4(host), dns.resolve6(host)]);
  const records = responses.flatMap(result => result.status === "fulfilled" ? result.value : []);
  return records.length > 0 && records.every(record => {
    try { return ipaddr.process(record).range() === "unicast"; }
    catch { return false; }
  });
}

type WebsiteTransport = (url: URL, options: RequestInit) => Promise<Response>;

async function getDocument(url: URL, root: URL, signal: AbortSignal, mode: "robots" | "page" | "image", transport: WebsiteTransport, permitted?: (path: string) => boolean) {
  const robots = mode === "robots";
  const image = mode === "image";
  let href = url;
  for (let hop = 0; hop < 3; hop++) {
    signal.throwIfAborted();
    if (permitted && !permitted(href.pathname)) return null;
    const options: RequestInit = {
      headers: { Accept: robots ? "text/plain" : image ? "image/jpeg,image/png,image/webp" : "text/html,application/xhtml+xml,application/pdf", "User-Agent": agent },
      redirect: "manual",
      signal,
    };
    const response = await transport(href, options);
    if (redirects.has(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      const next = location && publicWebsiteUrl(location, href);
      const canonicalSubdomain = robots && next && next.pathname === "/robots.txt" &&
        next.hostname.endsWith("." + root.hostname.replace(/^www\./, ""));
      if (!next || (!sameWebsite(next, root) && !canonicalSubdomain)) return null;
      href = next;
      continue;
    }
    if (robots && response.status === 404) { await response.body?.cancel(); return { url: href, text: "", bytes: null, type: "text/plain" }; }
    const max = robots ? 128_000 : limit;
    const type = response.headers.get("content-type") ?? "";
    const pdf = mode === "page" && /^application\/pdf/i.test(type);
    const picture = image && /^image\/(?:jpeg|png|webp)(?:;|$)/i.test(type);
    const binary = pdf || picture;
    if (!response.ok || !response.body || !(robots ? /^text\/plain/i.test(type) : image ? picture : pdf || /^(?:text\/html|application\/xhtml\+xml)/i.test(type)) ||
        Number(response.headers.get("content-length")) > max) {
      await response.body?.cancel();
      return null;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let bytes = 0;
    let text = "";
    const parts: Uint8Array[] = [];
    while (true) {
      const result = await reader.read();
      if (result.done) {
        const bytesOut = binary ? new Uint8Array(bytes) : null;
        let offset = 0;
        if (bytesOut) for (const part of parts) { bytesOut.set(part, offset); offset += part.length; }
        return { url: href, text: binary ? "" : text + decoder.decode(), bytes: bytesOut, type: type.split(";")[0] };
      }
      bytes += result.value.byteLength;
      if (bytes > max) { await reader.cancel(); return null; }
      if (binary) parts.push(result.value);
      else text += decoder.decode(result.value, { stream: true });
    }
  }
  return null;
}

function allowedByRobots(text: string, path: string) {
  const groups: { agents: string[]; rules: { allow: boolean; rule: string }[] }[] = [];
  let group = { agents: [] as string[], rules: [] as { allow: boolean; rule: string }[] };
  for (const line of text.split(/\r?\n/)) {
    const value = line.replace(/#.*$/, "").match(/^\s*(user-agent|allow|disallow)\s*:\s*(.*?)\s*$/i);
    if (!value) continue;
    const [, key, field] = value;
    if (key.toLowerCase() === "user-agent") {
      if (group.rules.length) { groups.push(group); group = { agents: [], rules: [] }; }
      group.agents.push(field.toLowerCase());
    } else if (group.agents.length && field && field.length <= 200) {
      group.rules.push({ allow: key.toLowerCase() === "allow", rule: field });
    }
  }
  groups.push(group);
  const named = groups.filter(group => group.agents.includes("vitrineimport"));
  const selected = named.length ? named : groups.filter(group => group.agents.includes("*"));
  const rules = selected.flatMap(group => group.rules).filter(({ rule }) => {
    const whole = rule.endsWith("$");
    const parts = (whole ? rule.slice(0, -1) : rule).split("*").map(part => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return new RegExp("^" + parts.join(".*") + (whole ? "$" : "")).test(path);
  });
  rules.sort((left, right) => right.rule.length - left.rule.length || Number(right.allow) - Number(left.allow));
  return !rules.length || rules[0].allow;
}

async function parsePublicMenuPdf(bytes: Uint8Array, currency: string) {
  const { getDocumentProxy, extractText } = await import("unpdf");
  const pdf = await getDocumentProxy(bytes, { disableFontFace: true, isEvalSupported: false, useWorkerFetch: false });
  try {
    if (pdf.numPages > 12) return { menu: [], currency };
    const { text } = await extractText(pdf);
    const declaredTnd = text.some(page => /(?:prix|tarifs)[^\r\n]{0,60}(?:dinars? tunisiens?|\bTND\b)/i.test(page));
    const unique = new Set<string>();
    const menu: WebsiteImport["menu"] = [];
    for (const page of text) {
      let category = "Menu";
      for (const original of page.split(/\r?\n/)) {
        const line = original.replace(/\s+/g, " ").trim();
        if (/^(starters|appetizers|entrees|sides|mains|desserts|drinks|breakfast|lunch|dinner|entrées|plats|viandes|poissons|antipasti|accompagnements|boissons)$/i.test(line)) {
          category = line[0].toUpperCase() + line.slice(1).toLowerCase();
          continue;
        }
        const explicit = line.match(/^(.{2,100}?)\s*((?:[£€$]\s*\d{1,4}(?:[.,]\d{1,3})?|\d{1,4}(?:[.,]\d{1,3})?\s*(?:TND|DT|EUR|GBP|USD|[£€$])))(?:\s*\((?:V|VE|GF|VG|DF)\))*$/i);
        const match = explicit ?? (declaredTnd ? line.match(/^(.{2,100}?)\s+(\d{1,4}(?:[.,]\d{1,3})?)$/) : null);
        if (!match || /(?:^(?:add|extra|upgrade|from)\b|[£€$]|\d\s*(?:DT|TND|EUR|GBP|USD)\b)/i.test(match[1])) continue;
        const title = match[1].trim();
        if (!explicit && /(?:^|\s)\d+(?:[.,]\d+)?(?:\s|$)/.test(title)) continue;
        const amount = priceFor(explicit ? match[2] : match[2] + " TND", currency, false);
        if (!amount || !/\p{L}/u.test(title) || (menu.length && currency !== amount.currency) || menu.length >= MAX_MENU_DRAFT_ROWS) continue;
        if (title.toUpperCase() === title) {
          const normalized = title.toLowerCase();
          match[1] = normalized[0].toUpperCase() + normalized.slice(1);
        }
        const dedupe = match[1].toLowerCase() + ":" + amount.price;
        if (unique.has(dedupe)) continue;
        unique.add(dedupe);
        currency = amount.currency;
        menu.push({ name: match[1].trim(), price: amount.price, category, details: "" });
      }
    }
    return { menu, currency };
  } finally { await pdf.destroy(); }
}

export async function importPublicWebsite(url: URL, mapsReader?: Pick<Fetcher, "fetch">): Promise<WebsiteImport> {
  const signal = AbortSignal.timeout(12_000);
  const addresses = new Map<string, Promise<boolean>>();
  const transport: WebsiteTransport = async (href, options) => {
    if (mapsReader && href.hostname === "order.online") {
      const endpoint = new URL("https://maps-import.invalid/storefront");
      endpoint.searchParams.set("path", href.pathname);
      return mapsReader.fetch(endpoint.href, options);
    }
    if (!addresses.has(href.hostname)) addresses.set(href.hostname, publicAddress(href.hostname));
    if (!await addresses.get(href.hostname)) return new Response(null, { status: 502 });
    return fetch(href.href, options);
  };
  const robots = await getDocument(new URL("/robots.txt", url), url, signal, "robots", transport);
  const allowed = (path: string) => !!robots && allowedByRobots(robots.text, path);
  if (!robots) throw new Error("This website did not return its access rules. Try a menu file.");
  if (!allowed(url.pathname)) throw new Error("This website does not allow automatic import. Upload its menu or use an export.");
  const canonical = new URL(url.pathname + url.search, robots.url.origin);
  const home = await getDocument(canonical, canonical, signal, "page", transport, allowed);
  if (!home) throw new Error("This website did not return a readable public page.");
  const page = extractWebsitePage(home.text, home.url);
  if (home.bytes) {
    const rows = await parsePublicMenuPdf(home.bytes, "");
    return { ...page, ...rows, menuUrl: home.url.href };
  }
  const gallery = page.photos.length < 4 ? page.galleryLinks.slice(0, 1) : [];
  const candidates = [...new Set([...page.menuLinks.slice(0, 3), ...(!page.menu.length && !page.menuImages.length && home.url.pathname !== "/" ? [home.url.origin + "/"] : []), ...page.reviewLinks.slice(0, 1), ...gallery])]
    .map(href => new URL(href)).filter(candidate => allowed(candidate.pathname));

  const results = await Promise.allSettled(candidates.map(async candidate => {
    const result = await getDocument(candidate, home.url, signal, "page", transport, allowed);
    if (!result) return null;
    if (!result.bytes) return { ...extractWebsitePage(result.text, result.url, page.name, page.currency), fromGallery: gallery.includes(candidate.href) };
    const rows = await parsePublicMenuPdf(result.bytes, page.currency);
    return { ...page, ...rows, menuUrl: result.url.href, photos: [], reviews: [], fromGallery: false };
  }));
  const pages = [page, ...results.flatMap(result => result.status === "fulfilled" && result.value ? [result.value] : [])];
  const menu = pages.reduce((previous, current) => current.menu.length > previous.menu.length ? current : previous, page);
  const orderingLink = pages.find(result => result.orderingLink)?.orderingLink;
  const reviewHosts = new Set<string>();
  const photos = [...pages.filter(result => "fromGallery" in result && result.fromGallery), ...pages]
    .flatMap(result => result.photos).filter((photo, i, all) => all.findIndex(item => item.url === photo.url) === i).slice(0, 5);
  const reviews = pages.flatMap(result => result.reviews).filter(review => {
    if (reviewHosts.has(review.excerpt)) return false;
    reviewHosts.add(review.excerpt);
    return true;
  }).slice(0, 3);
  let menuImage: WebsiteImport["menuImage"];
  const menuPages = [...new Set(pages.flatMap(result => result.menuImages))].filter(href => allowed(new URL(href).pathname)).slice(0, 8);
  if (!menu.menu.length) {
    const candidate = menuPages[0];
    if (candidate) {
      const image = await getDocument(new URL(candidate), home.url, signal, "image", transport, allowed).catch(() => null);
      if (image?.bytes) menuImage = { url: image.url.href, data: Buffer.from(image.bytes).toString("base64"), type: image.type };
    }
  }
  return {
    source: page.source,
    mapsCid: page.mapsCid,
    name: page.name,
    address: page.address,
    phone: page.phone,
    description: page.description,
    currency: menu.currency || "TND",
    menu: menu.menu,
    menuUrl: menu.menuUrl || menuImage?.url || menuPages[0] || page.menuLinks[0] || "",
    menuPages: menuPages.length ? menuPages : undefined,
    menuImage,
    photos,
    reviews,
    reviewUrl: reviews[0]?.source || page.reviewLinks[0] || "",
    orderingLink,
  };
}
