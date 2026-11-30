const google = "https://www.google.com";
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
function field(value: unknown, ...path: number[]): unknown {
  return path.reduce<unknown>((parent, index) => list(parent)[index], value);
}

async function readPage(url: URL, signal: AbortSignal) {
  const response = await fetch(url, { redirect: "manual", signal, headers: { "Accept-Language": "en" } });
  if (!response.ok || !response.body) { await response.body?.cancel(); return ""; }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let body = "";
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) return body + decoder.decode();
    size += chunk.value.length;
    if (size > 2_000_000) { await reader.cancel(); return ""; }
    body += decoder.decode(chunk.value, { stream: true });
  }
}

export async function readPublicPlace(source: string, signal: AbortSignal) {
  const url = new URL(source);
  if (url.origin !== google || !/^\/maps(?:\/|$)/.test(url.pathname)) return null;
  const feature = decodeURIComponent(url.pathname).match(/!1s(0x[\da-f]+:0x[\da-f]+)/i)?.[1] || url.searchParams.get("ftid");
  const pages = [url];
  if (feature && /^0x[\da-f]+:0x[\da-f]+$/i.test(feature)) {
    const cid = BigInt(feature.split(":")[1]).toString();
    pages.push(new URL("/maps?cid=" + cid, google));
  }
  for (const page of pages) {
    signal.throwIfAborted();
    const attempt = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
    const place = await readPlacePage(page, url, feature, attempt).catch(() => null);
    if (place) return place;
  }
  return null;
}

async function readPlacePage(page: URL, url: URL, feature: string | null, signal: AbortSignal) {
  const html = await readPage(page, signal);
  const href = html.match(/<link\b[^>]*?\bhref=["'](\/maps\/preview\/place\?[^"']+)["']/i)?.[1];
  if (!href) return null;
  const details = new URL(href.replace(/&amp;/g, "&"), google);
  const payload = details.searchParams.get("pb");
  if (payload?.includes("!3m2!2i4!5b1")) details.searchParams.set("pb", payload.replace("!3m2!2i4!5b1", "!3m2!2i10!5b1"));
  const raw = await readPage(details, signal);
  if (!raw.startsWith(")]}'")) return null;
  const place = JSON.parse(raw.slice(4))[6];
  if (!Array.isArray(place) || typeof place[11] !== "string") return null;
  if (feature && feature !== place[10]) return null;
  if (url.searchParams.has("query_place_id") && url.searchParams.get("query_place_id") !== place[78]) return null;
  const cid = url.searchParams.get("cid");
  if (cid && (!/^0x[\da-f]+:0x[\da-f]+$/i.test(place[10]) || BigInt(place[10].split(":")[1]).toString() !== cid)) return null;
  const reviews = list(field(place, 175, 9, 0, 0)).flatMap(row => {
    const review = field(row, 0, 2, 15, 0, 0);
    if (typeof review !== "string" || !review.trim()) return [];
    const words = review.trim().split(/\s+/);
    return [words.slice(0, 8).join(" ") + (words.length > 8 ? "…" : "")];
  });
  const photoUrls = [37, 51].flatMap(index => list(field(place, index, 0)).map(row => field(row, 6, 0)));
  const menuWords = /\b(?:menus?|carte|tarifs?|price lists?)\b|قائمة|الأسعار/iu;
  const candidates: { url: string; priority: number }[] = [];
  function addPhoto(row: unknown, review = "") {
    const url = field(row, 6, 0);
    if (typeof url !== "string") return;
    const caption = [field(row, 6, 1), field(row, 20)].filter(value => typeof value === "string").join(" ");
    const priority = menuWords.test(caption) ? 2 : menuWords.test(review) ? 1 : 0;
    candidates.push({ url, priority });
  }
  for (const index of [51, 37, 72]) for (const row of list(field(place, index, 0))) addPhoto(row);
  for (const review of list(field(place, 175, 9, 0, 0))) {
    const comment = field(review, 0, 2, 15, 0, 0);
    for (const attachment of list(field(review, 0, 2, 2))) {
      addPhoto(field(attachment, 1), typeof comment === "string" ? comment : "");
    }
  }
  const galleryUrls = candidates.sort((a, b) => b.priority - a.priority).map(photo => photo.url);
  const site = field(place, 7, 0);
  const website = typeof site === "string" && site.startsWith("/url?") ? new URL(site, google).searchParams.get("q") : site;
  const preferredOrders = list(field(place, 75, 0, 1, 2));
  const providers = preferredOrders.length ? preferredOrders : list(field(place, 75, 0, 0, 2));
  const orderUrls = providers.map(provider => field(provider, 1, 2, 0));
  return { featureId: place[10], menuUrl: field(place, 38, 0), orderUrls, source: url.href, name: place[11], address: place[39], phone: field(place, 178, 0, 0), website,
    rating: field(place, 4, 7), reviewCount: field(place, 4, 8), reviews, photoUrls, galleryUrls, galleryTotal: field(place, 37, 1) };
}
