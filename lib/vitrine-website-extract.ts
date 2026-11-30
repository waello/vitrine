import { parseHTML } from "linkedom";
import type { SocialLinks } from "./schema/venue-ingestion";
import {
  extractTunisianPhones,
  normalizeDigits,
  normalizeMultilingualText,
  parseTunisianPrice,
} from "./tunisia/normalize";
import { optionsCurrency } from "./vitrine";
import {
  MAX_MENU_DRAFT_ROWS,
  extractVariablePriceText,
  isMenuSectionHeading,
  parseMenuVariants,
  type MenuDraftRow,
} from "./vitrine-menu-import";
import type { WebsiteImport } from "./vitrine-website-data";
import {
  externalLink,
  isQrOrLinkHubHost,
  publicWebsiteUrl,
  sameWebsite,
} from "./vitrine-website-url";

const roots =
  /^(?:https?:\/\/schema\.org\/)?(?:Restaurant|FoodEstablishment|CafeOrCoffeeShop|Bakery|BarOrPub|LocalBusiness)$/i;
const menuContext =
  /\b(?:menu|menus|carte|tarifs|food-and-drink|dining-menu|nos-plats|boissons|patisserie|patisseries)\b|قائمة|الأسعار|المنيو/iu;
const onlineMenu = /\/(?:order|order-online|api\/fb)(?:\/|$)/i;
const reviewsContext =
  /\b(?:testimonials?|guest-reviews?|reviews?|avis|temoignages|témoignages|kundenstimmen)\b/i;
const photoContext = /\b(?:gallery|galerie|photos|menu|hero|food|dishes)\b/i;
const galleryPage = /\/(?:gallery|galerie|photos)(?:\/|$)/i;
const ignoredPhoto =
  /(?:logo|icon|favicon|badge|sprite|blank|avatar|placeholder|sharing|poster-default|googleusercontent|gravatar|dummy|award|app-store|google-play|tripadvisor|separator)/i;
const ignoredMenuImage =
  /(?:logo|icon|favicon|badge|sprite|blank|avatar|placeholder|sharing|poster-default|gravatar|dummy|award|app-store|google-play|tripadvisor|separator)/i;
const googlePhotoCdnHost =
  /^(?:lh[0-9]+\.googleusercontent\.com|streetviewpixels-pa\.googleapis\.com)$/i;
const ignoredName =
  /^(?:menu|home|prix|price|order|book|reserv(?:e|er)|download|restaurant|cart|opening|hours|reviews?|contact|subtotal|total|shipping|from|starting at|menu enfant|kids menu|add to|currency|basket|deals?|voir le menu|télécharger)\b/i;
const startingPrefixRe =
  /^(?:from|starting\s+at|[àa]\s+partir\s+de|d[èe]s|[اإأ]بتداءً?\s+من)\s+/i;
const explicitCurrencyRe =
  /(?:US\$|CA\$|CAD|USD|EUR|GBP|TND|DT|MAD|AED|\$|€|£|د\.?\s*ت|دينار|مليم|millimes?|\d\s*d\s*\d)/i;
const headingSelector =
  "h1,h2,h3,h4,h5,h6,[itemprop='name'],[data-menu-item-name]";
const menus = /^(?:https?:\/\/schema\.org\/)?(?:Menu|MenuSection)$/i;

type Entry = Record<string, unknown>;
type TextElement = {
  getAttribute(name: string): string | null;
  textContent: string | null;
};

export type FoundPage = WebsiteImport & {
  menuLinks: string[];
  offDomainMenuLinks: string[];
  reviewLinks: string[];
  galleryLinks: string[];
  menuImages: string[];
  orderingLink: string;
  socialLinks: SocialLinks;
};

function obj(value: unknown): Entry {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Entry)
    : {};
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : value == null ? [] : [value];
}

function clean(value: unknown, limit: number): string {
  return typeof value === "string"
    ? value
        .replace(/[\u0000-\u001f\u007f\u202a-\u202e]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, limit)
    : "";
}

function testType(node: Entry, pattern: RegExp): boolean {
  return array(node["@type"]).some(
    (value) => typeof value === "string" && pattern.test(value),
  );
}

function label(element: TextElement): string {
  return clean(element.getAttribute("content") || element.textContent || "", 300);
}

function sourceName(input: string): string {
  return normalizeMultilingualText(input).replace(/[^\p{L}\p{N}]+/gu, "");
}

function collectEmbeddedMenuEntries(
  document: ReturnType<typeof parseHTML>["document"],
): Entry[] {
  const entries: Entry[] = [];
  const parts: string[] = [];

  for (const script of document.querySelectorAll("script")) {
    const content = script.textContent ?? "";
    // 1. Next.js App Router RSC chunks (`self.__next_f.push`)
    const nextF = content.match(/^self\.__next_f\.push\((\[[\s\S]*\])\);?\s*$/)?.[1];
    if (nextF) {
      try {
        const chunk: unknown[] = JSON.parse(nextF);
        if (chunk[0] === 1 && typeof chunk[1] === "string") parts.push(chunk[1]);
      } catch {
        // Skip malformed chunk
      }
      continue;
    }

    // 2. Next.js Pages Router `__NEXT_DATA__` or FoodBooking inline JSON
    if (
      script.getAttribute("id") === "__NEXT_DATA__" ||
      (script.getAttribute("type") === "application/json" &&
        content.includes('"price"'))
    ) {
      try {
        const root = JSON.parse(content.trim());
        collectPriceObjectsRecursive(root, entries, 0);
      } catch {
        // Skip malformed JSON
      }
    }
  }

  for (const line of parts.join("").split("\n")) {
    const entry = line.match(/^[0-9a-f]+:([\[{].*)$/i)?.[1];
    if (!entry || !entry.includes('"price"')) continue;
    try {
      entries.push(obj(JSON.parse(entry)));
    } catch {
      // Ignore non-JSON instructions
    }
  }

  return entries;
}

function collectPriceObjectsRecursive(
  node: unknown,
  out: Entry[],
  depth: number,
): void {
  if (depth > 8 || out.length >= 600 || node == null) return;
  if (Array.isArray(node)) {
    for (const child of node) collectPriceObjectsRecursive(child, out, depth + 1);
    return;
  }
  if (typeof node === "object") {
    const rec = node as Entry;
    if (
      typeof rec.name === "string" &&
      (typeof rec.price === "number" || typeof rec.price === "string")
    ) {
      out.push(rec);
    }
    for (const val of Object.values(rec)) {
      if (val && typeof val === "object") {
        collectPriceObjectsRecursive(val, out, depth + 1);
      }
    }
  }
}

export function priceFor(
  input: string,
  preferred: string,
  allowBare: boolean,
): { price: number; currency: string; starting: boolean } | null {
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 48) return null;

  const starting = startingPrefixRe.test(trimmed);
  const body = starting ? trimmed.replace(startingPrefixRe, "").trim() : trimmed;
  const hasExplicit = explicitCurrencyRe.test(body);

  // If no explicit currency marker, require either allowBare + preferred currency or 3-decimal TND
  const normalizedBody = normalizeDigits(body).replace(/\u066B/g, ".");
  const isThreeDecimalTnd = /^\d{1,3}[.,]\d{3}$/.test(normalizedBody);
  if (!hasExplicit && !isThreeDecimalTnd && (!allowBare || !preferred)) {
    return null;
  }

  const parsed = parseTunisianPrice(body, {
    defaultCurrency: preferred || "TND",
    allowBare: allowBare || isThreeDecimalTnd,
  });
  if (!parsed || parsed.priceMillimes <= 0) return null;

  // Preserve `$` adopting preferred currency (e.g. CAD) when explicitly preferred
  let currency = parsed.currency;
  if (
    currency === "USD" &&
    preferred &&
    preferred !== "USD" &&
    /^\$\s*\d|\d\s*\$$/.test(normalizedBody) &&
    !/US\$/i.test(normalizedBody)
  ) {
    currency = preferred.toUpperCase();
  }

  if (!optionsCurrency.includes(currency)) return null;
  return { price: parsed.priceMillimes, currency, starting };
}

function websiteCurrency(business: Entry, base: URL, signal: string): string {
  const explicit = clean(business.priceCurrency, 3).toUpperCase();
  if (optionsCurrency.includes(explicit)) return explicit;

  const country = clean(obj(business.address).addressCountry, 40).toUpperCase();
  const mapping: Record<string, string> = {
    US: "USD",
    USA: "USD",
    "UNITED STATES": "USD",
    CA: "CAD",
    CANADA: "CAD",
    GB: "GBP",
    UK: "GBP",
    FR: "EUR",
    FRANCE: "EUR",
    TN: "TND",
    TUNISIA: "TND",
    TUNISIE: "TND",
    MA: "MAD",
    AE: "AED",
  };
  const byCountry = mapping[country];
  if (byCountry) return byCountry;

  if (base.hostname.endsWith(".ca")) return "CAD";
  if (base.hostname.endsWith(".uk")) return "GBP";
  if (base.hostname.endsWith(".tn")) return "TND";
  if (base.hostname.endsWith(".fr") || base.hostname.endsWith(".ie")) return "EUR";

  if (
    /\b(?:TND|DT)\b|د\.?\s*ت|دينار|مليم|\+216\s*[234579]|\b(?:Tunisie|Tunisia|تونس)\b/i.test(
      signal,
    )
  ) {
    return "TND";
  }

  if (
    /\b(?:AL|AK|AZ|AR|CA|CO|CT|FL|GA|HI|IL|IN|KY|MA|MD|MI|MN|MO|NC|NJ|NY|NV|OH|OR|PA|SC|TN|TX|UT|VA|WA|WI|WV)\s+\d{5}\b/.test(
      signal,
    )
  ) {
    return "USD";
  }
  return "";
}

function classifySocialAnchor(href: string, socials: SocialLinks): void {
  try {
    const u = new URL(href);
    if (u.protocol !== "https:" && u.protocol !== "http:") return;
    u.protocol = "https:";
    const host = u.hostname.toLowerCase();
    if (
      host === "instagram.com" ||
      host.endsWith(".instagram.com") ||
      host === "instagr.am"
    ) {
      socials.instagram ||= u.href;
    } else if (host === "tiktok.com" || host.endsWith(".tiktok.com")) {
      socials.tiktok ||= u.href;
    } else if (
      host === "facebook.com" ||
      host.endsWith(".facebook.com") ||
      host === "fb.com"
    ) {
      socials.facebook ||= u.href;
    } else if (
      host === "wa.me" ||
      host === "api.whatsapp.com" ||
      host === "whatsapp.com"
    ) {
      socials.whatsapp ||= u.href;
    } else if (/(?:^|\.)(?:foodbooking\.com|order\.online)$/i.test(host)) {
      socials.orderingUrls = [
        ...new Set([...(socials.orderingUrls ?? []), u.href]),
      ];
    } else if (isQrOrLinkHubHost(host)) {
      socials.linkinbio ||= u.href;
    }
  } catch {
    // ignore malformed anchor
  }
}

export function extractWebsitePage(
  html: string,
  base: URL,
  knownName = "",
  knownCurrency = "",
): FoundPage {
  const { document } = parseHTML(html);
  const scripts = Array.from(
    document.querySelectorAll("script[type='application/ld+json']"),
  ).slice(0, 25);
  const nodes = scripts.flatMap((script) => {
    try {
      return array(JSON.parse((script.textContent ?? "").trim())).flatMap(
        (node) => [obj(node), ...array(obj(node)["@graph"]).map(obj)],
      );
    } catch {
      return [];
    }
  });
  const byId = new Map(
    nodes.flatMap((node) =>
      typeof node["@id"] === "string"
        ? [[node["@id"], node] as const]
        : [],
    ),
  );
  function resolve(value: unknown): Entry {
    const entry = obj(value);
    return (
      byId.get(String(entry["@id"] ?? (typeof value === "string" ? value : ""))) ??
      entry
    );
  }

  const typed = nodes.filter(
    (node) => testType(node, roots) && clean(node.name, 75),
  );
  const business =
    typed.find(
      (node) => sourceName(String(node.name)) === sourceName(knownName),
    ) || (typed.length === 1 ? typed[0] : {});
  const meta = (name: string) =>
    document
      .querySelector(`meta[property="${name}"],meta[name="${name}"]`)
      ?.getAttribute("content");
  const orderOnline =
    base.hostname === "order.online" &&
    /^\/store\/[^/]+\/?$/.test(base.pathname);
  const merchant = orderOnline
    ? clean(
        document.querySelector("h1:not([data-testid='pageHeader'])")?.textContent,
        75,
      )
    : "";
  const name =
    clean(business.name, 75) ||
    knownName ||
    merchant ||
    clean(meta("og:site_name"), 75) ||
    clean(
      document.querySelector("title")?.textContent?.split(/\s+[|–—]\s+/)[0],
      75,
    );
  const addressObject = resolve(business.address);
  const address =
    clean(business.address, 200) ||
    [
      addressObject.streetAddress,
      addressObject.addressLocality,
      addressObject.addressRegion,
      addressObject.postalCode,
    ]
      .map((part) => clean(part, 80))
      .filter(Boolean)
      .join(", ")
      .slice(0, 200);

  const pageSignal = clean(document.body?.textContent, 140_000);
  const rawTelephone =
    clean(business.telephone, 36) ||
    clean(
      document.querySelector("a[href^='tel:']")?.getAttribute("href")?.slice(4),
      36,
    );
  const phone = /^[+\d(). -]+$/.test(rawTelephone)
    ? rawTelephone
    : extractTunisianPhones(pageSignal)[0] ?? "";
  const currency =
    websiteCurrency(business, base, pageSignal) || knownCurrency;

  const out: FoundPage = {
    source: base.href,
    name,
    address,
    description: clean(business.description, 300),
    phone,
    currency,
    menu: [],
    menuUrl: "",
    photos: [],
    reviews: [],
    reviewUrl: "",
    menuLinks: [],
    offDomainMenuLinks: [],
    reviewLinks: [],
    galleryLinks: [],
    menuImages: [],
    orderingLink: "",
    socialLinks: {},
  };

  const mapIds = new Set<string>();
  for (const anchor of document.querySelectorAll("a[href]")) {
    const href = anchor.getAttribute("href") || "";
    classifySocialAnchor(href, out.socialLinks);
    if (!/^https:\/\/(?:maps|www)\.google\.[a-z.]+\//i.test(href)) continue;
    try {
      const cid = new URL(href).searchParams.get("cid");
      if (cid && /^\d{1,20}$/.test(cid)) mapIds.add(cid);
    } catch {
      // ignore
    }
  }
  if (mapIds.size === 1) out.mapsCid = [...mapIds][0];

  const siteLinks = Array.from(document.querySelectorAll("a[href]")).slice(
    0,
    650,
  );
  function addSameOriginLink(input: unknown, target: string[]) {
    const href = typeof input === "string" ? publicWebsiteUrl(input, base) : null;
    if (
      href &&
      sameWebsite(href, base) &&
      href.href !== base.href &&
      !target.includes(href.href) &&
      !/\.(jpeg|jpg|png|webp)$/i.test(href.pathname)
    ) {
      target.push(href.href);
    }
  }

  function addOffDomainMenuLink(input: unknown) {
    if (out.offDomainMenuLinks.length >= 6) return;
    const href = typeof input === "string" ? publicWebsiteUrl(input, base) : null;
    if (
      href &&
      !sameWebsite(href, base) &&
      href.href !== base.href &&
      !out.offDomainMenuLinks.includes(href.href) &&
      !/\.(jpeg|jpg|png|webp)$/i.test(href.pathname)
    ) {
      out.offDomainMenuLinks.push(href.href);
    }
  }

  for (const menu of array(business.hasMenu ?? business.menu)) {
    const candidate = typeof menu === "string" ? menu : obj(menu).url;
    addSameOriginLink(candidate, out.menuLinks);
    addOffDomainMenuLink(candidate);
  }

  const menuImages = new Set<string>();
  for (const link of siteLinks) {
    const href = link.getAttribute("href") ?? "";
    if (!href || href.startsWith("#")) continue;
    const text = clean(link.textContent, 90);
    const aria = clean(link.getAttribute("aria-label"), 90);
    const linkLabel = `${text} ${aria}`.trim();
    const path = href.split(/[?#]/)[0].split("/").slice(-2).join("/");

    if (!out.orderingLink && /\b(?:order|pickup|delivery|commander)\b/i.test(linkLabel)) {
      const destination = publicWebsiteUrl(href, base);
      if (
        destination &&
        ((destination.hostname === "order.online" &&
          /^\/store\/[^/]+\/?$/.test(destination.pathname)) ||
          (/(?:^|\.)foodbooking\.com$/i.test(destination.hostname) &&
            /^\/api\/fb(?:\/|$)/i.test(destination.pathname)))
      ) {
        out.orderingLink = destination.href;
      }
    }

    const resolvedUrl = publicWebsiteUrl(href, base);
    if (
      resolvedUrl &&
      /\.(?:jpe?g|png|webp)$/i.test(resolvedUrl.pathname) &&
      menuContext.test(linkLabel)
    ) {
      menuImages.add(resolvedUrl.href);
    }

    const looksLikeMenuLink =
      menuContext.test(path) ||
      /^(?:(?:view|see|download|voir|télécharger|consulter)\s+)?(?:(?:the|main|our|le|la|notre)\s+)?(?:menu|menus|carte|tarifs|قائمة الطعام|القائمة)(?:\b|$)/iu.test(
        text,
      ) ||
      (onlineMenu.test("/" + path) && /^(?:order online|commander)$/i.test(text));

    if (looksLikeMenuLink) {
      addSameOriginLink(href, out.menuLinks);
    }

    // Collect 1-hop off-domain menu/PDF/QR-hub links
    if (resolvedUrl && !sameWebsite(resolvedUrl, base)) {
      const isPdf = /\.pdf$/i.test(resolvedUrl.pathname);
      const isHub = isQrOrLinkHubHost(resolvedUrl.hostname);
      if (isPdf || isHub || looksLikeMenuLink) {
        addOffDomainMenuLink(href);
      }
    }

    if (
      reviewsContext.test(path) ||
      /^(?:guest |customer )?(?:reviews|testimonials|avis)$/i.test(text)
    ) {
      addSameOriginLink(href, out.reviewLinks);
    }
    if (
      galleryPage.test("/" + path) ||
      /^(?:photo )?(?:gallery|galerie|photos)$/i.test(text)
    ) {
      addSameOriginLink(href, out.galleryLinks);
    }
  }

  for (const image of document.querySelectorAll("img")) {
    const raw = image.getAttribute("data-src") || image.getAttribute("src") || "";
    const href = publicWebsiteUrl(raw, base);
    if (!href || !raw) continue;
    const alt = clean(image.getAttribute("alt"), 100);
    const cls = clean(image.getAttribute("class"), 100);
    const filename = href.pathname.split("/").at(-1) ?? "";
    const imgLabel = `${filename} ${alt} ${cls}`.replace(/[_-]+/g, " ");
    const attrLabel = `${alt} ${cls}`.replace(/[_-]+/g, " ");
    const isGooglePhoto = googlePhotoCdnHost.test(href.hostname);
    const hasImageExt = /\.(?:jpeg|jpg|png|webp)$/i.test(href.pathname);
    const isExtensionlessMenuPhoto =
      !hasImageExt && (isGooglePhoto || menuContext.test(attrLabel));

    if (
      menuContext.test(imgLabel) &&
      !ignoredMenuImage.test(href.pathname) &&
      (hasImageExt || isExtensionlessMenuPhoto)
    ) {
      menuImages.add(href.href);
      if (menuImages.size >= 5) break;
    }
  }
  out.menuImages = [...menuImages];

  const dishKeys = new Set<string>();
  function addDishRow(row: MenuDraftRow, itemCurrency: string) {
    const key = `${sourceName(row.name)}:${row.price}:${row.priceText ?? ""}`;
    if (
      !row.name ||
      row.name.length > 100 ||
      !/\p{L}/u.test(row.name) ||
      ignoredName.test(row.name) ||
      dishKeys.has(key) ||
      (out.menu.length && itemCurrency && out.currency && out.currency !== itemCurrency) ||
      out.menu.length >= MAX_MENU_DRAFT_ROWS
    ) {
      return;
    }
    dishKeys.add(key);
    if (itemCurrency) out.currency = itemCurrency;
    out.menu.push(row);
    out.menuUrl = base.href;
  }

  function addDish(
    title: string,
    amount: NonNullable<ReturnType<typeof priceFor>>,
    category: string,
    details = "",
  ) {
    addDishRow(
      {
        name: title,
        price: amount.price,
        category: category || "Menu",
        details:
          details || (amount.starting ? "Starting price on source menu." : ""),
      },
      amount.currency,
    );
  }

  // 1. Schema.org Menu / MenuSection / MenuItem JSON-LD
  const structured = [
    ...array(business.hasMenu ?? business.menu).map(resolve),
    ...nodes.filter((node) => testType(node, menus)),
  ];
  const stack = structured.map((node) => ({
    node,
    category: clean(node.name, 60),
    depth: 0,
  }));
  for (let i = 0; i < stack.length && i < 150; i++) {
    const { node, category, depth } = stack[i];
    for (const row of array(node.hasMenuItem).slice(0, 200)) {
      const dish = resolve(row);
      const dishDesc = clean(dish.description, 220);
      for (const input of array(dish.offers).slice(0, 5)) {
        const offer = resolve(input);
        const code = clean(offer.priceCurrency, 3) || currency;
        const raw =
          typeof offer.price === "number" || typeof offer.price === "string"
            ? String(offer.price)
            : "";
        const amount = priceFor(`${code} ${raw}`.trim(), code, true);
        if (amount) addDish(clean(dish.name, 100), amount, category, dishDesc);
      }
    }
    if (depth < 4) {
      for (const group of array(node.hasMenuSection).slice(0, 50)) {
        const entry = resolve(group);
        stack.push({
          node: entry,
          category: clean(entry.name, 60) || category,
          depth: depth + 1,
        });
      }
    }
  }

  // 2. Embedded SPA / __NEXT_DATA__ / FoodBooking JSON payloads
  const embeddedEntries = collectEmbeddedMenuEntries(document);
  if (embeddedEntries.length && !out.menu.length) {
    const isFoodBooking = /(?:^|\.)foodbooking\.com$/i.test(base.hostname);
    for (const entry of embeddedEntries) {
      if (entry.status === false || entry.is_group === true) continue;
      if (
        !isFoodBooking &&
        onlineMenu.test(base.pathname) &&
        typeof entry.category_id === "number" &&
        !/\bdish\b/i.test(clean(entry.type, 40))
      ) {
        continue;
      }
      const rawPrice =
        typeof entry.price === "number" || typeof entry.price === "string"
          ? String(entry.price)
          : "";
      const itemCurrency =
        clean(entry.currency, 3).toUpperCase() || currency || "TND";
      const amount = priceFor(
        explicitCurrencyRe.test(rawPrice)
          ? rawPrice
          : `${itemCurrency} ${rawPrice}`,
        itemCurrency,
        true,
      );
      if (amount) {
        const cat =
          clean(entry.category, 60) ||
          clean(entry.categoryName, 60) ||
          clean(entry.type, 40) ||
          "Menu";
        addDish(
          clean(entry.name, 100),
          amount,
          cat,
          clean(entry.description, 220),
        );
      }
    }
  }

  // 3. order.online storefront cards
  if (orderOnline && merchant && currency && !out.menu.length) {
    const bodyEl = document.body ?? document;
    let category = "Menu";
    for (const card of bodyEl.querySelectorAll("h2,[role='button'][aria-label]")) {
      if (card.tagName === "H2") {
        category = clean(card.textContent, 60) || "Menu";
        continue;
      }
      if (!card.querySelector("[data-testid='quick-add-button']")) continue;
      const amounts = [...card.querySelectorAll("span")].flatMap((span) => {
        const amount =
          !span.children.length && priceFor(label(span), currency, false);
        return amount ? [amount] : [];
      });
      if (amounts.length === 1) {
        addDish(clean(card.getAttribute("aria-label"), 100), amounts[0], category);
      }
    }
  }

  // 4. Photos & Reviews
  function addPhoto(input: unknown, alt = "") {
    const url = externalLink(input, base);
    if (
      !url ||
      ignoredPhoto.test(url) ||
      out.photos.some((item) => item.url === url) ||
      out.photos.length >= 5
    ) {
      return;
    }
    out.photos.push({ url, alt: clean(alt, 110), source: base.href });
  }
  const onGalleryPage = galleryPage.test(base.pathname);
  if (!onGalleryPage) {
    for (const img of array(business.image)) {
      const value = resolve(img);
      addPhoto(
        typeof img === "string" ? img : value.contentUrl ?? value.url,
        clean(value.caption, 110),
      );
    }
    addPhoto(meta("og:image"));
    addPhoto(meta("twitter:image"));
  }

  function addReview(input: unknown, source: string) {
    const words = clean(input, 500).split(" ").filter(Boolean);
    if (words.length < 6 || out.reviews.length >= 3) return;
    const excerpt = words.slice(0, 8).join(" ") + (words.length > 8 ? "…" : "");
    if (!out.reviews.some((review) => review.excerpt === excerpt)) {
      out.reviews.push({ excerpt, source });
      out.reviewUrl ||= source;
    }
  }
  for (const input of array(business.review).slice(0, 6)) {
    const review = resolve(input);
    addReview(review.reviewBody ?? review.description, base.href);
  }

  const body = document.querySelector("main") ?? document.body;
  if (!body) return out;
  for (const node of body.querySelectorAll(
    "script,style,nav,footer,template,noscript,[hidden],[aria-hidden='true']",
  )) {
    node.remove();
  }

  function nearby(element: Element, pattern: RegExp): boolean {
    for (let node: Element | null = element; node; node = node.parentElement) {
      if (
        pattern.test(
          `${node.id} ${node.getAttribute("class") ?? ""}`.replace(/[_-]+/g, " "),
        )
      ) {
        return true;
      }
      const first = node.firstElementChild;
      if (first && /^H[1-3]$/.test(first.tagName) && pattern.test(label(first))) {
        return true;
      }
      if (node === body) break;
    }
    return false;
  }

  for (const quote of body.querySelectorAll(
    "blockquote,[itemprop='reviewBody']",
  )) {
    if (
      nearby(quote, reviewsContext) ||
      reviewsContext.test(base.pathname) ||
      quote.hasAttribute("itemprop")
    ) {
      addReview(quote.textContent, base.href);
    }
  }
  for (const quote of body.querySelectorAll(
    ".testimonial-content,.review-content,.testimonial-text,.review-text",
  )) {
    addReview(quote.textContent, base.href);
  }
  for (const section of body.querySelectorAll(
    "[class*='testimonial'],[class*='review'],[id*='testimonial'],[id*='reviews']",
  )) {
    if (out.reviews.length >= 3) break;
    for (const p of section.querySelectorAll("p")) addReview(p.textContent, base.href);
  }
  for (const img of body.querySelectorAll("img[alt]")) {
    const alt = img.getAttribute("alt") ?? "";
    if (alt.length < 6 || (!onGalleryPage && !nearby(img, photoContext))) continue;
    addPhoto(img.getAttribute("data-src") || img.getAttribute("src"), alt);
  }

  if (out.photos.length < 2) {
    for (const img of body.querySelectorAll("img[width][height]")) {
      const src = img.getAttribute("data-src") || img.getAttribute("src") || "";
      if (
        Number(img.getAttribute("width")) >= 350 &&
        Number(img.getAttribute("height")) >= 260 &&
        /\.(?:jpe?g|webp)(?:\?|$)/i.test(src) &&
        !nearby(img, reviewsContext)
      ) {
        addPhoto(src, img.getAttribute("alt") ?? "");
      }
    }
  }

  // 5. DOM Heading + Card Extraction
  let category = "Menu";
  const isMenuPage =
    menuContext.test(base.pathname) ||
    onlineMenu.test(base.pathname) ||
    menuContext.test(base.search) ||
    menuContext.test(document.querySelector("title")?.textContent ?? "");

  for (const heading of Array.from(body.querySelectorAll(headingSelector)).slice(
    0,
    600,
  )) {
    if (out.menu.length >= MAX_MENU_DRAFT_ROWS) break;
    const title = label(heading);
    if (!title || title.length > 100) continue;
    const menuArea = isMenuPage || nearby(heading, menuContext);
    let completed = false;

    for (
      let parent = heading.parentElement, depth = 0;
      parent && parent !== body && depth < 3;
      parent = parent.parentElement, depth++
    ) {
      const otherHeadings = Array.from(parent.querySelectorAll(headingSelector));
      if (
        parent.children.length > 12 ||
        otherHeadings.some(
          (other) =>
            other !== heading &&
            !priceFor(label(other), out.currency, false) &&
            !extractVariablePriceText(label(other)),
        )
      ) {
        break;
      }

      const candidates = Array.from(
        parent.querySelectorAll(
          "span,p,div,strong,b,small,h3,h4,h5,h6,[itemprop='price']",
        ),
      )
        .filter((leaf) => leaf !== heading && !leaf.children.length)
        .map(label)
        .filter(Boolean);

      // Check variants inside card text
      const combinedCard = `${title} ${candidates.join(" / ")}`;
      const variantMatch = parseMenuVariants(combinedCard, out.currency || "TND");
      if (menuArea && variantMatch) {
        const minPrice = Math.min(
          ...variantMatch.variants.map((v) => v.priceMillimes),
        );
        addDishRow(
          {
            name: title,
            price: minPrice,
            category,
            details: "",
            variants: variantMatch.variants,
          },
          variantMatch.currency,
        );
        completed = true;
        break;
      }

      // Check variable price ("selon arrivage" / "au poids" / "حسب السوق")
      const varCandidate = candidates.find((c) => extractVariablePriceText(c));
      if (menuArea && varCandidate) {
        const varText = extractVariablePriceText(varCandidate);
        if (varText) {
          addDishRow(
            {
              name: title,
              price: 0,
              priceText: varText,
              category,
              details: "",
            },
            out.currency || "TND",
          );
          completed = true;
          break;
        }
      }

      const weighted = candidates.flatMap((value) => {
        const match = value.match(/^(.+?)\s*\/\s*(100\s*g|kg|100\s*ml|litre)$/i);
        const amount = match && priceFor(match[1], out.currency, false);
        return amount && match ? [{ amount, unit: match[2] }] : [];
      });
      const amounts = candidates
        .map((value) => priceFor(value, out.currency, menuArea))
        .filter(Boolean);

      if (menuArea && !amounts.length && weighted.length === 1) {
        addDish(
          `${title} (per ${weighted[0].unit})`,
          weighted[0].amount,
          category,
        );
        completed = true;
        break;
      }

      if (amounts.length === 1 && amounts[0]) {
        if (
          menuArea ||
          (/^(?:h3|h4|h5|h6)$/i.test(heading.tagName) &&
            candidates.some((candidate) => explicitCurrencyRe.test(candidate)))
        ) {
          addDish(title, amounts[0], category);
          completed = true;
        }
        break;
      }
    }

    if (
      !completed &&
      (menuArea || isMenuSectionHeading(title)) &&
      (/^H[234]$/.test(heading.tagName) || isMenuSectionHeading(title)) &&
      !ignoredName.test(title)
    ) {
      category = title.slice(0, 60);
    }
  }

  // 6. Inline <tr>, <li>, <p> scanning (with section tracking, variants, variable prices, bare TND boards & multi-cell tables)
  const bodyTextSample = (body.textContent ?? "").slice(0, 6000);
  const declaredTnd =
    /(?:prix|tarifs|الأسعار)[^\r\n]{0,80}(?:dinars?\s+tunisiens?|\bTND\b|\bDT\b|د\.?\s*ت)/i.test(
      bodyTextSample,
    ) || /\bdinars?\s+tunisiens?\b|\(TND\)|\bTND\b/i.test(bodyTextSample);
  if (declaredTnd && !out.currency) {
    out.currency = "TND";
  }

  let inlineCategory = "Menu";
  let inMenuSection = false;
  const inlinePrice =
    /(?:\s{1,}|\s*[-–—:|·•]{1,}\s*)(?=((?:US\$|CA\$|[$€£]|TND|DT|د\.?\s*ت)\s*\d|\d{1,4}(?:[.,]\d{1,3})?\s*(?:TND|DT|EUR|USD|GBP|[$€£]|د\.?\s*ت|دينار|مليم)|\d{1,4}\s*(?:d\.?t\.?|d|د)\s*\d{1,3}$))/i;
  const inlineLeadingPrice =
    /^((?:[£€$]\s*\d{1,4}(?:[.,]\d{1,3})?|\d{1,4}(?:[.,]\d{1,3})?\s*(?:TND|DT|EUR|USD|GBP|[$€£]|د\.?\s*ت\.?|دينار|مليم)|\d{1,4}\s*(?:d\.?t\.?|d|د)\s*\d{1,3}))(?:\s+|\s*[-–—:|·•]{1,}\s*)(.{2,100})$/i;

  for (const element of Array.from(
    body.querySelectorAll("h2,h3,h4,tr,li,p"),
  ).slice(0, 1200)) {
    if (out.menu.length >= MAX_MENU_DRAFT_ROWS) break;
    const value = label(element);
    if (!value) continue;

    const isHeadingEl = /^H[234]$/.test(element.tagName);
    if (
      isMenuSectionHeading(value) ||
      (isHeadingEl && menuContext.test(value))
    ) {
      inMenuSection = true;
      if (!ignoredName.test(value) && value.length <= 60) {
        inlineCategory = value;
      }
      continue;
    }

    if (isHeadingEl) {
      if (isMenuPage || nearby(element, menuContext)) {
        inMenuSection = true;
        if (!ignoredName.test(value) && value.length <= 60) {
          inlineCategory = value;
        }
      } else {
        inMenuSection = false;
      }
      continue;
    }

    if (!(isMenuPage || inMenuSection || nearby(element, menuContext))) continue;

    // Multi-cell <tr> handling
    if (element.tagName === "TR") {
      const cells = Array.from(element.querySelectorAll("td,th"))
        .map(label)
        .filter(Boolean);
      if (cells.length >= 2) {
        const rowCombined = cells.join(" ");
        const variantRow = parseMenuVariants(rowCombined, out.currency || "TND");
        if (variantRow) {
          addDishRow(
            {
              name: cells[0].slice(0, 100),
              price: Math.min(...variantRow.variants.map((v) => v.priceMillimes)),
              category: inlineCategory,
              details: "",
              variants: variantRow.variants,
            },
            variantRow.currency,
          );
          continue;
        }
        const varPrice = extractVariablePriceText(cells[cells.length - 1]);
        if (varPrice) {
          addDishRow(
            {
              name: cells[0].slice(0, 100),
              price: 0,
              priceText: varPrice,
              category: inlineCategory,
              details: cells.length > 2 ? cells.slice(1, -1).join(" · ").slice(0, 220) : "",
            },
            out.currency || "TND",
          );
          continue;
        }
        const cellAmount = priceFor(
          cells[cells.length - 1],
          out.currency,
          true,
        );
        if (cellAmount) {
          addDish(
            cells[0].slice(0, 100),
            cellAmount,
            inlineCategory,
            cells.length > 2 ? cells.slice(1, -1).join(" · ").slice(0, 220) : "",
          );
          continue;
        }
      }
    }

    // Inline variants
    const variantLine = parseMenuVariants(value, out.currency || "TND");
    if (variantLine) {
      addDishRow(
        {
          name: variantLine.name,
          price: Math.min(...variantLine.variants.map((v) => v.priceMillimes)),
          category: inlineCategory,
          details: "",
          variants: variantLine.variants,
        },
        variantLine.currency,
      );
      continue;
    }

    // Inline variable price
    const varLine = extractVariablePriceText(value);
    if (varLine) {
      const varName = value
        .replace(/\bselon\s+arrivage\b|\bau\s+poids\b|\bprix\s+du\s+jour\b|\bmarket\s+price\b|حسب\s+السوق|حسب\s+الوزن/gi, "")
        .replace(/[\s\-–—:|·•.\/]+$/, "")
        .trim();
      if (varName && varName.length <= 100) {
        addDishRow(
          {
            name: varName,
            price: 0,
            priceText: varLine,
            category: inlineCategory,
            details: "",
          },
          out.currency || "TND",
        );
        continue;
      }
    }

    const normalizedVal = normalizeDigits(value).replace(/\u066B/g, ".");
    const match = normalizedVal.match(inlinePrice);
    if (match && match.index !== undefined) {
      const prefix = value.slice(0, match.index).trim();
      const title = prefix
        .split(/:\s/)[0]
        .replace(/[\s\-–—:|·•.]+$/, "")
        .trim();
      const amount = priceFor(
        normalizedVal.slice(match.index + match[0].length),
        out.currency,
        false,
      );
      if (amount) {
        addDish(title, amount, inlineCategory);
        continue;
      }
    }

    // RTL price-first inline lines (e.g. "١٨٫٥ د.ت — كسكسي بالحوت")
    const leadMatch = normalizedVal.match(inlineLeadingPrice);
    if (leadMatch) {
      const leadAmount = priceFor(leadMatch[1], out.currency, false);
      const leadTitle = leadMatch[2]
        .replace(/^[\s\-–—:|·•.]+|[\s\-–—:|·•.]+$/g, "")
        .trim();
      if (leadAmount && leadTitle) {
        addDish(leadTitle, leadAmount, inlineCategory);
        continue;
      }
    }

    // Bare trailing prices on TND menu boards (e.g. "Espresso 3.5", "Cappuccino 5")
    if (
      (element.tagName === "LI" || element.tagName === "P") &&
      out.currency === "TND" &&
      (declaredTnd || (inMenuSection && isMenuPage))
    ) {
      const bareMatch = normalizedVal.match(
        /^(.{2,100}?)(?:\s+|\s*[-–—:|·•]{1,}\s*)(\d{1,4}(?:[.,]\d{1,3})?)$/,
      );
      if (bareMatch) {
        const rawTitle = bareMatch[1].replace(/[\s\-–—:|·•.]+$/, "").trim();
        const rawNum = bareMatch[2];
        if (
          rawTitle &&
          rawTitle.length <= 80 &&
          !/\d/.test(rawTitle) &&
          !ignoredName.test(rawTitle)
        ) {
          const parsed = parseTunisianPrice(rawNum, {
            defaultCurrency: "TND",
            allowBare: true,
          });
          if (
            parsed &&
            parsed.priceMillimes >= 500 &&
            parsed.priceMillimes <= 500_000
          ) {
            addDish(
              rawTitle,
              {
                price: parsed.priceMillimes,
                currency: parsed.currency,
                starting: false,
              },
              inlineCategory,
            );
          }
        }
      }
    }
  }

  return out;
}
