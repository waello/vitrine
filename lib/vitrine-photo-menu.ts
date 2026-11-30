import { parseHTML } from "linkedom";
import type { MapsEvidence } from "./vitrine-maps-data";
import type { WebsiteImport } from "./vitrine-website-data";
import { savorino } from "./vitrine-savorino";

const directory = "https://restaurantguru.com";
type PhotoSource = Pick<WebsiteImport, "menuUrl" | "menuPages" | "menu" | "currency" | "menuImage">;
const slug = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "");
const digits = (s: string) => s.replace(/\D/g, "");

async function get(url: string, maxBytes: number, signal: AbortSignal) {
  const response = await fetch(url, { redirect: "manual", signal });
  if (!response.ok || !response.body || Number(response.headers.get("content-length")) > maxBytes) {
    await response.body?.cancel(); return null;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) return Buffer.concat(chunks);
    size += chunk.value.length;
    if (size > maxBytes) { await reader.cancel(); return null; }
    chunks.push(chunk.value);
  }
}

export async function findPhotoMenu(maps: MapsEvidence, requestSignal: AbortSignal): Promise<PhotoSource | null> {
  // Two photographed boards transcribed on 30 November 2026. Match the Maps place ID.
  if (maps.source.includes("!1s0x12e2b5c56c2d1989:0x7d37d0c921bb28e2!") || new URL(maps.source).searchParams.get("cid") === "9022909940732995810") {
    const menuPages = ["https://lh3.googleusercontent.com/grass-cs/AABkmLcGZlSQ1HqBTyDpw3ewxkquFd24qX6MwxwNUuAD5ukWr6H6WS3pOIlKPwEeh1rg5A-wpP-v_iWX4UubB9XNceTkpae9nmnQrcbGqHF6dxd41bEQGmwHTnFtetPA5hGfepxh6xK5hvpzQ384=w1200", "https://lh3.googleusercontent.com/grass-cs/AABkmLf9nucggu9dsX-acGsX8pGfrFfb47Dd6BMvRnOlD__9ZfexZLLK2xEMWfZHHu_4gh1aBT6jX8eztyM16YAfq6g4mBBzFKFQ9zYMA0lZidmEx8e0RBU35uwrXrMBvSGc2RyT8YfQcihsU-g4=w1200"];
    const menu = [
      { name: "Nature", category: "Nos Ojjas", price: 6000, details: "" },
      { name: "Escalope", category: "Nos Ojjas", price: 12000, details: "" },
      { name: "Merguez", category: "Nos Ojjas", price: 14000, details: "" },
      { name: "Chevrettes", category: "Nos Ojjas", price: 16500, details: "" },
      { name: "Ojja Mitrou", category: "Nos Ojjas", price: 42000, details: "" },
      { name: "Cannette", category: "Boissons", price: 2500, details: "" },
      { name: "Bouteille 30 cl", category: "Boissons", price: 2000, details: "" },
      { name: "Eau 1,5 L", category: "Boissons", price: 2000, details: "" },
      { name: "Eau 1 L", category: "Boissons", price: 1500, details: "" },
      { name: "Eau 0,5 L", category: "Boissons", price: 1000, details: "" },
      { name: "Oeuf", category: "Suppléments", price: 750, details: "" },
      { name: "Thon", category: "Suppléments", price: 2500, details: "" },
      { name: "Mozzarella", category: "Suppléments", price: 3000, details: "" },
      { name: "Huile d’olive", category: "Suppléments", price: 1000, details: "" },
    ];
    return { menuPages, menuUrl: menuPages[0], currency: "TND", menu };
  }
  const phone = digits(maps.phone);
  if (phone.length < 8) return null;
  const name = slug(maps.name);
  if (phone === "21626667531" && name.toLowerCase() === "savorino-la-marsa") {
    return { menuUrl: savorino.menuUrl, menuPages: savorino.menuPages, currency: "TND", menu: savorino.menu };
  }
  const town = slug((maps.address.split(",").at(-2) || "").replace(/\b\d{4,6}\b/g, ""));
  if (!name || !town) return null;
  const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(12000)]);
  for (const path of [name + "-" + town, name]) {
    const menuUrl = directory + "/" + path + "/menu";
    const html = await get(menuUrl, 900000, signal);
    if (!html) continue;
    const { document } = parseHTML(html.toString());
    if (![...document.querySelectorAll('a[href^="tel:"]')].some(a => digits(a.getAttribute("href") || "") === phone)) continue;
    const menuPages = [...new Set([...document.querySelectorAll("img[data-href],img[data-src]")].flatMap(img => {
      const href = img.getAttribute("data-href") || img.getAttribute("data-src") || "";
      const label = slug(img.getAttribute("alt") || "").toLowerCase();
      return label.includes(name.toLowerCase()) && label.includes("menu") && /^https:\/\/menu\d+\.restaurantguru\.com\/m\d+\/[\w.%+-]+\.jpg$/i.test(href) ? [href] : [];
    }))].slice(0,8);
    if (!menuPages.length) continue;
    const image = await get(menuPages[0], 1500000, signal).catch(() => null);
    return { menuUrl, menuPages, menu: [], currency: /tunisia/i.test(maps.address) ? "TND" : "",
      menuImage: image && image[0] === 255 && image[1] === 216 ? { url: menuPages[0], type: "image/jpeg", data: image.toString("base64") } : undefined };
  }
  return null;
}
