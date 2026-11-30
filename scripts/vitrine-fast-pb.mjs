/**
 * Vitrine Fast Direct HTTP PB Maps Extractor + Proxy Pool Engine
 *
 * Runs inside any Vitrine Fetcher Node (Node.js 22+) with ZERO browser overhead:
 * - Resolves Google Maps short links (maps.app.goo.gl, goo.gl/maps, g.page, g.co/kgs, share.google)
 * - Extracts full 22-field Google Maps place payload in ~300-400 ms via /maps/preview/place PB
 * - Falls back to HTML preload link & APP_INITIALIZATION_STATE balanced JSON scanner
 * - Supports optional operator-configured HTTP proxy pool (VITRINE_PROXY_URLS) via undici ProxyAgent
 *   with round-robin rotation and per-proxy cooldown on 429/5xx
 */

const GOOGLE_ORIGIN = "https://www.google.com";
const GOOGLE_SOCS_COOKIE =
  "SOCS=CAESHAgBEhJnd3NfMjAyMzA4MTAtMF9SQzIaAmVuIAEaBgiAo_CmBg";
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_GOOGLE_BYTES = 2_000_000;

const HEADER_PROFILES = [
  {
    ua: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    lang: "fr-TN,fr;q=0.9,en-US;q=0.8,en;q=0.7,ar;q=0.6",
  },
  {
    ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    lang: "en-US,en;q=0.9,fr;q=0.8,ar;q=0.6",
  },
  {
    ua: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
    lang: "fr,en;q=0.9,ar;q=0.7",
  },
];

let profileCursor = 0;

function nextHeaderProfile() {
  const profile = HEADER_PROFILES[profileCursor % HEADER_PROFILES.length];
  profileCursor = (profileCursor + 1) % HEADER_PROFILES.length;
  return profile;
}

const list = (v) => (Array.isArray(v) ? v : []);
const str = (v) => (typeof v === "string" ? v.trim() : "");
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const field = (v, ...path) => path.reduce((p, i) => list(p)[i], v);

function unwrapGoogleRedirectUrl(raw) {
  const s = str(raw);
  if (!s) return "";
  if (s.startsWith("/url?")) {
    try {
      const u = new URL(s, GOOGLE_ORIGIN);
      return (u.searchParams.get("q") || u.searchParams.get("url") || "").trim();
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

function classifySocial(socials, rawUrl, asOrdering = false) {
  const unwrapped = unwrapGoogleRedirectUrl(rawUrl);
  if (!unwrapped || unwrapped.length > 2048) return undefined;
  let parsed;
  try {
    parsed = new URL(unwrapped.replace(/^http:/i, "https:"));
  } catch {
    return undefined;
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) {
    return undefined;
  }
  const host = parsed.hostname.toLowerCase();
  if (host === "instagram.com" || host.endsWith(".instagram.com") || host === "instagr.am") {
    socials.instagram ||= parsed.href;
    return undefined;
  }
  if (host === "tiktok.com" || host.endsWith(".tiktok.com")) {
    socials.tiktok ||= parsed.href;
    return undefined;
  }
  if (host === "facebook.com" || host.endsWith(".facebook.com") || host === "fb.com" || host === "fb.me") {
    socials.facebook ||= parsed.href;
    return undefined;
  }
  if (host === "wa.me" || host === "api.whatsapp.com" || host === "chat.whatsapp.com" || host === "whatsapp.com") {
    socials.whatsapp ||= parsed.href;
    return undefined;
  }
  if (
    /(?:^|\.)(?:linktr\.ee|taplink\.ws|beacons\.ai|lnksy\.me|me-qr\.com|bio\.site|heylink\.me|canva\.site|menuqrcode\.tn|digiresto\.tn|ola\.click)$/i.test(
      host,
    )
  ) {
    socials.linkinbio ||= parsed.href;
    return parsed.href;
  }
  if (asOrdering) {
    const cur = socials.orderingUrls ?? [];
    if (!cur.includes(parsed.href)) socials.orderingUrls = [...cur, parsed.href];
  } else {
    socials.website ||= parsed.href;
  }
  return parsed.href;
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function parseOpeningHours(place203) {
  const rows = list(field(place203, 0));
  const out = [];
  const seen = new Set();
  for (const row of rows) {
    const r = list(row);
    const dayRaw = typeof r[1] === "number" ? r[1] : null;
    if (dayRaw === null || dayRaw < 1 || dayRaw > 7) continue;
    const day = dayRaw % 7;
    const slots = list(r[3]);
    let added = false;
    for (const slot of slots) {
      const s = list(slot);
      const pair = Array.isArray(s[1]) && Array.isArray(s[1][0]) ? list(s[1]) : [];
      if (pair.length >= 2) {
        const o = list(pair[0]);
        const c = list(pair[1]);
        const oh = num(o[0]);
        const om = num(o[1]) ?? 0;
        const ch = num(c[0]);
        const cm = num(c[1]) ?? 0;
        if (oh !== null && ch !== null && oh >= 0 && oh <= 23 && ch >= 0 && ch <= 24) {
          const open = `${pad2(oh)}:${pad2(om)}`;
          const close = ch === 24 && cm === 0 ? "24:00" : `${pad2(ch)}:${pad2(cm)}`;
          const key = `${day}:${open}:${close}`;
          if (!seen.has(key)) {
            seen.add(key);
            out.push({ day, open, close });
            added = true;
          }
        }
      }
    }
    if (!added && r.some((el) => typeof el === "string" && /closed|ferm[eé]|مغلق/i.test(el))) {
      const key = `${day}:closed`;
      if (!seen.has(key)) {
        seen.add(key);
        out.push({ day, open: "", close: "", closed: true });
      }
    }
  }
  return out;
}

function scanStrings(node, out, depth = 0, limit = 80) {
  if (depth > 8 || out.length >= limit || node == null) return;
  if (typeof node === "string") {
    const cleaned = node.trim();
    if (cleaned) out.push(cleaned);
    return;
  }
  if (Array.isArray(node)) {
    for (const child of node) {
      if (out.length >= limit) break;
      scanStrings(child, out, depth + 1, limit);
    }
  }
}

export function parseFastPlacePayload(placeRaw, sourceHref) {
  if (!Array.isArray(placeRaw)) return null;
  const place = placeRaw;
  const name = str(place[11]);
  if (!name) return null;

  const addressLines = list(place[2])
    .filter((line) => typeof line === "string" && line.trim())
    .map((line) => line.trim())
    .join(", ");
  const address = str(place[39]) || addressLines;

  const ratingRaw = num(field(place, 4, 7));
  const rating = ratingRaw !== null && ratingRaw >= 0 && ratingRaw <= 5 ? ratingRaw : null;
  const reviewCountRaw = num(field(place, 4, 8));
  const reviewCount =
    reviewCountRaw !== null && Number.isInteger(reviewCountRaw) && reviewCountRaw >= 0
      ? reviewCountRaw
      : null;
  const priceLevel = str(field(place, 4, 2)) || undefined;

  const latRaw = num(field(place, 9, 2));
  const lngRaw = num(field(place, 9, 3));
  const validGeo =
    latRaw !== null &&
    lngRaw !== null &&
    Math.abs(latRaw) <= 90 &&
    Math.abs(lngRaw) <= 180 &&
    !(latRaw === 0 && lngRaw === 0);

  const featureIdCandidate = str(place[10]);
  const featureId = /^0x[\da-f]+:0x[\da-f]+$/i.test(featureIdCandidate)
    ? featureIdCandidate
    : undefined;
  let cid;
  if (featureId) {
    try {
      cid = BigInt(featureId.split(":")[1]).toString();
    } catch {
      cid = undefined;
    }
  }

  const categories = [
    ...new Set(
      list(place[13])
        .filter((c) => typeof c === "string" && c.trim())
        .map((c) => c.trim()),
    ),
  ];

  const placeIdCandidate = str(place[78]);
  const placeId = /^[A-Za-z0-9_-]{10,200}$/.test(placeIdCandidate)
    ? placeIdCandidate
    : undefined;

  const ownerDesc = str(field(place, 154, 0, 0));
  const editorialDesc = str(field(place, 32, 1, 1)) || str(field(place, 32, 1, 0));
  const description = (ownerDesc || editorialDesc || "").slice(0, 2000) || undefined;
  const phone = str(field(place, 178, 0, 0)) || str(field(place, 178, 0, 3));
  const hours = parseOpeningHours(place[203]);

  const socialLinks = {};
  const websiteCandidate = classifySocial(socialLinks, field(place, 7, 0), false);
  const rawMenuUrl = unwrapGoogleRedirectUrl(field(place, 38, 0));
  if (rawMenuUrl) classifySocial(socialLinks, rawMenuUrl, false);

  const preferredOrders = list(field(place, 75, 0, 1, 2));
  const providers = preferredOrders.length
    ? preferredOrders
    : list(field(place, 75, 0, 0, 2));
  const orderUrls = [];
  for (const provider of providers) {
    const unwrapped = unwrapGoogleRedirectUrl(field(provider, 1, 2, 0));
    if (!unwrapped) continue;
    if (!orderUrls.includes(unwrapped)) orderUrls.push(unwrapped);
    classifySocial(socialLinks, unwrapped, true);
  }

  const extendedStrings = [];
  scanStrings(place[190], extendedStrings, 0, 80);
  scanStrings(place[122], extendedStrings, 0, 60);
  for (const candidate of extendedStrings) {
    if (/^https?:\/\//i.test(candidate)) {
      classifySocial(socialLinks, candidate, false);
    }
  }

  const reviews = [];
  const seenReviews = new Set();
  for (const row of list(field(place, 175, 9, 0, 0))) {
    const review = field(row, 0, 2, 15, 0, 0);
    if (typeof review !== "string" || !review.trim()) continue;
    const excerpt = review.trim().replace(/\s+/g, " ").slice(0, 220);
    if (!seenReviews.has(excerpt)) {
      seenReviews.add(excerpt);
      reviews.push(excerpt);
      if (reviews.length >= 3) break;
    }
  }

  const photoUrls = [
    ...new Set(
      [37, 51, 72]
        .flatMap((idx) => list(field(place, idx, 0)).map((row) => field(row, 6, 0)))
        .filter((u) => typeof u === "string" && u.startsWith("https://")),
    ),
  ];

  return {
    name,
    source: sourceHref,
    address,
    phone,
    website: websiteCandidate || socialLinks.website || "",
    menuUrl: rawMenuUrl || undefined,
    orderUrls: orderUrls.slice(0, 5),
    rating,
    reviewCount,
    priceLevel,
    latitude: validGeo ? latRaw : undefined,
    longitude: validGeo ? lngRaw : undefined,
    featureId,
    cid,
    placeId,
    categories,
    description,
    hours: hours.length ? hours : undefined,
    socialLinks,
    reviews,
    photoUrls: photoUrls.slice(0, 5),
    galleryUrls: photoUrls.slice(0, 24),
  };
}

/**
 * Operator-configured HTTP/HTTPS Proxy Pool (VITRINE_PROXY_URLS)
 */
export class ProxyPool {
  constructor(rawProxyUrls) {
    const listRaw = Array.isArray(rawProxyUrls)
      ? rawProxyUrls
      : typeof rawProxyUrls === "string"
        ? rawProxyUrls.split(/[\s,;]+/)
        : [];
    this.proxies = [];
    const seen = new Set();
    for (const item of listRaw) {
      const trimmed = item.trim();
      if (!trimmed) continue;
      try {
        const u = new URL(trimmed);
        if (u.protocol === "http:" || u.protocol === "https:") {
          if (!seen.has(u.href)) {
            seen.add(u.href);
            this.proxies.push({ url: u.href, cooldownUntil: 0, agent: null });
          }
        }
      } catch {
        // Ignore invalid proxy URL
      }
    }
    this.cursor = 0;
    this.ProxyAgentCtor = null;
    this.undiciLoaded = false;
  }

  get size() {
    return this.proxies.length;
  }

  async ensureUndici() {
    if (this.undiciLoaded) return this.ProxyAgentCtor;
    this.undiciLoaded = true;
    try {
      const mod = await import("undici");
      this.ProxyAgentCtor = mod?.ProxyAgent ?? null;
    } catch {
      this.ProxyAgentCtor = null;
    }
    return this.ProxyAgentCtor;
  }

  pickEntry() {
    if (this.proxies.length === 0) return null;
    const now = Date.now();
    for (let i = 0; i < this.proxies.length; i++) {
      const idx = (this.cursor + i) % this.proxies.length;
      const candidate = this.proxies[idx];
      if (candidate.cooldownUntil <= now) {
        this.cursor = (idx + 1) % this.proxies.length;
        return candidate;
      }
    }
    // All cooling -> pick the one with shortest remaining cooldown
    const sorted = [...this.proxies].sort((a, b) => a.cooldownUntil - b.cooldownUntil);
    return sorted[0];
  }

  markRateLimited(entry, cooldownMs = 30_000) {
    if (!entry) return;
    entry.cooldownUntil = Date.now() + cooldownMs;
  }

  async getDispatcher(entry) {
    if (!entry) return undefined;
    const Ctor = await this.ensureUndici();
    if (!Ctor) return undefined;
    if (!entry.agent) {
      entry.agent = new Ctor(entry.url);
    }
    return entry.agent;
  }
}

function isAllowedGoogleHost(hostname) {
  const h = hostname.toLowerCase();
  return (
    h === "maps.app.goo.gl" ||
    h === "goo.gl" ||
    h === "g.page" ||
    h === "g.co" ||
    h === "share.google" ||
    /^consent\.google\.(?:com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2,3})$/i.test(h) ||
    /^(?:(?:www|maps|m|mobile)\.)?google\.(?:com|co\.[a-z]{2}|com\.[a-z]{2}|[a-z]{2,3})$/i.test(
      h,
    )
  );
}

async function fetchWithOptionalProxy(url, init, proxyPool, fetchImpl) {
  const maxAttempts = Math.min(Math.max(1, proxyPool?.size ?? 1), 3);
  let lastResponse = null;

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const entry = proxyPool?.pickEntry() ?? null;
    const dispatcher = await proxyPool?.getDispatcher(entry);
    const reqInit = dispatcher ? { ...init, dispatcher } : init;
    try {
      const res = await fetchImpl(url, reqInit);
      if (res.status === 429 && entry && attempt + 1 < maxAttempts) {
        await res.body?.cancel().catch(() => {});
        proxyPool.markRateLimited(entry);
        lastResponse = res;
        continue;
      }
      return res;
    } catch (err) {
      if (entry && attempt + 1 < maxAttempts) {
        proxyPool.markRateLimited(entry, 15_000);
        continue;
      }
      throw err;
    }
  }
  return lastResponse;
}

async function resolveShortGoogleUrl(initialUrl, signal, proxyPool, fetchImpl) {
  let current = initialUrl;
  const seen = new Set();
  const profile = nextHeaderProfile();

  for (let hop = 0; hop < 6; hop++) {
    if (signal?.aborted) break;
    if (seen.has(current.href) || !isAllowedGoogleHost(current.hostname)) break;
    seen.add(current.href);

    if (/^consent\.google\./i.test(current.hostname)) {
      const cont = current.searchParams.get("continue");
      if (cont && /^https?:\/\//i.test(cont)) {
        try {
          current = new URL(cont);
          continue;
        } catch {
          break;
        }
      }
      break;
    }

    const isShort =
      current.hostname === "maps.app.goo.gl" ||
      current.hostname === "goo.gl" ||
      current.hostname === "g.page" ||
      current.hostname === "g.co" ||
      current.hostname === "share.google";
    if (!isShort) break;

    const res = await fetchWithOptionalProxy(
      current.href,
      {
        method: "GET",
        redirect: "manual",
        signal,
        headers: {
          "User-Agent": profile.ua,
          "Accept-Language": profile.lang,
          Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
          Cookie: GOOGLE_SOCS_COOKIE,
        },
      },
      proxyPool,
      fetchImpl,
    );
    if (!res) break;
    if (REDIRECT_STATUSES.has(res.status)) {
      const loc = res.headers.get("location");
      await res.body?.cancel().catch(() => {});
      if (!loc) break;
      try {
        current = new URL(loc, current);
        continue;
      } catch {
        break;
      }
    }
    await res.body?.cancel().catch(() => {});
    break;
  }

  return current;
}

function buildDirectPbUrl(ftid, coords) {
  const lat = coords?.lat ?? 36.8065;
  const lng = coords?.lng ?? 10.1815;
  const pb = `!1m13!1s${ftid}!3m8!1m3!1d3000!2d${lng}!3d${lat}!3m2!1i1024!2i768!4f13.1!4m2!3d${lat}!4d${lng}!12m4!2m3!1i360!2i120!4i8!13m57!2m2!1i203!2i100!3m2!2i10!5b1!6m6!1m2!1i86!2i86!1m2!1i408!2i240!7m33!1m3!1e1!2b0!3e3!1m3!1e2!2b1!3e2!1m3!1e2!2b0!3e3!1m3!1e8!2b0!3e3!1m3!1e10!2b0!3e3!1m3!1e10!2b1!3e2!1m3!1e10!2b0!3e4!1m3!1e9!2b1!3e2!2b1!9b0!15m8!1m7!1m2!1m1!1e2!2m2!1i195!2i195!3i20`;
  const url = new URL("/maps/preview/place", GOOGLE_ORIGIN);
  url.searchParams.set("authuser", "0");
  url.searchParams.set("hl", "en");
  url.searchParams.set("pb", pb);
  return url;
}

function buildMapsSearchTbmUrl(query, coords) {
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

function parsePbBody(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const body = trimmed.startsWith(")]}'") ? trimmed.slice(4) : trimmed;
  try {
    const parsed = JSON.parse(body);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function extractAppInitState(html) {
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

function extractPlaceFromAppInit(html, sourceHref) {
  const state = extractAppInitState(html);
  if (!state) return null;
  const strings = [];
  scanStrings(state, strings, 0, 200);
  for (const raw of strings) {
    if (!raw.startsWith(")]}'")) continue;
    const parsed = parsePbBody(raw);
    if (!parsed) continue;
    const direct = parseFastPlacePayload(parsed[6], sourceHref);
    if (direct) return direct;
    const rows = list(field(parsed, 0, 1));
    for (const row of rows) {
      const candidate = parseFastPlacePayload(field(row, 14), sourceHref);
      if (candidate) return candidate;
    }
  }
  return null;
}

async function readBounded(response) {
  if (!response?.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let size = 0;
  let out = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return out + decoder.decode();
      size += value.byteLength;
      if (size > MAX_GOOGLE_BYTES) {
        await reader.cancel().catch(() => {});
        return out;
      }
      out += decoder.decode(value, { stream: true });
    }
  } catch {
    await reader.cancel().catch(() => {});
    return out;
  }
}

export async function fastLookupMapsPlace(initialUrl, signal, opts = {}) {
  const fetchImpl = opts.fetch ?? globalThis.fetch;
  const proxyPool = opts.proxyPool ?? null;
  const profile = nextHeaderProfile();

  const resolvedUrl = await resolveShortGoogleUrl(
    initialUrl,
    signal,
    proxyPool,
    fetchImpl,
  );
  if (!isAllowedGoogleHost(resolvedUrl.hostname)) return null;

  let decodedPath = resolvedUrl.pathname;
  try {
    decodedPath = decodeURIComponent(resolvedUrl.pathname);
  } catch {
    // Keep raw pathname
  }

  const feature =
    decodedPath.match(/!1s(0x[\da-f]+:0x[\da-f]+)/i)?.[1] ||
    resolvedUrl.searchParams.get("ftid") ||
    null;
  const cidParam = resolvedUrl.searchParams.get("cid");
  const derivedFtid =
    feature && /^0x[\da-f]+:0x[\da-f]+$/i.test(feature)
      ? feature
      : cidParam && /^\d{5,25}$/.test(cidParam)
        ? `0x0:0x${BigInt(cidParam).toString(16)}`
        : null;

  const pinMatch = decodedPath.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
  const vpMatch = decodedPath.match(/\/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  const pt = pinMatch ?? vpMatch;
  const coords = pt ? { lat: Number(pt[1]), lng: Number(pt[2]) } : null;

  // Fast Path A: Direct /maps/preview/place PB lookup (1 single lightweight request, ~350 ms!)
  if (derivedFtid && !signal?.aborted) {
    const directUrl = buildDirectPbUrl(derivedFtid, coords);
    const pbRes = await fetchWithOptionalProxy(
      directUrl.href,
      {
        method: "GET",
        redirect: "manual",
        signal,
        headers: {
          "User-Agent": profile.ua,
          Accept: "*/*",
          "Accept-Language": profile.lang,
          Referer: "https://www.google.com/maps/",
          Cookie: GOOGLE_SOCS_COOKIE,
        },
      },
      proxyPool,
      fetchImpl,
    ).catch(() => null);

    if (pbRes?.ok) {
      const body = await readBounded(pbRes);
      const json = parsePbBody(body);
      const place = json ? parseFastPlacePayload(json[6], resolvedUrl.href) : null;
      if (place) return place;
    } else if (pbRes) {
      await pbRes.body?.cancel().catch(() => {});
    }
  }

  // Fast Path B: HTML shell -> /maps/preview/place preload link or APP_INITIALIZATION_STATE
  if (!signal?.aborted) {
    const htmlRes = await fetchWithOptionalProxy(
      resolvedUrl.href,
      {
        method: "GET",
        redirect: "follow",
        signal,
        headers: {
          "User-Agent": profile.ua,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
          "Accept-Language": profile.lang,
          Cookie: GOOGLE_SOCS_COOKIE,
        },
      },
      proxyPool,
      fetchImpl,
    ).catch(() => null);

    if (htmlRes?.ok) {
      const html = await readBounded(htmlRes);
      const match = html.match(/href\s*=\s*["'](\/maps\/preview\/place\?[^"']+)["']/i);
      if (match?.[1]) {
        const previewUrl = new URL(match[1].replace(/&amp;/g, "&"), GOOGLE_ORIGIN);
        const pbRes = await fetchWithOptionalProxy(
          previewUrl.href,
          {
            method: "GET",
            redirect: "manual",
            signal,
            headers: {
              "User-Agent": profile.ua,
              Accept: "*/*",
              "Accept-Language": profile.lang,
              Referer: "https://www.google.com/maps/",
              Cookie: GOOGLE_SOCS_COOKIE,
            },
          },
          proxyPool,
          fetchImpl,
        ).catch(() => null);
        if (pbRes?.ok) {
          const body = await readBounded(pbRes);
          const json = parsePbBody(body);
          const place = json ? parseFastPlacePayload(json[6], resolvedUrl.href) : null;
          if (place) return place;
        } else if (pbRes) {
          await pbRes.body?.cancel().catch(() => {});
        }
      }
      const appInitPlace = extractPlaceFromAppInit(html, resolvedUrl.href);
      if (appInitPlace) return appInitPlace;
    } else if (htmlRes) {
      await htmlRes.body?.cancel().catch(() => {});
    }
  }

  // Fast Path C: Live /search?tbm=map PB lookup (works for /maps/search/..., ?q=..., or place name slug)
  const searchQuery = (
    resolvedUrl.searchParams.get("query") ||
    resolvedUrl.searchParams.get("q") ||
    (decodedPath.startsWith("/maps/search/")
      ? decodedPath.slice("/maps/search/".length).split("/")[0].replace(/\+/g, " ")
      : decodedPath.startsWith("/maps/place/")
        ? decodedPath.slice("/maps/place/".length).split("/")[0].replace(/\+/g, " ")
        : "")
  ).trim();

  if (
    searchQuery &&
    !/^-?\d+(?:\.\d+)?\s*,\s*-?\d+(?:\.\d+)?$/.test(searchQuery) &&
    !signal?.aborted
  ) {
    const tbmUrl = buildMapsSearchTbmUrl(searchQuery, coords);
    const tbmRes = await fetchWithOptionalProxy(
      tbmUrl.href,
      {
        method: "GET",
        redirect: "manual",
        signal,
        headers: {
          "User-Agent": profile.ua,
          Accept: "*/*",
          "Accept-Language": profile.lang,
          Referer: "https://www.google.com/maps/",
          Cookie: GOOGLE_SOCS_COOKIE,
        },
      },
      proxyPool,
      fetchImpl,
    ).catch(() => null);

    if (tbmRes?.ok) {
      const body = await readBounded(tbmRes);
      const json = parsePbBody(body);
      const rows = json ? list(field(json, 0, 1)) : [];
      for (const row of rows) {
        const candidate = parseFastPlacePayload(field(row, 14), resolvedUrl.href);
        if (!candidate) continue;
        if (derivedFtid && candidate.featureId) {
          const [expL, expR] = derivedFtid.toLowerCase().split(":");
          const [actL, actR] = candidate.featureId.toLowerCase().split(":");
          if (expR !== actR || (expL !== "0x0" && actL !== "0x0" && expL !== actL)) {
            continue;
          }
        }
        return candidate;
      }
    } else if (tbmRes) {
      await tbmRes.body?.cancel().catch(() => {});
    }
  }

  return null;
}
