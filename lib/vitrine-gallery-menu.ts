import type { Page } from "tesseract.js";
import type { MenuDraftRow } from "./vitrine-menu-import";

export function galleryMenuPage(data: Page, tnd: boolean) {
  const rows: MenuDraftRow[] = [];
  let category = "Menu";
  let currency = "";
  for (const block of data.blocks ?? []) for (const paragraph of block.paragraphs) for (const line of paragraph.lines) {
    const words = line.words;
    const label = line.text.trim().replace(/^[^\p{L}\d]+/u, "").trim();
    if (/^(?:nos |les )?(?:ojjas?|boissons?|suppléments?|salades?|pizzas?|sandwichs?|desserts?|plats?)$/iu.test(label)) {
      category = label; continue;
    }
    const match = label.match(/^([\p{L}][\p{L}\d'’ .,&()-]{2,65}?)\s+(\d{1,4}(?:[.,]\d{1,3})?)\s*(DT|TND|EUR|USD|GBP|€|£)?[ .|]*$/iu);
    if (!match || (!match[3] && (!tnd || !/^\d+[.,]\d{3}$/.test(match[2])))) continue;
    const priceIndex = words.findIndex(word => word.text.includes(match[2]));
    if (priceIndex < 1) continue;
    const names = words.slice(0, priceIndex);
    if (!names.length || names[0].bbox.x0 < 12 || names.some(word => word.confidence < 80)) continue;
    // A large blank inside a name often means glare or an obstruction hid letters.
    const height = line.bbox.y1 - line.bbox.y0;
    if (names.some((word, i) => i > 0 && word.bbox.x0 - names[i - 1].bbox.x1 > height * 1.5)) continue;
    if (line.confidence < 65 || !words.some(word => word.text.includes(match[2]) && word.confidence >= 65)) continue;
    const marker = match[3]?.toUpperCase() || "TND";
    const code = ({ DT: "TND", "€": "EUR", "£": "GBP" } as Record<string, string>)[marker] || marker;
    if (currency && code !== currency) continue;
    currency = code;
    const price = Math.round(Number(match[2].replace(",", ".")) * 1000);
    if (price > 0) rows.push({ name: match[1].trim(), category, price, details: "" });
  }
  // On Tunisian boards a tiny DT suffix often breaks into a second OCR block.
  // Accept whole-number prices only when three different rows share a price column.
  if (tnd && (!currency || currency === "TND")) {
    const words = (data.blocks ?? []).flatMap(block => block.paragraphs.flatMap(p => p.lines.flatMap(l => l.words)));
    const center = (word: typeof words[number]) => (word.bbox.y0 + word.bbox.y1) / 2;
    const numbers = words.filter(word => /^\d{1,3}(?:[.,]\d{1,3})?$/.test(word.text) && word.confidence >= 80);
    for (const amount of numbers) {
      const h = amount.bbox.y1 - amount.bbox.y0;
      const column = numbers.filter(other => Math.abs(other.bbox.x1 - amount.bbox.x1) <= h * .85);
      if (new Set(column.map(w => Math.round(center(w) / Math.max(h, 1)))).size < 3) continue;
      const next = words.filter(w => w.bbox.x0 >= amount.bbox.x1 && w.bbox.x0 < amount.bbox.x1 + h * 1.6 && Math.abs(center(w) - center(amount)) < h * .75)
        .sort((a, b) => a.bbox.x0 - b.bbox.x0)[0];
      if (!next || !/^(?:DT|TND|PT|PR|VR|BR|OR)[.,]?$/i.test(next.text)) continue;
      const left = words.filter(w => w.bbox.x1 <= amount.bbox.x0 && Math.abs(center(w) - center(amount)) < h * .58)
        .sort((a, b) => b.bbox.x1 - a.bbox.x1);
      const nameWords: typeof words = [];
      let incomplete = false;
      for (const w of left) {
        const previous = nameWords.at(-1);
        if (previous && previous.bbox.x0 - w.bbox.x1 > h * 1.5) break;
        if (w.confidence < 80 || !/^[\p{L}\p{M}][\p{L}\p{M}’'.,&-]*$/u.test(w.text)) {
          incomplete = /\p{L}/u.test(w.text);
          break;
        }
        if (!nameWords.length && amount.bbox.x0 - w.bbox.x1 > h * 18) break;
        nameWords.push(w);
      }
      if (!nameWords.length || incomplete || /[,;:]$/.test(nameWords[0].text)) continue;
      const name = nameWords.reverse().map(w => w.text).join(" ");
      const price = Math.round(Number(amount.text.replace(",", ".")) * 1000);
      if (name.length < 4 || name.length > 80 || !price || rows.some(r => r.name === name && r.price === price)) continue;
      rows.push({ name, price, category: "Menu", details: "" });
      currency = "TND";
    }
  }
  return { rows, currency, menuHeading: category !== "Menu" };
}
