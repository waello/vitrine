import { parseHTML } from "linkedom";
import { MAX_MENU_DRAFT_ROWS } from "./vitrine-menu-import";
import { externalLink, publicWebsiteUrl, sameWebsite } from "./vitrine-website-url";
import type { WebsiteImport } from "./vitrine-website-data";
import { optionsCurrency } from "./vitrine";

const roots = /^(?:https?:\/\/schema\.org\/)?(?:Restaurant|FoodEstablishment|CafeOrCoffeeShop|Bakery|BarOrPub|LocalBusiness)$/i;
const menuContext = /\b(?:menu|carte|food-and-drink|dining-menu)\b/i;
const onlineMenu = /\/(?:order|order-online)(?:\/|$)/i;
const reviewsContext = /\b(?:testimonials?|guest-reviews?|reviews?|avis|temoignages|témoignages|kundenstimmen)\b/i;
const photoContext = /\b(?:gallery|galerie|photos|menu|hero|food|dishes)\b/i;
const galleryPage = /\/(?:gallery|galerie|photos)(?:\/|$)/i;
const ignoredPhoto = /(?:logo|icon|favicon|badge|sprite|blank|avatar|placeholder|sharing|poster-default|googleusercontent|gravatar|dummy|award|app-store|google-play|tripadvisor|separator)/i;
const ignoredName = /^(?:menu|home|prix|price|order|book|reserv(?:e|er)|download|restaurant|cart|opening|hours|reviews?|contact|subtotal|total|shipping|from|starting at|menu enfant|kids menu|add to|currency|basket|deals?)\b/i;
const exactPrice = /^(?:(from|à partir de)\s*)?(US\$|CA\$|CAD|USD|EUR|GBP|TND|DT|MAD|AED|\$|€|£)?\s*(\d{1,4}(?:[.,]\d{1,3})?)\s*(US\$|CA\$|CAD|USD|EUR|GBP|TND|DT|MAD|AED|\$|€|£)?$/i;
const headingSelector = "h1,h2,h3,h4,h5,h6,[itemprop='name'],[data-menu-item-name]";
const menus = /^(?:https?:\/\/schema\.org\/)?(?:Menu|MenuSection)$/i;
type Entry = Record<string, unknown>;
type TextElement = { getAttribute(name: string): string | null; textContent: string | null };
type FoundPage = WebsiteImport & { menuLinks: string[]; reviewLinks: string[]; galleryLinks: string[]; menuImages: string[]; orderingLink: string };

function obj(value: unknown): Entry {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Entry : {};
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : value == null ? [] : [value];
}

function clean(value: unknown, limit: number) {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f\u202a-\u202e]/g, " ").replace(/\s+/g, " ").trim().slice(0, limit) : "";
}

function testType(node: Entry, pattern: RegExp) {
  return array(node["@type"]).some(value => typeof value === "string" && pattern.test(value));
}

function label(element: TextElement) {
  return clean(element.getAttribute("content") || element.textContent || "", 300);
}

function sourceName(input: string) {
  return input.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, "");
}

function publicMenuEntries(document: ReturnType<typeof parseHTML>["document"]) {
  const parts: string[] = [];
  for (const script of document.querySelectorAll("script")) {
    const data = script.textContent?.match(/^self\.__next_f\.push\((\[[\s\S]*\])\);?\s*$/)?.[1];
    if (!data) continue;
    try {
      const chunk: unknown[] = JSON.parse(data);
      if (chunk[0] === 1 && typeof chunk[1] === "string") parts.push(chunk[1]);
    } catch { /* Skip malformed public page data. */ }
  }
  const entries: Entry[] = [];
  for (const line of parts.join("").split("\n")) {
    const entry = line.match(/^[0-9a-f]+:([\[{].*)$/i)?.[1];
    if (!entry || !entry.includes('"price"')) continue;
    try { entries.push(obj(JSON.parse(entry))); } catch { /* Ignore non-JSON page instructions. */ }
  }
  return entries;
}

export function priceFor(input: string, preferred: string, allowBare: boolean) {
  const found = input.match(exactPrice);
  if (!found) return null;
  const marker = (found[2] ?? found[4] ?? "").toUpperCase();
  if (!marker && (!allowBare || (!found[3].includes(".") && !found[3].includes(",")))) return null;
  const currency = ({ "€": "EUR", "£": "GBP", "DT": "TND", "US$": "USD", "CA$": "CAD", "$": preferred || "USD" } as Record<string, string>)[marker] || marker || preferred;
  if (!optionsCurrency.includes(currency)) return null;
  const price = Math.round(Number(found[3].replace(",", ".")) * 1000);
  return { price, currency, starting: Boolean(found[1]) };
}

function websiteCurrency(business: Entry, base: URL, signal: string) {
  const explicit = clean(business.priceCurrency, 3).toUpperCase();
  if (optionsCurrency.includes(explicit)) return explicit;
  const country = clean(obj(business.address).addressCountry, 40).toUpperCase();
  const mapping: Record<string, string> = {
    US: "USD", USA: "USD", "UNITED STATES": "USD", CA: "CAD", CANADA: "CAD", GB: "GBP", UK: "GBP", FR: "EUR", TN: "TND", MA: "MAD", AE: "AED",
  };
  const byCountry = mapping[country];
  if (byCountry) return byCountry;
  if (base.hostname.endsWith(".ca")) return "CAD";
  if (base.hostname.endsWith(".uk")) return "GBP";
  if (base.hostname.endsWith(".tn")) return "TND";
  if (base.hostname.endsWith(".fr") || base.hostname.endsWith(".ie")) return "EUR";
  if (/\b(?:AL|AK|AZ|AR|CA|CO|CT|FL|GA|HI|IL|IN|KY|MA|MD|MI|MN|MO|NC|NJ|NY|NV|OH|OR|PA|SC|TN|TX|UT|VA|WA|WI|WV)\s+\d{5}\b/.test(signal)) return "USD";
  return "";
}

export function extractWebsitePage(html: string, base: URL, knownName = "", knownCurrency = ""): FoundPage {
  const { document } = parseHTML(html);
  const scripts = Array.from(document.querySelectorAll("script[type='application/ld+json']")).slice(0, 25);
  const nodes = scripts.flatMap(script => {
    try {
      return array(JSON.parse((script.textContent ?? "").trim())).flatMap(node => [obj(node), ...array(obj(node)["@graph"]).map(obj)]);
    } catch { return []; }
  });
  const byId = new Map(nodes.flatMap(node => typeof node["@id"] === "string" ? [[node["@id"], node] as const] : []));
  function resolve(value: unknown) {
    const entry = obj(value);
    return byId.get(String(entry["@id"] ?? (typeof value === "string" ? value : ""))) ?? entry;
  }
  const typed = nodes.filter(node => testType(node, roots) && clean(node.name, 75));
  const business = typed.find(node => sourceName(String(node.name)) === sourceName(knownName)) || (typed.length === 1 ? typed[0] : {});
  const meta = (name: string) => document.querySelector(`meta[property="${name}"],meta[name="${name}"]`)?.getAttribute("content");
  const orderOnline = base.hostname === "order.online" && /^\/store\/[^/]+\/?$/.test(base.pathname);
  const merchant = orderOnline ? clean(document.querySelector("h1:not([data-testid='pageHeader'])")?.textContent, 75) : "";
  const name = clean(business.name, 75) || knownName || merchant || clean(meta("og:site_name"), 75) ||
    clean(document.querySelector("title")?.textContent?.split(/\s+[|–—]\s+/)[0], 75);
  const addressObject = resolve(business.address);
  const address = clean(business.address, 200) || [addressObject.streetAddress, addressObject.addressLocality, addressObject.addressRegion, addressObject.postalCode]
    .map(part => clean(part, 80)).filter(Boolean).join(", ").slice(0, 200);
  const telephone = clean(business.telephone, 36) || clean(document.querySelector("a[href^='tel:']")?.getAttribute("href")?.slice(4), 36);
  const currency = websiteCurrency(business, base, clean(document.body?.textContent, 140000)) || knownCurrency;
  const out: FoundPage = {
    source: base.href, name, address, description: clean(business.description, 300), phone: /^[+\d(). -]+$/.test(telephone) ? telephone : "",
    currency, menu: [], menuUrl: "", photos: [], reviews: [], reviewUrl: "", menuLinks: [], reviewLinks: [], galleryLinks: [], menuImages: [], orderingLink: "",
  };

  const mapIds = new Set<string>();
  for (const anchor of document.querySelectorAll("a[href]")) {
    const href = anchor.getAttribute("href") || "";
    if (!/^https:\/\/(?:maps|www)\.google\.com\//i.test(href)) continue;
    try {
      const cid = new URL(href).searchParams.get("cid");
      if (cid && /^\d{1,20}$/.test(cid)) mapIds.add(cid);
    } catch {}
  }
  if (mapIds.size === 1) out.mapsCid = [...mapIds][0];
  const siteLinks = Array.from(document.querySelectorAll("a[href]")).slice(0, 650);
  function addLink(input: unknown, target: string[]) {
    const href = typeof input === "string" ? publicWebsiteUrl(input, base) : null;
    if (href && sameWebsite(href, base) && href.href !== base.href && !target.includes(href.href) && !/\.(jpeg|jpg|png|webp)$/i.test(href.pathname)) target.push(href.href);
  }
  for (const menu of array(business.hasMenu ?? business.menu)) addLink(typeof menu === "string" ? menu : obj(menu).url, out.menuLinks);
  const menuImages = new Set<string>();
  for (const link of siteLinks) {
    const href = link.getAttribute("href") ?? "";
    if (href.startsWith("#")) continue;
    const text = clean(link.textContent, 90);
    const path = href.split(/[?#]/)[0].split("/").slice(-2).join("/");
    if (!out.orderingLink && /\b(?:order|pickup|delivery)\b/i.test(text + " " + (link.getAttribute("aria-label") || ""))) {
      const destination = publicWebsiteUrl(href, base);
      if (destination?.hostname === "order.online" && /^\/store\/[^/]+\/?$/.test(destination.pathname)) out.orderingLink = destination.href;
    }
    const imageLink = publicWebsiteUrl(href, base);
    if (imageLink && sameWebsite(imageLink, base) && /\.(?:jpe?g|png|webp)$/i.test(imageLink.pathname) &&
        menuContext.test(text + " " + (link.getAttribute("aria-label") || ""))) menuImages.add(imageLink.href);
    if (menuContext.test(path) || /^(?:(?:view|see|download) )?(?:(?:the|main|our) )?(?:menu|menus|la carte)(?:\b|$)/i.test(text) ||
        (onlineMenu.test("/" + path) && /^order online$/i.test(text))) addLink(href, out.menuLinks);
    if (reviewsContext.test(path) || /^(?:guest |customer )?(?:reviews|testimonials|avis)$/i.test(text)) addLink(href, out.reviewLinks);
    if (galleryPage.test("/" + path) || /^(?:photo )?(?:gallery|galerie|photos)$/i.test(text)) addLink(href, out.galleryLinks);
  }

  for (const image of document.querySelectorAll("img")) {
    const raw = image.getAttribute("data-src") || image.getAttribute("src") || "";
    const href = publicWebsiteUrl(raw, base);
    const alt = clean(image.getAttribute("alt"), 100);
    const filename = href?.pathname.split("/").at(-1) ?? "";
    const label = (filename + " " + alt).replace(/[_-]/g, " ");
    if (href && raw && sameWebsite(href, base) && menuContext.test(label) && !ignoredPhoto.test(href.pathname) &&
        /\.(?:jpeg|jpg|png|webp)$/i.test(href.pathname)) {
      menuImages.add(href.href);
      if (menuImages.size >= 3) break;
    }
  }
  out.menuImages = [...menuImages];

  const dishKeys = new Set<string>();
  function addDish(title: string, amount: NonNullable<ReturnType<typeof priceFor>>, category: string) {
    const key = sourceName(title) + ":" + amount.price;
    if (!title || title.length > 100 || !/\p{L}/u.test(title) || ignoredName.test(title) || dishKeys.has(key) ||
        (out.menu.length && out.currency !== amount.currency) || out.menu.length >= MAX_MENU_DRAFT_ROWS) return;
    dishKeys.add(key);
    out.currency = amount.currency;
    out.menu.push({ name: title, price: amount.price, category: category || "Menu", details: amount.starting ? "Starting price on source menu." : "" });
    out.menuUrl = base.href;
  }
  const structured = [...array(business.hasMenu ?? business.menu).map(resolve), ...nodes.filter(node => testType(node, menus))];
  const stack = structured.map(node => ({ node, category: clean(node.name, 60), depth: 0 }));
  for (let i = 0; i < stack.length && i < 150; i++) {
    const { node, category, depth } = stack[i];
    for (const row of array(node.hasMenuItem).slice(0, 100)) {
      const dish = resolve(row);
      for (const input of array(dish.offers).slice(0, 5)) {
        const offer = resolve(input);
        const code = clean(offer.priceCurrency, 3) || currency;
        const raw = typeof offer.price === "number" || typeof offer.price === "string" ? String(offer.price) : "";
        const amount = priceFor(code + " " + raw, code, true);
        if (amount) addDish(clean(dish.name, 100), amount, category);
      }
    }
    if (depth < 4) for (const group of array(node.hasMenuSection).slice(0, 25)) {
      const entry = resolve(group);
      stack.push({ node: entry, category: clean(entry.name, 60) || category, depth: depth + 1 });
    }
  }

  if (onlineMenu.test(base.pathname) && currency && !out.menu.length) {
    for (const entry of publicMenuEntries(document)) {
      if (entry.status === false || entry.is_group === true || typeof entry.price !== "number" ||
          typeof entry.category_id !== "number" || !/\bdish\b/i.test(clean(entry.type, 40))) continue;
      const amount = priceFor(currency + " " + entry.price, currency, false);
      if (amount) addDish(clean(entry.name, 100), amount, clean(entry.type, 40));
    }
  }
  if (orderOnline && merchant && currency && !out.menu.length) {
    const body = document.body ?? document;
    let category = "Menu";
    for (const card of body.querySelectorAll("h2,[role='button'][aria-label]")) {
      if (card.tagName === "H2") { category = clean(card.textContent, 60) || "Menu"; continue; }
      if (!card.querySelector("[data-testid='quick-add-button']")) continue;
      const amounts = [...card.querySelectorAll("span")].flatMap(span => {
        const amount = !span.children.length && priceFor(label(span), currency, false);
        return amount ? [amount] : [];
      });
      if (amounts.length === 1) addDish(clean(card.getAttribute("aria-label"), 100), amounts[0], category);
    }
  }

  function addPhoto(input: unknown, alt = "") {
    const url = externalLink(input, base);
    if (!url || ignoredPhoto.test(url) || out.photos.some(item => item.url === url) || out.photos.length >= 5) return;
    out.photos.push({ url, alt: clean(alt, 110), source: base.href });
  }
  const onGalleryPage = galleryPage.test(base.pathname);
  if (!onGalleryPage) {
    for (const img of array(business.image)) {
      const value = resolve(img);
      addPhoto(typeof img === "string" ? img : value.contentUrl ?? value.url, clean(value.caption, 110));
    }
    addPhoto(meta("og:image"));
    addPhoto(meta("twitter:image"));
  }

  function addReview(input: unknown, source: string) {
    const words = clean(input, 500).split(" ").filter(Boolean);
    if (words.length < 6 || out.reviews.length >= 3) return;
    const excerpt = words.slice(0, 8).join(" ") + (words.length > 8 ? "…" : "");
    if (!out.reviews.some(review => review.excerpt === excerpt)) {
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
  for (const node of body.querySelectorAll("script,style,nav,footer,template,noscript,[hidden],[aria-hidden='true']")) node.remove();
  function nearby(element: Element, pattern: RegExp) {
    for (let node: Element | null = element; node && node !== body; node = node.parentElement) {
      if (pattern.test((node.id + " " + node.getAttribute("class")).replace(/[_-]+/g, " "))) return true;
      const first = node.firstElementChild;
      if (first && /^H[1-3]$/.test(first.tagName) && pattern.test(label(first))) return true;
    }
    return false;
  }
  for (const quote of body.querySelectorAll("blockquote,[itemprop='reviewBody']")) {
    if (nearby(quote, reviewsContext) || reviewsContext.test(base.pathname) || quote.hasAttribute("itemprop")) addReview(quote.textContent, base.href);
  }
  for (const quote of body.querySelectorAll(".testimonial-content,.review-content,.testimonial-text,.review-text")) addReview(quote.textContent, base.href);
  for (const section of body.querySelectorAll("[class*='testimonial'],[class*='review'],[id*='testimonial'],[id*='reviews']")) {
    if (out.reviews.length >= 3) break;
    for (const p of section.querySelectorAll("p")) addReview(p.textContent, base.href);
  }
  for (const img of body.querySelectorAll("img[alt]")) {
    const alt = img.getAttribute("alt") ?? "";
    if (alt.length < 6 || (!onGalleryPage && !nearby(img, photoContext))) continue;
    addPhoto(img.getAttribute("data-src") || img.getAttribute("src"), alt);
  }

  if (out.photos.length < 2) for (const img of body.querySelectorAll("img[width][height]")) {
    const src = img.getAttribute("data-src") || img.getAttribute("src") || "";
    if (Number(img.getAttribute("width")) >= 350 && Number(img.getAttribute("height")) >= 260 && /\.(?:jpe?g|webp)(?:\?|$)/i.test(src) &&
        !nearby(img, reviewsContext)) addPhoto(src, img.getAttribute("alt") ?? "");
  }

  let category = "Menu";
  const isMenuPage = menuContext.test(base.pathname) || onlineMenu.test(base.pathname);
  for (const heading of Array.from(body.querySelectorAll(headingSelector)).slice(0, 300)) {
    const title = label(heading);
    if (!title || title.length > 100) continue;
    let menuArea = isMenuPage || nearby(heading, menuContext);
    let completed = false;
    for (let parent = heading.parentElement, depth = 0; parent && parent !== body && depth < 3; parent = parent.parentElement, depth++) {
      const otherHeadings = Array.from(parent.querySelectorAll(headingSelector));
      if (parent.children.length > 12 || otherHeadings.some(other => other !== heading && !exactPrice.test(label(other)))) break;
      const candidates = Array.from(parent.querySelectorAll("span,p,div,strong,b,small,h3,h4,h5,h6,[itemprop='price']"))
        .filter(leaf => leaf !== heading && !leaf.children.length).map(label);
      const weighted = candidates.flatMap(value => {
        const match = value.match(/^(.+?)\s*\/\s*(100\s*g|kg|100\s*ml|litre)$/i);
        const amount = match && priceFor(match[1], out.currency, false);
        return amount && match ? [{ amount, unit: match[2] }] : [];
      });
      const amounts = candidates.map(value => priceFor(value, out.currency, menuArea)).filter(Boolean);
      if (menuArea && !amounts.length && weighted.length === 1) {
        addDish(title + " (per " + weighted[0].unit + ")", weighted[0].amount, category);
        completed = true;
        break;
      }
      if (amounts.length === 1 && amounts[0]) {
        if (menuArea || (/^(?:h3|h4|h5|h6)$/i.test(heading.tagName) && candidates.some(candidate => /[$€£]|\b(?:TND|USD|EUR|CAD|GBP|DT)\b/i.test(candidate)))) {
          addDish(title, amounts[0], category);
          completed = true;
        }
        break;
      }
    }
    if (!completed && menuArea && /^H[23]$/.test(heading.tagName) && !ignoredName.test(title)) category = title.slice(0, 60);
  }
  const inlinePrice = /(?:\s{1,}|\s+[-–:]\s+)(?=((?:US\$|CA\$|[$€£])\s*\d|\d{1,4}(?:[.,]\d{1,3})?\s*(?:TND|DT|EUR|USD|GBP|[$€£])$))/i;
  for (const element of Array.from(body.querySelectorAll("tr,li,p")).slice(0, 600)) {
    if (!(isMenuPage || nearby(element, menuContext))) continue;
    const value = label(element);
    const match = value.match(inlinePrice);
    if (!match || match.index === undefined) continue;
    const prefix = value.slice(0, match.index).trim();
    const title = prefix.split(/:\s/)[0].trim();
    const amount = priceFor(value.slice(match.index + match[0].length), out.currency, false);
    if (amount) addDish(title, amount, "Menu");
  }
  return out;
}
