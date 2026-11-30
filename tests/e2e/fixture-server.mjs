/**
 * Deterministic, 100% offline local `node:http` fixture server + `createFixtureTransport()`.
 *
 * Uses ONLY Node 22 built-in modules (`node:http`, `node:url`) + sibling E2E helpers.
 * ZERO imports from `lib/`, `app/`, `db/`, or third-party packages.
 */

import http from "node:http";
import {
  buildMinimalMenuPdf,
  MINIMAL_JPEG_BUFFER,
} from "./lib/pdf-builder.mjs";
import {
  ALL_FIXTURE_VENUES,
  CORE_FIXTURE_VENUES,
  ANTI_BYPASS_SENTINELS,
  buildPlacePbResponse,
  buildSearchPbResponse,
} from "./lib/tunisia-fixtures.mjs";

export { buildMinimalMenuPdf, MINIMAL_JPEG_BUFFER };

// Pre-build realistic binary PDF 1.4 fixtures once at module load
const PDF_CAFE_EL_ALI = buildMinimalMenuPdf([
  [
    "CAFE EL ALI - MEDINA DE TUNIS",
    "Entrees",
    "Brik au thon - 8.5 DT",
    "Salade Mechouia - 11 DT",
    "Plats Tunisiens",
    "Ojja Merguez - 22.5 DT",
    "Couscous Agneau - 34.5 DT",
    "Boissons",
    "The aux pignons - 7.5 DT",
    "Cafe Turc - 4 DT",
  ],
]);

const PDF_BISTRO_CARTHAGE = buildMinimalMenuPdf([
  [
    "BISTRO CARTHAGE - CARTE 2026",
    "Entrees",
    "Brik au thon - 9 DT",
    "Salade Mechouia - 11.5 DT",
    "Plats Principaux",
    "Couscous Poisson - 38 DT",
    "Ojja Fruits de Mer - 32 DT",
    "Boissons",
    "The aux pignons - 7 DT",
    "Citronnade Fraiche - 5 DT",
  ],
]);

const PDF_LE_PIRATE = buildMinimalMenuPdf([
  [
    "RESTAURANT LE PIRATE - SOUSSE",
    "Entrees",
    "Salade Tunisienne - 9.5 DT",
    "Brik Crevettes - 12 DT",
    "Poissons et Grillades",
    "Calamar Grille - 28 DT",
    "Couscous Merou - 42 DT",
    "Daurade Royale - Selon arrivage",
  ],
]);

const PDF_DAR_EL_JELD_DRIVE = buildMinimalMenuPdf([
  [
    "MENU DAR EL JELD - EDITION 2026",
    "Pizzas Artisanales",
    "Pizza Margherita - Moyenne 14.5 DT / Grande 19 DT",
    "Pizza Tonnara - Moyenne 15.5 DT / Grande 21 DT",
    "Plats Tunisiens",
    "Couscous Agneau - 35 DT",
    "Ojja Merguez - 18.5 DT",
    "Cafes et Thes",
    "Express - 2.5 DT",
    "Capucin - 3.2 DT",
    "The aux pignons - 8.5 DT",
  ],
]);

const PDF_DAR_ZARROUK = buildMinimalMenuPdf([
  [
    "DAR ZARROUK - SIDI BOU SAID",
    "Entrees",
    "Brik a l'oeuf - 8 DT",
    "Salade Mechouia - 10.5 DT",
    "Plats",
    "Couscous Royal - 39 DT",
    "Riz Djerbien - 26 DT",
  ],
]);

const PDF_CAFE_NATTES = buildMinimalMenuPdf([
  [
    "CAFE DES NATTES - DJERBA",
    "Cafes",
    "Express - 2.5 DT",
    "Direct - 4 DT",
    "Cafe Turc - 4 DT",
    "Thes",
    "The a la menthe - 5 DT",
    "Bambalouni - 4 DT",
  ],
]);

// Deterministic OCR fixture transcripts keyed by image URL substrings
export const FIXTURE_OCR_TEXT_MAP = Object.freeze({
  "AF1QipGrassMenuBoard01": [
    "ENTREE",
    "Brik au thon 8.5 DT",
    "Salade Mechouia 11 DT",
    "NOS OJJAS",
    "Ojja Merguez 16.5 DT",
    "CAFES & BOISSONS",
    "Cafe Turc 4 DT",
    "Capucin 3.2 DT",
    "The aux pignons 8.5 DT",
  ].join("\n"),
  "AF1QipGpsMenuBoard02": [
    "PLATS TUNISIENS",
    "Couscous Agneau 32 DT",
    "Lablabi 6.5 DT",
    "DESSERTS",
    "Bambalouni 2.5 DT",
  ].join("\n"),
  "AF1QipBizerteMenuBoard": [
    "CAFES",
    "Express 2.5 DT",
    "Capucin 3.2 DT",
    "Direct 3.8 DT",
    "Cafe Turc 4 DT",
    "THES",
    "The aux pignons 8.5 DT",
  ].join("\n"),
  "AF1QipKairouanMenuAR": [
    "المقبلات",
    "بريك بالتن 6500 مليم",
    "الأطباق الرئيسية",
    "كسكسي بالعلوش ٣٥ د.ت",
    "عجة بالمرقاز ١٨٫٥ د.ت",
    "الحلويات",
    "مقروض القيروان 6 د.ت",
  ].join("\n"),
  "sbs-menu-1.jpeg": [
    "CAFES & THES",
    "Express 3.5 DT",
    "The aux pignons 8 DT",
    "Bambalouni 4 DT",
  ].join("\n"),
  "sbs-menu-2.jpeg": [
    "PLATS",
    "Ojja Merguez 16.5 DT",
    "Brik au thon 7 DT",
  ].join("\n"),
  "kantaoui-menu-1.jpeg": [
    "CAFES",
    "Capucin 3.5 DT",
    "Direct 4 DT",
    "Citronnade 5 DT",
  ].join("\n"),
  "bistro-carthage-menu-2.jpg": [
    "PLATS",
    "Ojja Fruits de Mer 32 DT",
    "Couscous Poisson 38 DT",
  ].join("\n"),
  "snack-ribat-monastir-menu.jpg": [
    "PLATS",
    "Ojja Merguez 12.5 DT",
    "Mlawi Escalope 7.5 DT",
    "Brik au thon 6.5 DT",
  ].join("\n"),
  "noise-ocr.jpg": "||| ... 12345 @@@ ### ---",
});

function buildVenueLookupMaps() {
  const byFtid = new Map();
  const byCid = new Map();
  const byPlaceId = new Map();
  const byKey = new Map();
  const byNameSlug = new Map();
  const byHost = new Map();
  for (const v of ALL_FIXTURE_VENUES) {
    byFtid.set(v.ftid.toLowerCase(), v);
    byCid.set(String(v.cid), v);
    if (v.placeId) byPlaceId.set(v.placeId.toLowerCase(), v);
    byKey.set(v.key.toLowerCase(), v);
    const slug = v.name.toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g, "");
    byNameSlug.set(slug, v);
    for (const u of [v.website, v.menuUrl]) {
      if (typeof u === "string" && /^https?:\/\//i.test(u)) {
        try {
          const host = new URL(u).hostname.toLowerCase();
          if (host.startsWith("gov-") && host.endsWith(".tn")) {
            byHost.set(host, v);
          }
        } catch {
          // ignore malformed fixture URL
        }
      }
    }
  }
  return { byFtid, byCid, byPlaceId, byKey, byNameSlug, byHost };
}

const VENUE_INDEX = buildVenueLookupMaps();

function findVenueFromMapsRequest(pathname, searchParams) {
  let decodedFull;
  try {
    decodedFull = decodeURIComponent(`${pathname}?${searchParams.toString()}`);
  } catch {
    decodedFull = `${pathname}?${searchParams.toString()}`;
  }
  const ftidMatch = decodedFull.match(/0x[\da-f]+:0x[\da-f]+/i);
  if (ftidMatch) {
    const hit = VENUE_INDEX.byFtid.get(ftidMatch[0].toLowerCase());
    if (hit) return hit;
  }
  const cidParam = searchParams.get("cid") || searchParams.get("ludocid");
  if (cidParam && VENUE_INDEX.byCid.has(cidParam)) {
    return VENUE_INDEX.byCid.get(cidParam);
  }
  const placeIdParam = searchParams.get("query_place_id");
  if (placeIdParam && VENUE_INDEX.byPlaceId.has(placeIdParam.toLowerCase())) {
    return VENUE_INDEX.byPlaceId.get(placeIdParam.toLowerCase());
  }
  const qParam = searchParams.get("q") || searchParams.get("query") || "";
  if (qParam.startsWith("place_id:")) {
    const pid = qParam.slice("place_id:".length).trim().toLowerCase();
    if (VENUE_INDEX.byPlaceId.has(pid)) return VENUE_INDEX.byPlaceId.get(pid);
  }
  const decodedPath = decodeURIComponent(pathname).replace(/\+/g, " ");
  const placeMatch = decodedPath.match(/\/maps\/place\/([^/]+)/i);
  const candidateName = (placeMatch ? placeMatch[1] : qParam).toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g, "");
  if (candidateName && VENUE_INDEX.byNameSlug.has(candidateName)) {
    return VENUE_INDEX.byNameSlug.get(candidateName);
  }
  for (const [slug, v] of VENUE_INDEX.byNameSlug.entries()) {
    if (candidateName && (slug.includes(candidateName) || candidateName.includes(slug))) {
      return v;
    }
  }
  return null;
}

function buildMapsPlaceHtml(venue, opts = {}) {
  const pbPayload = buildPlacePbResponse(venue);
  const escapedForJs = JSON.stringify(pbPayload);
  const preloadHref = `/maps/preview/place?authuser=0&amp;hl=en&amp;gl=tn&amp;pb=!1m17!1s${venue.ftid}!3m12!1m3!1d3194.2!2d${venue.lng}!3d${venue.lat}!2m3!1f0!2f0!3f0!3m2!1i1024!2i768!4f13.1!4m2!3d${venue.lat}!4d${venue.lng}!12m4!2m3!1i360!2i120!4i8!13m57!2m2!1i203!2i100!3m2!2i4!5b1`;
  const includePreload = opts.includePreload !== false && venue.mode !== "appstate-only" && venue.mode !== "og-only";
  const includeAppState = opts.includeAppState !== false && venue.mode !== "og-only";
  const heroImg = venue.photos?.[0] || "https://lh5.googleusercontent.com/p/AF1QipDefaultHero=w1200";
  const category = venue.categories?.[0] || (venue.kind === "cafe" ? "Café" : "Restaurant");

  return `<!doctype html>
<html lang="${venue.language || "fr"}">
<head>
  <meta charset="utf-8" />
  <title>${venue.name} - Google Maps</title>
  <meta property="og:title" content="${venue.name} · ${venue.address}" />
  <meta property="og:description" content="★★★★☆ · ${category} · ${venue.address}" />
  <meta property="og:image" content="${heroImg}" />
  <meta property="og:site_name" content="Google Maps" />
  ${includePreload ? `<link rel="preload" as="fetch" href="${preloadHref}" />` : ""}
  ${
    includeAppState
      ? `<script nonce="fixture123">window.APP_INITIALIZATION_STATE=[[[3194.2,${venue.lng},${venue.lat}],null,[1024,768],13.1],null,null,[null,null,null,null,null,null,${escapedForJs}]];</script>`
      : ""
  }
</head>
<body><h1>${venue.name}</h1><p>${venue.address}</p></body>
</html>`;
}

function buildInstagramEmbedHtml({
  shortcode,
  username,
  fullName,
  locationName,
  locationSlug,
  caption,
  images,
  lang = "fr",
  isReel = false,
}) {
  const pathKind = isReel ? "reel" : "p";
  const firstImg = images[0];
  const mediaJson = {
    shortcode_media: {
      shortcode,
      owner: { username, full_name: fullName },
      location: { name: locationName, slug: locationSlug },
      display_url: firstImg,
      edge_sidecar_to_children: {
        edges: images.map((url) => ({ node: { display_url: url } })),
      },
      edge_media_to_caption: {
        edges: [{ node: { text: caption } }],
      },
    },
  };
  return `<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="utf-8" />
  <title>${fullName} (@${username}) • Instagram</title>
  <link rel="canonical" href="https://www.instagram.com/${pathKind}/${shortcode}/" />
  <meta property="og:title" content="${username} on Instagram" />
  <meta property="og:description" content="${caption.replace(/"/g, "&quot;").slice(0, 220)}" />
  <meta property="og:image" content="${firstImg}" />
</head>
<body>
  <div class="Embed">
    <div class="Header">
      <a class="Username" href="https://www.instagram.com/${username}/">
        <span class="UsernameText">${username}</span>
      </a>
      <a class="HoverCardProfileLink" href="https://www.instagram.com/${username}/">${username}</a>
      <span class="Location">${locationName}</span>
    </div>
    <div class="Content EmbedFrame">
      <img class="EmbeddedMediaImage" src="${firstImg}" alt="Photo by ${username} in ${locationName}" />
    </div>
    <div class="Caption">
      <a class="CaptionUsername" href="https://www.instagram.com/${username}/">${username}</a>
      ${caption.replace(/&/g, "&amp;").replace(/\n/g, "\n")}
      <div class="CaptionComments"></div>
    </div>
  </div>
  <script type="text/javascript">
    window.__additionalDataLoaded('extra', ${JSON.stringify(mediaJson)});
  </script>
</body>
</html>`;
}

function buildLinktreeHtml({ slug, title, description, links, socialLinks = [] }) {
  const nextData = {
    props: {
      pageProps: {
        account: { username: slug, pageTitle: title, description },
        links: links.map((l, i) => ({ id: i + 1, title: l.title, url: l.url, type: l.type || "CLASSIC" })),
        socialLinks: socialLinks.map((s) => ({ type: s.type, url: s.url })),
      },
    },
  };
  const anchorHtml = links
    .map((l) => `<a data-testid="LinkButton" href="${l.url}">${l.title}</a>`)
    .join("\n");
  const socialHtml = socialLinks
    .map((s) => `<a data-testid="SocialIcon" href="${s.url}">${s.type}</a>`)
    .join("\n");

  return `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <title>${title} | Linktree</title>
  <meta name="description" content="${description}" />
</head>
<body>
  <main>
    <h1>${title}</h1>
    <p>${description}</p>
    ${anchorHtml}
    ${socialHtml}
  </main>
  <script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextData)}</script>
</body>
</html>`;
}

function buildLargeMenuHtml(count, withVariants = false) {
  const categories = ["Entrées", "Salades", "Pizzas", "Plats Tunisiens", "Pâtisseries", "Cafés & Boissons"];
  const sections = [];
  for (let c = 0; c < categories.length; c++) {
    sections.push(`<section><h2>${categories[c]}</h2><ul>`);
    const perCat = Math.ceil(count / categories.length);
    for (let i = 0; i < perCat; i++) {
      const idx = c * perCat + i + 1;
      if (idx > count) break;
      const baseDt = 4 + (idx % 35);
      const priceStr = idx % 2 === 0 ? `${baseDt}.5 DT` : `${baseDt} DT`;
      if (withVariants && idx % 5 === 0) {
        sections.push(
          `<li><span class="item-name">Spécialité Palais #${idx}</span> — <span class="item-price">Petit: ${baseDt} DT / Grand: ${baseDt + 6} DT</span></li>`,
        );
      } else {
        sections.push(
          `<li><span class="item-name">Spécialité Palais #${idx}</span> — <span class="item-price">${priceStr}</span></li>`,
        );
      }
    }
    sections.push("</ul></section>");
  }
  return `<!doctype html>
<html lang="fr">
<head><meta charset="utf-8" /><title>Grand Palais Ariana - Carte (${count} items)</title></head>
<body>
  <h1>Grand Palais Ariana — Ennasr 2, Ariana</h1>
  <p>Tél: +216 70 851 900</p>
  ${sections.join("\n")}
</body>
</html>`;
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/**
 * Starts the ephemeral offline fixture server on `127.0.0.1:0`.
 */
export async function startFixtureServer() {
  const recordedRequests = [];
  const counters = new Map();
  const activeTimers = new Set();

  function incCounter(key) {
    const next = (counters.get(key) || 0) + 1;
    counters.set(key, next);
    return next;
  }

  function resetState() {
    recordedRequests.length = 0;
    counters.clear();
  }

  const server = http.createServer(async (req, res) => {
    const parsed = new URL(req.url || "/", "http://127.0.0.1");
    const method = (req.method || "GET").toUpperCase();

    function send(status, body, headers = {}, meta = null) {
      if (meta) {
        recordedRequests.push({
          ts: Date.now(),
          method,
          originalHost: meta.originalHost,
          originalUrl: meta.originalUrl,
          pathname: meta.pathname,
          search: meta.search,
          headers: {
            cookie: req.headers.cookie || "",
            accept: req.headers.accept || "",
            userAgent: req.headers["user-agent"] || "",
            acceptLanguage: req.headers["accept-language"] || "",
          },
          status,
        });
      }
      const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body ?? ""), "utf8");
      res.writeHead(status, {
        "Content-Length": String(buf.length),
        ...headers,
      });
      res.end(buf);
    }

    // 1. Control & Telemetry Endpoints
    if (parsed.pathname === "/__health" && method === "GET") {
      return send(200, JSON.stringify({ ok: true }), { "Content-Type": "application/json" });
    }
    if (parsed.pathname === "/__requests" && method === "GET") {
      return send(200, JSON.stringify(recordedRequests), { "Content-Type": "application/json" });
    }
    if (parsed.pathname === "/__reset" && method === "POST") {
      resetState();
      return send(200, JSON.stringify({ reset: true }), { "Content-Type": "application/json" });
    }

    // 2. Mock Playwright Sidecar Endpoints (both `/__sidecar/*` and host-routed `maps-import.invalid/*`)
    const rawOrigHost = String(req.headers["x-original-host"] || "")
      .trim()
      .toLowerCase()
      .replace(/:(80|443)$/, "");
    const isSidecarHost = rawOrigHost === "maps-import.invalid";
    const sidecarMeta = isSidecarHost
      ? {
          originalHost: rawOrigHost,
          originalUrl: String(
            req.headers["x-original-url"] || `https://${rawOrigHost}${parsed.pathname}${parsed.search}`,
          ),
          pathname: parsed.pathname,
          search: parsed.search,
        }
      : null;

    if (
      (parsed.pathname === "/__sidecar/health" || (isSidecarHost && parsed.pathname === "/health")) &&
      method === "GET"
    ) {
      return send(
        200,
        JSON.stringify({ ok: true, mode: "playwright-fixture" }),
        { "Content-Type": "application/json" },
        sidecarMeta,
      );
    }
    if (
      (parsed.pathname === "/__sidecar/lookup" ||
        parsed.pathname === "/__sidecar/extract" ||
        (isSidecarHost && (parsed.pathname === "/lookup" || parsed.pathname === "/extract"))) &&
      method === "POST"
    ) {
      const rawBody = await readRequestBody(req);
      let payload = {};
      try {
        payload = JSON.parse(rawBody || "{}");
      } catch {
        payload = {};
      }
      const targetUrl = String(payload.url || "");
      let matched = null;
      try {
        const u = new URL(targetUrl);
        matched = findVenueFromMapsRequest(u.pathname, u.searchParams);
      } catch {
        // ignore
      }
      const venue = matched || CORE_FIXTURE_VENUES[0];
      const menuItems =
        venue.key === "og-only-cafe"
          ? [
              { name: "Thé aux pignons de l'Oasis", category: "Thés", priceMillimes: 7500, currency: "TND" },
              { name: "Café Turc Tozeur", category: "Cafés", priceMillimes: 4000, currency: "TND" },
              { name: "Assiette Dattes Deglet Nour", category: "Desserts", priceMillimes: 9000, currency: "TND" },
            ]
          : [
              { name: "Brik au thon", category: "Entrées", priceMillimes: 8500, currency: "TND" },
              { name: "Ojja Merguez", category: "Nos Ojjas", priceMillimes: 22500, currency: "TND" },
              { name: "Couscous Agneau", category: "Plats Tunisiens", priceMillimes: 34500, currency: "TND" },
            ];
      const hasSocials = venue.socialLinks && Object.keys(venue.socialLinks).length > 0;
      const sidecarSocialLinks = hasSocials
        ? venue.socialLinks
        : venue.key === "og-only-cafe"
          ? {
              instagram: "https://www.instagram.com/oasiscafe.tozeur/",
              tiktok: "https://www.tiktok.com/@oasiscafe.tozeur",
            }
          : {
              instagram: `https://www.instagram.com/${venue.key.replace(/[^a-z0-9]+/gi, "_")}/`,
            };
      const menuPhotoUrls =
        (venue.menuPhotos || []).length > 0
          ? venue.menuPhotos.map((m) => m.url)
          : venue.key === "og-only-cafe"
            ? ["https://lh5.googleusercontent.com/p/AF1QipTozeurMenu01=w1200"]
            : venue.photos || [];
      const listing = {
        name: venue.name,
        address: venue.address,
        phone: venue.phone,
        website: venue.website || "",
        source: targetUrl || venue.placeUrl,
        featureId: venue.ftid,
        placeId: venue.placeId,
        cid: venue.cid,
        rating: venue.rating,
        reviewCount: venue.reviewCount,
        menuUrl: venue.menuUrl || "",
        orderUrls: venue.orderUrls || [],
        galleryUrls: venue.photos || [],
        photoUrls: venue.photos || [],
        menuPhotoUrls,
        reviews: venue.reviews || [],
        socialLinks: sidecarSocialLinks,
        menuItems,
      };
      return send(
        200,
        JSON.stringify({
          ok: true,
          listing,
          menuItems,
          menuPhotoUrls: listing.menuPhotoUrls,
          socialLinks: listing.socialLinks,
        }),
        { "Content-Type": "application/json" },
        sidecarMeta,
      );
    }
    if (
      (parsed.pathname === "/__sidecar/storefront" || (isSidecarHost && parsed.pathname === "/storefront")) &&
      method === "GET"
    ) {
      const subPath = parsed.searchParams.get("path") || "/";
      if (subPath.endsWith("robots.txt")) {
        return send(200, "User-agent: *\nAllow: /\n", { "Content-Type": "text/plain" }, sidecarMeta);
      }
      return send(
        200,
        `<!doctype html><html lang="fr"><body><h1>Café El Ali Storefront</h1><ul><li>Brik au thon - 8.5 DT</li><li>Couscous Agneau - 34.5 DT</li></ul></body></html>`,
        { "Content-Type": "text/html; charset=utf-8" },
        sidecarMeta,
      );
    }

    // 2b. Mock Social Proxy Endpoint
    if (parsed.pathname === "/__social_proxy") {
      const target = parsed.searchParams.get("url") || "";
      const usernameMatch = target.match(/instagram\.com\/([^/?#]+)/i);
      const username = usernameMatch ? usernameMatch[1] : "bistro_carthage";
      return send(
        200,
        JSON.stringify({
          status: "ok",
          data: {
            user: {
              id: "5512345678",
              username,
              full_name: username === "bistro_carthage" ? "Bistro Carthage" : "Walled Café Tunis",
              biography: "Restaurant Méditerranéen 🇹🇳\n📍 12 Av. Habib Bourguiba, Carthage, Tunis\n📞 +216 29 445 810",
              external_url: "https://linktr.ee/bistrocarthage",
              bio_links: [{ title: "Menu & Maps", url: "https://linktr.ee/bistrocarthage" }],
              business_phone_number: "+216 29 445 810",
              profile_pic_url_hd: "https://scontent.cdninstagram.com/v/t51.2885-19/bistro-carthage-avatar.jpg",
              edge_owner_to_timeline_media: {
                edges: [
                  {
                    node: {
                      shortcode: "BistroCarthage01",
                      display_url: "https://scontent.cdninstagram.com/v/t51.2885-15/bistro-carthage-1.jpg",
                    },
                  },
                ],
              },
            },
          },
        }),
        { "Content-Type": "application/json" },
      );
    }

    // 2c. Mock Vision LLM Endpoints (OpenAI, Anthropic & Gemini wire formats)
    const isVisionOpenAi =
      parsed.pathname === "/__vision/v1/chat/completions" || parsed.pathname === "/v1/chat/completions";
    const isVisionAnthropic =
      parsed.pathname === "/__vision/v1/messages" || parsed.pathname === "/v1/messages";
    const isVisionGemini = parsed.pathname.endsWith(":generateContent");
    if (isVisionOpenAi || isVisionAnthropic || isVisionGemini) {
      await readRequestBody(req);
      const visionItems = {
        items: [
          {
            name: "Pizza Tonnara",
            category: "Pizzas",
            priceMillimes: 14500,
            currency: "TND",
            variants: [
              { label: "Moyenne", priceMillimes: 14500 },
              { label: "Grande", priceMillimes: 19000 },
            ],
            confidence: 0.94,
          },
          {
            name: "Ojja Merguez",
            category: "Nos Ojjas",
            priceMillimes: 16500,
            currency: "TND",
            confidence: 0.92,
          },
          {
            name: "Thé aux pignons",
            category: "Boissons",
            priceMillimes: 8500,
            currency: "TND",
            confidence: 0.95,
          },
        ],
      };
      const itemsJson = JSON.stringify(visionItems);
      if (isVisionAnthropic) {
        return send(
          200,
          JSON.stringify({
            id: "msg_vitrine_fixture_01",
            type: "message",
            role: "assistant",
            content: [{ type: "text", text: itemsJson }],
            stop_reason: "end_turn",
          }),
          { "Content-Type": "application/json" },
        );
      }
      if (isVisionGemini) {
        return send(
          200,
          JSON.stringify({
            candidates: [
              {
                content: {
                  role: "model",
                  parts: [{ text: itemsJson }],
                },
                finishReason: "STOP",
              },
            ],
          }),
          { "Content-Type": "application/json" },
        );
      }
      return send(
        200,
        JSON.stringify({
          id: "chatcmpl-vitrine-fixture-01",
          object: "chat.completion",
          choices: [
            {
              index: 0,
              message: {
                role: "assistant",
                content: itemsJson,
              },
              finish_reason: "stop",
            },
          ],
        }),
        { "Content-Type": "application/json" },
      );
    }

    // Resolve Dual-Mode Routing: X-Original-Host -> /__host/<host><path> -> default cafe-el-ali.tn
    let originalHost = String(req.headers["x-original-host"] || "")
      .trim()
      .toLowerCase()
      .replace(/:(80|443)$/, "");
    let pathname = parsed.pathname;
    let searchParams = parsed.searchParams;
    let search = parsed.search;

    if (!originalHost && pathname.startsWith("/__host/")) {
      const rest = pathname.slice("/__host/".length);
      const slashIdx = rest.indexOf("/");
      if (slashIdx === -1) {
        originalHost = rest.toLowerCase();
        pathname = "/";
      } else {
        originalHost = rest.slice(0, slashIdx).toLowerCase();
        pathname = rest.slice(slashIdx) || "/";
      }
    }

    if (!originalHost) {
      // Default local fallback for direct local HTTP requests
      originalHost = "cafe-el-ali.tn";
    }

    const originalUrl = String(req.headers["x-original-url"] || `https://${originalHost}${pathname}${search}`);
    const meta = { originalHost, originalUrl, pathname, search };

    // -----------------------------------------------------------------------
    // ROUTE GROUP A: Google Places API v1 (`places.googleapis.com`)
    // -----------------------------------------------------------------------
    if (originalHost === "places.googleapis.com") {
      if (pathname.startsWith("/v1/places/")) {
        const pid = decodeURIComponent(pathname.slice("/v1/places/".length));
        const venue = VENUE_INDEX.byPlaceId.get(pid.toLowerCase()) || CORE_FIXTURE_VENUES[0];
        return send(
          200,
          JSON.stringify({
            id: venue.placeId,
            displayName: { text: venue.name, languageCode: venue.language || "fr" },
            formattedAddress: venue.address,
            location: { latitude: venue.lat, longitude: venue.lng },
            internationalPhoneNumber: venue.phone,
            rating: venue.rating,
            userRatingCount: venue.reviewCount,
            websiteUri: venue.website,
            primaryType: venue.kind === "cafe" ? "cafe" : "restaurant",
            types: venue.categories,
            regularOpeningHours: {
              periods: [
                { open: { day: 1, hour: 8, minute: 0 }, close: { day: 1, hour: 23, minute: 0 } },
              ],
            },
          }),
          { "Content-Type": "application/json" },
          meta,
        );
      }
      if (pathname === "/v1/places:searchText") {
        await readRequestBody(req);
        const venue = CORE_FIXTURE_VENUES[0];
        return send(
          200,
          JSON.stringify({
            places: [
              {
                id: venue.placeId,
                displayName: { text: venue.name, languageCode: "fr" },
                formattedAddress: venue.address,
                location: { latitude: venue.lat, longitude: venue.lng },
                internationalPhoneNumber: venue.phone,
                rating: venue.rating,
                userRatingCount: venue.reviewCount,
                websiteUri: venue.website,
              },
            ],
          }),
          { "Content-Type": "application/json" },
          meta,
        );
      }
    }

    // -----------------------------------------------------------------------
    // ROUTE GROUP B: Google Image / IG / TikTok CDNs -> Valid JPEG bytes
    // -----------------------------------------------------------------------
    if (
      /^lh\d+\.googleusercontent\.com$/i.test(originalHost) ||
      originalHost === "scontent.cdninstagram.com" ||
      originalHost === "p16-sign-va.tiktokcdn.com"
    ) {
      return send(200, MINIMAL_JPEG_BUFFER, { "Content-Type": "image/jpeg" }, meta);
    }

    // -----------------------------------------------------------------------
    // ROUTE GROUP C: Google Maps Short Links & Redirectors
    // -----------------------------------------------------------------------
    if (originalHost === "maps.app.goo.gl") {
      const linkParam = searchParams.get("link");
      if (linkParam) {
        return send(302, "", { Location: linkParam }, meta);
      }
      const slug = pathname.replace(/^\/+|\/+$/g, "");
      const mapRedirects = {
        CafeElAli: CORE_FIXTURE_VENUES[0].placeUrl,
        elali: CORE_FIXTURE_VENUES[0].placeUrl,
        TwoHopPirate: "https://goo.gl/maps/PirateSousse",
        kantaoui: CORE_FIXTURE_VENUES[2].placeUrl,
        BistroCarthageTN: CORE_FIXTURE_VENUES[1].placeUrl,
        DarElMedina5P: VENUE_INDEX.byKey.get("dar-el-medina-5p").placeUrl,
        CafeMahdiaConsent: `https://consent.google.com/m?continue=${encodeURIComponent(VENUE_INDEX.byKey.get("cafe-mahdia-port").placeUrl)}&gl=TN&m=0&pc=m&cm=2&hl=fr&src=1`,
        // Anti-bypass sentinel short links
        sS3Pm8eEubpYy5uW9: ANTI_BYPASS_SENTINELS.savorinoLaMarsa.placeUrl,
        Tb34ZLokzdBrt5CN6: ANTI_BYPASS_SENTINELS.laCojina.placeUrl,
        DYpPij9UkiqVunZZ7: ANTI_BYPASS_SENTINELS.laCojina.placeUrl,
        v3wukDKoNuVbumUD7: ANTI_BYPASS_SENTINELS.kanoos.placeUrl,
        fGzBi6KDHVRtqg7e8: ANTI_BYPASS_SENTINELS.zitWZitoon.placeUrl,
      };
      if (mapRedirects[slug]) {
        return send(302, "", { Location: mapRedirects[slug] }, meta);
      }
      if (slug === "HtmlMetaRefresh") {
        return send(
          200,
          `<!doctype html><html><head><meta http-equiv="refresh" content="0;url=${CORE_FIXTURE_VENUES[0].placeUrl}"><link rel="canonical" href="${CORE_FIXTURE_VENUES[0].placeUrl}"></head><body>Redirecting...</body></html>`,
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }
      if (slug === "JsRedirect") {
        return send(
          200,
          `<!doctype html><html><head><script>window.location.replace(${JSON.stringify(CORE_FIXTURE_VENUES[0].placeUrl)});</script></head><body>Redirecting...</body></html>`,
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }
      if (slug === "TooManyHops") {
        return send(302, "", { Location: "https://maps.app.goo.gl/Hop2" }, meta);
      }
      const hopMatch = slug.match(/^Hop(\d+)$/);
      if (hopMatch) {
        const n = Number(hopMatch[1]);
        if (n < 12) {
          return send(302, "", { Location: `https://maps.app.goo.gl/Hop${n + 1}` }, meta);
        }
        return send(302, "", { Location: CORE_FIXTURE_VENUES[0].placeUrl }, meta);
      }
      if (slug === "CycleA") {
        return send(302, "", { Location: "https://maps.app.goo.gl/CycleB" }, meta);
      }
      if (slug === "CycleB") {
        return send(302, "", { Location: "https://maps.app.goo.gl/CycleA" }, meta);
      }
      if (slug === "MissingLocation") {
        return send(302, "", {}, meta);
      }
      if (slug === "BadLocation") {
        return send(302, "", { Location: "://invalid" }, meta);
      }
      if (slug === "JsSchemeRedirect") {
        return send(302, "", { Location: "javascript:alert(1)" }, meta);
      }
      if (slug === "SsrfRedirect") {
        return send(302, "", { Location: "http://169.254.169.254/latest/meta-data/" }, meta);
      }
    }

    if (originalHost === "goo.gl" && pathname === "/maps/PirateSousse") {
      return send(302, "", { Location: CORE_FIXTURE_VENUES[2].placeUrl }, meta);
    }
    if (originalHost === "share.google" && pathname === "/DarZarrouk01") {
      return send(302, "", { Location: CORE_FIXTURE_VENUES[4].placeUrl }, meta);
    }
    if (originalHost === "g.page") {
      if (pathname === "/cafe-des-nattes-djerba" || pathname === "/r/Cdje01Review/review") {
        return send(302, "", { Location: CORE_FIXTURE_VENUES[5].placeUrl }, meta);
      }
    }
    if (originalHost === "g.co" && pathname === "/kgs/CafeElAliTN") {
      return send(302, "", { Location: `https://www.google.com/maps?cid=${CORE_FIXTURE_VENUES[0].cid}` }, meta);
    }

    // -----------------------------------------------------------------------
    // ROUTE GROUP D: Google Consent Wall (`consent.google.com`)
    // -----------------------------------------------------------------------
    if (originalHost === "consent.google.com") {
      const cont = searchParams.get("continue") || CORE_FIXTURE_VENUES[0].placeUrl;
      if (cont.includes("Consent+Loop") || cont.includes("0x12e4770e300f0f0f")) {
        // Infinite consent ping-pong loop
        return send(302, "", { Location: cont }, meta);
      }
      return send(
        200,
        `<!doctype html><html lang="fr"><head><title>Before you continue to Google</title></head><body><form action="https://consent.google.com/save" method="POST"><input type="hidden" name="continue" value="${cont.replace(/"/g, "&quot;")}" /></form></body></html>`,
        { "Content-Type": "text/html; charset=utf-8" },
        meta,
      );
    }

    // -----------------------------------------------------------------------
    // ROUTE GROUP E: Google Maps Regional TLDs (`google.com`, `google.tn`, `google.fr`, `maps.google.*`)
    // -----------------------------------------------------------------------
    const isGoogleHost = /^(www\.|maps\.)?google\.(com|tn|fr|co\.uk|de|it|es)$/i.test(originalHost);
    if (isGoogleHost) {
      if (pathname === "/url") {
        const target = searchParams.get("q") || CORE_FIXTURE_VENUES[0].placeUrl;
        if (searchParams.get("mode") === "meta") {
          return send(
            200,
            `<!doctype html><html><head><meta http-equiv="refresh" content="0;url=${target}"></head><body></body></html>`,
            { "Content-Type": "text/html; charset=utf-8" },
            meta,
          );
        }
        return send(302, "", { Location: target }, meta);
      }

      // Fault-injection Maps routes
      if (pathname.includes("Always+429") || pathname.includes("Always%20429")) {
        return send(429, "Too Many Requests", { "Content-Type": "text/plain", "Retry-After": "1" }, meta);
      }
      if (pathname.includes("Retry+503") || search.includes("0x125544ec100d0d53")) {
        const hit = incCounter("retry-503");
        if (hit < 2) {
          return send(503, "Service Unavailable", { "Content-Type": "text/plain" }, meta);
        }
        const v = CORE_FIXTURE_VENUES[0];
        if (pathname.startsWith("/maps/preview/place")) {
          return send(200, buildPlacePbResponse(v), { "Content-Type": "application/json; charset=UTF-8" }, meta);
        }
        return send(200, buildMapsPlaceHtml(v), { "Content-Type": "text/html; charset=utf-8" }, meta);
      }
      if (pathname.includes("Server+Error+503")) {
        return send(503, "Service Unavailable", { "Content-Type": "text/plain" }, meta);
      }
      if (pathname.includes("Not+Found+404")) {
        return send(404, "Not Found", { "Content-Type": "text/plain" }, meta);
      }
      if (pathname.includes("Malformed+Json") || search.includes("Malformed+Json") || search.includes("0xdeadbeef0001:0xdeadbeef0001")) {
        if (pathname.startsWith("/maps/preview/place")) {
          return send(200, ")]}'\n{broken[[[", { "Content-Type": "application/json; charset=UTF-8" }, meta);
        }
        return send(
          200,
          `<!doctype html><html><head><title>Malformed Json - Google Maps</title><link rel="preload" as="fetch" href="/maps/preview/place?pb=!1s0xdeadbeef0001:0xdeadbeef0001" /></head><body></body></html>`,
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }
      if (pathname.includes("Truncated+Payload") || search.includes("0xdeadbeef0002:0xdeadbeef0002")) {
        if (pathname.startsWith("/maps/preview/place")) {
          return send(200, ")]}'\n[null,null,null,null,null,null,null]", { "Content-Type": "application/json; charset=UTF-8" }, meta);
        }
        return send(
          200,
          `<!doctype html><html><head><title>Truncated Payload - Google Maps</title><link rel="preload" as="fetch" href="/maps/preview/place?pb=!1s0xdeadbeef0002:0xdeadbeef0002" /></head><body></body></html>`,
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }
      if (pathname.includes("Slow+Timeout")) {
        const timer = setTimeout(() => {
          activeTimers.delete(timer);
          if (!res.writableEnded) {
            send(200, buildMapsPlaceHtml(CORE_FIXTURE_VENUES[0]), { "Content-Type": "text/html; charset=utf-8" }, meta);
          }
        }, 4000);
        activeTimers.add(timer);
        req.on("close", () => {
          clearTimeout(timer);
          activeTimers.delete(timer);
        });
        return;
      }

      // `/maps/preview/search`
      if (pathname.startsWith("/maps/preview/search")) {
        const v = findVenueFromMapsRequest(pathname, searchParams) || CORE_FIXTURE_VENUES[0];
        return send(
          200,
          buildSearchPbResponse([v, CORE_FIXTURE_VENUES[1]]),
          { "Content-Type": "application/json; charset=UTF-8" },
          meta,
        );
      }

      // `/maps/search/...`
      if (pathname.startsWith("/maps/search")) {
        const v = findVenueFromMapsRequest(pathname, searchParams) || CORE_FIXTURE_VENUES[0];
        return send(
          200,
          `<!doctype html><html lang="fr"><head><title>${v.name} - Google Maps</title><link rel="preload" as="fetch" href="/maps/preview/search?tbm=map&amp;hl=fr&amp;gl=tn&amp;pb=!1s${v.ftid}" /></head><body><h1>${v.name}</h1></body></html>`,
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }

      // `/maps/preview/place`
      if (pathname.startsWith("/maps/preview/place")) {
        const v = findVenueFromMapsRequest(pathname, searchParams);
        if (!v) {
          return send(404, "Not Found", { "Content-Type": "text/plain", "X-Fixture-Miss": "true" }, meta);
        }
        if (v.mode === "appstate-only" || v.mode === "og-only") {
          return send(503, "Service Unavailable", { "Content-Type": "text/plain" }, meta);
        }
        if (v.mode === "consent-loop") {
          const loc = `https://consent.google.com/m?continue=${encodeURIComponent(v.placeUrl)}&gl=TN&hl=fr`;
          return send(302, "", { Location: loc }, meta);
        }
        if (v.mode === "retry-429") {
          const hit = incCounter("retry-429-pb");
          if (hit <= 2) {
            return send(429, "Too Many Requests", { "Content-Type": "text/plain", "Retry-After": "0" }, meta);
          }
        }
        return send(200, buildPlacePbResponse(v), { "Content-Type": "application/json; charset=UTF-8" }, meta);
      }

      // Standard Maps place / query / cid / ftid HTML
      if (pathname.startsWith("/maps") || pathname.startsWith("/place")) {
        const v = findVenueFromMapsRequest(pathname, searchParams);
        if (!v) {
          return send(404, "Not Found", { "Content-Type": "text/plain", "X-Fixture-Miss": "true" }, meta);
        }
        if (v.mode === "retry-429") {
          const hit = incCounter("retry-429-html");
          if (hit <= 2) {
            return send(429, "Too Many Requests", { "Content-Type": "text/plain", "Retry-After": "0" }, meta);
          }
        }
        if (v.mode === "consent-wall") {
          const cookie = String(req.headers.cookie || "");
          if (!cookie.includes("SOCS=") && !cookie.includes("CONSENT=YES")) {
            const loc = `https://consent.google.com/m?continue=${encodeURIComponent(v.placeUrl)}&gl=TN&m=0&pc=m&cm=2&hl=fr&src=1`;
            return send(302, "", { Location: loc }, meta);
          }
        }
        if (v.mode === "consent-loop") {
          const loc = `https://consent.google.com/m?continue=${encodeURIComponent(v.placeUrl)}&gl=TN&hl=fr`;
          return send(302, "", { Location: loc }, meta);
        }
        return send(200, buildMapsPlaceHtml(v), { "Content-Type": "text/html; charset=utf-8" }, meta);
      }
    }

    // -----------------------------------------------------------------------
    // ROUTE GROUP F: Instagram (`instagram.com`, `www.instagram.com`, `instagr.am`)
    // -----------------------------------------------------------------------
    if (originalHost === "instagr.am") {
      return send(301, "", { Location: `https://www.instagram.com${pathname}${search}` }, meta);
    }
    if (originalHost === "www.instagram.com" || originalHost === "instagram.com" || originalHost === "m.instagram.com") {
      if (pathname === "/share/reel/BistroShare01") {
        return send(302, "", { Location: "https://www.instagram.com/reel/BistroReel01/" }, meta);
      }
      if (pathname.startsWith("/accounts/login")) {
        return send(
          200,
          `<!doctype html><html><head><title>Login • Instagram</title></head><body><h1>Log in to Instagram</h1></body></html>`,
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }

      // Zero-auth post & reel embeds
      if (pathname === "/p/BistroCarthage01/embed/captioned/" || pathname === "/p/BistroCarthage01/embed/captioned") {
        return send(
          200,
          buildInstagramEmbedHtml({
            shortcode: "BistroCarthage01",
            username: "bistro_carthage",
            fullName: "Bistro Carthage",
            locationName: "Carthage, Tunis, Tunisia",
            locationSlug: "carthage-tunis",
            caption: [
              "Découvrez notre nouvelle carte d'été à Carthage Byrsa 🇹🇳",
              "📍 12 Avenue Habib Bourguiba, Carthage 2016, Tunis",
              "📞 Réservation: +216 29 445 810",
              "🍽️ Brik au thon - 9 DT",
              "🍽️ Salade Méchouia - 11.5 DT",
              "🍽️ Couscous poisson - 38 DT",
              "🍽️ Ojja fruits de mer - 32 DT",
              "🍽️ Thé aux pignons - 7 DT",
              "🔗 Menu complet PDF & localisation: https://linktr.ee/bistrocarthage",
            ].join("\n"),
            images: [
              "https://scontent.cdninstagram.com/v/t51.2885-15/bistro-carthage-1.jpg",
              "https://scontent.cdninstagram.com/v/t51.2885-15/bistro-carthage-menu-2.jpg",
            ],
          }),
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }

      if (pathname === "/reel/BistroReel01/embed/captioned/" || pathname === "/reel/BistroReel01/embed/captioned") {
        return send(
          200,
          buildInstagramEmbedHtml({
            shortcode: "BistroReel01",
            username: "snack_ribat_monastir",
            fullName: "Snack Ribat Monastir",
            locationName: "Monastir, Tunisia",
            locationSlug: "monastir-tunisia",
            isReel: true,
            caption: [
              "أحلى مأكولات في المنستير 🇹🇳",
              "📍 Corniche Ribat, Monastir 5000",
              "📞 +216 52 000 108",
              "🍽️ عجة مرقاز ١٢٫٥ د.ت",
              "🍽️ ملاوي إسكالوب 7d500",
              "🍽️ بريك بالتن 6500 مليم",
              "🔗 https://linktr.ee/snackribatmonastir",
            ].join("\n"),
            images: [
              "https://scontent.cdninstagram.com/v/t51.2885-15/snack-ribat-monastir-menu.jpg",
            ],
          }),
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }

      if (pathname === "/p/MatamKairouanAR/embed/captioned/" || pathname === "/p/MatamKairouanAR/embed/captioned") {
        return send(
          200,
          buildInstagramEmbedHtml({
            shortcode: "MatamKairouanAR",
            username: "matam_almedina_kairouan",
            fullName: "مطعم المدينة القيروان",
            locationName: "القيروان، تونس",
            locationSlug: "kairouan-tunisia",
            lang: "ar",
            caption: [
              "مرحبا بكم في مطعم المدينة القيروان",
              "📍 نهج عقبة بن نافع، القيروان",
              "📞 +216 77 230 410",
              "كسكسي بالعلوش ٣٥ د.ت",
              "عجة بالمرقاز ١٨٫٥ د.ت",
              "بريك بالتن 6500 مليم",
              "مقروض قيرواني ٨ د.ت",
            ].join("\n"),
            images: ["https://scontent.cdninstagram.com/v/t51.2885-15/kairouan-ar-1.jpg"],
          }),
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }

      if (pathname === "/p/DarElMedina01/embed/captioned/" || pathname === "/p/DarElMedina01/embed/captioned") {
        return send(
          200,
          buildInstagramEmbedHtml({
            shortcode: "DarElMedina01",
            username: "darelmedina_tn",
            fullName: "Dar El Medina",
            locationName: "Médina de Tunis, Tunisia",
            locationSlug: "medina-tunis",
            caption: [
              "Dar El Medina — Table d'hôtes Tunis 🇹🇳",
              "📍 64 Rue Sidi Ben Arous, Médina, Tunis",
              "📞 +216 71 555 212",
              "Brik au thon - 8.5 DT",
              "Ojja Merguez - 18 DT",
              "🔗 https://linktr.ee/darelmedina",
            ].join("\n"),
            images: ["https://scontent.cdninstagram.com/v/t51.2885-15/dar-el-medina-ig.jpg"],
          }),
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }

      if (pathname === "/p/CycleIg01/embed/captioned/" || pathname === "/p/CycleIg01/embed/captioned") {
        return send(
          200,
          buildInstagramEmbedHtml({
            shortcode: "CycleIg01",
            username: "cycle_cafe_tn",
            fullName: "Cycle Café Tunis",
            locationName: "Tunis, Tunisia",
            locationSlug: "tunis",
            caption: "Cycle test café 📍 Tunis 📞 +216 71 321 927 🔗 https://linktr.ee/cross-cycle",
            images: ["https://scontent.cdninstagram.com/v/t51.2885-15/cycle-1.jpg"],
          }),
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }

      // Direct /p/ or /reel/ without /embed/captioned -> login redirect (forcing embed strategy)
      if (/^\/(p|reel|reels)\/[^/]+\/?$/.test(pathname)) {
        return send(302, "", { Location: `https://www.instagram.com/accounts/login/?next=${encodeURIComponent(pathname)}` }, meta);
      }

      // Instagram API profile endpoint
      const cookie = String(req.headers.cookie || "");
      const hasSession = /sessionid=[^;\s]+/i.test(cookie);
      if (pathname.startsWith("/api/v1/users/web_profile_info")) {
        const username = searchParams.get("username") || "";
        if (!hasSession) {
          return send(
            429,
            JSON.stringify({
              message: "Please wait a few minutes before you try again.",
              require_login: true,
              status: "fail",
            }),
            { "Content-Type": "application/json" },
            meta,
          );
        }
        return send(
          200,
          JSON.stringify({
            status: "ok",
            data: {
              user: {
                id: "5512345678",
                username: username || "bistro_carthage",
                full_name: username === "darelmedina_tn" ? "Dar El Medina" : "Bistro Carthage",
                biography: "Restaurant Méditerranéen 🇹🇳\n📍 12 Av. Habib Bourguiba, Carthage, Tunis\n📞 +216 29 445 810",
                external_url: "https://linktr.ee/bistrocarthage",
                bio_links: [{ title: "Menu & Maps", url: "https://linktr.ee/bistrocarthage" }],
                business_phone_number: "+216 29 445 810",
                business_address_json: JSON.stringify({
                  street_address: "12 Avenue Habib Bourguiba",
                  city_name: "Carthage, Tunis",
                  zip_code: "2016",
                }),
                category_name: "Restaurant",
                profile_pic_url_hd: "https://scontent.cdninstagram.com/v/t51.2885-19/bistro-carthage-avatar.jpg",
                edge_owner_to_timeline_media: {
                  edges: [
                    {
                      node: {
                        shortcode: "BistroCarthage01",
                        display_url: "https://scontent.cdninstagram.com/v/t51.2885-15/bistro-carthage-1.jpg",
                      },
                    },
                  ],
                },
              },
            },
          }),
          { "Content-Type": "application/json" },
          meta,
        );
      }

      // Instagram profile pages
      if (pathname === "/walled_cafe_tunis/" || pathname === "/walled_cafe_tunis") {
        if (!hasSession) {
          return send(302, "", { Location: "https://www.instagram.com/accounts/login/?next=%2Fwalled_cafe_tunis%2F" }, meta);
        }
      }
      if (pathname === "/ratelimited_cafe_sousse/" || pathname === "/ratelimited_cafe_sousse") {
        if (!hasSession) {
          return send(
            429,
            JSON.stringify({
              message: "Please wait a few minutes before you try again.",
              require_login: true,
              status: "fail",
            }),
            { "Content-Type": "application/json" },
            meta,
          );
        }
      }
      if (pathname === "/bistro_carthage/" || pathname === "/bistro_carthage") {
        if (!hasSession) {
          return send(302, "", { Location: "https://www.instagram.com/accounts/login/?next=%2Fbistro_carthage%2F" }, meta);
        }
        return send(
          200,
          `<!doctype html><html lang="fr"><head><title>Bistro Carthage (@bistro_carthage) • Instagram</title><meta property="og:title" content="Bistro Carthage (@bistro_carthage)" /><meta property="og:description" content="Restaurant Méditerranéen 🇹🇳 📍 12 Av. Habib Bourguiba, Carthage, Tunis 📞 +216 29 445 810 https://linktr.ee/bistrocarthage" /><meta property="og:image" content="https://scontent.cdninstagram.com/v/t51.2885-19/bistro-carthage-avatar.jpg" /></head><body><h1>Bistro Carthage</h1></body></html>`,
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }
      if (pathname === "/bizerte_social_cafe/" || pathname === "/bizerte_social_cafe") {
        if (!hasSession) {
          return send(302, "", { Location: "https://www.instagram.com/accounts/login/?next=%2Fbizerte_social_cafe%2F" }, meta);
        }
      }
    }

    // -----------------------------------------------------------------------
    // ROUTE GROUP G: TikTok (`vm.tiktok.com`, `vt.tiktok.com`, `www.tiktok.com`)
    // -----------------------------------------------------------------------
    if (originalHost === "vm.tiktok.com") {
      if (pathname.startsWith("/ZMYElBey01")) {
        return send(301, "", { Location: "https://www.tiktok.com/@patisserie_sfax_elbey" }, meta);
      }
      if (pathname.startsWith("/ZMYPhoto01")) {
        return send(302, "", { Location: "https://www.tiktok.com/@cafe_sidibousaid/photo/7345678901234567890" }, meta);
      }
    }
    if (originalHost === "vt.tiktok.com" && pathname.startsWith("/ZSBSPhoto01")) {
      return send(302, "", { Location: "https://www.tiktok.com/@cafe_sidibousaid/photo/7345678901234567890" }, meta);
    }
    if (originalHost === "www.tiktok.com" || originalHost === "tiktok.com" || originalHost === "m.tiktok.com") {
      if (pathname.startsWith("/t/ZT8ElBeyVid")) {
        return send(302, "", { Location: "https://www.tiktok.com/@cafe_sidibousaid/video/7345678901234567891" }, meta);
      }
      if (pathname === "/oembed") {
        const target = searchParams.get("url") || "";
        if (target.includes("patisserie_sfax_elbey")) {
          return send(
            200,
            JSON.stringify({
              version: "1.0",
              type: "rich",
              title: "Pâtisserie El Bey Sfax (@patisserie_sfax_elbey)",
              author_url: "https://www.tiktok.com/@patisserie_sfax_elbey",
              author_name: "Pâtisserie El Bey Sfax",
              author_unique_id: "patisserie_sfax_elbey",
              provider_name: "TikTok",
              provider_url: "https://www.tiktok.com",
              html: `<blockquote class="tiktok-embed" cite="https://www.tiktok.com/@patisserie_sfax_elbey" data-unique-id="patisserie_sfax_elbey" data-embed-type="creator"><section><a href="https://www.tiktok.com/@patisserie_sfax_elbey">@patisserie_sfax_elbey</a></section></blockquote>`,
              width: "100%",
              height: "100%",
            }),
            { "Content-Type": "application/json" },
            meta,
          );
        }
        if (target.includes("challenge_cafe_nabeul")) {
          return send(
            200,
            JSON.stringify({
              version: "1.0",
              type: "rich",
              title: "Café Challenge Nabeul · 📍 Nabeul, Tunisia · 📞 +216 72 285 900 · IG @challenge_nabeul",
              author_url: "https://www.tiktok.com/@challenge_cafe_nabeul",
              author_name: "Café Challenge Nabeul",
              author_unique_id: "challenge_cafe_nabeul",
              provider_name: "TikTok",
              provider_url: "https://www.tiktok.com",
              thumbnail_url: "https://p16-sign-va.tiktokcdn.com/tos-maliva-avt-0068/nabeul-avatar.jpeg",
              html: `<blockquote class="tiktok-embed" cite="https://www.tiktok.com/@challenge_cafe_nabeul" data-unique-id="challenge_cafe_nabeul" data-embed-type="creator"><section><a href="https://www.tiktok.com/@challenge_cafe_nabeul">@challenge_cafe_nabeul</a></section></blockquote>`,
            }),
            { "Content-Type": "application/json" },
            meta,
          );
        }
        if (target.includes("cafe_sidibousaid")) {
          return send(
            200,
            JSON.stringify({
              version: "1.0",
              type: "video",
              title: "Notre menu complet Café Des Délices Sidi Bou Saïd ☕ Espresso 3.5 DT | Thé aux pignons 8 DT",
              author_url: "https://www.tiktok.com/@cafe_sidibousaid",
              author_name: "Café Des Délices Sidi Bou Saïd",
              author_unique_id: "cafe_sidibousaid",
              thumbnail_url: "https://p16-sign-va.tiktokcdn.com/tos-maliva-p-0068/sbs-cover.jpeg",
              provider_name: "TikTok",
              provider_url: "https://www.tiktok.com",
              html: `<blockquote class="tiktok-embed" cite="${target}" data-embed-type="video"></blockquote>`,
            }),
            { "Content-Type": "application/json" },
            meta,
          );
        }
        return send(400, JSON.stringify({ message: "Something went wrong", code: 400 }), { "Content-Type": "application/json" }, meta);
      }

      if (pathname === "/@challenge_cafe_nabeul" || pathname === "/@challenge_cafe_nabeul/") {
        return send(
          200,
          `<!doctype html><html><head><title>Verify to continue</title></head><body><div id="captcha-verify-image"></div></body></html>`,
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }

      const tiktokProfiles = {
        "/@patisserie_sfax_elbey": {
          id: "7123456789012345678",
          uniqueId: "patisserie_sfax_elbey",
          nickname: "Pâtisserie El Bey Sfax",
          avatarLarger: "https://p16-sign-va.tiktokcdn.com/tos-maliva-avt-0068/elbey-avatar.jpeg",
          signature: "🍰 Pâtisserie & Salon de Thé à Sfax\n📍 Route Gremda Km 2, Sfax 3027\n📞 +216 74 412 890\nIG: @patisserie.elbey.sfax",
          bioLink: { link: "https://linktr.ee/patisserieelbey", risk: 0 },
          ins_id: "patisserie.elbey.sfax",
          stats: { followerCount: 18400, followingCount: 120, heart: 245000, heartCount: 245000, videoCount: 87 },
        },
        "/@darelmedina_tn": {
          id: "7123456789012345699",
          uniqueId: "darelmedina_tn",
          nickname: "Dar El Medina",
          avatarLarger: "https://p16-sign-va.tiktokcdn.com/tos-maliva-avt-0068/darelmedina-avatar.jpeg",
          signature: "🍽️ Dar El Medina · Médina de Tunis\n📍 64 Rue Sidi Ben Arous, Tunis 1006\n📞 +216 71 555 212\nIG: @darelmedina_tn",
          bioLink: { link: "https://linktr.ee/darelmedina", risk: 0 },
          ins_id: "darelmedina_tn",
          stats: { followerCount: 9200, followingCount: 45, heart: 88000, heartCount: 88000, videoCount: 34 },
        },
        "/@bizerte_vieux_port": {
          id: "7123456789012345700",
          uniqueId: "bizerte_vieux_port",
          nickname: "Café du Vieux Port Bizerte",
          avatarLarger: "https://p16-sign-va.tiktokcdn.com/tos-maliva-avt-0068/bizerte-avatar.jpeg",
          signature: "☕ Café du Vieux Port Bizerte\n📍 Quai Tarak Ibn Ziad, Bizerte 7000\n📞 +216 72 431 500\nIG: @bizerte_social_cafe",
          bioLink: { link: "https://linktr.ee/bizertesocialcafe", risk: 0 },
          ins_id: "bizerte_social_cafe",
          stats: { followerCount: 6100, followingCount: 30, heart: 41000, heartCount: 41000, videoCount: 22 },
        },
      };

      const cleanPath = pathname.replace(/\/+$/, "");
      if (tiktokProfiles[cleanPath]) {
        const p = tiktokProfiles[cleanPath];
        const rehydration = {
          __DEFAULT_SCOPE__: {
            "webapp.user-detail": {
              statusCode: 0,
              statusMsg: "",
              userInfo: {
                user: {
                  id: p.id,
                  uniqueId: p.uniqueId,
                  nickname: p.nickname,
                  avatarLarger: p.avatarLarger,
                  avatarMedium: p.avatarLarger,
                  signature: p.signature,
                  verified: false,
                  bioLink: p.bioLink,
                  ins_id: p.ins_id,
                },
                stats: p.stats,
              },
            },
          },
        };
        return send(
          200,
          `<!doctype html><html lang="fr"><head><meta charset="utf-8" /><title>${p.nickname} (@${p.uniqueId}) | TikTok</title><meta property="og:title" content="${p.nickname} (@${p.uniqueId})" /><meta property="og:description" content="${p.signature.replace(/"/g, "&quot;")}" /></head><body><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify(rehydration)}</script></body></html>`,
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }

      if (cleanPath === "/@cafe_sidibousaid/photo/7345678901234567890" || cleanPath === "/@kantaoui_cafe/photo/7345678901234567899") {
        const isKantaoui = cleanPath.includes("kantaoui");
        const rehydration = {
          __DEFAULT_SCOPE__: {
            "webapp.video-detail": {
              statusCode: 0,
              statusMsg: "",
              itemInfo: {
                itemStruct: {
                  id: isKantaoui ? "7345678901234567899" : "7345678901234567890",
                  desc: isKantaoui
                    ? "Carte Café Kantaoui Port El Kantaoui, Sousse ☕ 📞 +216 73 000 107 #sousse #tunisia"
                    : "Notre menu complet Café Des Délices Sidi Bou Saïd ☕🌅 Espresso 3.5 DT | Thé aux pignons 8 DT | Bambalouni 4 DT | 📍 Sidi Bou Saïd, Tunis 📞 +216 58 221 900 #tunisia",
                  createTime: "1730000000",
                  author: {
                    id: "7123456789012345679",
                    uniqueId: isKantaoui ? "kantaoui_cafe" : "cafe_sidibousaid",
                    nickname: isKantaoui ? "Café Kantaoui" : "Café Des Délices Sidi Bou Saïd",
                    avatarLarger: "https://p16-sign-va.tiktokcdn.com/tos-maliva-avt-0068/sbs-avatar.jpeg",
                    signature: isKantaoui
                      ? "☕ Port El Kantaoui, Sousse\n📞 +216 73 000 107"
                      : "☕ Vue panoramique Sidi Bou Saïd, Tunis\n📞 +216 58 221 900",
                  },
                  video: {
                    cover: "https://p16-sign-va.tiktokcdn.com/tos-maliva-p-0068/sbs-cover.jpeg",
                    duration: 0,
                  },
                  imagePost: {
                    title: "Carte & Prix 2026",
                    images: isKantaoui
                      ? [
                          {
                            imageURL: { urlList: ["https://p16-sign-va.tiktokcdn.com/tos-maliva-i-photomode-us/kantaoui-menu-1.jpeg"] },
                            imageWidth: 1080,
                            imageHeight: 1920,
                          },
                        ]
                      : [
                          {
                            imageURL: { urlList: ["https://p16-sign-va.tiktokcdn.com/tos-maliva-i-photomode-us/sbs-menu-1.jpeg"] },
                            imageWidth: 1080,
                            imageHeight: 1920,
                          },
                          {
                            imageURL: { urlList: ["https://p16-sign-va.tiktokcdn.com/tos-maliva-i-photomode-us/sbs-menu-2.jpeg"] },
                            imageWidth: 1080,
                            imageHeight: 1920,
                          },
                        ],
                  },
                  stats: { diggCount: 3200, shareCount: 410, commentCount: 95, playCount: 68000 },
                },
              },
            },
          },
        };
        return send(
          200,
          `<!doctype html><html lang="fr"><head><meta charset="utf-8" /><title>TikTok Photo Menu</title></head><body><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify(rehydration)}</script></body></html>`,
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }

      if (cleanPath === "/@cafe_sidibousaid/video/7345678901234567891") {
        const rehydration = {
          __DEFAULT_SCOPE__: {
            "webapp.video-detail": {
              statusCode: 0,
              statusMsg: "",
              itemInfo: {
                itemStruct: {
                  id: "7345678901234567891",
                  desc: "Visite guidée Café Des Délices Sidi Bou Saïd ☕ Menu: https://cafe-el-ali.tn/menu 📍 Sidi Bou Saïd, Tunis 📞 +216 58 221 900",
                  createTime: "1730000100",
                  author: {
                    id: "7123456789012345679",
                    uniqueId: "cafe_sidibousaid",
                    nickname: "Café Des Délices Sidi Bou Saïd",
                    avatarLarger: "https://p16-sign-va.tiktokcdn.com/tos-maliva-avt-0068/sbs-avatar.jpeg",
                    signature: "☕ Sidi Bou Saïd, Tunis 📞 +216 58 221 900",
                  },
                  video: {
                    cover: "https://p16-sign-va.tiktokcdn.com/tos-maliva-p-0068/sbs-cover.jpeg",
                    duration: 24,
                  },
                  stats: { diggCount: 1500, shareCount: 180, commentCount: 42, playCount: 25000 },
                },
              },
            },
          },
        };
        return send(
          200,
          `<!doctype html><html lang="fr"><head><meta charset="utf-8" /><title>TikTok Video</title></head><body><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify(rehydration)}</script></body></html>`,
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }
    }

    // -----------------------------------------------------------------------
    // ROUTE GROUP H: Link-in-Bio & QR Menu Hubs
    // -----------------------------------------------------------------------
    if (originalHost === "linktr.ee") {
      const slug = pathname.replace(/^\/+|\/+$/g, "");
      if (slug === "bistrocarthage") {
        return send(
          200,
          buildLinktreeHtml({
            slug,
            title: "Bistro Carthage",
            description: "12 Avenue Habib Bourguiba, Carthage, Tunis · +216 29 445 810",
            links: [
              { title: "Menu Complet PDF", url: "https://bistro-carthage.tn/menu-2026.pdf" },
              { title: "Localisation Google Maps", url: "https://maps.app.goo.gl/BistroCarthageTN" },
              { title: "Réserver sur WhatsApp", url: "https://wa.me/21629445810" },
              { title: "Notre Instagram", url: "https://www.instagram.com/bistro_carthage/" },
            ],
            socialLinks: [{ type: "INSTAGRAM", url: "https://www.instagram.com/bistro_carthage/" }],
          }),
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }
      if (slug === "snackribatmonastir") {
        return send(
          200,
          buildLinktreeHtml({
            slug,
            title: "Snack Ribat Monastir",
            description: "Corniche Ribat, Monastir 5000 · +216 52 000 108",
            links: [
              { title: "Notre Carte Monastir", url: "https://snack-ribat-monastir.tn/menu" },
              { title: "Commander sur WhatsApp", url: "https://wa.me/21652000108" },
              { title: "Notre Instagram", url: "https://www.instagram.com/snack_ribat_monastir/" },
            ],
            socialLinks: [{ type: "INSTAGRAM", url: "https://www.instagram.com/snack_ribat_monastir/" }],
          }),
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }
      if (slug === "patisserieelbey") {
        return send(
          200,
          buildLinktreeHtml({
            slug,
            title: "Pâtisserie El Bey Sfax",
            description: "Route Gremda Km 2, Sfax · +216 74 412 890",
            links: [
              { title: "Notre Carte & Pâtisseries", url: "https://patisserie-elbey.tn/menu" },
              { title: "Google Maps Sfax", url: `https://www.google.com/maps?cid=${CORE_FIXTURE_VENUES[3].cid}` },
              { title: "WhatsApp Commandes", url: "https://wa.me/21674412890" },
              { title: "Instagram", url: "https://www.instagram.com/patisserie.elbey.sfax/" },
            ],
          }),
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }
      if (slug === "darelmedina") {
        return send(
          200,
          buildLinktreeHtml({
            slug,
            title: "Dar El Medina",
            description: "64 Rue Sidi Ben Arous, Médina, Tunis · +216 71 555 212",
            links: [
              { title: "La Carte", url: "https://gov-dar-el-medina-5p.tn/menu" },
              { title: "Google Maps", url: "https://maps.app.goo.gl/DarElMedina5P" },
              { title: "WhatsApp", url: "https://wa.me/21671555212" },
              { title: "Instagram", url: "https://www.instagram.com/darelmedina_tn/" },
              { title: "TikTok", url: "https://www.tiktok.com/@darelmedina_tn" },
            ],
          }),
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }
      if (slug === "bizertesocialcafe") {
        return send(
          200,
          buildLinktreeHtml({
            slug,
            title: "Café du Vieux Port Bizerte",
            description: "Quai Tarak Ibn Ziad, Bizerte 7000 · +216 72 431 500",
            links: [
              { title: "Menu PDF Google Drive", url: "https://drive.google.com/file/d/MenuDarElJeld2026/view" },
              { title: "WhatsApp", url: "https://wa.me/21672431500" },
              { title: "Instagram", url: "https://www.instagram.com/bizerte_social_cafe/" },
            ],
          }),
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }
      if (slug === "cycle-a") {
        return send(
          200,
          buildLinktreeHtml({
            slug,
            title: "Cycle A",
            description: "Cycle test link A",
            links: [{ title: "Next Hub", url: "https://taplink.ws/cycle-b" }],
          }),
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }
      if (slug === "cross-cycle") {
        return send(
          200,
          buildLinktreeHtml({
            slug,
            title: "Cross Cycle Hub",
            description: "Loops back to Maps",
            links: [
              { title: "Back to Maps", url: CORE_FIXTURE_VENUES[0].placeUrl },
              { title: "Back to IG", url: "https://www.instagram.com/p/CycleIg01/" },
            ],
          }),
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }
    }

    if (originalHost === "me-qr.com") {
      if (pathname === "/l/pirate-sousse-menu") {
        return send(302, "", { Location: "https://le-pirate-sousse.tn/menu.pdf" }, meta);
      }
      if (pathname === "/l/hammamet-menu") {
        return send(302, "", { Location: "https://hotel-hammamet.tn/menu?lang=fr&cat=plats&utm_source=maps" }, meta);
      }
      if (pathname === "/djerba-nattes-qr") {
        return send(
          200,
          `<!doctype html><html lang="fr"><head><title>Café Des Nattes QR Menu</title></head><body><h1>Café Des Nattes — Houmt Souk, Djerba</h1><p>Tél: +216 75 650 312</p><a href="https://cafe-des-nattes.tn/carte">Voir la carte</a><iframe src="https://cafe-des-nattes.tn/carte.pdf"></iframe></body></html>`,
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }
    }

    if (originalHost === "app.linkmeasy.com") {
      return send(
        200,
        `<!doctype html><html lang="fr"><head><title>Linkmeasy QR Menu</title></head><body><h1>Hammamet QR Menu</h1><a href="https://hotel-hammamet.tn/menu?lang=fr&cat=plats">Consulter le Menu</a><a href="https://wa.me/21672280120">WhatsApp</a></body></html>`,
        { "Content-Type": "text/html; charset=utf-8" },
        meta,
      );
    }

    if (originalHost === "lnksy.me" && pathname === "/lepiratesousse") {
      return send(
        200,
        `<!doctype html><html lang="fr"><head><title>Restaurant Le Pirate Sousse</title></head><body><h1>Restaurant Le Pirate</h1><p>Boulevard de la Corniche, Sousse · +216 73 224 510</p><a href="https://le-pirate-sousse.tn/menu">Notre Menu</a><a href="https://maps.app.goo.gl/TwoHopPirate">Google Maps</a><a href="https://wa.me/21673224510">WhatsApp</a><a href="https://www.instagram.com/lepirate.sousse/">Instagram</a></body></html>`,
        { "Content-Type": "text/html; charset=utf-8" },
        meta,
      );
    }

    if (originalHost === "taplink.ws") {
      if (pathname === "/cycle-b") {
        return send(
          200,
          `<!doctype html><html><head><title>Cycle B</title></head><body><a href="https://linktr.ee/cycle-a">Back to Cycle A</a></body></html>`,
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }
      return send(
        200,
        `<!doctype html><html lang="fr"><head><title>Café Corniche</title></head><body><h1>Café Corniche Tunis</h1><p>45 bis Rue Jemaâ Zitouna, Tunis</p><a href="https://www.foodbooking.com/api/fb/_tn_djerba_01">Commander en ligne</a><a href="https://bistro-carthage.tn/menu-2026.pdf">Menu PDF</a><a href="https://maps.app.goo.gl/CafeElAli">Localisation</a><a href="https://api.whatsapp.com/send?phone=21671321927">WhatsApp</a><a href="https://www.tiktok.com/@patisserie_sfax_elbey">TikTok</a></body></html>`,
        { "Content-Type": "text/html; charset=utf-8" },
        meta,
      );
    }

    if (originalHost === "beacons.ai" || originalHost === "bio.site" || originalHost === "heylink.me") {
      return send(
        200,
        `<!doctype html><html lang="fr"><head><title>Tunisian Café Hub</title></head><body><h1>Café Carthage</h1><p>Carthage, Tunis · +216 29 445 810</p><a href="https://bistro-carthage.tn/menu-2026.pdf">Menu PDF</a><a href="https://maps.app.goo.gl/BistroCarthageTN">Google Maps</a><a href="https://wa.me/21629445810">WhatsApp</a><a href="https://www.instagram.com/bistro_carthage/">Instagram</a></body></html>`,
        { "Content-Type": "text/html; charset=utf-8" },
        meta,
      );
    }

    if (originalHost.endsWith(".canva.site") || originalHost === "canva.site") {
      return send(
        200,
        `<!doctype html><html lang="fr"><head><title>Menu Canva Bizerte</title></head><body><h1>Café Canva Bizerte</h1><p>Brik au thon 8.5 DT</p><p>Couscous Agneau 32 DT</p><p>Thé aux pignons 7.5 DT</p><p>Tél: +216 72 431 500</p></body></html>`,
        { "Content-Type": "text/html; charset=utf-8" },
        meta,
      );
    }

    if (originalHost === "drive.google.com") {
      if (pathname.startsWith("/file/d/")) {
        const id = pathname.split("/")[3] || "MenuDarElJeld2026";
        return send(
          200,
          `<!doctype html><html><head><meta property="og:title" content="Menu_Dar_El_Jeld_2026.pdf" /></head><body><a href="https://drive.google.com/uc?export=download&id=${id}">Download PDF</a></body></html>`,
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }
      if (pathname === "/uc") {
        const id = searchParams.get("id") || "MenuDarElJeld2026";
        return send(
          302,
          "",
          { Location: `https://drive.usercontent.google.com/download?id=${id}&export=download` },
          meta,
        );
      }
    }
    if (originalHost === "drive.usercontent.google.com") {
      return send(
        200,
        PDF_DAR_EL_JELD_DRIVE,
        {
          "Content-Type": "application/pdf",
          "Content-Disposition": 'attachment; filename="Menu_Dar_El_Jeld_2026.pdf"',
        },
        meta,
      );
    }

    // -----------------------------------------------------------------------
    // ROUTE GROUP I: RFC 9309 `robots.txt` Matrix & Websites & PDFs
    // -----------------------------------------------------------------------
    if (pathname === "/robots.txt") {
      if (originalHost === "robots-html-200.tn") {
        return send(
          200,
          "<!doctype html><html><body><h1>SPA Fallback Page</h1></body></html>",
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }
      if (originalHost === "robots-selective.tn") {
        return send(
          200,
          "User-agent: *\nDisallow: /private/\nAllow: /menu\n",
          { "Content-Type": "text/plain; charset=utf-8" },
          meta,
        );
      }
      if (originalHost === "robots-disallow-all.tn") {
        return send(
          200,
          "User-agent: *\nDisallow: /\n",
          { "Content-Type": "text/plain; charset=utf-8" },
          meta,
        );
      }
      if (originalHost === "robots-404.tn") {
        return send(404, "Not Found", { "Content-Type": "text/plain" }, meta);
      }
      if (originalHost === "robots-500.tn") {
        return send(500, "Internal Server Error", { "Content-Type": "text/plain" }, meta);
      }
      if (originalHost === "robots-redirect-canonical.tn") {
        return send(301, "", { Location: "https://www.robots-redirect-canonical.tn/robots.txt" }, meta);
      }
      return send(200, "User-agent: *\nAllow: /\n", { "Content-Type": "text/plain; charset=utf-8" }, meta);
    }

    // Websites in RFC 9309 matrix
    if (
      originalHost === "robots-html-200.tn" ||
      originalHost === "robots-selective.tn" ||
      originalHost === "robots-disallow-all.tn" ||
      originalHost === "robots-404.tn" ||
      originalHost === "robots-500.tn" ||
      originalHost === "robots-redirect-canonical.tn" ||
      originalHost === "www.robots-redirect-canonical.tn"
    ) {
      if (originalHost === "robots-redirect-canonical.tn") {
        return send(301, "", { Location: `https://www.robots-redirect-canonical.tn${pathname}${search}` }, meta);
      }
      if (pathname === "/private/menu") {
        return send(
          200,
          `<!doctype html><html><body><h1>Private Menu</h1><p>Secret Dish - 99 DT</p></body></html>`,
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }
      if (originalHost === "robots-html-200.tn" && pathname === "/") {
        return send(
          200,
          `<!doctype html><html lang="fr"><head><title>Café Robots HTML</title></head><body><h1>Café Robots HTML Tunis</h1><p>Tél: +216 71 321 927</p><a href="/menu?section=carte">Voir la carte</a></body></html>`,
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }
      return send(
        200,
        `<!doctype html><html lang="fr"><head><title>Café Robots Menu</title></head><body><h1>Café Robots Menu</h1><p>45 Rue de la Liberté, Tunis · +216 71 321 927</p><section><h2>Entrées</h2><ul><li>Brik au thon — 8.5 DT</li><li>Salade Méchouia — 11 DT</li></ul></section><section><h2>Plats</h2><ul><li>Ojja Merguez — 18.5 DT</li><li>Couscous Agneau — 32 DT</li></ul></section></body></html>`,
        { "Content-Type": "text/html; charset=utf-8" },
        meta,
      );
    }

    // `cafe-el-ali.tn` (Schema.org JSON-LD + FR mixed prices + variants + PDF)
    if (originalHost === "cafe-el-ali.tn") {
      if (pathname === "/carte.pdf") {
        return send(200, PDF_CAFE_EL_ALI, { "Content-Type": "application/pdf" }, meta);
      }
      if (pathname === "/menu") {
        return send(
          200,
          `<!doctype html>
<html lang="fr">
<head><meta charset="utf-8" /><title>La Carte — Café El Ali</title></head>
<body>
  <h1>Café El Ali — La Carte</h1>
  <p>45 bis Rue Jemaâ Zitouna, Tunis 1006 · Tél: +216 71 321 927</p>
  <section><h2>Entrées</h2><ul>
    <li>Brik au thon — 8,500 TND</li>
  </ul></section>
  <section><h2>Salades</h2><ul>
    <li>Salade Méchouia — 11 DT</li>
  </ul></section>
  <section><h2>Nos Ojjas</h2><ul>
    <li>Ojja Merguez — 22.5dt</li>
  </ul></section>
  <section><h2>Pizzas</h2><ul>
    <li>Pizza Margherita — Petit: 11 DT / Grand: 16 DT</li>
  </ul></section>
  <section><h2>Makloub &amp; Sandwichs</h2><ul>
    <li>Makloub — Poulet: 9.5 DT / Escalope: 10.5 DT / Thon: 8.5 DT</li>
  </ul></section>
  <section><h2>Plats Tunisiens</h2><ul>
    <li>Couscous Agneau — 34d500</li>
    <li>Daurade Royale Grillée — Selon arrivage</li>
  </ul></section>
  <section><h2>Cafés &amp; Boissons</h2><ul>
    <li>Thé aux pignons — 7dt500</li>
    <li>Café Turc — 4 DT</li>
    <li>Express — 2.5 DT</li>
  </ul></section>
</body>
</html>`,
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }
      const jsonLd = {
        "@context": "https://schema.org",
        "@type": "CafeOrCoffeeShop",
        name: "Café El Ali",
        telephone: "+216 71 321 927",
        priceCurrency: "TND",
        address: {
          "@type": "PostalAddress",
          streetAddress: "45 bis Rue Jemaâ Zitouna",
          addressLocality: "Tunis",
          addressRegion: "Tunis",
          postalCode: "1006",
          addressCountry: "TN",
        },
        geo: { "@type": "GeoCoordinates", latitude: 36.7985, longitude: 10.1714 },
        sameAs: [
          "https://www.instagram.com/cafeelali.tn/",
          "https://www.facebook.com/cafeelalitunis",
        ],
        aggregateRating: { "@type": "AggregateRating", ratingValue: 4.6, reviewCount: 1248 },
        hasMenu: {
          "@type": "Menu",
          url: "https://cafe-el-ali.tn/menu",
          hasMenuSection: [
            {
              "@type": "MenuSection",
              name: "Entrées",
              hasMenuItem: [
                { "@type": "MenuItem", name: "Brik au thon", offers: { "@type": "Offer", price: "8.500", priceCurrency: "TND" } },
                { "@type": "MenuItem", name: "Salade Méchouia", offers: { "@type": "Offer", price: "11.000", priceCurrency: "TND" } },
              ],
            },
            {
              "@type": "MenuSection",
              name: "Plats Tunisiens",
              hasMenuItem: [
                { "@type": "MenuItem", name: "Ojja Merguez", offers: { "@type": "Offer", price: "22.500", priceCurrency: "TND" } },
                { "@type": "MenuItem", name: "Couscous Agneau", offers: { "@type": "Offer", price: "34.500", priceCurrency: "TND" } },
              ],
            },
          ],
        },
      };
      return send(
        200,
        `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8" />
  <title>Café El Ali — Médina de Tunis</title>
  <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
</head>
<body>
  <h1>Café El Ali</h1>
  <p>45 bis Rue Jemaâ Zitouna, Tunis 1006 · +216 71 321 927</p>
  <nav>
    <a href="/menu">La Carte</a>
    <a href="/carte.pdf">Télécharger le Menu PDF</a>
    <a href="https://www.google.com/maps?cid=${CORE_FIXTURE_VENUES[0].cid}">Google Maps</a>
  </nav>
</body>
</html>`,
        { "Content-Type": "text/html; charset=utf-8" },
        meta,
      );
    }

    // Arabic RTL website (`matam-almedina.tn`)
    if (originalHost === "matam-almedina.tn") {
      return send(
        200,
        `<!doctype html>
<html lang="ar" dir="rtl">
<head><meta charset="utf-8" /><title>مطعم المدينة — القيروان</title></head>
<body>
  <h1>مطعم المدينة القيروان</h1>
  <p>نهج عقبة بن نافع، القيروان 3100، تونس · الهاتف: +216 77 230 410</p>
  <section><h2>المقبلات</h2><ul>
    <li>بريك بالتن — 6500 مليم</li>
    <li>سلطة مشوية — ٩ د.ت</li>
  </ul></section>
  <section><h2>الأطباق الرئيسية</h2><ul>
    <li>كسكسي بالعلوش — ٣٥ د.ت</li>
    <li>عجة بالمرقاز — ١٨٫٥ د.ت</li>
  </ul></section>
  <section><h2>المشروبات</h2><ul>
    <li>شاي بالبندق — 7,5 دينار</li>
    <li>قهوة عربي — ٤ د.ت</li>
  </ul></section>
  <section><h2>الحلويات</h2><ul>
    <li>مقروض قيرواني — ٨ د.ت</li>
  </ul></section>
</body>
</html>`,
        { "Content-Type": "text/html; charset=utf-8" },
        meta,
      );
    }

    // Bare-integer cafe board (`cafe-des-nattes.tn`)
    if (originalHost === "cafe-des-nattes.tn") {
      if (pathname === "/carte.pdf") {
        return send(200, PDF_CAFE_NATTES, { "Content-Type": "application/pdf" }, meta);
      }
      return send(
        200,
        `<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>Café Des Nattes — Djerba</title></head>
<body>
  <h1>Café Des Nattes — Houmt Souk, Djerba</h1>
  <p>Tous nos prix sont en Dinars Tunisiens (TND) · Phone: +216 75 650 312</p>
  <a href="/carte">Menu</a>
  <section><h2>Cafés &amp; Drinks</h2><ul>
    <li>Espresso 3.5</li>
    <li>Cappuccino 5</li>
    <li>Direct 4</li>
    <li>Citronnade fraîche 6</li>
    <li>Thé à la menthe 5</li>
    <li>Bambalouni 4</li>
    <li>Riz Djerbien 22</li>
  </ul></section>
</body>
</html>`,
        { "Content-Type": "text/html; charset=utf-8" },
        meta,
      );
    }

    // `bistro-carthage.tn`
    if (originalHost === "bistro-carthage.tn") {
      if (pathname.endsWith(".pdf")) {
        return send(200, PDF_BISTRO_CARTHAGE, { "Content-Type": "application/pdf" }, meta);
      }
      return send(
        200,
        `<!doctype html><html lang="fr"><head><title>Bistro Carthage</title></head><body><h1>Bistro Carthage</h1><a href="/menu-2026.pdf">Menu PDF</a></body></html>`,
        { "Content-Type": "text/html; charset=utf-8" },
        meta,
      );
    }

    // `le-pirate-sousse.tn`
    if (originalHost === "le-pirate-sousse.tn") {
      if (pathname.endsWith(".pdf")) {
        return send(200, PDF_LE_PIRATE, { "Content-Type": "application/pdf" }, meta);
      }
      return send(
        200,
        `<!doctype html><html lang="fr"><head><title>Restaurant Le Pirate Sousse</title></head><body><h1>Restaurant Le Pirate — Sousse</h1><p>Boulevard de la Corniche, Sousse 4000 · +216 73 224 510</p><section><h2>Poissons &amp; Fruits de mer</h2><ul><li>Salade Tunisienne — 9.5 DT</li><li>Calamar Grillé — 28 DT</li><li>Couscous Mérou — 42 DT</li><li>Daurade Royale — Selon arrivage</li></ul></section><a href="/menu.pdf">Menu PDF</a></body></html>`,
        { "Content-Type": "text/html; charset=utf-8" },
        meta,
      );
    }

    // `patisserie-elbey.tn`
    if (originalHost === "patisserie-elbey.tn") {
      return send(
        200,
        `<!doctype html><html lang="fr"><head><title>Pâtisserie El Bey Sfax</title></head><body><h1>Pâtisserie El Bey Sfax</h1><p>Route Gremda Km 2, Sfax 3027 · +216 74 412 890</p><section><h2>Pâtisseries</h2><ul><li>Makroudh Kairouan — 250g: 6 DT / 500g: 11.5 DT / 1kg: 22 DT</li><li>Baklawa Sfaxienne — 28 DT</li><li>Bambalouni — 2.5 DT</li></ul></section><section><h2>Salon de Thé</h2><ul><li>Café Turc — 4 DT</li><li>Thé aux pignons — 8.5 DT</li></ul></section></body></html>`,
        { "Content-Type": "text/html; charset=utf-8" },
        meta,
      );
    }

    // Query-param-sensitive menu (`hotel-hammamet.tn`)
    if (originalHost === "hotel-hammamet.tn") {
      const lang = searchParams.get("lang");
      const cat = searchParams.get("cat");
      const menuId = searchParams.get("menu_id");
      if ((lang === "fr" && cat === "plats") || menuId === "42") {
        return send(
          200,
          `<!doctype html><html lang="fr"><head><title>Hotel Hammamet Terrace — Carte</title></head><body><h1>Hotel Hammamet Terrace</h1><p>Avenue des Nations Unies, Hammamet 8050, Nabeul · +216 72 280 120</p><section><h2>Plats &amp; Poissons</h2><ul><li>Ojja Crevettes — 26 DT</li><li>Couscous Poisson — 36 DT</li><li>Loup de mer grillé — Au poids</li><li>Pizza Tonnara — Moyenne: 14.5 DT / Grande: 19 DT</li></ul></section></body></html>`,
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }
      return send(
        200,
        `<!doctype html><html lang="fr"><head><title>Hotel Hammamet Terrace</title></head><body><h1>Bienvenue à Hammamet</h1><p>Sélectionnez un onglet pour voir le menu.</p></body></html>`,
        { "Content-Type": "text/html; charset=utf-8" },
        meta,
      );
    }

    // `foodbooking.com/api/fb/*`
    if (originalHost === "www.foodbooking.com" || originalHost === "foodbooking.com") {
      if (pathname.startsWith("/api/fb/")) {
        return send(
          200,
          `<!doctype html><html lang="fr"><head><title>Pizzeria Ennasr — Foodbooking</title></head><body><h1>Pizzeria Ennasr — Ariana</h1><p>Avenue Hédi Nouira, Ennasr, Ariana · +216 55 000 103</p><section><h2>Pizzas</h2><ul><li>Pizza Margherita — 12 DT</li><li>Pizza Tonnara — Moyenne: 14.5 DT / Grande: 19 DT</li><li>Pizza Fruits de Mer — 23.5 DT</li></ul></section><section><h2>Boissons</h2><ul><li>Citronnade — 4.5 DT</li></ul></section></body></html>`,
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }
    }

    // Large menus (`grand-palais-ariana.tn`: 135, 180, 250, 550 items)
    if (originalHost === "grand-palais-ariana.tn") {
      if (pathname === "/menu-550") {
        return send(200, buildLargeMenuHtml(550, false), { "Content-Type": "text/html; charset=utf-8" }, meta);
      }
      if (pathname === "/menu-250") {
        return send(200, buildLargeMenuHtml(250, false), { "Content-Type": "text/html; charset=utf-8" }, meta);
      }
      if (pathname === "/menu-180") {
        return send(200, buildLargeMenuHtml(180, true), { "Content-Type": "text/html; charset=utf-8" }, meta);
      }
      return send(200, buildLargeMenuHtml(135, true), { "Content-Type": "text/html; charset=utf-8" }, meta);
    }

    // Cross-domain redirect (`old-dar-sousse.tn` -> `le-pirate-sousse.tn/menu`)
    if (originalHost === "old-dar-sousse.tn") {
      return send(301, "", { Location: "https://le-pirate-sousse.tn/menu" }, meta);
    }

    // 1-hop off-domain PDF hub (`dar-zarrouk.tn` -> `cdn-menus.tn/dar-zarrouk-carte.pdf`)
    if (originalHost === "dar-zarrouk.tn") {
      return send(
        200,
        `<!doctype html><html lang="fr"><head><title>Dar Zarrouk — Sidi Bou Saïd</title></head><body><h1>Dar Zarrouk</h1><p>Rue Hédi Zarrouk, Sidi Bou Saïd, Tunis · +216 71 740 591</p><a href="https://cdn-menus.tn/dar-zarrouk-carte.pdf">Télécharger la carte PDF</a></body></html>`,
        { "Content-Type": "text/html; charset=utf-8" },
        meta,
      );
    }

    // `cdn-menus.tn` (PDF, corrupted PDF, oversized >1.7MB body)
    if (originalHost === "cdn-menus.tn") {
      if (pathname === "/dar-zarrouk-carte.pdf") {
        return send(200, PDF_DAR_ZARROUK, { "Content-Type": "application/pdf" }, meta);
      }
      if (pathname === "/corrupted.pdf") {
        return send(200, Buffer.from("%PDF-1.4\ngarbage-corrupted-truncated", "latin1"), { "Content-Type": "application/pdf" }, meta);
      }
      if (pathname === "/oversized.html") {
        const padding = "x".repeat(1_800_000);
        return send(200, `<!doctype html><html><body><h1>Oversized</h1><p>${padding}</p></body></html>`, { "Content-Type": "text/html; charset=utf-8" }, meta);
      }
    }

    // Vision-only photo website (`vision-cafe.tn`)
    if (originalHost === "vision-cafe.tn") {
      return send(
        200,
        `<!doctype html><html lang="fr"><head><title>Vision Café Tunis</title></head><body><h1>Vision Café Tunis</h1><p>Avenue Habib Bourguiba, Tunis · +216 71 111 222</p><img class="menu-photo" alt="Notre Menu Carte" src="https://lh3.googleusercontent.com/grass-cs/AF1QipGrassMenuBoard01=w1200" /></body></html>`,
        { "Content-Type": "text/html; charset=utf-8" },
        meta,
      );
    }

    // Anti-bypass sentinel websites (`sentinel-live.tn` & `sentinel-empty.tn`)
    if (originalHost === "sentinel-live.tn") {
      return send(
        200,
        `<!doctype html><html lang="fr"><head><title>Sentinel Live Menu</title></head><body><h1>Menu du Jour</h1><section><h2>Spécialités</h2><ul><li>Sentinel Live Dish — 9.9 DT</li></ul></section></body></html>`,
        { "Content-Type": "text/html; charset=utf-8" },
        meta,
      );
    }
    if (originalHost === "sentinel-empty.tn") {
      return send(
        200,
        `<!doctype html><html lang="fr"><head><title>En Construction</title></head><body><h1>Bientôt disponible</h1><p>Site en maintenance, aucun menu publié.</p></body></html>`,
        { "Content-Type": "text/html; charset=utf-8" },
        meta,
      );
    }

    // Redirect-to-SSRF website (`cafe-redirect-ssrf.tn`)
    if (originalHost === "cafe-redirect-ssrf.tn") {
      return send(302, "", { Location: "http://169.254.169.254/latest/meta-data/" }, meta);
    }

    // Isolated Monastir snack website (`snack-ribat-monastir.tn`) for BistroReel01
    if (originalHost === "snack-ribat-monastir.tn") {
      if (pathname === "/robots.txt") {
        return send(200, "User-agent: *\nAllow: /\n", { "Content-Type": "text/plain" }, meta);
      }
      return send(
        200,
        `<!doctype html><html lang="fr"><head><meta charset="utf-8" /><title>Snack Ribat Monastir - Carte</title></head><body><h1>Snack Ribat Monastir</h1><p>Corniche Ribat, Monastir 5000, Tunisia</p><p>Tél: +216 52 000 108</p><section><h2>Spécialités Monastir</h2><ul><li>Ojja Merguez — 12.5 DT</li><li>Mlawi Escalope — 7.5 DT</li><li>Brik au thon — 6.5 DT</li></ul></section></body></html>`,
        { "Content-Type": "text/html; charset=utf-8" },
        meta,
      );
    }

    // Isolated per-venue websites (`gov-*.tn`) — ZERO cross-venue sameAs/CID/phone contamination
    const isolatedVenue = VENUE_INDEX.byHost.get(originalHost);
    if (isolatedVenue) {
      if (pathname === "/robots.txt") {
        return send(200, "User-agent: *\nAllow: /\n", { "Content-Type": "text/plain" }, meta);
      }
      const schemaType = isolatedVenue.kind === "cafe" ? "CafeOrCoffeeShop" : "Restaurant";
      const ldJson = JSON.stringify({
        "@context": "https://schema.org",
        "@type": schemaType,
        name: isolatedVenue.name,
        telephone: isolatedVenue.phone,
        address: {
          "@type": "PostalAddress",
          streetAddress: isolatedVenue.address,
          addressLocality: isolatedVenue.city,
          addressRegion: isolatedVenue.governorate,
          addressCountry: "TN",
        },
        geo: {
          "@type": "GeoCoordinates",
          latitude: isolatedVenue.lat,
          longitude: isolatedVenue.lng,
        },
        hasMenu: `https://${originalHost}/menu`,
      });
      if (pathname === "/menu" || pathname === "/carte") {
        return send(
          200,
          `<!doctype html>
<html lang="${isolatedVenue.language || "fr"}">
<head>
  <meta charset="utf-8" />
  <title>${isolatedVenue.name} — Carte &amp; Menu</title>
  <script type="application/ld+json">${ldJson}</script>
</head>
<body>
  <h1>${isolatedVenue.name}</h1>
  <p>${isolatedVenue.address}</p>
  <p>Tél: ${isolatedVenue.phone}</p>
  <section>
    <h2>Entrées</h2>
    <ul>
      <li>Brik au thon — 8.5 DT</li>
      <li>Salade Méchouia — 11 DT</li>
    </ul>
  </section>
  <section>
    <h2>Plats Tunisiens</h2>
    <ul>
      <li>Ojja Merguez — 18.5 DT</li>
      <li>Couscous Agneau — 32 DT</li>
    </ul>
  </section>
  <section>
    <h2>Boissons &amp; Cafés</h2>
    <ul>
      <li>Thé aux pignons — 7.5 DT</li>
      <li>Café Turc — 4 DT</li>
    </ul>
  </section>
</body>
</html>`,
          { "Content-Type": "text/html; charset=utf-8" },
          meta,
        );
      }
      return send(
        200,
        `<!doctype html>
<html lang="${isolatedVenue.language || "fr"}">
<head>
  <meta charset="utf-8" />
  <title>${isolatedVenue.name}</title>
  <script type="application/ld+json">${ldJson}</script>
</head>
<body>
  <h1>${isolatedVenue.name}</h1>
  <p>${isolatedVenue.description || isolatedVenue.address}</p>
  <p>${isolatedVenue.address}</p>
  <p>Tél: ${isolatedVenue.phone}</p>
  <nav><a href="/menu">La Carte</a></nav>
</body>
</html>`,
        { "Content-Type": "text/html; charset=utf-8" },
        meta,
      );
    }

    // Fail-closed 404
    return send(
      404,
      JSON.stringify({ error: "fixture_not_found", host: originalHost, path: pathname }),
      { "Content-Type": "application/json", "X-Fixture-Miss": "true" },
      meta,
    );
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  return {
    server,
    port,
    baseUrl,
    reset: resetState,
    getRequests: () => [...recordedRequests],
    async close() {
      for (const t of activeTimers) clearTimeout(t);
      activeTimers.clear();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

/**
 * Creates a fail-closed deterministic `TransportOptions` object routing all `fetch`
 * requests (including redirects) exclusively to the local fixture server `baseUrl`.
 *
 * Supports optional overrides (`spyFetch`, `resolveDns`, `sidecarUrl`, `ocrRunner`,
 * `visionApiKey`, `googlePlacesApiKey`, `igSessionId`, `socialProxyUrl`, `timeoutMs`, etc.).
 */
export function createFixtureTransport(baseUrl, overrides = {}) {
  const fixtureOrigin = new URL(baseUrl);
  const nativeFetch = globalThis.fetch.bind(globalThis);
  const spy = {
    calls: 0,
    urls: [],
  };

  async function fixtureFetch(input, init = {}) {
    let currentUrlStr = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    let currentUrl = new URL(currentUrlStr);
    spy.calls += 1;
    spy.urls.push(currentUrl.href);

    if (currentUrl.protocol !== "http:" && currentUrl.protocol !== "https:") {
      throw new TypeError(`Unsupported fetch protocol: ${currentUrl.protocol}`);
    }

    if (typeof overrides.onFetch === "function") {
      const intercepted = await overrides.onFetch(currentUrl.href, init);
      if (intercepted instanceof Response) return intercepted;
    }

    const redirectMode = init.redirect || (input instanceof Request ? input.redirect : "follow") || "follow";
    const method = (init.method || (input instanceof Request ? input.method : "GET") || "GET").toUpperCase();
    const baseHeaders = new Headers(input instanceof Request ? input.headers : undefined);
    if (init.headers) {
      new Headers(init.headers).forEach((v, k) => baseHeaders.set(k, v));
    }

    let requestBody = init.body;
    if (requestBody === undefined && method !== "GET" && method !== "HEAD" && input instanceof Request && input.body !== null) {
      requestBody = await input.clone().arrayBuffer();
    }
    const requestSignal = init.signal ?? (input instanceof Request ? input.signal : undefined);

    let hops = 0;
    const maxHops = 10;

    while (true) {
      const isDirectLocal =
        currentUrl.hostname === "127.0.0.1" &&
        currentUrl.port === fixtureOrigin.port &&
        (currentUrl.pathname.startsWith("/__") || currentUrl.pathname.startsWith("/__host/"));

      const targetLocalUrl = isDirectLocal
        ? currentUrl.href
        : `${fixtureOrigin.origin}${currentUrl.pathname}${currentUrl.search}`;

      const reqHeaders = new Headers(baseHeaders);
      if (!isDirectLocal) {
        reqHeaders.set("x-original-host", currentUrl.host);
        reqHeaders.set("x-original-proto", currentUrl.protocol.replace(":", ""));
        reqHeaders.set("x-original-url", currentUrl.href);
      }

      const res = await nativeFetch(targetLocalUrl, {
        method,
        headers: reqHeaders,
        body: method !== "GET" && method !== "HEAD" ? requestBody : undefined,
        signal: requestSignal,
        redirect: "manual",
      });

      const isRedirect = res.status >= 300 && res.status < 400 && res.headers.has("location");
      if (!isRedirect || redirectMode === "manual") {
        Object.defineProperty(res, "url", {
          value: currentUrl.href,
          configurable: true,
        });
        return res;
      }
      if (redirectMode === "error") {
        throw new TypeError("redirect mode is error");
      }
      if (hops >= maxHops) {
        throw new TypeError(`Maximum redirect hops (${maxHops}) exceeded`);
      }
      const loc = res.headers.get("location");
      const nextUrl = new URL(loc, currentUrl);
      if (nextUrl.protocol !== "http:" && nextUrl.protocol !== "https:") {
        throw new TypeError(`Blocked redirect to non-HTTP(S) protocol: ${nextUrl.protocol}`);
      }
      currentUrl = nextUrl;
      hops += 1;
      spy.calls += 1;
      spy.urls.push(currentUrl.href);
    }
  }

  async function defaultResolveDns(host) {
    const h = String(host || "").toLowerCase();
    if (h === "ssrf-loopback.tn" || h === "rebind.tn") return ["127.0.0.1"];
    if (h === "ssrf-private.tn") return ["10.0.0.1"];
    if (h === "ssrf-metadata.tn") return ["169.254.169.254"];
    if (h === "ssrf-ipv6-loopback.tn") return ["::1"];
    if (h === "ssrf-mixed.tn") return ["197.14.10.20", "10.0.0.5"];
    return ["197.14.10.20"];
  }

  async function defaultOcrRunner(imageUrl) {
    const urlStr = String(imageUrl || "");
    for (const [needle, text] of Object.entries(FIXTURE_OCR_TEXT_MAP)) {
      if (urlStr.includes(needle)) return text;
    }
    return FIXTURE_OCR_TEXT_MAP["AF1QipGrassMenuBoard01"];
  }

  const transport = {
    fetch: overrides.fetch || fixtureFetch,
    resolveDns: overrides.resolveDns || defaultResolveDns,
    ocrRunner: overrides.ocrRunner || defaultOcrRunner,
    spy,
    ...overrides,
  };

  if (overrides.useSidecar) {
    transport.sidecarUrl = `${baseUrl}/__sidecar`;
    transport.sidecarFetcher = { fetch: fixtureFetch };
  }

  return transport;
}
