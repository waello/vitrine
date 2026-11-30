export type MenuDraftRow = { name: string; price: number; category: string; details: string };
export const MAX_MENU_DRAFT_ROWS = 100;

const pricePattern = /^(\d{1,5})(?:[.,](\d{1,3}))?\s*(?:TND|DT|EUR|USD|GBP|CAD|MAD|AED|€|£|\$)?$/i;

function parsePrice(text: string) {
  const match = text.trim().match(pricePattern);
  return match ? Number(match[1]) * 1000 + Number((match[2] || "").padEnd(3, "0")) : null;
}

export function formatMenuRows(rows: readonly MenuDraftRow[]) {
  return rows.map(({ name, price, category, details }) => [name, price / 1000, category, details].join("\t")).join("\n");
}

export function parseMenuRows(text: string) {
  const rows: MenuDraftRow[] = [];
  const skipped: number[] = [];
  const lines = text.split(/\r?\n/);
  let section = "Menu";

  lines.forEach((line, index) => {
    const entry = line.trim();
    if (!entry) return;
    const group = entry.match(/^\[([^\]]{1,60})\]$/);
    if (group) { section = group[1].trim() || "Menu"; return; }
    const separator = entry.includes("\t") ? "\t" : entry.includes("|") ? "|" : ";";
    const [name, amount, category = section, details = "", ...rest] = entry.split(separator).map(value => value.trim());
    if (index === 0 && /^(?:dish|item|name|nom|plat)$/i.test(name) && /^(?:price|prix)$/i.test(amount ?? "")) return;
    const price = parsePrice(amount ?? "");
    if (!name || name.length > 100 || price === null || category.length > 60 || details.length > 220 || rest.length || rows.length >= MAX_MENU_DRAFT_ROWS) {
      skipped.push(index + 1);
      return;
    }
    rows.push({ name, price, category: category || section, details });
  });

  return { rows, skipped };
}

const photoSections = /^(pizzas?|burgers?|sandwichs?|salades?|entrées?|plats?|desserts?|boissons?|drinks?|sides?|suppléments?|add-ons)$/iu;
const photoCurrency = /\s+(\d{1,5}(?:[.,]\d{1,3})?)\s*(?:TND|DT|EUR|USD|GBP|CAD|MAD|AED|€|£|\$)$/i;
const photoSeparated = /(?:\s{2,}|\.{2,}|\s[-–]\s)(\d{1,5}(?:[.,]\d{1,3})?)$/;

export function menuRowsFromPhotoText(text: string): MenuDraftRow[] {
  const rows: MenuDraftRow[] = [];
  let previous = "";
  let category = "Menu";
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (photoSections.test(line)) { category = line; previous = ""; continue; }

    const trailing = line.match(photoCurrency) ?? line.match(photoSeparated);
    const separate = /^\d{1,5}(?:[.,]\d{1,3})?\s*(?:TND|DT|EUR|USD|GBP|CAD|MAD|AED|€|£|\$)$/i.test(line);
    const amount = trailing?.[1] ?? (separate ? line : "");
    const label = trailing ? line.slice(0, trailing.index).trim() : separate ? previous : "";
    const name = label.replace(/^\d{1,2}[.)]\s+(?=\p{L})/u, "").replace(/[.·–-]+$/, "").trim();
    const price = parsePrice(amount);
    if (name.length <= 100 && (name.match(/\p{L}/gu)?.length ?? 0) >= 3 && price !== null) {
      rows.push({ name, price, category, details: "" });
      if (rows.length >= MAX_MENU_DRAFT_ROWS) break;
    }
    previous = amount || line.length > 100 ? "" : line;
  }
  return rows;
}
