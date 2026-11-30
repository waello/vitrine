import { describe, it, expect } from "vitest";
import {
  detectLanguage,
  extractTunisianPhones,
  normalizeMultilingualText,
  normalizeTunisianPhone,
  parseTunisianPrice,
} from "@/lib/tunisia/normalize";

describe("M1 Tunisia Normalizers", () => {
  describe("normalizeMultilingualText", () => {
    it("normalizes Arabic tashkeel, tatweel, alef, ta marbuta, alef maqsura, and digits", () => {
      expect(normalizeMultilingualText("قَهْوَة عربي")).toBe("قهوه عربي");
      expect(normalizeMultilingualText("شاي أحمر إكليل آتـــاي")).toBe(
        "شاي احمر اكليل اتاي",
      );
      expect(normalizeMultilingualText("مقهى المرسى ١٢٫٥")).toBe(
        "مقهي المرسي 12٫5",
      );
      expect(normalizeMultilingualText("۰۱۲۳۴۵۶۷۸۹")).toBe("0123456789");
    });

    it("strips Latin diacritics, expands ligatures, and collapses whitespace", () => {
      expect(normalizeMultilingualText("  Crème Brûlée  &  Cœur d’Œuf ")).toBe(
        "creme brulee & coeur d'oeuf",
      );
      expect(normalizeMultilingualText("Gâteau à la Pâtisserie Æ")).toBe(
        "gateau a la patisserie ae",
      );
    });

    it("preserves Arabic hamza NFC/NFD invariance and strict idempotence", () => {
      const samples = [
        ["قائمة الطعام", "قائمه الطعام"],
        ["رئيسي", "رئيسي"],
        ["مؤونة", "مؤونه"],
        ["الشَّاطِئُ", "الشاطئ"],
      ] as const;

      for (const [input, expected] of samples) {
        const fromNfc = normalizeMultilingualText(input.normalize("NFC"));
        const fromNfd = normalizeMultilingualText(input.normalize("NFD"));
        expect(fromNfc).toBe(expected);
        expect(fromNfd).toBe(expected);
        expect(normalizeMultilingualText(fromNfc)).toBe(fromNfc);
      }
    });
  });

  describe("normalizeTunisianPhone", () => {
    it("normalizes all valid Tunisian prefixes (2,3,4,5,7,9) across formats", () => {
      expect(normalizeTunisianPhone("+216 22 123 456")).toBe("+21622123456");
      expect(normalizeTunisianPhone("00216 31 456 789")).toBe("+21631456789");
      expect(normalizeTunisianPhone("(+216) 44-555-666")).toBe("+21644555666");
      expect(normalizeTunisianPhone("52.185.828")).toBe("+21652185828");
      expect(normalizeTunisianPhone("71 234 567")).toBe("+21671234567");
      expect(normalizeTunisianPhone("tel:+216 98 765 432")).toBe("+21698765432");
      expect(normalizeTunisianPhone("216 26 636 251")).toBe("+21626636251");
      expect(normalizeTunisianPhone("+٢١٦ ٢٢ ١٢٣ ٤٥٦")).toBe("+21622123456");
    });

    it("rejects foreign prefixes, invalid prefixes, short codes, and dates", () => {
      expect(normalizeTunisianPhone("+33 6 22 12 34 56")).toBeNull();
      expect(normalizeTunisianPhone("00213 55 123 456")).toBeNull();
      expect(normalizeTunisianPhone("+81 80 5346 3444")).toBeNull();
      expect(normalizeTunisianPhone("197")).toBeNull();
      expect(normalizeTunisianPhone("80 100 100")).toBeNull();
      expect(normalizeTunisianPhone("01 234 567")).toBeNull();
      expect(normalizeTunisianPhone("61 234 567")).toBeNull();
      expect(normalizeTunisianPhone("2026-05-12")).toBeNull();
      expect(normalizeTunisianPhone("25/04/2026")).toBeNull();
      expect(normalizeTunisianPhone("")).toBeNull();
      // Reject 6-decimal GPS coordinates, single-dot decimals, negative integers, and 4+4 year/price ranges
      expect(normalizeTunisianPhone("36.806495")).toBeNull();
      expect(normalizeTunisianPhone("-36.806495")).toBeNull();
      expect(normalizeTunisianPhone("35.825603")).toBeNull();
      expect(normalizeTunisianPhone("34.740562")).toBeNull();
      expect(normalizeTunisianPhone("22.123456")).toBeNull();
      expect(normalizeTunisianPhone("2234.5678")).toBeNull();
      expect(normalizeTunisianPhone("-22123456")).toBeNull();
      expect(normalizeTunisianPhone("-22 123 456")).toBeNull();
      expect(normalizeTunisianPhone("2024-2026")).toBeNull();
      expect(normalizeTunisianPhone("2019 - 2025")).toBeNull();
      expect(normalizeTunisianPhone("2025 2026")).toBeNull();
      expect(normalizeTunisianPhone("2500 - 4500")).toBeNull();
      expect(normalizeTunisianPhone("2024/2026")).toBeNull();
      expect(normalizeTunisianPhone("2500/4500")).toBeNull();
      expect(normalizeTunisianPhone("2024 / 2026")).toBeNull();
      expect(normalizeTunisianPhone("٢٠٢٤/٢٠٢٦")).toBeNull();
      expect(normalizeTunisianPhone("tel:2024/2026")).toBeNull();
      // Multi-dot and slash-grouped Tunisian phones stay valid
      expect(normalizeTunisianPhone("71.234.567")).toBe("+21671234567");
      expect(normalizeTunisianPhone("71.23.45.67")).toBe("+21671234567");
      expect(normalizeTunisianPhone("+216.71.234.567")).toBe("+21671234567");
      expect(normalizeTunisianPhone("00216.98.765.432")).toBe("+21698765432");
      expect(normalizeTunisianPhone("22/123/456")).toBe("+21622123456");
      expect(normalizeTunisianPhone("71/234/567")).toBe("+21671234567");
      expect(normalizeTunisianPhone("22/123456")).toBe("+21622123456");
      expect(normalizeTunisianPhone("+216 22/123/456")).toBe("+21622123456");
      // Tight internal en-dash separators stay valid while leading/spaced en-dash and 4+4 ranges remain rejected
      expect(normalizeTunisianPhone("22\u2013123\u2013456")).toBe("+21622123456");
      expect(normalizeTunisianPhone("+216 22\u2013123\u2013456")).toBe("+21622123456");
      expect(normalizeTunisianPhone("\u201322123456")).toBeNull();
      expect(normalizeTunisianPhone("\u221222123456")).toBeNull();
      expect(normalizeTunisianPhone("22 \u2013 123 \u2013 456")).toBeNull();
      expect(normalizeTunisianPhone("2024\u20132026")).toBeNull();
    });
  });

  describe("extractTunisianPhones", () => {
    it("extracts deduplicated Tunisian numbers from bios and WhatsApp links while ignoring foreign numbers and dates", () => {
      const bio = [
        "☕ Café La Marsa — Ouvert depuis 2026-05-12",
        "📞 Tél: +216 52 185 828 / 71 234 567",
        "Réservations: 52.185.828",
        "WhatsApp: https://wa.me/21629111222",
        "Bureau Paris: +33 6 22 12 34 56",
        "Ref: 221234567890",
        "Line break test: 22 12",
        "34 56 78",
      ].join("\n");

      expect(extractTunisianPhones(bio)).toEqual([
        "+21629111222",
        "+21652185828",
        "+21671234567",
      ]);
    });

    it("supports Arabic-Indic numbers, canonical WhatsApp send/ links, NBSP, parens, and middle-dots", () => {
      const text =
        "للحجز: ٢٢ ١٢٣ ٤٥٦ أو https://api.whatsapp.com/send?phone=21698111222";
      expect(extractTunisianPhones(text)).toEqual([
        "+21698111222",
        "+21622123456",
      ]);

      expect(
        extractTunisianPhones(
          "https://api.whatsapp.com/send/?phone=21698765432&text=Salam",
        ),
      ).toEqual(["+21698765432"]);

      expect(
        extractTunisianPhones(
          "Contact: +216\u00A071\u00A0234\u00A0567 ou 26\u00A0667\u00A0531",
        ),
      ).toEqual(["+21671234567", "+21626667531"]);

      expect(
        extractTunisianPhones("Narrow NBSP: +216\u202F71\u202F234\u202F567"),
      ).toEqual(["+21671234567"]);

      expect(
        extractTunisianPhones("Tél: +216 (71) 234 567 ou (22) 123 456"),
      ).toEqual(["+21671234567", "+21622123456"]);

      expect(extractTunisianPhones("Appeler: 26·667·531")).toEqual([
        "+21626667531",
      ]);
    });

    it("extracts isolated dot-separated Tunisian phones without decimal-mask backtracking", () => {
      expect(extractTunisianPhones("71.234.567")).toEqual(["+21671234567"]);
      expect(extractTunisianPhones("52.185.828")).toEqual(["+21652185828"]);
      expect(extractTunisianPhones("Tel: 52.185.828")).toEqual(["+21652185828"]);
      expect(extractTunisianPhones("+216 71.234.567")).toEqual(["+21671234567"]);
      expect(extractTunisianPhones("+216.71.234.567")).toEqual(["+21671234567"]);
      expect(extractTunisianPhones("71.23.45.67")).toEqual(["+21671234567"]);
      expect(extractTunisianPhones("00216.98.765.432")).toEqual(["+21698765432"]);
      expect(extractTunisianPhones("+33 6 12 34 56 78-22.123.456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("📱 22.123.456 | ☎️ 71.234.567")).toEqual([
        "+21622123456",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("22.123.456 71.234.567")).toEqual([
        "+21622123456",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("22-123-456 71-234-567")).toEqual([
        "+21622123456",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("22.001.234 71 234 567")).toEqual([
        "+21622001234",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("36.806495 22.123.456")).toEqual([
        "+21622123456",
      ]);
      // Single-dot decimals and comma-grouped numbers remain rejected while preserving adjacent TN phones
      expect(extractTunisianPhones("36.806495")).toEqual([]);
      expect(extractTunisianPhones("12,500")).toEqual([]);
      expect(extractTunisianPhones("1,234,567")).toEqual([]);
      expect(extractTunisianPhones("1,000,000 22 123 456")).toEqual([
        "+21622123456",
      ]);
    });

    it("rejects GPS floats, foreign spaced/national numbers, and stray-digit IDs without over-masking adjacent Tunisian phones", () => {
      expect(
        extractTunisianPhones(
          "GPS: 36.806495, 10.181532 (Tunis) | 35.825603, 10.636991 (Sousse)",
        ),
      ).toEqual([]);

      expect(
        extractTunisianPhones(
          "FR: 00 33 6 22 12 34 56 | MA: 00 212 6 22 12 34 56 | DZ: 00 213 55 12 34 56",
        ),
      ).toEqual([]);
      expect(extractTunisianPhones("00 33 22 12 34 56")).toEqual([]);
      expect(extractTunisianPhones("+ 33 22 12 34 56")).toEqual([]);
      expect(
        extractTunisianPhones("Bureau Paris: 06 22 12 34 56 / 01 42 68 53 00"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("Matricule: 1 22 123 456 ou Ref: 22 123 456 7"),
      ).toEqual([]);

      // Adjacent Tunisian phones after foreign numbers or next to each other must still extract
      expect(
        extractTunisianPhones(
          "FR + TN same line dash: +33 6 12 34 56 78 - 22 123 456",
        ),
      ).toEqual(["+21622123456"]);
      expect(
        extractTunisianPhones(
          "FR + TN same line parens: +33 6 12 34 56 78 (22 123 456)",
        ),
      ).toEqual(["+21622123456"]);
      expect(extractTunisianPhones("22 123 456 71 234 567")).toEqual([
        "+21622123456",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("22 123 456 / 71 234 567")).toEqual([
        "+21622123456",
        "+21671234567",
      ]);
    });

    it("handles postal codes, copyright/price ranges, numbered neighborhoods, schedules, URL-encoded WhatsApp, tight-dash foreign+TN, versions, and RIBs", () => {
      // Postal codes & years preceding bare Tunisian phones must NOT swallow the phone
      expect(extractTunisianPhones("2070 - 22 123 456")).toEqual(["+21622123456"]);
      expect(extractTunisianPhones("2080 - 71 234 567")).toEqual(["+21671234567"]);
      expect(extractTunisianPhones("3000 - 74 234 567")).toEqual(["+21674234567"]);
      expect(extractTunisianPhones("4000 - 73 234 567")).toEqual(["+21673234567"]);
      expect(extractTunisianPhones("5000 - 73 460 123")).toEqual(["+21673460123"]);
      expect(extractTunisianPhones("Tunis 2070 22 123 456")).toEqual(["+21622123456"]);
      expect(extractTunisianPhones("2026 - 22 123 456")).toEqual(["+21622123456"]);

      // Copyright footers & 4+4 price/year ranges must NOT fabricate bogus +216 phones
      expect(extractTunisianPhones("© 2024 - 2026 Café La Marsa")).toEqual([]);
      expect(
        extractTunisianPhones("Copyright 2020 - 2026 Restaurant Dar El Jeld"),
      ).toEqual([]);
      expect(extractTunisianPhones("Prix: 2500 - 4500 millimes")).toEqual([]);
      expect(extractTunisianPhones("Menu 2025 2026")).toEqual([]);
      expect(extractTunisianPhones("2024-2026")).toEqual([]);
      expect(extractTunisianPhones("2019 - 2025")).toEqual([]);

      // Numbered neighborhoods, schedules, times, prices, durations, and street numbers next to bare phones
      expect(extractTunisianPhones("Les Berges du Lac 2 22 123 456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Ennasr 2 71 234 567")).toEqual(["+21671234567"]);
      expect(extractTunisianPhones("Menzah 6 98 123 456")).toEqual(["+21698123456"]);
      expect(extractTunisianPhones("Ouvert 7j/7 22 123 456")).toEqual(["+21622123456"]);
      expect(extractTunisianPhones("Ouvert 24/24 22 123 456")).toEqual(["+21622123456"]);
      expect(extractTunisianPhones("08:00-23:00 22 123 456")).toEqual(["+21622123456"]);
      expect(extractTunisianPhones("Tél: 22 123 456 08:00 - 23:00")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Livraison 22 123 456 12 DT")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Appeler 22 123 456 7 jours/7")).toEqual([
        "+21622123456",
      ]);
      expect(
        extractTunisianPhones("Contact 22 123 456 15 Rue Habib Bourguiba"),
      ).toEqual(["+21622123456"]);
      expect(extractTunisianPhones("Tél: 22 123 456 Rue Habib Bourguiba")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Livraison 22 123 456 30 min")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Pizza 12,500 22 123 456")).toEqual(["+21622123456"]);
      expect(extractTunisianPhones("Pizza 12,00 22 123 456")).toEqual(["+21622123456"]);
      expect(extractTunisianPhones("Pizza 12.00 22 123 456")).toEqual(["+21622123456"]);

      // Edge cases: floats, versions, URL-encoded WhatsApp, tight-dash foreign+TN, and RIBs
      expect(extractTunisianPhones("2234.5678")).toEqual([]);
      expect(extractTunisianPhones("v22.123.456")).toEqual([]);
      expect(
        extractTunisianPhones("https://api.whatsapp.com/send/?phone=%2B21698765432"),
      ).toEqual(["+21698765432"]);
      expect(extractTunisianPhones("https://wa.me/%2B21698765432")).toEqual([
        "+21698765432",
      ]);
      expect(extractTunisianPhones("+33 6 12 34 56 78-22 123 456")).toEqual([
        "+21622123456",
      ]);
      expect(
        extractTunisianPhones("RIB: 20 12 34 56 78 90 12 34 56 78"),
      ).toEqual([]);
    });

    it("rejects unary-minus numbers, compact-label and hyphenated foreign numbers, slash ranges, and multi-format RIBs while preserving tight-dash TN phones", () => {
      // Unary minus rejections
      expect(extractTunisianPhones("-22123456")).toEqual([]);
      expect(extractTunisianPhones("-22 123 456")).toEqual([]);
      expect(extractTunisianPhones("Solde: -22123456")).toEqual([]);
      expect(extractTunisianPhones("Balance: -22 123 456")).toEqual([]);
      expect(extractTunisianPhones("(-22123456)")).toEqual([]);

      // Hyphenated foreign phones must remain fully masked
      expect(extractTunisianPhones("+33-6-22-12-34-56")).toEqual([]);
      expect(extractTunisianPhones("+49-30-22-12-34-56")).toEqual([]);

      // Tight-dash foreign/postal + TN (positive)
      expect(extractTunisianPhones("+33 6 12 34 56 78-22-123-456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("+33 6 12 34 56 78-22 123 456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("2070-22 123 456")).toEqual(["+21622123456"]);

      // Compact-label foreign rejections
      expect(extractTunisianPhones("FR:+33 6 22 12 34 56")).toEqual([]);
      expect(extractTunisianPhones("Tel:+33 6 22 12 34 56")).toEqual([]);
      expect(extractTunisianPhones("Tel:0033 6 22 12 34 56")).toEqual([]);
      expect(extractTunisianPhones("FR:00 33 22 12 34 56")).toEqual([]);
      expect(extractTunisianPhones("Paris,+33 6 22 12 34 56")).toEqual([]);
      expect(extractTunisianPhones("Tél.+33 6 22 12 34 56")).toEqual([]);

      // Compact-label TN guardrails (positive)
      expect(extractTunisianPhones("Tel:+216 22 123 456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Tel:00216 22 123 456")).toEqual([
        "+21622123456",
      ]);

      // 4+4 slash ranges, 3-digit-grouped RIB, and 12-digit paired account
      expect(extractTunisianPhones("2024/2026")).toEqual([]);
      expect(extractTunisianPhones("2500/4500")).toEqual([]);
      expect(
        extractTunisianPhones("RIB: 20 123 456 789 012 345 678"),
      ).toEqual([]);
      expect(extractTunisianPhones("Compte: 20 12 34 56 78 90")).toEqual([]);
    });

    it("preserves bare Tunisian phones adjacent to short schedules, short dates, symbol prices/promos, and accented French words", () => {
      // Short schedules (FR/AR, leading & trailing)
      expect(extractTunisianPhones("Ouvert 7/7 22 123 456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Ouvert 24/7 22 123 456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Ouvert 24h/7 22 123 456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("مفتوح 7/7 22 123 456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Tél: 22 123 456 7/7")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Tél: 22 123 456 24/7")).toEqual([
        "+21622123456",
      ]);

      // Short dates
      expect(extractTunisianPhones("15/06 22 123 456")).toEqual(["+21622123456"]);
      expect(extractTunisianPhones("Tél: 22 123 456 15/06")).toEqual([
        "+21622123456",
      ]);

      // Symbol-suffixed prices/promos
      expect(extractTunisianPhones("Livraison 22 123 456 5€")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Promo 22 123 456 20%")).toEqual([
        "+21622123456",
      ]);

      // Accented French neighbors (NFC & NFD)
      expect(extractTunisianPhones("Cité 2 22 123 456")).toEqual(["+21622123456"]);
      expect(
        extractTunisianPhones("Cité 2 22 123 456".normalize("NFD")),
      ).toEqual(["+21622123456"]);
      expect(extractTunisianPhones("Contact 22 123 456 2 étage")).toEqual([
        "+21622123456",
      ]);
      expect(
        extractTunisianPhones("Contact 22 123 456 2 étage".normalize("NFD")),
      ).toEqual(["+21622123456"]);
    });

    it("preserves preceding and adjacent Tunisian phones next to decimal/thousands currency/percent amounts and review ratings", () => {
      // Trailing & leading decimal/thousands currency and percent tokens
      expect(extractTunisianPhones("Livraison 22 123 456 12,50€")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Livraison 22 123 456 12.50€")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("+216 22 123 456 12,50€")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Promo 22 123 456 12.5%")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Promo 22 123 456 12,5%")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Tél: 22.123.456 12,50€")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Tél: 22-123-456 12.50€")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Livraison 22 123 456 12.50$")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Tél: 22 123 456 1,000,000€")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("€ 12 22 123 456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Menu 12,50€ 22 123 456")).toEqual([
        "+21622123456",
      ]);

      // Review rating fractions
      expect(extractTunisianPhones("⭐ 4.8/5 22 123 456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Note 4.9/5 22 123 456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Note 4,8/5 22 123 456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("9.5/10 22 123 456")).toEqual([
        "+21622123456",
      ]);
    });

    it("preserves Tunisian phones with 00-prefixed middle groups, tight-dash pairs, and foreign rewind while rejecting long hyphenated foreign phones, Unicode minus, and mixed RIB/IBAN", () => {
      // Valid 00-prefixed middle groups
      expect(extractTunisianPhones("22 001 234 71 234 567")).toEqual([
        "+21622001234",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("+216 22 001 234 71 234 567")).toEqual([
        "+21622001234",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("+216 22 001 234 2070 Tunis")).toEqual([
        "+21622001234",
      ]);
      expect(extractTunisianPhones("22 001 234 2070 Tunis")).toEqual([
        "+21622001234",
      ]);
      expect(
        extractTunisianPhones("22 001 234 15 Rue Habib Bourguiba"),
      ).toEqual(["+21622001234"]);
      expect(extractTunisianPhones("22-001-234 71-234-567")).toEqual([
        "+21622001234",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("22·001·234 71·234·567")).toEqual([
        "+21622001234",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("22 00 12 34 71 23 45 67")).toEqual([
        "+21622001234",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("71 001 234-22 123 456")).toEqual([
        "+21671001234",
        "+21622123456",
      ]);

      // Foreign-mask guardrails & bailout rewind corner case
      expect(extractTunisianPhones("22 123 456 0033 6 12 34 56 78")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("2070 0033 6 12 34 56 78")).toEqual([]);
      expect(extractTunisianPhones("22.001.234 0033 6 22 12 34 56")).toEqual([
        "+21622001234",
      ]);
      expect(extractTunisianPhones("+49-30-123-22-12-34-56")).toEqual([]);
      expect(extractTunisianPhones("+33-6-12-34-56-78-22-123-456")).toEqual([
        "+21622123456",
      ]);

      // Tight-dash Tunisian phone pairs (and stray-tail negative guard)
      expect(extractTunisianPhones("22-123-456-71-234-567")).toEqual([
        "+21622123456",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("22.123.456-71.234.567")).toEqual([
        "+21622123456",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("22 123 456-71-234-567")).toEqual([
        "+21622123456",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("22 123 456-71.234.567")).toEqual([
        "+21622123456",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("22.123.456.1")).toEqual([]);
      expect(extractTunisianPhones("22-123-456-7")).toEqual([]);

      // Unicode minus (U+2212) and en-dash (U+2013) unary rejections
      expect(extractTunisianPhones("\u221222123456")).toEqual([]);
      expect(extractTunisianPhones("\u201322123456")).toEqual([]);
      expect(extractTunisianPhones("Solde: \u221222 123 456")).toEqual([]);
      expect(extractTunisianPhones("Solde: \u201322 123 456")).toEqual([]);

      // Mixed-format Tunisian RIB and IBAN rejections
      expect(
        extractTunisianPhones("RIB: 22 023 000 5410 0221 2345"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("IBAN: TN59 22 023 000 5410 0221 2345"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("TN59 22 023 000 5410 0221 2345"),
      ).toEqual([]);
      expect(extractTunisianPhones("22 023 000 5410 0221 2345")).toEqual([]);
    });

    it("handles prefix-before-suffix currencies, grouped-thousands decimals, 00-tail & 01-09 4-pair Tunisian phones, hyphenated RIB/IBAN, spaced ratings, multi-segment serials, and en-dash separators", () => {
      // Prefix currency after phones & grouped-thousands decimal prices
      expect(extractTunisianPhones("Livraison 22 123 456 € 12,50")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Livraison 22 123 456 € 12")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("+216 22 123 456 € 15")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Tél: 22 123 456 $ 10")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Tél: +216 22 123 456 $ 10.50")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Tél: 22 123 456 £ 8.50")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Tél: 22.123.456 € 12,50")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Tél: 22-123-456 $ 25")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Tél: 22 123 456 1,250.50€")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Tél: 22 123 456 1.250,50€")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Tél: 22 123 456 1,250.50$")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("€1.250,50 22 123 456")).toEqual([
        "+21622123456",
      ]);
      // Critical guardrail: suffix currency before spaced Tunisian phone MUST NOT regress
      expect(extractTunisianPhones("Menu 12 € 22 123 456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("€ 12 22 123 456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Menu 12,50€ 22 123 456")).toEqual([
        "+21622123456",
      ]);

      // 4-pair Tunisian phones containing 01-09 pairs followed by a second phone
      expect(extractTunisianPhones("22 05 12 34 71 23 45 67")).toEqual([
        "+21622051234",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("+216 22 05 12 34 71 23 45 67")).toEqual([
        "+21622051234",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("+216 22 12 06 34 71 23 45 67")).toEqual([
        "+21622120634",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("+216 22 12 34 07 71 23 45 67")).toEqual([
        "+21622123407",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("22-05-12-34 71-23-45-67")).toEqual([
        "+21622051234",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("22.05.12.34 71.23.45.67")).toEqual([
        "+21622051234",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("22 00 01 23 71 23 45 67")).toEqual([
        "+21622000123",
        "+21671234567",
      ]);

      // Tunisian phones with 00 in 3rd group, 3rd-4th pair, or 3-3-2 groupings
      expect(extractTunisianPhones("22 123 004 71 234 567")).toEqual([
        "+21622123004",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("+216 22 123 004 71 234 567")).toEqual([
        "+21622123004",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("22-123-004 71-234-567")).toEqual([
        "+21622123004",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("22·123·004 71·234·567")).toEqual([
        "+21622123004",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("71 234 005-22 123 456")).toEqual([
        "+21671234005",
        "+21622123456",
      ]);
      expect(extractTunisianPhones("22 12 00 34 71 23 45 67")).toEqual([
        "+21622120034",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("+216 22 12 00 34 71 23 45 67")).toEqual([
        "+21622120034",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("22 12 14 00 71 23 45 67")).toEqual([
        "+21622121400",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("+216 22 12 14 00 71 23 45 67")).toEqual([
        "+21622121400",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("22 123 004 0033 6 22 12 34 56")).toEqual([
        "+21622123004",
      ]);
      expect(extractTunisianPhones("22 001 004 71 234 567")).toEqual([
        "+21622001004",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("221 002 34 71 234 567")).toEqual([
        "+21622100234",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("221 234 00 71 234 567")).toEqual([
        "+21622123400",
        "+21671234567",
      ]);

      // French 10-digit & foreign 00 guardrails
      expect(extractTunisianPhones("06 22 12 34 56")).toEqual([]);
      expect(
        extractTunisianPhones("Bureau Paris: 06 22 12 34 56 / 01 42 68 53 00"),
      ).toEqual([]);
      expect(extractTunisianPhones("22 123 456 06 71 23 45 67")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("22 12 34 56 06 71 23 45 67")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("22 234 456 00 33 6 12 34 56 78")).toEqual([
        "+21622234456",
      ]);

      // Hyphenated RIB/IBAN rejections
      expect(
        extractTunisianPhones("RIB: 22-023-000-5410-0221-2345"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("IBAN: TN59-22-023-000-5410-0221-2345"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("TN59-22-023-000-5410-0221-2345"),
      ).toEqual([]);

      // Spaced review ratings, multi-segment serial rejections, and en-dash separators
      expect(extractTunisianPhones("Menu 4.8 / 5 22 123 456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("22-123-456-78-90")).toEqual([]);
      expect(extractTunisianPhones("22.123.456.78.90")).toEqual([]);
      expect(extractTunisianPhones("Order #22-123-456-78-90")).toEqual([]);
      expect(extractTunisianPhones("22\u2013123\u2013456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("2024\u20132026")).toEqual([]);
    });

    it("guards completed 3-3-2 Tunisian phones against following French/foreign numbers", () => {
      expect(extractTunisianPhones("221 234 56 06-71-23-45-67")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("+216 221 234 56 06-71-23-45-67")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("221 234 56 01-42-68-53-00")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("221 234 56 06 71 23 45 67")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("+216 221 234 56 06 71 23 45 67")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("221 234 56 00 33 61 23 45 67")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("+216 221 234 56 00 33 61 23 45 67")).toEqual(
        ["+21622123456"],
      );
    });

    it("preserves parenthesized 4-pair Tunisian phone pairs while still masking labeled bank accounts", () => {
      expect(extractTunisianPhones("(22) 12 34 56 71 23 45 67")).toEqual([
        "+21622123456",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("+216 (22) 12 34 56 71 23 45 67")).toEqual([
        "+21622123456",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("(22) 05 12 34 71 23 45 67")).toEqual([
        "+21622051234",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("(22) 00 12 34 71 23 45 67")).toEqual([
        "+21622001234",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("RIB: (22) 12 34 56 71 23 45 67")).toEqual(
        [],
      );
    });

    it("preserves 4-pair and 3-3-2 Tunisian phones after French /20 ratings while keeping 10/20-prefixed phone guardrails", () => {
      expect(extractTunisianPhones("Note 18/20 22 12 34 56")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Note 16.5/20 71 23 45 67")).toEqual([
        "+21671234567",
      ]);
      expect(extractTunisianPhones("Note 18 / 20 22 12 34 56")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Note 18/20 22-12-34-56")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Note 18/20 22.12.34.56")).toEqual([
        "+21622123456",
      ]);
      // Guardrails: 20-prefixed Tunisian phones right after a slash stay intact
      expect(extractTunisianPhones("10/20 12 34 56")).toEqual(["+21620123456"]);
      expect(extractTunisianPhones("10/20 123 456")).toEqual(["+21620123456"]);
      expect(extractTunisianPhones("10/20 123456")).toEqual(["+21620123456"]);

      // 3-3-2 & parenthesized Tunisian phones after French/Arabic /20 ratings (including 2-phone anti-fabrication guard)
      expect(
        extractTunisianPhones("Note 18/20 221 234 56 71 234 567"),
      ).toEqual(["+21622123456", "+21671234567"]);
      expect(extractTunisianPhones("Note 18/20 221 234 56")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Note 18/20 221-234-56")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Note 18/20 221.234.56")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Note 18/20 221\u2013234\u201356")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Note 18 / 20 221 234 56")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Note 16.5/20 712 345 67")).toEqual([
        "+21671234567",
      ]);
      expect(extractTunisianPhones("التقييم ١٨/٢٠ ٧١٢ ٣٤٥ ٦٧")).toEqual([
        "+21671234567",
      ]);
      expect(extractTunisianPhones("Note 18/20 (22) 123 456")).toEqual([
        "+21622123456",
      ]);

      // Multi-phone & 2-3-3 10/20-prefixed Tunisian phone guardrails
      expect(extractTunisianPhones("10/20 12 34 56 71 23 45 67")).toEqual([
        "+21620123456",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("10/20 123 456 71 234 567")).toEqual([
        "+21620123456",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("10/20 234 567")).toEqual(["+21620234567"]);
      expect(extractTunisianPhones("10/20 234 567 71 234 567")).toEqual([
        "+21620234567",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("10/20 234 567 71 23 45 67")).toEqual([
        "+21620234567",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("10/20 234 567 06 12 34 56 78")).toEqual([
        "+21620234567",
      ]);
    });

    it("masks en-dash-formatted foreign numbers and RIB/IBANs and rejects leading/word-prefixed hyphenated serials", () => {
      // En-dash foreign numbers and RIB/IBANs
      expect(extractTunisianPhones("+33\u20136\u201322\u201312\u201334\u201356")).toEqual([]);
      expect(extractTunisianPhones("0033\u20136\u201322\u201312\u201334\u201356")).toEqual([]);
      expect(extractTunisianPhones("+49\u201330\u201322\u201312\u201334\u201356")).toEqual([]);
      expect(
        extractTunisianPhones(
          "RIB: 22\u2013023\u2013000\u20135410\u20130221\u20132345",
        ),
      ).toEqual([]);
      expect(
        extractTunisianPhones(
          "IBAN: TN59\u201322\u2013023\u2013000\u20135410\u20130221\u20132345",
        ),
      ).toEqual([]);
      expect(
        extractTunisianPhones(
          "TN59\u201322\u2013023\u2013000\u20135410\u20130221\u20132345",
        ),
      ).toEqual([]);

      // Leading, word-prefixed, and chained hyphenated/en-dash serials
      expect(extractTunisianPhones("Order 78-22-123-456")).toEqual([]);
      expect(extractTunisianPhones("SKU 12-22-123-456")).toEqual([]);
      expect(extractTunisianPhones("Ref 71-234-567-89")).toEqual([]);
      expect(extractTunisianPhones("Order #78-90-22-123-456")).toEqual([]);
      expect(extractTunisianPhones("78-90-22-123-456")).toEqual([]);
      expect(extractTunisianPhones("78\u201390\u201322\u2013123\u2013456")).toEqual([]);
      expect(extractTunisianPhones("22-05-12-34-56-78-90")).toEqual([]);
      expect(extractTunisianPhones("22-123-456-71-234-567-89")).toEqual([]);

      // Guardrails: numbered neighborhoods, postal codes, tight phone pairs, and foreign-dash-TN
      expect(extractTunisianPhones("Ennasr 2 71 234 567")).toEqual([
        "+21671234567",
      ]);
      expect(extractTunisianPhones("Cité 2 22-123-456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("2070-22 123 456")).toEqual(["+21622123456"]);
      expect(extractTunisianPhones("2070-22-123-456")).toEqual(["+21622123456"]);
      expect(extractTunisianPhones("71-234-567-22-123-456")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(extractTunisianPhones("71-23-45-67-22-12-34-56")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(extractTunisianPhones("71.234.567-22.123.456")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(extractTunisianPhones("+33 6 12 34 56 78-22-123-456")).toEqual([
        "+21622123456",
      ]);
    });

    it("preserves +216/216-prefixed dash- and en-dash-chained Tunisian phone pairs while rejecting stray-prefixed chained serials", () => {
      // +216 / 00216 / (+216) / (00216) / 216 prefixed phone tight-chained with a second bare Tunisian phone
      expect(extractTunisianPhones("+216 71 234 567-22 123 456")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(extractTunisianPhones("+216 71 234 567\u201322 123 456")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(extractTunisianPhones("+216 71-234-567-22-123-456")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(extractTunisianPhones("+216-71-234-567-22-123-456")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Tél: +216 71-234-567-22-123-456")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(extractTunisianPhones("+216 71 23 45 67-22 12 34 56")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(extractTunisianPhones("+216 71-23-45-67-22-12-34-56")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(extractTunisianPhones("+216 71.234.567-22.123.456")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(
        extractTunisianPhones(
          "+216 71\u2013234\u2013567\u201322\u2013123\u2013456",
        ),
      ).toEqual(["+21671234567", "+21622123456"]);
      expect(
        extractTunisianPhones("Tél: +216 (71) 234 567-22 123 456"),
      ).toEqual(["+21671234567", "+21622123456"]);
      expect(extractTunisianPhones("+216 712 345 67-221 234 56")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(extractTunisianPhones("216 71-234-567-22-123-456")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(extractTunisianPhones("00216 71-234-567-22-123-456")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(extractTunisianPhones("(+216) 71-234-567-22-123-456")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(extractTunisianPhones("(00216) 71-234-567-22-123-456")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);

      // Negative guardrails: chained serials with a leading stray prefix MUST still be rejected
      expect(extractTunisianPhones("78-22-123-456-71-234-567")).toEqual([]);
      expect(
        extractTunisianPhones("Order #78-22-123-456-71-234-567"),
      ).toEqual([]);
      expect(
        extractTunisianPhones(
          "78\u201322\u2013123\u2013456\u201371\u2013234\u2013567",
        ),
      ).toEqual([]);
      expect(extractTunisianPhones("12-216-71-234-567-22-123-456")).toEqual([]);
    });

    it("supports bare 216 after suffix currency and double-space internal separators", () => {
      expect(extractTunisianPhones("12 € 216 22 123 456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("22  05 12 34 71 23 45 67")).toEqual([
        "+21622051234",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("22  123  004 71 234 567")).toEqual([
        "+21622123004",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("Menu 12 € 22  123  456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Livraison 22 123 456 €  12,50")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Menu 12 € 216.22.123.456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("12 € 216.22.123.456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("12 € 216 (22) 123 456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Menu 12 € 216-22-123-456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("12 € 216 (22) 12 34 56")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("12 € 216(22) 123 456")).toEqual([
        "+21622123456",
      ]);
      // Guardrails: genuine € 216.50 decimal prices remain masked
      expect(extractTunisianPhones("Livraison 22 123 456 € 216.50")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Menu 12 € 216.50 71 234 567")).toEqual([
        "+21671234567",
      ]);
    });

    it("masks dot-separated RIB/IBANs and rejects 4-digit-trailing and bare-216 serials while preserving standalone bare-216 phones", () => {
      // Dot-separated Tunisian RIB and IBAN rejections
      expect(
        extractTunisianPhones("RIB: 22.023.000.5410.0221.2345"),
      ).toEqual([]);
      expect(extractTunisianPhones("22.023.000.5410.0221.2345")).toEqual([]);
      expect(
        extractTunisianPhones("IBAN: TN59.22.023.000.5410.0221.2345"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("TN59.22.023.000.5410.0221.2345"),
      ).toEqual([]);

      // 4-digit-trailing hyphenated/dotted serials and bare-216 serials
      expect(extractTunisianPhones("Order #22-123-456-7890")).toEqual([]);
      expect(extractTunisianPhones("Ref: 22-123-456-7890-12")).toEqual([]);
      expect(extractTunisianPhones("SKU 22.123.456.7890")).toEqual([]);
      expect(extractTunisianPhones("Ref 216-22-123-456-78-90")).toEqual([]);
      expect(extractTunisianPhones("216-22-123-456-78-90")).toEqual([]);
      expect(extractTunisianPhones("Ref 216.22.123.456.78.90")).toEqual([]);
      expect(extractTunisianPhones("Order 78-216-22-123-456")).toEqual([]);

      // Guardrails: valid standalone bare-216 phones, spaced 4-digit postal tails, and chained phone pairs stay intact
      expect(extractTunisianPhones("Tél: 216-22-123-456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Tél: 216.22.123.456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("22-123-456 2070")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("22-123-456\u201371-234-567")).toEqual([
        "+21622123456",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("71 234 567-00216 22 123 456")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
    });

    it("preserves dash-chained -216 pairs, attached +216(71)/+21671 prefixes, and explicit-prefix address chains without fabricating numbers", () => {
      // Dash / en-dash chained bare-216 second phones (zero fabrication of +21656721622)
      expect(extractTunisianPhones("71 234 567-216 22 123 456")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(extractTunisianPhones("71 234 567\u2013216 22 123 456")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(extractTunisianPhones("71-234-567-216 22 123 456")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(extractTunisianPhones("71 234 567-216-22-123-456")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);

      // Attached no-space country codes before parenthesized or bare national body
      expect(extractTunisianPhones("+216(71) 234 567-22 123 456")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(extractTunisianPhones("00216(71) 234 567-22 123 456")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(extractTunisianPhones("216(71) 234 567-22 123 456")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(extractTunisianPhones("+21671 234 567-22 123 456")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(extractTunisianPhones("0021671 234 567-22 123 456")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);

      // Address-prefixed explicit +216 / 00216 chained pairs
      expect(
        extractTunisianPhones("N° 12 +216 71 234 567-22 123 456"),
      ).toEqual(["+21671234567", "+21622123456"]);
      expect(
        extractTunisianPhones("N° 12 00216 71 234 567-22 123 456"),
      ).toEqual(["+21671234567", "+21622123456"]);
      expect(
        extractTunisianPhones("#12 +216 71 234 567-22 123 456"),
      ).toEqual(["+21671234567", "+21622123456"]);

      // Negative guardrails: bare-216 & bare chained serials MUST remain rejected
      expect(extractTunisianPhones("78-216-22-123-456-71-234-567")).toEqual([]);
      expect(
        extractTunisianPhones("Order #78-22-123-456-71-234-567"),
      ).toEqual([]);
    });

    it("preserves 2-3-3 + 3-3-2 phone pairs, triple 4-pair chains, 3-phone /20 chains, and 06-ending phones before French numbers", () => {
      // 2-3-3 + 3-3-2 phone pairs (bare, labeled, +216, 10/20, and 3-phone chain)
      expect(extractTunisianPhones("71 234 567 221 234 56")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Tél: 71 234 567 221 234 56")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(extractTunisianPhones("+216 71 234 567 221 234 56")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(extractTunisianPhones("10/20 234 567 712 345 67")).toEqual([
        "+21620234567",
        "+21671234567",
      ]);
      expect(
        extractTunisianPhones("22 123 456 551 234 56 98 765 432"),
      ).toEqual(["+21622123456", "+21655123456", "+21698765432"]);

      // Negative guardrails for 3-digit grouped RIBs / account blocks
      expect(extractTunisianPhones("RIB: 22 123 456 712 345 67")).toEqual([]);
      expect(extractTunisianPhones("22 123 456 789 012")).toEqual([]);
      expect(
        extractTunisianPhones("71 234 567 123 456 789 012 345"),
      ).toEqual([]);

      // 3-phone /20 chains & 06-ending Tunisian phones before French numbers
      expect(
        extractTunisianPhones("10/20 234 567 71 234 567 55 123 456"),
      ).toEqual(["+21620234567", "+21671234567", "+21655123456"]);
      expect(
        extractTunisianPhones("10/20 23 45 67 71 234 567 55 123 456"),
      ).toEqual(["+21620234567", "+21671234567", "+21655123456"]);
      expect(
        extractTunisianPhones("10/20 234 567 71 23 45 67 55 12 34 56"),
      ).toEqual(["+21620234567", "+21671234567", "+21655123456"]);
      expect(
        extractTunisianPhones("10/20 234 567 71 23 45 67 55 123 456"),
      ).toEqual(["+21620234567", "+21671234567", "+21655123456"]);
      expect(
        extractTunisianPhones("Note 18/20 221 234 06 06 12 34 56 78"),
      ).toEqual(["+21622123406"]);
      expect(
        extractTunisianPhones("Note 18/20 22 12 34 06 06 12 34 56 78"),
      ).toEqual(["+21622123406"]);
      expect(extractTunisianPhones("221 234 06 06 12 34 56 78")).toEqual([
        "+21622123406",
      ]);
      expect(extractTunisianPhones("221 234 06 71 23 45 67")).toEqual([
        "+21622123406",
        "+21671234567",
      ]);
      expect(extractTunisianPhones("221 234 12/05 78")).toEqual([]);

      // Triple 4-pair Tunisian phone chains (plain, /20-prefixed, and parenthesized)
      expect(
        extractTunisianPhones("Tél: 22 12 34 56 71 23 45 67 55 12 34 56"),
      ).toEqual(["+21622123456", "+21671234567", "+21655123456"]);
      expect(
        extractTunisianPhones("10/20 23 45 67 71 23 45 67 55 12 34 56"),
      ).toEqual(["+21620234567", "+21671234567", "+21655123456"]);
      expect(
        extractTunisianPhones("(22) 12 34 56 71 23 45 67 55 12 34 56"),
      ).toEqual(["+21622123456", "+21671234567", "+21655123456"]);
      expect(
        extractTunisianPhones("RIB: 22 12 34 56 71 23 45 67 55 12 34 56"),
      ).toEqual([]);
    });

    it("rejects 5+-digit, multi-segment 4-digit, and dot-chained 8-pair serials while preserving postal prefixes and start-of-string masked currency gaps", () => {
      // 5+-digit & multi-segment 4-digit serials + dot-chained 8-pair RIB/serial
      expect(extractTunisianPhones("Order #12345-22-123-456")).toEqual([]);
      expect(extractTunisianPhones("SKU 987654-22-123-456")).toEqual([]);
      expect(
        extractTunisianPhones("Order #22-123-456-7890-71-234-567"),
      ).toEqual([]);
      expect(extractTunisianPhones("22.12.34.56.71.23.45.67")).toEqual([]);

      // Guardrails: 4-digit Tunisian postal codes & dot-grouped phones stay intact
      expect(extractTunisianPhones("2070-22-123-456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("La Marsa 2070-22-123-456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("71.234.567-22.123.456")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);

      // Start-of-string masked currency gap preserves following phone without breaking 1-2 space stray guard
      expect(extractTunisianPhones("12 € 216.50 71 234 567")).toEqual([
        "+21671234567",
      ]);
      expect(extractTunisianPhones("12 € 216,50 22 123 456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Matricule: 1 22 123 456")).toEqual([]);
      expect(extractTunisianPhones("1  22 123 456")).toEqual([]);
    });

    it("preserves mixed 4-pair + 2-3-3 / 2-6 / 3-3-2 phone lists while masking labeled bank accounts and truncated runs", () => {
      expect(
        extractTunisianPhones("Tél: 71 23 45 67 55 12 34 56 22 123 456"),
      ).toEqual(["+21671234567", "+21655123456", "+21622123456"]);
      expect(
        extractTunisianPhones("+216 71 23 45 67 55 12 34 56 22 123 456"),
      ).toEqual(["+21671234567", "+21655123456", "+21622123456"]);
      expect(
        extractTunisianPhones("10/20 23 45 67 71 23 45 67 55 123 456"),
      ).toEqual(["+21620234567", "+21671234567", "+21655123456"]);
      expect(
        extractTunisianPhones("712 345 67 22 12 34 56 55 12 34 56"),
      ).toEqual(["+21671234567", "+21622123456", "+21655123456"]);
      expect(
        extractTunisianPhones("712 345 67 22 12 34 56 55 123 456"),
      ).toEqual(["+21671234567", "+21622123456", "+21655123456"]);
      expect(
        extractTunisianPhones("Note 18/20 221 234 56 71 23 45 67 55 12 34 56"),
      ).toEqual(["+21622123456", "+21671234567", "+21655123456"]);
      expect(
        extractTunisianPhones("(71) 23 45 67 55 12 34 56 22 123 456"),
      ).toEqual(["+21671234567", "+21655123456", "+21622123456"]);
      expect(
        extractTunisianPhones("71 23 45 67 55 12 34 56 22 123456"),
      ).toEqual(["+21671234567", "+21655123456", "+21622123456"]);
      expect(
        extractTunisianPhones("71 234 567 221 234 56 55 12 34 56 98 76 54 32"),
      ).toEqual([
        "+21671234567",
        "+21622123456",
        "+21655123456",
        "+21698765432",
      ]);

      // Negative guardrails: labeled RIB & bare trailing-pair run MUST return []
      expect(
        extractTunisianPhones("RIB: 71 23 45 67 55 12 34 56 22 123 456"),
      ).toEqual([]);
      expect(extractTunisianPhones("71 23 45 67 55 12 34 56 22")).toEqual([]);
      expect(
        extractTunisianPhones("RIB: 712 345 67 22 12 34 56 55 12 34 56"),
      ).toEqual([]);
    });

    it("extracts 3+-phone tight-chained lists accurately while rejecting hyphen/dot-space serial fabrications", () => {
      // Valid 3- and 4-phone tight-chained lists across formats and separators
      expect(
        extractTunisianPhones("71 23 45 67-22 12 34 56-55 98 76 54"),
      ).toEqual(["+21671234567", "+21622123456", "+21655987654"]);
      expect(
        extractTunisianPhones("71 234 567-216 22 123 456-55 987 654"),
      ).toEqual(["+21671234567", "+21622123456", "+21655987654"]);
      expect(
        extractTunisianPhones("71 234 567-22 123 456-55 987 654-98 111 222"),
      ).toEqual([
        "+21671234567",
        "+21622123456",
        "+21655987654",
        "+21698111222",
      ]);
      expect(
        extractTunisianPhones("71 234 567-22 123 456-55 987 654"),
      ).toEqual(["+21671234567", "+21622123456", "+21655987654"]);
      expect(
        extractTunisianPhones("+216 71 234 567-22 123 456-55 987 654"),
      ).toEqual(["+21671234567", "+21622123456", "+21655987654"]);
      expect(
        extractTunisianPhones("71 234 567-00216 22 123 456-55 987 654"),
      ).toEqual(["+21671234567", "+21622123456", "+21655987654"]);
      expect(
        extractTunisianPhones("71 234 567\u201322 123 456\u201355 987 654"),
      ).toEqual(["+21671234567", "+21622123456", "+21655987654"]);
      expect(
        extractTunisianPhones("71 234 567\u00B722 123 456\u00B755 987 654"),
      ).toEqual(["+21671234567", "+21622123456", "+21655987654"]);
      expect(
        extractTunisianPhones("712 345 67-221 234 56-551 234 56"),
      ).toEqual(["+21671234567", "+21622123456", "+21655123456"]);
      expect(
        extractTunisianPhones("71.234.567-22.123.456-55.987.654"),
      ).toEqual(["+21671234567", "+21622123456", "+21655987654"]);

      // Serial fabrications with stray hyphen/dot-space prefixes or trailing groups MUST return []
      expect(extractTunisianPhones("78-55 987 654-12")).toEqual([]);
      expect(
        extractTunisianPhones("Order #22-123-456-55 987 654-78"),
      ).toEqual([]);
      expect(extractTunisianPhones("78-71 234 567-22")).toEqual([]);
      expect(extractTunisianPhones("12-71 234 567-22 123 456")).toEqual([]);
      expect(extractTunisianPhones("12.71 234 567-22")).toEqual([]);
      expect(
        extractTunisianPhones("71 234 567-22 123 456-55 987 654-78"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("78-71 234 567-22 123 456-55 987 654"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("71 234 567-216 22 123 456-78"),
      ).toEqual([]);

      // Positive guardrails: completed hyphen/dot phones + space and 4-digit postal prefix stay intact
      expect(extractTunisianPhones("71-234-567 22 123 456")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(extractTunisianPhones("71.234.567 22 123 456")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(extractTunisianPhones("2070-55 987 654")).toEqual([
        "+21655987654",
      ]);
    });

    it("rejects RIB N° / Compte N° / RIB No. bank accounts and handles 4+-phone /20 chains deterministically", () => {
      // French/Tunisian N° / No. bank account labels MUST return []
      expect(
        extractTunisianPhones("RIB N° 22 123 456 712 345 67"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("RIB N° 22 12 34 56 71 23 45 67"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("Compte N° 22 12 34 56 71 23 45 67"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("RIB n°: 22 123 456 712 345 67"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("RIB No. 22 12 34 56 71 23 45 67"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("Compte N° 22 123 456 712 345 67"),
      ).toEqual([]);

      // 4- and 5-phone 10/20 chains & 4-phone /20 rating guardrail
      expect(
        extractTunisianPhones(
          "10/20 23 45 67 71 23 45 67 55 12 34 56 98 76 54 32",
        ),
      ).toEqual([
        "+21620234567",
        "+21671234567",
        "+21655123456",
        "+21698765432",
      ]);
      expect(
        extractTunisianPhones(
          "10/20 234 567 71 23 45 67 55 12 34 56 98 76 54 32",
        ),
      ).toEqual([
        "+21620234567",
        "+21671234567",
        "+21655123456",
        "+21698765432",
      ]);
      expect(
        extractTunisianPhones(
          "Note 18/20 22 12 34 56 71 23 45 67 55 12 34 56 98 76 54 32",
        ),
      ).toEqual([
        "+21622123456",
        "+21671234567",
        "+21655123456",
        "+21698765432",
      ]);
      expect(
        extractTunisianPhones(
          "10/20 23 45 67 71 23 45 67 55 12 34 56 98 76 54 32 22 123 456",
        ),
      ).toEqual([
        "+21620234567",
        "+21671234567",
        "+21655123456",
        "+21698765432",
        "+21622123456",
      ]);
    });

    it("extracts comma-separated phone lists and CSV rows without space while preserving decimal-comma guardrails", () => {
      // Comma-separated phone lists & CSV rows without space (Iter-10 Defect 1)
      expect(extractTunisianPhones("Tél: 71 234 567,22 123 456")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Tél: 71 23 45 67,22 12 34 56")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(
        extractTunisianPhones("71 234 567,22 123 456,55 987 654"),
      ).toEqual(["+21671234567", "+21622123456", "+21655987654"]);
      expect(extractTunisianPhones("71 234 567,22123456")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(
        extractTunisianPhones("Café Safsaf,71 740 123,22 456 789,La Marsa"),
      ).toEqual(["+21671740123", "+21622456789"]);
      expect(
        extractTunisianPhones("Resto El Ali,71 32 19 27,22 12 34 56,Medina"),
      ).toEqual(["+21671321927", "+21622123456"]);
      expect(
        extractTunisianPhones("Bistrot,712 345 67,221 234 56,Sousse"),
      ).toEqual(["+21671234567", "+21622123456"]);
      expect(
        extractTunisianPhones("Café 3,500 DT | Tél: 71 234 567,22 123 456"),
      ).toEqual(["+21671234567", "+21622123456"]);

      // Non-shadowed CSV/postal-code & multi-comma boundaries (Branch 1A: phone before comma; Branch 1B: phone after comma)
      expect(
        extractTunisianPhones("Café Safsaf,71 740 123,2070,La Marsa"),
      ).toEqual(["+21671740123"]);
      expect(
        extractTunisianPhones("Café Safsaf,71 740 123,2070 La Marsa"),
      ).toEqual(["+21671740123"]);
      expect(
        extractTunisianPhones("Café Safsaf,71 740 123,2070"),
      ).toEqual(["+21671740123"]);
      expect(
        extractTunisianPhones("2070,71 740 123,La Marsa"),
      ).toEqual(["+21671740123"]);
      expect(
        extractTunisianPhones("Café Safsaf,71 740 123,200,500"),
      ).toEqual(["+21671740123"]);
      expect(extractTunisianPhones("Code 2070,71 740 123")).toEqual([
        "+21671740123",
      ]);
      expect(extractTunisianPhones("Code 2070,22123456")).toEqual([
        "+21622123456",
      ]);

      // Decimal-comma guardrails: GPS floats and menu prices MUST stay masked
      expect(extractTunisianPhones("36,806495")).toEqual([]);
      expect(extractTunisianPhones("36,70649512")).toEqual([]);
      expect(extractTunisianPhones("22,123456")).toEqual([]);
      expect(extractTunisianPhones("Menu 12,500 3,200 18,900")).toEqual([]);
      expect(extractTunisianPhones("Menu 12,50 250 180")).toEqual([]);
      expect(extractTunisianPhones("Menu 12,500 223 45")).toEqual([]);
      expect(extractTunisianPhones("Plat 12,50 71 234 567")).toEqual([
        "+21671234567",
      ]);
      expect(extractTunisianPhones("Plat 12,50 71 23 45 67")).toEqual([
        "+21671234567",
      ]);
      expect(extractTunisianPhones("Plat 12,50 71 23 45 67 Rue Habib")).toEqual(
        ["+21671234567"],
      );
      expect(extractTunisianPhones("12 € 216,50 22 12 34 56")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Menu 71 234 567 12,500")).toEqual([
        "+21671234567",
      ]);
      expect(extractTunisianPhones("Livraison 22 523 456 12,500")).toEqual([
        "+21622523456",
      ]);
      expect(extractTunisianPhones("Livraison 71 23 45 67 12,500")).toEqual([
        "+21671234567",
      ]);
    });

    it("preserves phones after French and Arabic opening-hour and season ranges while rejecting hyphen and dot serials", () => {
      // All 9 French/Arabic opening-hour & season-range cases (Iter-10 Defect 2)
      expect(extractTunisianPhones("Ouvert 08-22 71 234 567")).toEqual([
        "+21671234567",
      ]);
      expect(extractTunisianPhones("Ouvert 7-23 71 234 567")).toEqual([
        "+21671234567",
      ]);
      expect(extractTunisianPhones("7j/7 08-23 22 12 34 56")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Lun-Dim 08-23 22 123 456")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("مفتوح يومياً ٠٨-٢٣ ٢٢ ١٢٣ ٤٥٦")).toEqual([
        "+21622123456",
      ]);
      expect(extractTunisianPhones("Ouvert 09\u201323 55 987 654")).toEqual([
        "+21655987654",
      ]);
      expect(extractTunisianPhones("Ouvert 10-22 71234567")).toEqual([
        "+21671234567",
      ]);
      expect(extractTunisianPhones("Ouvert 10-22 71-234-567")).toEqual([
        "+21671234567",
      ]);
      expect(extractTunisianPhones("Saison 2024-25 71 234 567")).toEqual([
        "+21671234567",
      ]);

      // Synergistic & upstream-interaction cases (comma list, midnight, split-shift, dual 4-pair, season+4-pair chain)
      expect(
        extractTunisianPhones("Ouvert 08-22 71 234 567,22 123 456"),
      ).toEqual(["+21671234567", "+21622123456"]);
      expect(extractTunisianPhones("Ouvert 08-00 71 234 567")).toEqual([
        "+21671234567",
      ]);
      expect(extractTunisianPhones("10-20 20-23 71 234 567")).toEqual([
        "+21671234567",
      ]);
      expect(
        extractTunisianPhones("Ouvert 08-22 22 12 34 56 71 23 45 67"),
      ).toEqual(["+21622123456", "+21671234567"]);
      expect(
        extractTunisianPhones("Saison 2024-25 22 12 34 56-71 23 45 67"),
      ).toEqual(["+21622123456", "+21671234567"]);

      // Opening-hour & season-range followed by tight-chained phones (guards isValidCompletedPhoneChainAt)
      expect(
        extractTunisianPhones("Ouvert 08-22 71 234 567-22 123 456"),
      ).toEqual(["+21671234567", "+21622123456"]);
      expect(
        extractTunisianPhones("Saison 2024-25 71 234 567-22 123 456"),
      ).toEqual(["+21671234567", "+21622123456"]);

      // Non-shadowed serial guardrails: out-of-range hours, multi-segment serials, dot serials, non-year SKUs, trailing strays
      expect(extractTunisianPhones("12-25 71 234 567")).toEqual([]);
      expect(extractTunisianPhones("25-12 71 234 567")).toEqual([]);
      expect(extractTunisianPhones("78-55 987 654")).toEqual([]);
      expect(extractTunisianPhones("100-08-22 71 234 567")).toEqual([]);
      expect(extractTunisianPhones("12.34.22 71 234 567")).toEqual([]);
      expect(extractTunisianPhones("3456-25 71 234 567")).toEqual([]);
      expect(extractTunisianPhones("Ref08-22 71 234 567")).toEqual([]);
      expect(extractTunisianPhones("08-22 12 34 56")).toEqual([]);
      expect(extractTunisianPhones("Ouvert 08-22 71 234 567-78")).toEqual([]);
      expect(extractTunisianPhones("12-25 71 234 567-22 123 456")).toEqual([]);
    });

    it("rejects CCP, RIP, RIB N., and Arabic bank account labels across space and punctuation formats without over-masking adjacent phones", () => {
      // Space-separated 4-pair runs (Iter-10 Defect 3: bankAccountLabelRe + maskSpan)
      expect(
        extractTunisianPhones("CCP: 22 12 34 56 71 23 45 67"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("RIP: 22 12 34 56 71 23 45 67"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("RIB N. 22 12 34 56 71 23 45 67"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("Compte bancaire N° 22 12 34 56 71 23 45 67"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("رقم الحساب: 22 12 34 56 71 23 45 67"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("رقم الحساب البنكي: 22 12 34 56 71 23 45 67"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("رقم الحساب البريدي: 22 12 34 56 71 23 45 67"),
      ).toEqual([]);

      // Space-separated 2-3-3 + 3-3-2 runs (guards bankAccountLabelRe at L639)
      expect(extractTunisianPhones("CCP: 22 123 456 712 345 67")).toEqual([]);
      expect(extractTunisianPhones("RIP N. 22 123 456 712 345 67")).toEqual([]);
      expect(
        extractTunisianPhones("رقم الحساب البنكي: 22 123 456 712 345 67"),
      ).toEqual([]);

      // Hyphen/dot-separated runs & mid-sentence Arabic + Arabic-Indic digits (non-shadowed maskSpan L653 checks)
      expect(
        extractTunisianPhones("CCP: 22-12-34-56-71-23-45-67"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("RIP: 22.12.34.56.71.23.45.67"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("رقم الحساب 22-123-456-712-345-67"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("للدفع رقم الحساب البنكي: ٢٢ ١٢ ٣٤ ٥٦ ٧١ ٢٣ ٤٥ ٦٧"),
      ).toEqual([]);

      // Positive guardrails: adjacent valid phones (same line and next line) and non-bank Arabic labels remain intact
      expect(
        extractTunisianPhones("CCP: 22 12 34 56 71 23 45 67 | Tél: 71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("CCP: 22 12 34 56 71 23 45 67\nTél: 71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("رقم الهاتف: 22 12 34 56 71 23 45 67"),
      ).toEqual(["+21622123456", "+21671234567"]);
    });

    it("preserves Tunisian phones after French h-notation opening hours and rejects letter-glued 00 foreign matches", () => {
      expect(
        extractTunisianPhones("Ouvert 08h00-22h00 71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Ouvert 09h00-23h00 22 123 456"),
      ).toEqual(["+21622123456"]);
      expect(
        extractTunisianPhones("Ouvert 8h30-23h00 71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Ouvert de 08h00 à 23h00 55 987 654"),
      ).toEqual(["+21655987654"]);
      expect(extractTunisianPhones("Jusqu'à 22h00 71 234 567")).toEqual([
        "+21671234567",
      ]);
      expect(extractTunisianPhones("Déjeuner 12h00 71 234 567")).toEqual([
        "+21671234567",
      ]);
      expect(
        extractTunisianPhones("Ouvert 08h00-22h00 71 23 45 67"),
      ).toEqual(["+21671234567"]);
      expect(extractTunisianPhones("Ouvert 08h00-22h00 71234567")).toEqual([
        "+21671234567",
      ]);
      expect(
        extractTunisianPhones("Ouvert 08h00-00h00 71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Ouvert 08H00-22H00 71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Ouvert 08h00-22h00 71 234 567 / 22 123 456"),
      ).toEqual(["+21671234567", "+21622123456"]);
      expect(
        extractTunisianPhones("Café Safsaf,08h00-22h00,71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(extractTunisianPhones("Ouvert 08h30-22 71 234 567")).toEqual([
        "+21671234567",
      ]);
      expect(
        extractTunisianPhones("Ouvert 08h30\u201322h30 71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(extractTunisianPhones("Ouvert 08h-22h 71 234 567")).toEqual([
        "+21671234567",
      ]);
      // Belt-and-suspenders: letter-glued 00 cannot swallow a following Tunisian phone
      expect(extractTunisianPhones("Ref00 71 234 567")).toEqual([
        "+21671234567",
      ]);
      expect(extractTunisianPhones("Tel:0033 6 22 12 34 56")).toEqual([]);
    });

    it("rejects multiline and dash-separated bank or postal account numbers while keeping subsequent phones", () => {
      expect(
        extractTunisianPhones("RIB:\n22 12 34 56 71 23 45 67"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("CCP:\n22 12 34 56 71 23 45 67"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("RIP:\n22 12 34 56 71 23 45 67"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("رقم الحساب البنكي:\n٢٢ ١٢ ٣٤ ٥٦ ٧١ ٢٣ ٤٥ ٦٧"),
      ).toEqual([]);
      expect(
        extractTunisianPhones(
          "رقم الحساب البنكي:\n٢٢ ١٢ ٣٤ ٥٦ ٧١ ٢٣ ٤٥ ٦٧\nالهاتف: ٥٥ ٩٨٧ ٦٥٤",
        ),
      ).toEqual(["+21655987654"]);
      expect(
        extractTunisianPhones("RIB:\r\n22 12 34 56 71 23 45 67"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("RIB:\n22 123 456 712 345 67"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("CCP - 22 12 34 56 71 23 45 67"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("RIB - 22 12 34 56 71 23 45 67"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("RIB \u2013 22 12 34 56 71 23 45 67"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("CCP - 22-123-456-712-345-67"),
      ).toEqual([]);
      // Guardrails: legitimate phone on the line after a masked bank account stays intact
      expect(
        extractTunisianPhones("CCP: 22 12 34 56 71 23 45 67\n22 987 654"),
      ).toEqual(["+21622987654"]);
      expect(
        extractTunisianPhones("RIB: 08 023 000 541 002 212 345\n71 234 567"),
      ).toEqual(["+21671234567"]);
    });

    it("preserves last-column CSV phones after opening-hour or season ranges and prevents multi-phone-before-decimal fabrication", () => {
      // Last-column CSV phones after opening-hour / season columns
      expect(
        extractTunisianPhones("Café Safsaf,08-22,71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Café Safsaf,08-22,71 23 45 67"),
      ).toEqual(["+21671234567"]);
      expect(extractTunisianPhones("Café Safsaf,08-22,71234567")).toEqual([
        "+21671234567",
      ]);
      expect(
        extractTunisianPhones("Café Safsaf,08\u201322,71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Café Safsaf,2024-25,71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(extractTunisianPhones("Ouvert 08-22,71 234 567")).toEqual([
        "+21671234567",
      ]);

      // Multi-phone sequences preceding a decimal-comma price or thousands-grouped number
      expect(
        extractTunisianPhones("Tél: 71 234 567 22 234 567 12,500"),
      ).toEqual(["+21671234567", "+21622234567"]);
      expect(
        extractTunisianPhones("Menu 71 23 45 67 22 23 45 67 12,500"),
      ).toEqual(["+21671234567", "+21622234567"]);
      expect(
        extractTunisianPhones("22 234 567 71 234 567 12,345,678"),
      ).toEqual(["+21622234567", "+21671234567"]);
      expect(
        extractTunisianPhones("Menu 71 234 567 22 234 567 12,500 DT"),
      ).toEqual(["+21671234567", "+21622234567"]);
      expect(
        extractTunisianPhones("Menu 71 23 45 67 22 23 45 67 12,500 DT"),
      ).toEqual(["+21671234567", "+21622234567"]);
      expect(extractTunisianPhones("Menu 71 234 567 5,500")).toEqual([
        "+21671234567",
      ]);

      // Guardrails: legitimate comma-separated multi-phone lists and prefixed CSV rows stay intact
      expect(
        extractTunisianPhones("Tél: 71 23 45 55 22 12 34 56,55 98 76 54"),
      ).toEqual(["+21671234555", "+21622123456", "+21655987654"]);
      expect(
        extractTunisianPhones("Tél: 71 234 567 22 234 567,55 987 654"),
      ).toEqual(["+21671234567", "+21622234567", "+21655987654"]);
      expect(
        extractTunisianPhones("+216 71 234 567,22 123 456"),
      ).toEqual(["+21671234567", "+21622123456"]);
      expect(
        extractTunisianPhones("Café Safsaf,71 740 123,22 456 789,La Marsa"),
      ).toEqual(["+21671740123", "+21622456789"]);
      expect(
        extractTunisianPhones("Ennasr 2 71 234 567,22 123 456"),
      ).toEqual(["+21671234567", "+21622123456"]);
      expect(
        extractTunisianPhones("Tunis 2070 71 234 567,22 123 456"),
      ).toEqual(["+21671234567", "+21622123456"]);
    });

    it("rejects French-locale GPS coordinate pairs and prose-comma decimal prices while preserving genuine CSV phones", () => {
      expect(extractTunisianPhones("GPS: 36,70649512, 10,181532")).toEqual([]);
      expect(extractTunisianPhones("Latitude 36,70649512, Tunis")).toEqual([]);
      expect(extractTunisianPhones("36,70649512,10,181532")).toEqual([]);
      expect(extractTunisianPhones("36,70649512,10,28153245")).toEqual([]);
      expect(
        extractTunisianPhones("Café Safsaf,36,70649512,10,28153245,La Marsa"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("36,70649512,10,28153245,71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(extractTunisianPhones("Plat 12,500 223 45, Tunis")).toEqual([]);

      // Positive CSV guardrails
      expect(extractTunisianPhones("12,71234567,La Marsa")).toEqual([
        "+21671234567",
      ]);
      expect(extractTunisianPhones("2070,22123456")).toEqual(["+21622123456"]);
      expect(extractTunisianPhones("71 234 567,22123456")).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      expect(
        extractTunisianPhones("12,71234567,22123456,La Marsa"),
      ).toEqual(["+21671234567", "+21622123456"]);
    });

    it("preserves Tunisian phones after spaced punctuation comma-list delimiters and space- or dash-separated foreign numbers while keeping decimal and serial guardrails", () => {
      // iter12_rev2 Finding 1: spaced punctuation delimiters before comma-separated TN phone lists
      expect(
        extractTunisianPhones("2070 - 71 234 567,22 123 456"),
      ).toEqual(["+21671234567", "+21622123456"]);
      expect(
        extractTunisianPhones("Ennasr 2 - 71 234 567,22 123 456"),
      ).toEqual(["+21671234567", "+21622123456"]);
      expect(
        extractTunisianPhones("Menu 2025 - 71 234 567,22 123 456"),
      ).toEqual(["+21671234567", "+21622123456"]);
      expect(
        extractTunisianPhones("22 123 456 - 71 234 567,55 987 654"),
      ).toEqual(["+21622123456", "+21671234567", "+21655987654"]);
      expect(
        extractTunisianPhones("22 123 456 \u2022 71 234 567,55 987 654"),
      ).toEqual(["+21622123456", "+21671234567", "+21655987654"]);
      expect(
        extractTunisianPhones("22 123 456 \u00B7 71 234 567,55 987 654"),
      ).toEqual(["+21622123456", "+21671234567", "+21655987654"]);
      expect(
        extractTunisianPhones("22 123 456 \u2013 71 234 567,55 987 654"),
      ).toEqual(["+21622123456", "+21671234567", "+21655987654"]);
      expect(
        extractTunisianPhones("+33 6 12 34 56 78 - 71 234 567,22 123 456"),
      ).toEqual(["+21671234567", "+21622123456"]);
      // Non-shadowed PHONE_PARTITION_INTL_RE tight-dash guard
      expect(
        extractTunisianPhones("+33 6 12 34 56 78-71 234 567,22 123 456"),
      ).toEqual(["+21671234567", "+21622123456"]);

      // Negative decimal and tight-serial guardrails
      expect(
        extractTunisianPhones("22 123 456 - 71 234 567 12,500"),
      ).toEqual(["+21622123456", "+21671234567"]);
      expect(extractTunisianPhones("2070 - 71 234 567 12,500")).toEqual([
        "+21671234567",
      ]);
      expect(extractTunisianPhones("12-25 71 234 567,22 123 456")).toEqual([]);

      // iter12_chal2 Defect 4: space-separated foreign international number before bare TN phone
      expect(
        extractTunisianPhones("+33 1 42 68 53 00 71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("+33 1 42 68 53 00 71 234 567 12,500"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("+33 6 12 34 56 78 22 123 456"),
      ).toEqual(["+21622123456"]);
      expect(
        extractTunisianPhones("+33 1 42 68 53 00 71 23 45 67"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("+44 20 7946 0958 71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("+33 1 42 68 53 00 71 234 567,22 123 456"),
      ).toEqual(["+21671234567", "+21622123456"]);

      // Negative foreign-number guardrails
      expect(extractTunisianPhones("+33 1 42 68 53 00 12 34")).toEqual([]);
      expect(extractTunisianPhones("+1 415 555 2671")).toEqual([]);
      expect(extractTunisianPhones("+49 30 22 123 456")).toEqual([]);
    });

    it("preserves last-column CSV phones after numeric columns, rewinds decimal-comma scans before GPS or prices, and rejects 3-digit longitude GPS pairs", () => {
      // iter12_chal1 Defect 1: non-shadowed last-column CSV phones after 1-3 digit numeric columns
      expect(
        extractTunisianPhones("Café Safsaf,Tunis,342,71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("101,Café Safsaf,450,71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Café Safsaf,La Marsa,4,71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Café Safsaf,Tunis,342,71 23 45 67"),
      ).toEqual(["+21671234567"]);
      expect(extractTunisianPhones("Café Safsaf,Tunis,342,71234567")).toEqual([
        "+21671234567",
      ]);
      expect(extractTunisianPhones("Café Safsaf,Tunis,12,71234567")).toEqual([
        "+21671234567",
      ]);
      expect(
        extractTunisianPhones("Café Safsaf,Tunis,342,71 234 567 12,500"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Café Safsaf,71 234 567,342,22 123 456"),
      ).toEqual(["+21671234567", "+21622123456"]);
      // Negative guardrails for hasCsvCommaBefore: trailing GPS pair & prose-comma price stay rejected
      expect(
        extractTunisianPhones("Café Safsaf,Tunis,36,70649512,10,28153245"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("Café Safsaf,Tunis,12,500 223 45, Tunis"),
      ).toEqual([]);

      // iter12_chal1 Defect 2: phone, postal code, or opening hours preceding French GPS pairs or prices
      expect(
        extractTunisianPhones(
          "Café Safsaf,71 234 567,36,70649512,10,28153245,La Marsa",
        ),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones(
          "Café Safsaf,+216 71 234 567,36,70649512,10,181532",
        ),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Café Safsaf,71-234-567,36,70649512,10,181532"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Café Safsaf,71 234 567,12,500,22 123 456"),
      ).toEqual(["+21671234567", "+21622123456"]);
      expect(
        extractTunisianPhones("Café Safsaf,71 234 567,12,500,22123456"),
      ).toEqual(["+21671234567", "+21622123456"]);
      expect(
        extractTunisianPhones("Café Safsaf,71 234 567,12,500 223 45, Tunis"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Café Safsaf,2070,36,70649512,10,181532"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("Café Safsaf,08-22,36,70649512,10,181532"),
      ).toEqual([]);

      // iter12_chal2 Defect 3: 3-digit longitude French-locale lng,lat GPS coordinates
      expect(extractTunisianPhones("-122,41941550,37,77492950")).toEqual([]);
      expect(extractTunisianPhones("139,76712480,35,68123620")).toEqual([]);
      expect(extractTunisianPhones("100,70649512,36,28153245")).toEqual([]);
      expect(
        extractTunisianPhones("Café,139,76712480,35,68123620,Tokyo"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("-122,41941550,37,77492950,71 234 567"),
      ).toEqual(["+21671234567"]);
      // Positive 3-digit CSV guardrail
      expect(extractTunisianPhones("101,71234567,La Marsa")).toEqual([
        "+21671234567",
      ]);
    });

    it("extracts phones after URL-delimited CSV and social bio separators while keeping Google Maps and URL path digits masked", () => {
      // iter12_chal2 Defect 1: URL-delimited native place-index CSV & social bios
      expect(
        extractTunisianPhones(
          "36.713299,10.211774,Miracle salon de thé,https://www.cafe.miracle.com/,+21623101115,mourouj 5, المروج, 2034,,",
        ),
      ).toEqual(["+21623101115"]);
      expect(
        extractTunisianPhones(
          "Sabat Dziri,Av Hédi Nouira - Cité Nassr 2, تونس, https://maps.app.goo.gl/avY56fN4fGSubTBD8,+21626724728",
        ),
      ).toEqual(["+21626724728"]);
      expect(
        extractTunisianPhones(
          '"https://www.cafe.miracle.com/","+21623101115"',
        ),
      ).toEqual(["+21623101115"]);
      expect(extractTunisianPhones("https://safsaf.tn|+21671234567")).toEqual([
        "+21671234567",
      ]);
      expect(extractTunisianPhones("https://safsaf.tn;71 234 567")).toEqual([
        "+21671234567",
      ]);
      expect(extractTunisianPhones("(https://safsaf.tn)+21671234567")).toEqual([
        "+21671234567",
      ]);
      expect(
        extractTunisianPhones("Site:https://safsaf.tn,Tél:+21671234567"),
      ).toEqual(["+21671234567"]);
      expect(extractTunisianPhones("https://safsaf.tn,71 234 567")).toEqual([
        "+21671234567",
      ]);
      expect(
        extractTunisianPhones(
          "https://www.google.com/maps/place/Cafe/@36.70649512,10.28153245,17z/data=!3m1,+21671234567",
        ),
      ).toEqual(["+21671234567"]);

      // Non-shadowed Google Maps @lat,lng,17z & URL-path digit guardrails
      expect(
        extractTunisianPhones(
          "https://www.google.com/maps/place/Cafe/@36.70649512,10.28153245,17z/data=!3m1!4b1?cid=71234567",
        ),
      ).toEqual([]);
      expect(
        extractTunisianPhones(
          "https://www.google.com/maps/place/Cafe/@36.70649512,10.28153245,3a,75y,90t/data=!3m1!4b1?cid=71234567",
        ),
      ).toEqual([]);
      expect(
        extractTunisianPhones(
          "https://www.google.com/maps/place/Cafe/@36.70649512,10.28153245,17z/data=!3m1",
        ),
      ).toEqual([]);
      expect(
        extractTunisianPhones(
          "https://example.com/lac-du-(tunisia-mall-tunis)/71234567",
        ),
      ).toEqual([]);
      expect(
        extractTunisianPhones("https://example.com/article,71234567.html"),
      ).toEqual([]);
      expect(extractTunisianPhones("https://example.com/posts/71234567")).toEqual(
        [],
      );
    });

    it("rejects em-dash and colon-dash bank account labels across space, parenthesized, and hyphenated formats while keeping subsequent phones", () => {
      // iter12_chal2 Defect 2: canonical space-separated em-dash & :- labels
      expect(
        extractTunisianPhones("RIB \u2014 22 12 34 56 71 23 45 67"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("RIB:-\n22 12 34 56 71 23 45 67"),
      ).toEqual([]);
      // Non-shadowed L809 (bankAccountLabelRe) parenthesized guards
      expect(
        extractTunisianPhones("RIB \u2014 (22) 12 34 56 71 23 45 67"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("RIB:-\n(22) 12 34 56 71 23 45 67"),
      ).toEqual([]);
      // Non-shadowed L929 (inline bank-mask regex) hyphenated guards
      expect(
        extractTunisianPhones("RIB \u2014 22-123-456-712-345-67"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("RIB:-\n22-123-456-712-345-67"),
      ).toEqual([]);
      // Subsequent-line phone preservation guardrails
      expect(
        extractTunisianPhones("CCP \u2014 22 12 34 56 71 23 45 67\n71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("RIB:-\r\n22 12 34 56 71 23 45 67\n22 987 654"),
      ).toEqual(["+21622987654"]);
    });

    it("preserves last-column CSV phones after masked columns, French-locale decimals, and odd/even numeric columns while keeping GPS and prose-comma guardrails", () => {
      // iter13_rev2 Finding 1: masked columns (rating, website, lat/lng, hours, fraction, 7j/7, ISO date, currency, thousands) before numeric col + phone
      expect(
        extractTunisianPhones("Café Safsaf,La Marsa,4.8,342,71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Café Safsaf,La Marsa,4.8,342,71234567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Café Safsaf,La Marsa,4.8,342,71 23 45 67"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Café Safsaf,https://safsaf.tn,342,71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Café Safsaf,36.878,10.324,342,71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Café Safsaf,08h00-22h00,342,71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Café Safsaf,08:00-22:00,342,71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Café Safsaf,4.8/5,342,71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Café Safsaf,7j/7,342,71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Café Safsaf,2026-05-12,342,71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Café Safsaf,12.50€,342,71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Café Safsaf,1,000,000,342,71 234 567"),
      ).toEqual(["+21671234567"]);

      // iter13_rev2 + iter13_chal1 Defect 1: French-locale rating/price/GPS + numeric column + phone
      expect(
        extractTunisianPhones("Café Safsaf,4,8,342,71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Café Safsaf,4,8,342,71234567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones(
          "36.8065,10.1815,Café Safsaf,4,8,342,71 234 567",
        ),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones(
          "Café Safsaf,36,80649512,10,181532,342,71 234 567",
        ),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones(
          "Café Safsaf,36,70649512,10,181532,342,71 234 567",
        ),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Café Safsaf,12,500,342,71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Café Safsaf,342,12,500,71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Café Safsaf,2070,12,500,71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Café Safsaf,2070,12,500,22 123 456"),
      ).toEqual(["+21622123456"]);
      expect(
        extractTunisianPhones("Café Safsaf,71 234 567,4,8,342,22 123 456"),
      ).toEqual(["+21671234567", "+21622123456"]);
      expect(
        extractTunisianPhones(
          "Café Safsaf,71 234 567,36,70649512,10,181532,342,22 123 456",
        ),
      ).toEqual(["+21671234567", "+21622123456"]);

      // Variant A2: compact-phone & 5-digit ID CSV columns preceding numeric column + phone
      expect(
        extractTunisianPhones("Café Safsaf,71234567,342,22 123 456"),
      ).toEqual(["+21671234567", "+21622123456"]);
      expect(
        extractTunisianPhones("Café Safsaf,+21671234567,342,22 123 456"),
      ).toEqual(["+21671234567", "+21622123456"]);
      expect(
        extractTunisianPhones("Café Safsaf,12345,342,71 234 567"),
      ).toEqual(["+21671234567"]);

      // Odd & even numeric-column parity invariance
      expect(
        extractTunisianPhones("Café Safsaf,100,200,71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Café Safsaf,100,200,300,71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Café Safsaf,100,200,300,400,71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Café Safsaf,100,200,300,400,500,71 234 567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones("Café Safsaf,12,34,56,71 234 567"),
      ).toEqual(["+21671234567"]);

      // Negative GPS, prose-comma price, and space-before-comma guardrails
      expect(
        extractTunisianPhones("Café Safsaf,4.8,36,70649512,10,28153245"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("Café Safsaf,4.8,342,36,70649512,10,28153245"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("Café Safsaf,4,8,36,70649512,10,28153245"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("Café Safsaf,12,500,36,70649512,10,28153245"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("Place,12,500,139,76712480,35,68123620"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("100,200,36,70649512,10,28153245"),
      ).toEqual([]);
      expect(
        extractTunisianPhones(
          "Café Safsaf,100,200,300,36,70649512,10,28153245",
        ),
      ).toEqual([]);
      expect(
        extractTunisianPhones("Café Safsaf,12345,36,70649512,10,28153245"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("Café Safsaf,4.8,12,500 223 45, Tunis"),
      ).toEqual([]);
      expect(
        extractTunisianPhones("Café Safsaf,4,8,12,500 223 45, Tunis"),
      ).toEqual([]);
      expect(extractTunisianPhones("4.8 ,342,71 234 567")).toEqual([]);
    });

    it("keeps Google Maps, Cloudinary CDN, and query comma-URL digits masked while extracting adjacent CSV phones", () => {
      // iter13_chal1 Defect 2: Google Maps /maps/place/, /maps/dir/, Cloudinary CDN, and comma-parameterized API URLs
      expect(
        extractTunisianPhones(
          "https://www.google.com/maps/place/Cafe+Safsaf,+La+Marsa/?cid=71234567",
        ),
      ).toEqual([]);
      expect(
        extractTunisianPhones(
          "https://www.google.com/maps/place/Restaurant+Dar+El+Jeld,+Tunis/?ludocid=22123456",
        ),
      ).toEqual([]);
      expect(
        extractTunisianPhones(
          "https://www.google.com/maps/dir/Tunis,+Tunisia/La+Marsa,+Tunisia?entry=ttu&g_ep=71234567",
        ),
      ).toEqual([]);
      expect(
        extractTunisianPhones(
          "https://res.cloudinary.com/vitrine-tn/image/upload/f_auto,q_auto,w_800/22123456.jpg",
        ),
      ).toEqual([]);
      expect(
        extractTunisianPhones(
          "https://res.cloudinary.com/vitrine-tn/image/upload/c_fill,w_600,h_400/v1/71234567/menu.png",
        ),
      ).toEqual([]);
      expect(
        extractTunisianPhones(
          "https://cdn.example.tn/img/w_500,h_500/55123456.webp",
        ),
      ).toEqual([]);
      expect(
        extractTunisianPhones(
          "https://example.tn/api/venues?fields=name,address&id=71234567",
        ),
      ).toEqual([]);

      // CSV-embedded comma-URL + phone rows (iter13_chal1 + non-shadowed boundary & Defect 1+2 intersection guards)
      expect(
        extractTunisianPhones(
          "Café Safsaf,https://www.google.com/maps/place/Cafe+Safsaf,+La+Marsa/?cid=71234567,+21622123456",
        ),
      ).toEqual(["+21622123456"]);
      expect(
        extractTunisianPhones(
          "Café Safsaf,https://res.cloudinary.com/vitrine/image/upload/w_400,h_300/71234567.jpg,22 123 456",
        ),
      ).toEqual(["+21622123456"]);
      expect(
        extractTunisianPhones(
          "Café Safsaf,https://www.google.com/maps/place/Cafe+Safsaf,+La+Marsa/?cid=71234567,22123456",
        ),
      ).toEqual(["+21622123456"]);
      expect(
        extractTunisianPhones(
          "Café Safsaf,https://www.google.com/maps/place/Cafe+Safsaf,+La+Marsa/@36.878,10.324,17z/data=!3m1!4b1?cid=71234567,+21622123456",
        ),
      ).toEqual(["+21622123456"]);
      expect(
        extractTunisianPhones(
          "Café Safsaf,https://www.google.com/maps/place/Cafe+Safsaf,+La+Marsa/?cid=71234567,342,22 123 456",
        ),
      ).toEqual(["+21622123456"]);
      expect(
        extractTunisianPhones(
          "https://safsaf.tn,+21671234567,https://instagram.com/safsaf",
        ),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones(
          "https://safsaf.tn,71234567,https://instagram.com/safsaf",
        ),
      ).toEqual(["+21671234567"]);

      // Multi-URL CSV, wa.me, postal/Arabic comma Maps URLs, comma-extension + phone, slash phones, key=val logs
      expect(
        extractTunisianPhones(
          "Café Safsaf,https://safsaf.tn,https://maps.google.com/?cid=71234567,+21622123456",
        ),
      ).toEqual(["+21622123456"]);
      expect(
        extractTunisianPhones("https://wa.me/21622123456,+21671234567"),
      ).toEqual(["+21622123456", "+21671234567"]);
      expect(
        extractTunisianPhones(
          "https://www.google.com/maps/place/Cafe+Safsaf,+2070+La+Marsa/?cid=71234567",
        ),
      ).toEqual([]);
      expect(
        extractTunisianPhones(
          "https://www.google.com/maps/place/مقهى+الصفصاف،+المرسى/?cid=71234567",
        ),
      ).toEqual([]);
      expect(
        extractTunisianPhones("https://safsaf.tn،+21671234567"),
      ).toEqual(["+21671234567"]);
      expect(
        extractTunisianPhones(
          "Café Safsaf,https://example.com/article,71234567.html,+21622123456",
        ),
      ).toEqual(["+21622123456"]);
      expect(
        extractTunisianPhones("https://safsaf.tn/menu,71234567/22123456"),
      ).toEqual(["+21671234567", "+21622123456"]);
      expect(
        extractTunisianPhones("url=https://safsaf.tn/menu,phone=+21671234567"),
      ).toEqual(["+21671234567"]);
    });

    it("executes in bounded linear time on large WhatsApp query, RIB/IBAN separator, and repeated digit-block inputs", () => {
      extractTunisianPhones("warmup 22 123 456");

      const waPayload = "whatsapp.com/send?".repeat(4000);
      const t0 = performance.now();
      expect(extractTunisianPhones(waPayload)).toEqual([]);
      const waElapsedMs = performance.now() - t0;
      expect(waElapsedMs).toBeLessThan(500);

      const strayPayload = `Ref: 1 22 123 456 ${"a".repeat(180)}\n`.repeat(2000);
      const t1 = performance.now();
      expect(extractTunisianPhones(strayPayload)).toEqual([]);
      const strayElapsedMs = performance.now() - t1;
      expect(strayElapsedMs).toBeLessThan(1000);

      const ribWhitespacePayload = `RIB${" ".repeat(50000)}x`;
      const t2 = performance.now();
      expect(extractTunisianPhones(ribWhitespacePayload)).toEqual([]);
      const ribElapsedMs = performance.now() - t2;
      expect(ribElapsedMs).toBeLessThan(200);

      const ribEnDashPayload = `IBAN: TN59${"\u2013".repeat(50000)}x`;
      const t3 = performance.now();
      expect(extractTunisianPhones(ribEnDashPayload)).toEqual([]);
      const ribEnDashElapsedMs = performance.now() - t3;
      expect(ribEnDashElapsedMs).toBeLessThan(200);

      const ribUrlPayload = `RIB https://example.com/${"a".repeat(10000)} x`;
      const t4 = performance.now();
      expect(extractTunisianPhones(ribUrlPayload)).toEqual([]);
      const ribUrlElapsedMs = performance.now() - t4;
      expect(ribUrlElapsedMs).toBeLessThan(200);

      const ribDotPayload = `RIB:${".".repeat(50000)}x`;
      const t5 = performance.now();
      expect(extractTunisianPhones(ribDotPayload)).toEqual([]);
      const ribDotElapsedMs = performance.now() - t5;
      expect(ribDotElapsedMs).toBeLessThan(200);

      const ribDigitsDotPayload = `RIB: 22${".".repeat(50000)}x`;
      const t6 = performance.now();
      expect(extractTunisianPhones(ribDigitsDotPayload)).toEqual([]);
      const ribDigitsDotElapsedMs = performance.now() - t6;
      expect(ribDigitsDotElapsedMs).toBeLessThan(200);

      const ibanDotPayload = `IBAN: TN59${".".repeat(50000)}x`;
      const t7 = performance.now();
      expect(extractTunisianPhones(ibanDotPayload)).toEqual([]);
      const ibanDotElapsedMs = performance.now() - t7;
      expect(ibanDotElapsedMs).toBeLessThan(200);

      const currencyDotRepeatPayload = `22${".123".repeat(50000)}`;
      const t8 = performance.now();
      expect(extractTunisianPhones(currencyDotRepeatPayload)).toEqual([]);
      const currencyDotElapsedMs = performance.now() - t8;
      expect(currencyDotElapsedMs).toBeLessThan(500);

      const ribNoSpacesPayload = `RIB N°${" ".repeat(50000)}x`;
      const t9 = performance.now();
      expect(extractTunisianPhones(ribNoSpacesPayload)).toEqual([]);
      const ribNoSpacesElapsedMs = performance.now() - t9;
      expect(ribNoSpacesElapsedMs).toBeLessThan(200);

      const commaRepeatPayload = `22${",123".repeat(50000)}`;
      const t10 = performance.now();
      expect(extractTunisianPhones(commaRepeatPayload)).toEqual([]);
      const commaRepeatElapsedMs = performance.now() - t10;
      expect(commaRepeatElapsedMs).toBeLessThan(500);

      const commaDecimalRepeatPayload = "12,500 ".repeat(10000);
      const t11 = performance.now();
      expect(extractTunisianPhones(commaDecimalRepeatPayload)).toEqual([]);
      const commaDecimalRepeatElapsedMs = performance.now() - t11;
      expect(commaDecimalRepeatElapsedMs).toBeLessThan(500);

      const commaPhoneChainPayload = "71 234 567,".repeat(2000);
      const t12 = performance.now();
      expect(extractTunisianPhones(commaPhoneChainPayload)).toEqual([
        "+21671234567",
      ]);
      const commaPhoneChainElapsedMs = performance.now() - t12;
      expect(commaPhoneChainElapsedMs).toBeLessThan(500);

      const hoursRepeatPayload = "Ouvert 08-22 71 234 567\n".repeat(1000);
      const t13 = performance.now();
      expect(extractTunisianPhones(hoursRepeatPayload)).toEqual([
        "+21671234567",
      ]);
      const hoursRepeatElapsedMs = performance.now() - t13;
      expect(hoursRepeatElapsedMs).toBeLessThan(500);

      const dashIntoHoursPayload = `${"78-".repeat(2000)}08-22 71 234 567`;
      const t14 = performance.now();
      expect(extractTunisianPhones(dashIntoHoursPayload)).toEqual([]);
      const dashIntoHoursElapsedMs = performance.now() - t14;
      expect(dashIntoHoursElapsedMs).toBeLessThan(500);

      const ccpSpacesPayload = `CCP${" ".repeat(50000)}x`;
      const t15 = performance.now();
      expect(extractTunisianPhones(ccpSpacesPayload)).toEqual([]);
      const ccpSpacesElapsedMs = performance.now() - t15;
      expect(ccpSpacesElapsedMs).toBeLessThan(200);

      const ripDotSpacesPayload = `RIP N.${" ".repeat(50000)}x`;
      const t16 = performance.now();
      expect(extractTunisianPhones(ripDotSpacesPayload)).toEqual([]);
      const ripDotSpacesElapsedMs = performance.now() - t16;
      expect(ripDotSpacesElapsedMs).toBeLessThan(200);

      const arabicAccountSpacesPayload = `رقم الحساب${" ".repeat(50000)}x`;
      const t17 = performance.now();
      expect(extractTunisianPhones(arabicAccountSpacesPayload)).toEqual([]);
      const arabicAccountSpacesElapsedMs = performance.now() - t17;
      expect(arabicAccountSpacesElapsedMs).toBeLessThan(200);

      const arabicBankDotPayload = `رقم الحساب البنكي:${".".repeat(50000)}x`;
      const t18 = performance.now();
      expect(extractTunisianPhones(arabicBankDotPayload)).toEqual([]);
      const arabicBankDotElapsedMs = performance.now() - t18;
      expect(arabicBankDotElapsedMs).toBeLessThan(200);

      const hHoursRepeatPayload = "Ouvert 08h00-22h00 71 234 567\n".repeat(1000);
      const t19 = performance.now();
      expect(extractTunisianPhones(hHoursRepeatPayload)).toEqual([
        "+21671234567",
      ]);
      const hHoursRepeatElapsedMs = performance.now() - t19;
      expect(hHoursRepeatElapsedMs).toBeLessThan(500);

      const ribMultilinePayload = `${"RIB:\n".repeat(5000)}x`;
      const t20 = performance.now();
      expect(extractTunisianPhones(ribMultilinePayload)).toEqual([]);
      const ribMultilineElapsedMs = performance.now() - t20;
      expect(ribMultilineElapsedMs).toBeLessThan(300);

      const csvHoursRepeatPayload = "Café Safsaf,08-22,71 234 567\n".repeat(1000);
      const t21 = performance.now();
      expect(extractTunisianPhones(csvHoursRepeatPayload)).toEqual([
        "+21671234567",
      ]);
      const csvHoursRepeatElapsedMs = performance.now() - t21;
      expect(csvHoursRepeatElapsedMs).toBeLessThan(500);

      const twoPhonesDecimalPayload =
        "Tél: 71 234 567 22 234 567 12,500\n".repeat(1000);
      const t22 = performance.now();
      expect(extractTunisianPhones(twoPhonesDecimalPayload)).toEqual([
        "+21671234567",
        "+21622234567",
      ]);
      const twoPhonesDecimalElapsedMs = performance.now() - t22;
      expect(twoPhonesDecimalElapsedMs).toBeLessThan(500);

      const gpsCommaPairPayload = "36,70649512,10,181532 ".repeat(2000);
      const t23 = performance.now();
      expect(extractTunisianPhones(gpsCommaPairPayload)).toEqual([]);
      const gpsCommaPairElapsedMs = performance.now() - t23;
      expect(gpsCommaPairElapsedMs).toBeLessThan(500);

      const urlCommaRepeatPayload = `https://example.com/${"a,".repeat(25000)}`;
      const t24 = performance.now();
      expect(extractTunisianPhones(urlCommaRepeatPayload)).toEqual([]);
      const urlCommaRepeatElapsedMs = performance.now() - t24;
      expect(urlCommaRepeatElapsedMs).toBeLessThan(500);

      const csvPhoneGpsRepeatPayload =
        "Café Safsaf,71 234 567,36,70649512,10,28153245,La Marsa\n".repeat(1000);
      const t25 = performance.now();
      expect(extractTunisianPhones(csvPhoneGpsRepeatPayload)).toEqual([
        "+21671234567",
      ]);
      const csvPhoneGpsRepeatElapsedMs = performance.now() - t25;
      expect(csvPhoneGpsRepeatElapsedMs).toBeLessThan(500);

      const spacedDashCommaRepeatPayload =
        "2070 - 71 234 567,22 123 456\n".repeat(1000);
      const t26 = performance.now();
      expect(extractTunisianPhones(spacedDashCommaRepeatPayload)).toEqual([
        "+21671234567",
        "+21622123456",
      ]);
      const spacedDashCommaRepeatElapsedMs = performance.now() - t26;
      expect(spacedDashCommaRepeatElapsedMs).toBeLessThan(500);

      const ribColonDashRepeatPayload = `${"RIB:-\n".repeat(5000)}x`;
      const t27 = performance.now();
      expect(extractTunisianPhones(ribColonDashRepeatPayload)).toEqual([]);
      const ribColonDashRepeatElapsedMs = performance.now() - t27;
      expect(ribColonDashRepeatElapsedMs).toBeLessThan(300);

      const urlCommaSlashRepeatPayload = `https://example.com/${"a,b/".repeat(10000)}`;
      const t28 = performance.now();
      expect(extractTunisianPhones(urlCommaSlashRepeatPayload)).toEqual([]);
      const urlCommaSlashRepeatElapsedMs = performance.now() - t28;
      expect(urlCommaSlashRepeatElapsedMs).toBeLessThan(500);

      const frenchCsvRatingRepeatPayload =
        "Café Safsaf,4,8,342,71 234 567\n".repeat(1000);
      const t29 = performance.now();
      expect(extractTunisianPhones(frenchCsvRatingRepeatPayload)).toEqual([
        "+21671234567",
      ]);
      const frenchCsvRatingRepeatElapsedMs = performance.now() - t29;
      expect(frenchCsvRatingRepeatElapsedMs).toBeLessThan(500);
    });
  });

  describe("parseTunisianPrice", () => {
    it("parses all Tunisian dinar, millime, infix, Arabic, and international formats", () => {
      expect(parseTunisianPrice("12 DT")?.priceMillimes).toBe(12000);
      expect(parseTunisianPrice("12,500 DT")?.priceMillimes).toBe(12500);
      expect(parseTunisianPrice("12,500 TND")?.priceMillimes).toBe(12500);
      expect(parseTunisianPrice("12.5dt")?.priceMillimes).toBe(12500);
      expect(parseTunisianPrice("12.5 DT")?.priceMillimes).toBe(12500);
      expect(parseTunisianPrice("12d500")?.priceMillimes).toBe(12500);
      expect(parseTunisianPrice("12dt500")?.priceMillimes).toBe(12500);
      expect(parseTunisianPrice("12D5")?.priceMillimes).toBe(12500);
      expect(parseTunisianPrice("12,5 د.ت")?.priceMillimes).toBe(12500);
      expect(parseTunisianPrice("١٢٫٥ د.ت")?.priceMillimes).toBe(12500);
      expect(parseTunisianPrice("١٢د٥٠٠")?.priceMillimes).toBe(12500);
      expect(parseTunisianPrice("15 دينار")?.priceMillimes).toBe(15000);
      expect(parseTunisianPrice("6500 مليم")?.priceMillimes).toBe(6500);
      expect(parseTunisianPrice("٦٥٠٠ مليم")?.priceMillimes).toBe(6500);
      expect(parseTunisianPrice("6500 millimes")?.priceMillimes).toBe(6500);
      expect(parseTunisianPrice("6500")?.priceMillimes).toBe(6500);
      expect(parseTunisianPrice("12,500")?.priceMillimes).toBe(12500);
      expect(parseTunisianPrice("à partir de 18 DT")?.priceMillimes).toBe(18000);

      const eur = parseTunisianPrice("€12.50");
      expect(eur).toEqual({
        priceMillimes: 12500,
        currency: "EUR",
        raw: "€12.50",
      });

      // Dotted TND/DT markers normalize cleanly to "TND"
      expect(parseTunisianPrice("12 DT.")).toEqual({
        priceMillimes: 12000,
        currency: "TND",
        raw: "12 DT.",
      });
      expect(parseTunisianPrice("DT. 18,500")).toEqual({
        priceMillimes: 18500,
        currency: "TND",
        raw: "DT. 18,500",
      });
      expect(parseTunisianPrice("12 TND.")).toEqual({
        priceMillimes: 12000,
        currency: "TND",
        raw: "12 TND.",
      });
      expect(parseTunisianPrice("12 T.ND")).toEqual({
        priceMillimes: 12000,
        currency: "TND",
        raw: "12 T.ND",
      });

      // Arabic accusative dinar, dotted infix dinar, and tashkeel/tatweel in Arabic currency
      expect(parseTunisianPrice("12 ديناراً")).toEqual({
        priceMillimes: 12000,
        currency: "TND",
        raw: "12 ديناراً",
      });
      expect(parseTunisianPrice("12 D.T 500")).toEqual({
        priceMillimes: 12500,
        currency: "TND",
        raw: "12 D.T 500",
      });
      expect(parseTunisianPrice("١٢ د.ت. ٥٠٠")).toEqual({
        priceMillimes: 12500,
        currency: "TND",
        raw: "١٢ د.ت. ٥٠٠",
      });
      expect(parseTunisianPrice("١٥٫٥٠٠ دِينَار تـــونسي")).toEqual({
        priceMillimes: 15500,
        currency: "TND",
        raw: "١٥٫٥٠٠ دِينَار تـــونسي",
      });
      expect(parseTunisianPrice("12 ديناراً تونسياً")).toEqual({
        priceMillimes: 12000,
        currency: "TND",
        raw: "12 ديناراً تونسياً",
      });
      expect(parseTunisianPrice("5 دنانير تونسية")).toEqual({
        priceMillimes: 5000,
        currency: "TND",
        raw: "5 دنانير تونسية",
      });
      expect(parseTunisianPrice("إبتداءً من 15 د.ت")).toEqual({
        priceMillimes: 15000,
        currency: "TND",
        raw: "إبتداءً من 15 د.ت",
      });
      expect(parseTunisianPrice("12 Dinars.")).toEqual({
        priceMillimes: 12000,
        currency: "TND",
        raw: "12 Dinars.",
      });
    });

    it("handles NFD-encoded price prefixes, Arabic trailing-period/colloquial-masculine dinars, and trailing periods on millimes/non-TND currencies", () => {
      const nfdFrLower = "à partir de 15 DT".normalize("NFD");
      expect(parseTunisianPrice(nfdFrLower)).toEqual({
        priceMillimes: 15000,
        currency: "TND",
        raw: nfdFrLower,
      });

      const nfdFrUpper = "À partir de 15 DT".normalize("NFD");
      expect(parseTunisianPrice(nfdFrUpper)).toEqual({
        priceMillimes: 15000,
        currency: "TND",
        raw: nfdFrUpper,
      });

      const nfdDes = "dès 12 DT".normalize("NFD");
      expect(parseTunisianPrice(nfdDes)).toEqual({
        priceMillimes: 12000,
        currency: "TND",
        raw: nfdDes,
      });

      const nfdAr = "إبتداءً من 15 د.ت".normalize("NFD");
      expect(parseTunisianPrice(nfdAr)).toEqual({
        priceMillimes: 15000,
        currency: "TND",
        raw: nfdAr,
      });

      const nfdArKasra = "إِبتداءً من 15 د.ت".normalize("NFD");
      expect(parseTunisianPrice(nfdArKasra)).toEqual({
        priceMillimes: 15000,
        currency: "TND",
        raw: nfdArKasra,
      });

      expect(parseTunisianPrice("12 دينار تونسي.")).toEqual({
        priceMillimes: 12000,
        currency: "TND",
        raw: "12 دينار تونسي.",
      });
      expect(parseTunisianPrice("5 دنانير تونسية.")).toEqual({
        priceMillimes: 5000,
        currency: "TND",
        raw: "5 دنانير تونسية.",
      });
      expect(parseTunisianPrice("5 دنانير تونسي")).toEqual({
        priceMillimes: 5000,
        currency: "TND",
        raw: "5 دنانير تونسي",
      });
      expect(parseTunisianPrice("5 دنانير تونسي.")).toEqual({
        priceMillimes: 5000,
        currency: "TND",
        raw: "5 دنانير تونسي.",
      });
      expect(parseTunisianPrice("12 دينار.")).toEqual({
        priceMillimes: 12000,
        currency: "TND",
        raw: "12 دينار.",
      });

      // Trailing periods on explicit millimes and non-TND suffix currencies
      expect(parseTunisianPrice("6500 مليم.")).toEqual({
        priceMillimes: 6500,
        currency: "TND",
        raw: "6500 مليم.",
      });
      expect(parseTunisianPrice("500 mil.")).toEqual({
        priceMillimes: 500,
        currency: "TND",
        raw: "500 mil.",
      });
      expect(parseTunisianPrice("12€.")).toEqual({
        priceMillimes: 12000,
        currency: "EUR",
        raw: "12€.",
      });
      expect(parseTunisianPrice("12$.")).toEqual({
        priceMillimes: 12000,
        currency: "USD",
        raw: "12$.",
      });
      expect(parseTunisianPrice("12 DHS.")).toEqual({
        priceMillimes: 12000,
        currency: "MAD",
        raw: "12 DHS.",
      });

      // Negative guards: prefix dot decimals and double trailing dots must be rejected
      expect(parseTunisianPrice("$.99")).toBeNull();
      expect(parseTunisianPrice("€.50")).toBeNull();
      expect(parseTunisianPrice("DT.50")).toBeNull();
      expect(parseTunisianPrice("DT.500")).toBeNull();
      expect(parseTunisianPrice("TND.99")).toBeNull();
      expect(parseTunisianPrice("Dinar.50")).toBeNull();
      expect(parseTunisianPrice("D.T.50")).toBeNull();
      expect(parseTunisianPrice("د.ت.50")).toBeNull();
      expect(parseTunisianPrice("12 DT..")).toBeNull();
      expect(parseTunisianPrice("12€..")).toBeNull();
      expect(parseTunisianPrice("6500 مليم..")).toBeNull();

      // Colloquial Arabic تونسيه (with ه) plural dinars
      expect(parseTunisianPrice("5 دنانير تونسيه")).toEqual({
        priceMillimes: 5000,
        currency: "TND",
        raw: "5 دنانير تونسيه",
      });
      expect(parseTunisianPrice("5 دنانير تونسيه.")).toEqual({
        priceMillimes: 5000,
        currency: "TND",
        raw: "5 دنانير تونسيه.",
      });
    });

    it("handles allowBare option accurately", () => {
      expect(parseTunisianPrice("12")).toBeNull();
      expect(parseTunisianPrice("6.5")).toBeNull();
      expect(parseTunisianPrice("12", { allowBare: true })?.priceMillimes).toBe(
        12000,
      );
      expect(parseTunisianPrice("6.5", { allowBare: true })?.priceMillimes).toBe(
        6500,
      );
      expect(parseTunisianPrice("2025", { allowBare: true })).toBeNull();
    });

    it("rejects years, dates, times, phones, Latin/Arabic measurement units, and ranges", () => {
      expect(parseTunisianPrice("2024")).toBeNull();
      expect(parseTunisianPrice("2025")).toBeNull();
      expect(parseTunisianPrice("2026")).toBeNull();
      expect(parseTunisianPrice("1998")).toBeNull();
      expect(parseTunisianPrice("2026-05-12")).toBeNull();
      expect(parseTunisianPrice("+216 22 123 456")).toBeNull();
      expect(parseTunisianPrice("500 ml")).toBeNull();
      expect(parseTunisianPrice("33 cl")).toBeNull();
      expect(parseTunisianPrice("250 g")).toBeNull();
      expect(parseTunisianPrice("30 cm")).toBeNull();
      expect(parseTunisianPrice("2 pers")).toBeNull();
      expect(parseTunisianPrice("500 مل")).toBeNull();
      expect(parseTunisianPrice("330 مل")).toBeNull();
      expect(parseTunisianPrice("1.5 لتر")).toBeNull();
      expect(parseTunisianPrice("250 غ")).toBeNull();
      expect(parseTunisianPrice("1 كغ")).toBeNull();
      expect(parseTunisianPrice("30 سم")).toBeNull();
      expect(parseTunisianPrice("14:30")).toBeNull();
      expect(parseTunisianPrice("10 - 15 DT")).toBeNull();
      expect(parseTunisianPrice("au poids")).toBeNull();
    });
  });

  describe("detectLanguage", () => {
    it("detects Arabic, French, and English hospitality text accurately", () => {
      expect(detectLanguage("قائمة الطعام: كسكسي بالعلوش وقهوة عربي")).toBe("ar");
      expect(
        detectLanguage(
          "Café pâtisserie traditionnelle à La Marsa, petits déjeuners et boissons chaudes",
        ),
      ).toBe("fr");
      // French address with trailing Arabic city stays French
      expect(
        detectLanguage("473 Rue Salah Eddine, Cité Erriadh, El Mourouj 3, المروج"),
      ).toBe("fr");
      // Generic French menu headings default to French, not English
      expect(detectLanguage("Menu")).toBe("fr");
      expect(detectLanguage("Menu Pizza Burger Tacos")).toBe("fr");
      expect(
        detectLanguage(
          "Specialty coffee roastery and fresh bakery serving breakfast and cold drinks daily",
        ),
      ).toBe("en");
      // Default fallback is French
      expect(detectLanguage("")).toBe("fr");

      // NFC/NFD invariance for French accented hospitality text
      expect(detectLanguage("Entrée Spéciale Coffee & Tea".normalize("NFC"))).toBe("fr");
      expect(detectLanguage("Entrée Spéciale Coffee & Tea".normalize("NFD"))).toBe("fr");
      expect(detectLanguage("Café Éclair Open Daily".normalize("NFC"))).toBe("fr");
      expect(detectLanguage("Café Éclair Open Daily".normalize("NFD"))).toBe("fr");
    });
  });
});
