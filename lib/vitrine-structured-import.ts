import { MAX_MENU_DRAFT_ROWS, type MenuDraftRow } from "./vitrine-menu-import";

type Fields = Record<string, unknown>;
const businesses = ["Restaurant", "FoodEstablishment", "CafeOrCoffeeShop", "Bakery", "BarOrPub", "LocalBusiness"];

function fields(value: unknown): Fields {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Fields : {};
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : value == null ? [] : [value];
}

function clean(value: unknown, max: number) {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "";
}

function typeOf(value: Fields, names: string[]) {
  return list(value["@type"]).some(item => typeof item === "string" && names.includes(item.replace(/^https?:\/\/schema\.org\//, "")));
}

function records(node: unknown) {
  return list(node).flatMap(entry => {
    const value = fields(entry);
    return value["@graph"] ? list(value["@graph"]).map(fields) : [value];
  });
}

export function readStructuredBusiness(raw: string, currentName: string) {
  if (raw.length > 1_000_000) throw new Error("Choose a JSON or JSON-LD file under 1 MB.");
  let data: unknown;
  try { data = JSON.parse(raw.replace(/^\uFEFF/, "")); }
  catch { throw new Error("This file could not be read as JSON."); }
  const nodes = records(data);
  const byId = new Map(nodes.filter(node => typeof node["@id"] === "string").map(node => [node["@id"], node]));
  function resolve(entry: unknown): Fields {
    const value = fields(entry);
    return byId.get(value["@id"] ?? entry) ?? value;
  }
  const locations = nodes.filter(value => typeOf(value, businesses) && clean(value.name, 75));
  const matches = locations.filter(value => clean(value.name, 75).toLowerCase() === currentName.trim().toLowerCase());
  const business = (locations.length === 1 ? locations[0] : matches.length === 1 ? matches[0] : null);
  if (!business && locations.length > 1) throw new Error("This file contains several businesses. Enter the location’s exact name before importing.");
  if (business && currentName.trim() && clean(business.name, 75).toLowerCase() !== currentName.trim().toLowerCase()) {
    throw new Error("This file names a different business. Check the file or start a new draft.");
  }
  const linkedMenus = list(business?.hasMenu ?? business?.menu).map(resolve);
  const standalone = nodes.filter(value => typeOf(value, ["Menu"]));
  const menus = linkedMenus.some(menu => menu.hasMenuItem || menu.hasMenuSection) ?
    linkedMenus : standalone.length === 1 ? standalone : [];
  if (!business && !menus.length) throw new Error("No Schema.org business details or menu were found in this file.");

  const grouped = menus.map(menu => ({ node: menu, category: "Menu", depth: 0 }));
  const menu: MenuDraftRow[] = [];
  const seen = new Set<string>();
  let excluded = 0;
  for (let index = 0; index < grouped.length && index < 400 && menu.length < MAX_MENU_DRAFT_ROWS; index++) {
    const { node, category, depth } = grouped[index];
    for (const entry of list(node.hasMenuItem).slice(0, MAX_MENU_DRAFT_ROWS)) {
      const item = resolve(entry);
      const name = clean(item.name, 100);
      const offer = list(item.offers).map(resolve).find(value => value.price != null);
      const amount = typeof offer?.price === "number" || typeof offer?.price === "string" ? String(offer.price).replace(",", ".") : "";
      const validPrice = /^\d{1,5}(?:\.\d{1,3})?$/.test(amount);
      const currency = clean(offer?.priceCurrency ?? node.priceCurrency ?? business?.priceCurrency, 3).toUpperCase();
      if (!name || !validPrice || (currency && currency !== "TND")) { excluded++; continue; }
      const price = Math.round(Number(amount) * 1000);
      const key = JSON.stringify([category, name, price]);
      if (seen.has(key)) continue;
      seen.add(key);
      menu.push({ name, category, price, details: clean(item.description, 220) });
      if (menu.length === MAX_MENU_DRAFT_ROWS) break;
    }
    if (depth < 6) for (const entry of list(node.hasMenuSection).slice(0, 100)) {
      if (grouped.length >= 400) break;
      const section = resolve(entry);
      grouped.push({ node: section, category: clean(section.name, 60) || category, depth: depth + 1 });
    }
  }
  if (!business && !menu.length) throw new Error("No items with valid Tunisian dinar prices were found.");
  const address = resolve(business?.address);
  const telephone = clean(business?.telephone, 36);
  return {
    name: clean(business?.name, 75),
    address: clean(business?.address, 200) || [address.streetAddress, address.addressLocality, address.postalCode].map(part => clean(part, 90)).filter(Boolean).join(", ").slice(0, 200),
    phone: /^[+\d(). -]+$/.test(telephone) ? telephone : "",
    description: clean(business?.description, 600),
    kind: business && typeOf(business, ["CafeOrCoffeeShop", "Bakery"]) ? "cafe" as const : undefined,
    menu, excluded,
  };
}
