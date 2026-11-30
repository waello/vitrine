import type {
  ExtractedMenuItem,
  MenuVariant,
} from "./schema/venue-ingestion";
import {
  normalizeDigits,
  normalizeMultilingualText,
  parseTunisianPrice,
} from "./tunisia/normalize";

export type MenuDraftRow = {
  name: string;
  price: number;
  category: string;
  details: string;
  priceText?: string;
  variants?: MenuVariant[];
};

export const MAX_MENU_DRAFT_ROWS = 500;

const TUNISIAN_SECTION_HEADINGS = new Set([
  // French & Tunisian French
  "menu",
  "la carte",
  "carte",
  "entrees",
  "entree",
  "entrees froides",
  "entrees chaudes",
  "hors d'oeuvre",
  "salades",
  "salade",
  "soupes",
  "soupe",
  "chorba",
  "brik",
  "briks",
  "bricks",
  "ojja",
  "ojjas",
  "nos ojjas",
  "couscous",
  "plats",
  "plat",
  "plats principaux",
  "plats tunisiens",
  "specialites",
  "specialites tunisiennes",
  "nos plats",
  "grillades",
  "viandes",
  "volailles",
  "poissons",
  "fruits de mer",
  "poissons et fruits de mer",
  "pates",
  "pates et risottos",
  "pasta",
  "pizzas",
  "pizza",
  "nos pizzas",
  "calzones",
  "burgers",
  "burger",
  "nos burgers",
  "sandwichs",
  "sandwiches",
  "sandwich",
  "paninis",
  "panini",
  "tacos",
  "makloub",
  "makloubs",
  "mlawi",
  "malawi",
  "chapati",
  "chapatis",
  "baguette farcie",
  "baguettes farcies",
  "fricasse",
  "fricasses",
  "kafteji",
  "lablabi",
  "petit dejeuner",
  "petit-dejeuner",
  "petits dejeuners",
  "brunch",
  "brunchs",
  "omelettes",
  "viennoiseries",
  "crepes",
  "crepe",
  "crepes salees",
  "crepes sucrees",
  "gaufres",
  "gaufre",
  "pancakes",
  "desserts",
  "dessert",
  "patisseries",
  "patisserie",
  "patisseries tunisiennes",
  "glaces",
  "glace",
  "sorbets",
  "cafes",
  "cafe",
  "coffee",
  "thes",
  "the",
  "tisanes",
  "infusions",
  "jus",
  "jus frais",
  "smoothies",
  "milkshakes",
  "mocktails",
  "cocktails",
  "boissons",
  "boisson",
  "boissons chaudes",
  "boissons froides",
  "boissons fraiches",
  "eaux",
  "sodas",
  "chicha",
  "chichas",
  "narguile",
  "supplements",
  "supplement",
  "accompagnements",
  "garnitures",
  "sauces",
  "menu enfant",
  "formules",
  "antipasti",
  "tapas",
  "mezzes",
  "mezze",
  // English
  "starters",
  "appetizers",
  "salads",
  "soups",
  "mains",
  "main courses",
  "entrees",
  "grills",
  "seafood",
  "fish",
  "meat",
  "sides",
  "side dishes",
  "add-ons",
  "extras",
  "breakfast",
  "lunch",
  "dinner",
  "drinks",
  "beverages",
  "hot drinks",
  "cold drinks",
  "coffees",
  "teas",
  "juices",
  "sweets",
  "pastries",
  "ice cream",
  "shisha",
  "hookah",
  // Arabic (normalized: alef -> ا, ة -> ه, ى -> ي)
  "القائمه",
  "قائمه الطعام",
  "المقبلات",
  "مقبلات",
  "السلطات",
  "سلطات",
  "الشوربه",
  "شوربه",
  "البريك",
  "بريك",
  "العجه",
  "عجه",
  "الكسكسي",
  "كسكسي",
  "الاطباق",
  "اطباق",
  "الاطباق الرئيسيه",
  "اطباق رئيسيه",
  "اطباق تونسيه",
  "المشويات",
  "مشويات",
  "اللحوم",
  "الاسماك",
  "اسماك",
  "غلال البحر",
  "فواكه البحر",
  "البيتزا",
  "بيتزا",
  "المعكرونه",
  "مقرونه",
  "سندويشات",
  "السندويشات",
  "ساندويتش",
  "طاكوس",
  "تاكوس",
  "مقلوب",
  "ملاوي",
  "شباتي",
  "فطور الصباح",
  "فطور",
  "القهوه",
  "قهوه",
  "الشاي",
  "شاي",
  "العصائر",
  "عصائر",
  "المشروبات",
  "مشروبات",
  "مشروبات ساخنه",
  "مشروبات بارده",
  "الحلويات",
  "حلويات",
  "الكريب",
  "كريب",
  "شيشه",
  "اضافات",
  "الاضافات",
]);

const VARIABLE_PRICE_PATTERNS: Array<{ re: RegExp; canonical: string }> = [
  { re: /\bselon\s+arrivage\b/i, canonical: "Selon arrivage" },
  { re: /\bau\s+poids\b/i, canonical: "Au poids" },
  { re: /\bprix\s+du\s+jour\b/i, canonical: "Prix du jour" },
  { re: /\bprix\s+du\s+march[eé]\b/i, canonical: "Prix du marché" },
  { re: /\bmarket\s+price\b/i, canonical: "Market price" },
  { re: /حسب\s+السوق/, canonical: "حسب السوق" },
  { re: /حسب\s+الوزن/, canonical: "حسب الوزن" },
  { re: /حسب\s+الوصول/, canonical: "حسب الوصول" },
];

const VARIANT_LABEL_PATTERN =
  "(?:2[0-9]|3[0-9]|4[0-9]|50)\\s*cm|petite?s?|moyenne?s?|grande?s?|junior|senior|m[eé]ga|normal[e]?|simple|double|triple|mini|maxi|xxl|xl|xs|[SML]|صغير[ةه]?|متوسط[ةه]?|كبير[ةه]?";

const VARIANT_PAIR_RE = new RegExp(
  `(?:^|[\\s/(\\-–,:])(${VARIANT_LABEL_PATTERN})(?![a-zA-Z\\u0621-\\u064a])\\s*[:\\-–]?\\s*(\\d{1,4}\\s*(?:d\\.?t\\.?|d|د)\\s*\\d{1,3}|\\d{1,4}(?:[.,]\\d{1,3})?(?![a-zA-Z0-9]*cm\\b)(?:\\s*(?:TND|DT|EUR|USD|GBP|€|£|\\$|د\\.?\\s*ت\\.?|مليم))?)(?![a-zA-Z\\d])`,
  "gi",
);

const GROUPED_VARIANT_RE = new RegExp(
  `(?:^|[\\s(\\-–,:])((?:${VARIANT_LABEL_PATTERN})(?:\\s*\\/\\s*(?:${VARIANT_LABEL_PATTERN})){1,4})(?![a-zA-Z\\u0621-\\u064a])\\s*[:\\-–]?\\s*((?:\\d{1,4}\\s*(?:d\\.?t\\.?|d|د)\\s*\\d{1,3}|\\d{1,4}(?:[.,]\\d{1,3})?)(?:\\s*\\/\\s*(?:\\d{1,4}\\s*(?:d\\.?t\\.?|d|د)\\s*\\d{1,3}|\\d{1,4}(?:[.,]\\d{1,3})?)){1,4})(?:\\s*(TND|DT|EUR|USD|GBP|€|£|\\$|د\\.?\\s*ت\\.?|مليم))?(?![a-zA-Z\\d])`,
  "i",
);

const CURRENCY_TOKEN_RE =
  "(?:T\\.?N\\.?D\\.?|D\\.?T\\.?|DINARS?\\.?|د\\.?\\s*ت\\.?|دينارا?|دنانير|مليمات|مليم|millimes?|mill?\\.?|EUR|USD|GBP|CAD|MAD|AED|€|£|\\$)";

const TRAILING_CURRENCY_PRICE_RE = new RegExp(
  `(?:\\s+|\\s*[-–:|·•.]{1,}\\s*)((?:\\d{1,4}(?:[.,]\\d{1,3})?\\s*${CURRENCY_TOKEN_RE}|${CURRENCY_TOKEN_RE}\\s*\\d{1,4}(?:[.,]\\d{1,3})?|\\d{1,4}\\s*(?:d\\.?t\\.?|d|د)\\s*\\d{1,3}))\\s*$`,
  "i",
);

const LEADING_CURRENCY_PRICE_RE = new RegExp(
  `^((?:\\d{1,4}(?:[.,]\\d{1,3})?\\s*${CURRENCY_TOKEN_RE}|${CURRENCY_TOKEN_RE}\\s*\\d{1,4}(?:[.,]\\d{1,3})?|\\d{1,4}\\s*(?:d\\.?t\\.?|d|د)\\s*\\d{1,3}))(?:\\s+|\\s*[-–:|·•]{1,}\\s*)(.+)$`,
  "i",
);

const TRAILING_SEPARATED_PRICE_RE =
  /(?:\s{2,}|\.{2,}|\s[-–|]\s|\t)(\d{1,5}(?:[.,]\d{1,3})?)\s*$/;

const TRAILING_BARE_PRICE_RE =
  /\s+(\d{1,4}(?:[.,]\d{1,3})?)\s*$/;

const STANDALONE_CURRENCY_PRICE_RE = new RegExp(
  `^(?:\\d{1,4}(?:[.,]\\d{1,3})?\\s*${CURRENCY_TOKEN_RE}|${CURRENCY_TOKEN_RE}\\s*\\d{1,4}(?:[.,]\\d{1,3})?|\\d{1,4}\\s*(?:d\\.?t\\.?|d|د)\\s*\\d{1,3})$`,
  "i",
);

const NOISE_ONLY_NAME_RE =
  /^(?:tel|t[eé]l|phone|gsm|fax|whatsapp|instagram|tiktok|facebook|www\.|https?:|rue|avenue|av\.|boulevard|tunis|tunisie|tunisia|ouvert|ferm[eé]|horaires?|bienvenue|merci|page\s+\d|wifi|password|mot de passe|menu|prix|tarifs|total|subtotal|tva)\b/i;

export function isMenuSectionHeading(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 60) return false;
  if (/\d/.test(normalizeDigits(trimmed))) return false;
  const cleaned = normalizeMultilingualText(trimmed)
    .replace(/^[-–—•*:#\[\]()\s]+|[-–—•*:#\[\]()\s]+$/g, "")
    .replace(/^(?:nos|les|le|la|l')\s+/i, "")
    .trim();
  if (!cleaned) return false;
  if (TUNISIAN_SECTION_HEADINGS.has(cleaned)) return true;

  // Support compound headings split on &, /, +, "et", "and", or Arabic "و" (e.g. "Cafés & Drinks")
  const parts = cleaned
    .split(/\s*(?:&|\/|\+|\bet\b|\band\b|و)\s*/i)
    .map((part) => part.replace(/^(?:nos|les|le|la|l')\s+/i, "").trim())
    .filter(Boolean);
  if (
    parts.length >= 2 &&
    parts.length <= 4 &&
    parts.every((part) => part.split(/\s+/).length <= 3) &&
    !/^(?:contact|about|home|accueil|horaires|adresse|avis|reviews?)$/i.test(
      parts[0],
    )
  ) {
    return parts.some((part) => TUNISIAN_SECTION_HEADINGS.has(part));
  }
  return false;
}

export function extractVariablePriceText(text: string): string | null {
  if (!text) return null;
  for (const { re, canonical } of VARIABLE_PRICE_PATTERNS) {
    if (re.test(text)) return canonical;
  }
  return null;
}

function stripVariablePriceFromName(line: string): string {
  let out = line;
  for (const { re } of VARIABLE_PRICE_PATTERNS) {
    out = out.replace(re, "");
  }
  return out
    .replace(/[\s\-–—:|·•.\/]+$/, "")
    .replace(/^[\s\-–—:|·•.\/]+/, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseMenuVariants(
  line: string,
  defaultCurrency = "TND",
): { name: string; variants: MenuVariant[]; currency: string } | null {
  const normalizedLine = normalizeDigits(line).replace(/\u066B/g, ".").trim();
  if (!normalizedLine || normalizedLine.length > 180) return null;

  const matches: Array<{ index: number; end: number; label: string; rawPrice: string }> = [];
  VARIANT_PAIR_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = VARIANT_PAIR_RE.exec(normalizedLine)) !== null) {
    matches.push({
      index: m.index,
      end: m.index + m[0].length,
      label: m[1].trim(),
      rawPrice: m[2].trim(),
    });
  }

  if (matches.length < 2) {
    const grouped = normalizedLine.match(GROUPED_VARIANT_RE);
    if (!grouped || grouped.index === undefined) return null;
    const labels = grouped[1]
      .split("/")
      .map((s) => s.trim())
      .filter(Boolean);
    const prices = grouped[2]
      .split("/")
      .map((s) => s.trim())
      .filter(Boolean);
    const trailingCurrency = grouped[3]?.trim() ?? "";
    if (labels.length < 2 || labels.length !== prices.length) return null;

    const groupedName = normalizedLine
      .slice(0, grouped.index)
      .replace(/^\d{1,2}[.)]\s+/, "")
      .replace(/[\s\-–—:|·•.\/(]+$/, "")
      .trim();
    if (
      !groupedName ||
      !hasMeaningfulLetters(groupedName) ||
      NOISE_ONLY_NAME_RE.test(groupedName)
    ) {
      return null;
    }

    const groupedVariants: MenuVariant[] = [];
    let groupedCurrency = defaultCurrency || "TND";
    const seenGrouped = new Set<string>();
    for (let i = 0; i < labels.length; i++) {
      const priceInput = trailingCurrency
        ? `${prices[i]} ${trailingCurrency}`
        : prices[i];
      const parsed = parseTunisianPrice(priceInput, {
        defaultCurrency: groupedCurrency,
        allowBare: true,
      });
      if (!parsed || parsed.priceMillimes <= 0) continue;
      const key = labels[i].toLowerCase();
      if (seenGrouped.has(key)) continue;
      seenGrouped.add(key);
      groupedCurrency = parsed.currency;
      groupedVariants.push({
        label: labels[i].replace(/\s+/g, ""),
        priceMillimes: parsed.priceMillimes,
      });
    }
    if (groupedVariants.length < 2) return null;
    return {
      name: groupedName.slice(0, 100),
      variants: groupedVariants,
      currency: groupedCurrency,
    };
  }

  const firstIdx = matches[0].index;
  const rawName = normalizedLine
    .slice(0, firstIdx)
    .replace(/^\d{1,2}[.)]\s+/, "")
    .replace(/[\s\-–—:|·•.\/(]+$/, "")
    .trim();
  if (!rawName || !hasMeaningfulLetters(rawName) || NOISE_ONLY_NAME_RE.test(rawName)) {
    return null;
  }

  const variants: MenuVariant[] = [];
  let currency = defaultCurrency || "TND";
  const seenLabels = new Set<string>();

  for (const match of matches) {
    const parsed = parseTunisianPrice(match.rawPrice, {
      defaultCurrency: currency,
      allowBare: true,
    });
    if (!parsed || parsed.priceMillimes <= 0) continue;
    const labelKey = match.label.toLowerCase();
    if (seenLabels.has(labelKey)) continue;
    seenLabels.add(labelKey);
    currency = parsed.currency;
    variants.push({
      label: match.label.replace(/\s+/g, ""),
      priceMillimes: parsed.priceMillimes,
    });
  }

  if (variants.length < 2) return null;
  return { name: rawName.slice(0, 100), variants, currency };
}

function hasMeaningfulLetters(name: string): boolean {
  const letters = name.match(/\p{L}/gu) ?? [];
  if (letters.length < 2) return false;
  // Require at least 3 letters for Latin-only strings to reject OCR noise like "a b"
  const hasArabic = /[\u0621-\u064a\u0671-\u06d3]/.test(name);
  if (!hasArabic && letters.length < 3) return false;
  // Reject strings that are mostly symbols/digits (noisy OCR artifacts)
  const nonSpace = name.replace(/\s+/g, "").length;
  if (nonSpace > 0 && letters.length / nonSpace < 0.4) return false;
  return true;
}

function cleanDishName(raw: string): string {
  return raw
    .replace(/^\d{1,2}[.)]\s+(?=\p{L})/u, "")
    .replace(/^[•*·\-–—]+\s*/, "")
    .replace(/[.·–—:\-|/]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function parsePrice(text: string, defaultCurrency = "TND"): number | null {
  const parsed = parseTunisianPrice(text, {
    defaultCurrency,
    allowBare: true,
  });
  return parsed ? parsed.priceMillimes : null;
}

export function formatMenuRows(rows: readonly MenuDraftRow[]): string {
  return rows
    .map(({ name, price, category, details, priceText }) => [
      name,
      price > 0 ? price / 1000 : priceText || 0,
      category,
      details,
    ].join("\t"))
    .join("\n");
}

export function parseMenuRows(text: string): {
  rows: MenuDraftRow[];
  skipped: number[];
} {
  const rows: MenuDraftRow[] = [];
  const skipped: number[] = [];
  const lines = text.split(/\r?\n/);
  let section = "Menu";

  lines.forEach((line, index) => {
    const entry = line.trim();
    if (!entry) return;
    const group = entry.match(/^\[([^\]]{1,60})\]$/);
    if (group) {
      section = group[1].trim() || "Menu";
      return;
    }
    const separator = entry.includes("\t")
      ? "\t"
      : entry.includes("|")
        ? "|"
        : ";";
    const [name, amount, category = section, details = "", ...rest] = entry
      .split(separator)
      .map((value) => value.trim());

    if (
      index === 0 &&
      /^(?:dish|item|name|nom|plat|الاسم|الطبق)$/i.test(name) &&
      /^(?:price|prix|tarif|السعر)$/i.test(amount ?? "")
    ) {
      return;
    }

    const variableText = extractVariablePriceText(amount ?? "");
    const price = variableText ? 0 : parsePrice(amount ?? "");
    if (
      !name ||
      name.length > 100 ||
      price === null ||
      category.length > 60 ||
      details.length > 220 ||
      rest.length ||
      rows.length >= MAX_MENU_DRAFT_ROWS
    ) {
      skipped.push(index + 1);
      return;
    }
    const row: MenuDraftRow = {
      name,
      price,
      category: category || section,
      details,
      ...(variableText ? { priceText: variableText } : {}),
    };
    rows.push(row);
  });

  return { rows, skipped };
}

export function menuRowsFromPhotoText(
  text: string,
  opts?: { defaultCurrency?: string; allowBare?: boolean },
): MenuDraftRow[] {
  if (!text || !text.trim()) return [];

  const defaultCurrency = opts?.defaultCurrency || "TND";
  const hasTndContext =
    opts?.allowBare === true ||
    /\b(?:TND|DT)\b|د\.?\s*ت|دينار|مليم|tunisi/i.test(text);

  const rows: MenuDraftRow[] = [];
  const seen = new Set<string>();
  let previous = "";
  let category = "Menu";

  const pushRow = (row: MenuDraftRow) => {
    if (rows.length >= MAX_MENU_DRAFT_ROWS) return;
    const key = `${normalizeMultilingualText(row.name)}:${row.price}:${row.priceText ?? ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    rows.push(row);
  };

  for (const raw of text.split(/\r?\n/)) {
    if (rows.length >= MAX_MENU_DRAFT_ROWS) break;
    const line = raw.replace(/\s+/g, " ").trim();
    if (!line) {
      previous = "";
      continue;
    }

    if (isMenuSectionHeading(line)) {
      category = line.replace(/^[-–—•*:#\[\]()\s]+|[-–—•*:#\[\]()\s]+$/g, "").trim();
      previous = "";
      continue;
    }

    // 1. Multi-variant line (e.g. "Pizza Margherita 26cm 14 DT / 33cm 19 DT")
    const variantResult = parseMenuVariants(line, defaultCurrency);
    if (variantResult) {
      const minPrice = Math.min(
        ...variantResult.variants.map((v) => v.priceMillimes),
      );
      pushRow({
        name: variantResult.name,
        price: minPrice,
        category,
        details: "",
        variants: variantResult.variants,
      });
      previous = "";
      continue;
    }

    // 2. Variable-price line ("Dorade grillée — selon arrivage")
    const variablePrice = extractVariablePriceText(line);
    if (variablePrice) {
      const varName = cleanDishName(stripVariablePriceFromName(line));
      if (
        varName.length <= 100 &&
        hasMeaningfulLetters(varName) &&
        !NOISE_ONLY_NAME_RE.test(varName)
      ) {
        pushRow({
          name: varName,
          price: 0,
          priceText: variablePrice,
          category,
          details: "",
        });
        previous = "";
        continue;
      }
    }

    const normalizedForRegex = normalizeDigits(line).replace(/\u066B/g, ".");

    // 3. Explicit currency trailing price, or separated bare price, or RTL leading price
    const trailingCurrency = normalizedForRegex.match(TRAILING_CURRENCY_PRICE_RE);
    const trailingSeparated = !trailingCurrency
      ? normalizedForRegex.match(TRAILING_SEPARATED_PRICE_RE)
      : null;
    const leadingCurrency =
      !trailingCurrency && !trailingSeparated
        ? normalizedForRegex.match(LEADING_CURRENCY_PRICE_RE)
        : null;
    const trailingBare =
      !trailingCurrency && !trailingSeparated && !leadingCurrency && hasTndContext
        ? normalizedForRegex.match(TRAILING_BARE_PRICE_RE)
        : null;

    const standaloneCurrency =
      !trailingCurrency &&
      !trailingSeparated &&
      !leadingCurrency &&
      !trailingBare &&
      STANDALONE_CURRENCY_PRICE_RE.test(normalizedForRegex);

    let rawAmount = "";
    let rawLabel = "";
    let allowBare = false;

    if (trailingCurrency && trailingCurrency.index !== undefined) {
      rawAmount = trailingCurrency[1];
      rawLabel = line.slice(0, trailingCurrency.index).trim();
    } else if (trailingSeparated && trailingSeparated.index !== undefined) {
      rawAmount = trailingSeparated[1];
      rawLabel = line.slice(0, trailingSeparated.index).trim();
      allowBare = true;
    } else if (leadingCurrency) {
      rawAmount = leadingCurrency[1];
      rawLabel = leadingCurrency[2].trim();
    } else if (trailingBare && trailingBare.index !== undefined) {
      rawAmount = trailingBare[1];
      rawLabel = line.slice(0, trailingBare.index).trim();
      allowBare = true;
    } else if (standaloneCurrency && previous) {
      rawAmount = normalizedForRegex;
      rawLabel = previous;
    }

    const name = cleanDishName(rawLabel);
    const parsed = rawAmount
      ? parseTunisianPrice(rawAmount, { defaultCurrency, allowBare })
      : null;

    if (
      parsed &&
      parsed.priceMillimes > 0 &&
      name.length <= 100 &&
      hasMeaningfulLetters(name) &&
      !NOISE_ONLY_NAME_RE.test(name)
    ) {
      pushRow({
        name,
        price: parsed.priceMillimes,
        category,
        details: "",
      });
      previous = "";
      continue;
    }

    previous =
      rawAmount || line.length > 100 || !hasMeaningfulLetters(line) ? "" : line;
  }

  return rows;
}

export function toExtractedMenuItem(
  row: MenuDraftRow,
  opts?: { currency?: string; sourceUrl?: string; confidence?: number },
): ExtractedMenuItem {
  const isVariable = row.price === 0 && Boolean(row.priceText);
  return {
    name: row.name.trim().slice(0, 200),
    category: (row.category || "Menu").trim().slice(0, 100),
    ...(row.details?.trim() ? { details: row.details.trim().slice(0, 500) } : {}),
    priceMillimes: isVariable ? null : Math.max(0, Math.round(row.price)),
    ...(row.priceText ? { priceText: row.priceText.trim().slice(0, 100) } : {}),
    currency: (opts?.currency || "TND").toUpperCase(),
    ...(row.variants && row.variants.length > 0 ? { variants: row.variants } : {}),
    ...(opts?.sourceUrl ? { sourceUrl: opts.sourceUrl } : {}),
    ...(typeof opts?.confidence === "number" ? { confidence: opts.confidence } : {}),
  };
}

export function parseMenuTextToItems(
  text: string,
  opts?: {
    defaultCurrency?: string;
    allowBare?: boolean;
    sourceUrl?: string;
    confidence?: number;
  },
): ExtractedMenuItem[] {
  const rows = menuRowsFromPhotoText(text, {
    defaultCurrency: opts?.defaultCurrency,
    allowBare: opts?.allowBare,
  });
  return rows.map((row) =>
    toExtractedMenuItem(row, {
      currency: opts?.defaultCurrency || "TND",
      sourceUrl: opts?.sourceUrl,
      confidence: opts?.confidence,
    }),
  );
}
