import type { Page } from "tesseract.js";
import {
  MAX_MENU_DRAFT_ROWS,
  extractVariablePriceText,
  isMenuSectionHeading,
  parseMenuVariants,
  type MenuDraftRow,
} from "./vitrine-menu-import";
import {
  normalizeDigits,
  normalizeMultilingualText,
  parseTunisianPrice,
} from "./tunisia/normalize";

const ARABIC_CHAR_RE = /[\u0621-\u064a\u0671-\u06d3]/;
const LTR_LINE_PRICE_RE =
  /^([\p{L}][\p{L}\d'’ .,&()/-]{1,80}?)\s+(\d{1,4}(?:[.,]\d{1,3})?|\d{1,4}\s*(?:d\.?t\.?|d|د)\s*\d{1,3})\s*(DT|TND|EUR|USD|GBP|€|£|\$|د\.?\s*ت\.?|دينار|مليم)?[ .|]*$/iu;
const RTL_LINE_PRICE_RE =
  /^(\d{1,4}(?:[.,]\d{1,3})?|\d{1,4}\s*(?:d\.?t\.?|d|د)\s*\d{1,3})\s*(DT|TND|EUR|USD|GBP|€|£|\$|د\.?\s*ت\.?|دينار|مليم)?\s+([\p{L}][\p{L}\d'’ .,&()/-]{1,80})$/iu;

function hasValidNameWords(
  nameWords: Array<{ bbox: { x0: number; x1: number }; confidence: number }>,
  lineHeight: number,
  isRtl: boolean,
): boolean {
  if (!nameWords.length) return false;
  if (!isRtl && nameWords[0].bbox.x0 < 12) return false;
  if (nameWords.some((word) => word.confidence < 75)) return false;
  // A large blank inside a name often means glare or an obstruction hid letters.
  for (let i = 1; i < nameWords.length; i++) {
    const gap = Math.abs(nameWords[i].bbox.x0 - nameWords[i - 1].bbox.x1);
    if (gap > Math.max(lineHeight, 8) * 1.8) return false;
  }
  return true;
}

export function galleryMenuPage(
  data: Page,
  tnd: boolean,
): { rows: MenuDraftRow[]; currency: string; menuHeading: boolean } {
  const rows: MenuDraftRow[] = [];
  const seen = new Set<string>();
  const categoryMarks: Array<{ y0: number; category: string }> = [];
  let category = "Menu";
  let currency = "";
  let menuHeading = false;

  const pushRow = (row: MenuDraftRow) => {
    if (rows.length >= MAX_MENU_DRAFT_ROWS) return;
    const key = `${normalizeMultilingualText(row.name)}:${row.price}:${row.priceText ?? ""}`;
    if (seen.has(key)) return;
    seen.add(key);
    rows.push(row);
  };

  for (const block of data.blocks ?? []) {
    for (const paragraph of block.paragraphs) {
      for (const line of paragraph.lines) {
        if (rows.length >= MAX_MENU_DRAFT_ROWS) break;
        const words = line.words ?? [];
        const rawLabel = line.text.trim().replace(/^[^\p{L}\p{N}]+/u, "").trim();
        if (!rawLabel) continue;

        if (isMenuSectionHeading(rawLabel)) {
          category = rawLabel
            .replace(/^[-–—•*:#\[\]()\s]+|[-–—•*:#\[\]()\s]+$/g, "")
            .trim();
          menuHeading = true;
          categoryMarks.push({ y0: line.bbox.y0, category });
          continue;
        }

        // 1. Multi-variant line
        const variantResult = parseMenuVariants(rawLabel, tnd ? "TND" : currency || "TND");
        if (variantResult && line.confidence >= 65) {
          if (!currency || currency === variantResult.currency) {
            currency = variantResult.currency;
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
            continue;
          }
        }

        // 2. Variable-price line ("Dorade grillée — selon arrivage")
        const variablePrice = extractVariablePriceText(rawLabel);
        if (variablePrice && line.confidence >= 65) {
          const name = rawLabel
            .replace(/\bselon\s+arrivage\b|\bau\s+poids\b|\bprix\s+du\s+jour\b|\bmarket\s+price\b|حسب\s+السوق|حسب\s+الوزن/gi, "")
            .replace(/[\s\-–—:|·•.\/]+$/, "")
            .replace(/^[\s\-–—:|·•.\/]+/, "")
            .trim();
          if (name.length >= 3 && name.length <= 80 && /\p{L}/u.test(name)) {
            pushRow({
              name,
              price: 0,
              priceText: variablePrice,
              category,
              details: "",
            });
            continue;
          }
        }

        const normalizedLabel = normalizeDigits(rawLabel).replace(/\u066B/g, ".");
        const height = line.bbox.y1 - line.bbox.y0;

        // 3. LTR line ("Dish Name 12,500 DT" / "Pizza 14d500")
        const ltrMatch = normalizedLabel.match(LTR_LINE_PRICE_RE);
        if (ltrMatch) {
          const rawName = ltrMatch[1].trim();
          const rawNum = ltrMatch[2].trim();
          const rawMarker = (ltrMatch[3] || "").trim();
          const hasExplicitMarker = Boolean(rawMarker) || /[dد]/i.test(rawNum);
          const hasThreeDecimals = /^\d+[.,]\d{3}$/.test(rawNum);
          if (!hasExplicitMarker && (!tnd || !hasThreeDecimals)) continue;

          const parsed = parseTunisianPrice(
            rawMarker ? `${rawNum} ${rawMarker}` : rawNum,
            { defaultCurrency: tnd ? "TND" : currency || "TND", allowBare: tnd && hasThreeDecimals },
          );
          if (!parsed || parsed.priceMillimes <= 0) continue;

          const priceIndex = words.findIndex((word) =>
            normalizeDigits(word.text).replace(/\u066B/g, ".").includes(rawNum.split(/\s/)[0]),
          );
          if (priceIndex < 1) continue;
          const names = words.slice(0, priceIndex);
          if (
            !hasValidNameWords(names, height, false) ||
            line.confidence < 65 ||
            !words.some(
              (word) =>
                normalizeDigits(word.text).replace(/\u066B/g, ".").includes(rawNum.split(/\s/)[0]) &&
                word.confidence >= 65,
            )
          ) {
            continue;
          }
          if (currency && parsed.currency !== currency) continue;
          currency = parsed.currency;
          pushRow({
            name: rawName,
            category,
            price: parsed.priceMillimes,
            details: "",
          });
          continue;
        }

        // 4. RTL Arabic line ("12,5 د.ت كسكسي بالحوت" where OCR emits price before dish name)
        const rtlMatch = normalizedLabel.match(RTL_LINE_PRICE_RE);
        if (rtlMatch && ARABIC_CHAR_RE.test(rtlMatch[3])) {
          const rawNum = rtlMatch[1].trim();
          const rawMarker = (rtlMatch[2] || "").trim();
          const rawName = rtlMatch[3].trim();
          const hasExplicitMarker = Boolean(rawMarker) || /[dد]/i.test(rawNum);
          const hasThreeDecimals = /^\d+[.,]\d{3}$/.test(rawNum);
          if (!hasExplicitMarker && (!tnd || !hasThreeDecimals)) continue;

          const parsed = parseTunisianPrice(
            rawMarker ? `${rawNum} ${rawMarker}` : rawNum,
            { defaultCurrency: "TND", allowBare: tnd && hasThreeDecimals },
          );
          if (!parsed || parsed.priceMillimes <= 0) continue;
          if (line.confidence < 65) continue;
          const priceIndex = words.findIndex((word) =>
            normalizeDigits(word.text).replace(/\u066B/g, ".").includes(rawNum.split(/\s/)[0]),
          );
          const nameWords =
            priceIndex >= 0
              ? words.filter((_, idx) => idx !== priceIndex && ARABIC_CHAR_RE.test(words[idx].text))
              : [];
          if (nameWords.length && nameWords.some((w) => w.confidence < 65)) continue;
          if (currency && parsed.currency !== currency) continue;
          currency = parsed.currency;
          pushRow({
            name: rawName,
            category,
            price: parsed.priceMillimes,
            details: "",
          });
        }
      }
    }
  }

  const categoryForY = (y0: number): string => {
    let best = "Menu";
    for (const mark of categoryMarks) {
      if (mark.y0 <= y0) best = mark.category;
    }
    return best;
  };

  // On Tunisian boards a tiny DT / د.ت suffix often breaks into a second OCR block.
  // Accept whole-number prices only when three different rows share a price column.
  if (tnd && (!currency || currency === "TND") && rows.length < MAX_MENU_DRAFT_ROWS) {
    const words = (data.blocks ?? []).flatMap((block) =>
      block.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words)),
    );
    const center = (word: (typeof words)[number]) =>
      (word.bbox.y0 + word.bbox.y1) / 2;
    const numbers = words.filter((word) => {
      const normalized = normalizeDigits(word.text).replace(/\u066B/g, ".");
      return /^\d{1,3}(?:[.,]\d{1,3})?$/.test(normalized) && word.confidence >= 80;
    });

    for (const amount of numbers) {
      if (rows.length >= MAX_MENU_DRAFT_ROWS) break;
      const h = Math.max(amount.bbox.y1 - amount.bbox.y0, 1);
      const column = numbers.filter(
        (other) => Math.abs(other.bbox.x1 - amount.bbox.x1) <= h * 0.85,
      );
      if (new Set(column.map((w) => Math.round(center(w) / h))).size < 3) {
        continue;
      }

      const normalizedAmount = normalizeDigits(amount.text).replace(/\u066B/g, ".");
      const parsed = parseTunisianPrice(normalizedAmount, {
        defaultCurrency: "TND",
        allowBare: true,
      });
      if (!parsed || parsed.priceMillimes <= 0) continue;

      // LTR column: suffix immediately right, dish words to the left
      const nextRight = words
        .filter(
          (w) =>
            w.bbox.x0 >= amount.bbox.x1 &&
            w.bbox.x0 < amount.bbox.x1 + h * 1.8 &&
            Math.abs(center(w) - center(amount)) < h * 0.75,
        )
        .sort((a, b) => a.bbox.x0 - b.bbox.x0)[0];

      if (
        nextRight &&
        /^(?:DT|TND|PT|PR|VR|BR|OR|د\.?ت|د\.?)[.,]?$/i.test(nextRight.text)
      ) {
        const left = words
          .filter(
            (w) =>
              w.bbox.x1 <= amount.bbox.x0 &&
              Math.abs(center(w) - center(amount)) < h * 0.58,
          )
          .sort((a, b) => b.bbox.x1 - a.bbox.x1);
        const nameWords: typeof words = [];
        let incomplete = false;
        for (const w of left) {
          const previous = nameWords.at(-1);
          if (previous && previous.bbox.x0 - w.bbox.x1 > h * 1.5) break;
          if (
            w.confidence < 80 ||
            !/^[\p{L}\p{M}][\p{L}\p{M}’'.,&-]*$/u.test(w.text)
          ) {
            incomplete = /\p{L}/u.test(w.text);
            break;
          }
          if (!nameWords.length && amount.bbox.x0 - w.bbox.x1 > h * 18) break;
          nameWords.push(w);
        }
        if (nameWords.length && !incomplete && !/[,;:]$/.test(nameWords[0].text)) {
          const name = nameWords.reverse().map((w) => w.text).join(" ");
          if (name.length >= 4 && name.length <= 80) {
            pushRow({
              name,
              price: parsed.priceMillimes,
              category: categoryForY(amount.bbox.y0),
              details: "",
            });
            currency = "TND";
            continue;
          }
        }
      }

      // RTL Arabic column: dish words to the RIGHT of a left-aligned price column
      const rightArabic = words
        .filter(
          (w) =>
            w.bbox.x0 >= amount.bbox.x1 &&
            Math.abs(center(w) - center(amount)) < h * 0.65 &&
            ARABIC_CHAR_RE.test(w.text) &&
            !/^(?:د\.?ت|دينار|مليم)\.?$/.test(w.text),
        )
        .sort((a, b) => b.bbox.x0 - a.bbox.x0);
      if (rightArabic.length && rightArabic.every((w) => w.confidence >= 70)) {
        const name = rightArabic.map((w) => w.text).join(" ").trim();
        if (name.length >= 3 && name.length <= 80) {
          pushRow({
            name,
            price: parsed.priceMillimes,
            category: categoryForY(amount.bbox.y0),
            details: "",
          });
          currency = "TND";
        }
      }
    }
  }

  return { rows, currency, menuHeading };
}
