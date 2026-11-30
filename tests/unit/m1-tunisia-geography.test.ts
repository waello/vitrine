import { describe, it, expect } from "vitest";
import {
  TUNISIA_BBOX,
  TUNISIA_GOVERNORATES,
  detectTunisiaLocation,
  isInTunisiaBbox,
} from "@/lib/tunisia/geography";

const EXPECTED_GOVERNORATES = [
  "Tunis",
  "Ariana",
  "Ben Arous",
  "Manouba",
  "Nabeul",
  "Zaghouan",
  "Bizerte",
  "Béja",
  "Jendouba",
  "Le Kef",
  "Siliana",
  "Sousse",
  "Monastir",
  "Mahdia",
  "Sfax",
  "Kairouan",
  "Kasserine",
  "Sidi Bouzid",
  "Gabès",
  "Médenine",
  "Tataouine",
  "Gafsa",
  "Tozeur",
  "Kébili",
];

describe("M1 Tunisia 24-Governorate Geography Engine", () => {
  it("contains all 24 canonical Tunisian governorates with valid metadata and >= 100 cities", () => {
    expect(TUNISIA_GOVERNORATES).toHaveLength(24);
    expect(TUNISIA_GOVERNORATES.map((g) => g.name)).toEqual(
      EXPECTED_GOVERNORATES,
    );

    const codes = new Set(TUNISIA_GOVERNORATES.map((g) => g.code));
    expect(codes.size).toBe(24);

    let totalCities = 0;
    for (const gov of TUNISIA_GOVERNORATES) {
      expect(gov.nameFr.length).toBeGreaterThan(0);
      expect(gov.nameAr.length).toBeGreaterThan(0);
      expect(gov.bbox[0]).toBeLessThan(gov.bbox[2]);
      expect(gov.bbox[1]).toBeLessThan(gov.bbox[3]);
      expect(isInTunisiaBbox(gov.center[1], gov.center[0])).toBe(true);
      totalCities += gov.cities.length;
    }
    expect(totalCities).toBeGreaterThanOrEqual(150);
    expect(TUNISIA_BBOX).toEqual([7.5, 30.2, 11.6, 37.6]);
  });

  it("checks Tunisia bounding box boundaries accurately", () => {
    expect(isInTunisiaBbox(36.8065, 10.1815)).toBe(true); // Tunis
    expect(isInTunisiaBbox(33.8076, 10.8451)).toBe(true); // Djerba
    expect(isInTunisiaBbox(30.2, 7.5)).toBe(true); // SW corner
    expect(isInTunisiaBbox(37.6, 11.6)).toBe(true); // NE corner
    expect(isInTunisiaBbox(48.8566, 2.3522)).toBe(false); // Paris
    expect(isInTunisiaBbox(33.5731, -7.5898)).toBe(false); // Casablanca
    expect(isInTunisiaBbox(Number.NaN, 10.2)).toBe(false);
  });

  it("disambiguates Greater Tunis overlapping bboxes by coordinates", () => {
    expect(
      detectTunisiaLocation({ latitude: 36.878, longitude: 10.325 }),
    ).toEqual({ governorate: "Tunis", city: "La Marsa", inTunisia: true });

    expect(
      detectTunisiaLocation({ latitude: 36.862, longitude: 10.165 }),
    ).toEqual({ governorate: "Ariana", city: "Ennasr", inTunisia: true });

    expect(
      detectTunisiaLocation({ latitude: 36.883, longitude: 10.246 }),
    ).toEqual({ governorate: "Ariana", city: "La Soukra", inTunisia: true });

    expect(
      detectTunisiaLocation({ latitude: 36.727, longitude: 10.21 }),
    ).toEqual({
      governorate: "Ben Arous",
      city: "El Mourouj",
      inTunisia: true,
    });

    expect(
      detectTunisiaLocation({ latitude: 36.808, longitude: 10.0956 }),
    ).toEqual({ governorate: "Manouba", city: "Manouba", inTunisia: true });

    expect(
      detectTunisiaLocation({ latitude: 36.809, longitude: 10.141 }),
    ).toEqual({ governorate: "Tunis", city: "Le Bardo", inTunisia: true });
  });

  it("resolves every single governorate via its Arabic name and French/EN name", () => {
    for (const gov of TUNISIA_GOVERNORATES) {
      const fromAr = detectTunisiaLocation({ address: gov.nameAr });
      expect(fromAr.inTunisia).toBe(true);
      expect(fromAr.governorate).toBe(gov.name);

      const fromFr = detectTunisiaLocation({ address: gov.nameFr });
      expect(fromFr.inTunisia).toBe(true);
      expect(fromFr.governorate).toBe(gov.name);
    }
  });

  it("handles real-world Tunisian address traps correctly", () => {
    // Street named after another governorate ("Rue Zaghouan" inside Fouchana, Ben Arous)
    expect(
      detectTunisiaLocation({
        address:
          "Rue Zaghouan lot N° A25, zone industrielle El Mghira 3 - Fouchena, فوشانة, 2082",
      }),
    ).toEqual({ governorate: "Ben Arous", city: "Fouchana", inTunisia: true });

    // Arabic "تونس" used as country name alongside another governorate
    expect(
      detectTunisiaLocation({ address: "sidi bouzid, تونس, 9100" }),
    ).toEqual({
      governorate: "Sidi Bouzid",
      city: "Sidi Bouzid",
      inTunisia: true,
    });
    expect(detectTunisiaLocation({ address: "Sousse, تونس" })).toEqual({
      governorate: "Sousse",
      city: "Sousse",
      inTunisia: true,
    });

    // Arabic-only addresses
    expect(detectTunisiaLocation({ address: "حمام الأنف" })).toEqual({
      governorate: "Ben Arous",
      city: "Hammam Lif",
      inTunisia: true,
    });
    expect(detectTunisiaLocation({ address: "جربة" })).toEqual({
      governorate: "Médenine",
      city: "Djerba",
      inTunisia: true,
    });
    expect(detectTunisiaLocation({ address: "صفاقس" })).toEqual({
      governorate: "Sfax",
      city: "Sfax",
      inTunisia: true,
    });

    // Mixed transliterations from production data
    expect(
      detectTunisiaLocation({
        address: "avenue hedi nouira naser, أريانة, 2037",
      }),
    ).toEqual({ governorate: "Ariana", city: "Ennasr", inTunisia: true });

    expect(
      detectTunisiaLocation({
        address: "route wed ellil à côté COTUPHA, منوبة, 2010",
      }),
    ).toEqual({
      governorate: "Manouba",
      city: "Manouba",
      inTunisia: true,
    });

    expect(
      detectTunisiaLocation({
        address: "Wed Ellil, منوبة",
      }),
    ).toEqual({
      governorate: "Manouba",
      city: "Oued Ellil",
      inTunisia: true,
    });

    expect(
      detectTunisiaLocation({
        address: "Lac Miami, Les berges du Lac 1, تونس, 1053",
      }),
    ).toEqual({
      governorate: "Tunis",
      city: "Les Berges du Lac",
      inTunisia: true,
    });

    // Sub-city followed by governorate homonym (must preserve specific sub-city)
    expect(
      detectTunisiaLocation({ address: "Hammamet, Nabeul" }),
    ).toEqual({ governorate: "Nabeul", city: "Hammamet", inTunisia: true });
    expect(
      detectTunisiaLocation({ address: "Hammam Sousse, Sousse" }),
    ).toEqual({ governorate: "Sousse", city: "Hammam Sousse", inTunisia: true });
    expect(
      detectTunisiaLocation({ address: "Sakiet Ezzit, Sfax" }),
    ).toEqual({ governorate: "Sfax", city: "Sakiet Ezzit", inTunisia: true });
  });

  it("overrides ambiguous text with non-Tunisia coordinates and avoids substring false positives", () => {
    // Paris coords override "Café de Tunis"
    expect(
      detectTunisiaLocation({
        address: "Café de Tunis, Paris, France",
        latitude: 48.8566,
        longitude: 2.3522,
      }),
    ).toEqual({ governorate: null, city: null, inTunisia: false });

    // Substring false positives ("glace" != "lac", "kefir" != "kef", "douze" != "douz", "marsala" != "marsa")
    expect(
      detectTunisiaLocation({
        text: "Glace artisanale, kefir maison, douze saveurs, sauce marsala",
      }),
    ).toEqual({ governorate: null, city: null, inTunisia: false });

    // Country-only indicator sets inTunisia: true without forcing Tunis governorate
    expect(detectTunisiaLocation({ address: "Tunisie" })).toEqual({
      governorate: null,
      city: null,
      inTunisia: true,
    });

    // Coordinates refine generic "تونس" address to La Marsa
    expect(
      detectTunisiaLocation({
        address: "تونس",
        latitude: 36.878,
        longitude: 10.325,
      }),
    ).toEqual({ governorate: "Tunis", city: "La Marsa", inTunisia: true });
  });

  it("handles Médina disambiguation, Cité neighborhoods, and French compound street prepositions", () => {
    expect(detectTunisiaLocation({ address: "Médina de Sousse, Sousse" })).toEqual({
      governorate: "Sousse",
      city: "Sousse",
      inTunisia: true,
    });
    expect(detectTunisiaLocation({ address: "Médina de Sousse" })).toEqual({
      governorate: "Sousse",
      city: "Sousse",
      inTunisia: true,
    });
    expect(detectTunisiaLocation({ address: "Médina de Kairouan" })).toEqual({
      governorate: "Kairouan",
      city: "Kairouan",
      inTunisia: true,
    });
    expect(detectTunisiaLocation({ address: "Médina, Sfax" })).toEqual({
      governorate: "Sfax",
      city: "Sfax",
      inTunisia: true,
    });
    expect(detectTunisiaLocation({ address: "Médina de Monastir" })).toEqual({
      governorate: "Monastir",
      city: "Monastir",
      inTunisia: true,
    });
    expect(detectTunisiaLocation({ address: "Médina de Mahdia" })).toEqual({
      governorate: "Mahdia",
      city: "Mahdia",
      inTunisia: true,
    });
    expect(detectTunisiaLocation({ address: "Médina de Tozeur" })).toEqual({
      governorate: "Tozeur",
      city: "Tozeur",
      inTunisia: true,
    });
    expect(detectTunisiaLocation({ address: "Restaurant La Médina, Sousse" })).toEqual({
      governorate: "Sousse",
      city: "Sousse",
      inTunisia: true,
    });
    expect(detectTunisiaLocation({ address: "Médina de Tunis" })).toEqual({
      governorate: "Tunis",
      city: "Médina de Tunis",
      inTunisia: true,
    });

    // "Cité" is a neighborhood prefix, not a street name
    expect(detectTunisiaLocation({ address: "Cité El Menzah, Tunis" })).toEqual({
      governorate: "Tunis",
      city: "El Menzah",
      inTunisia: true,
    });
    expect(detectTunisiaLocation({ address: "Cité El Mourouj, Ben Arous" })).toEqual({
      governorate: "Ben Arous",
      city: "El Mourouj",
      inTunisia: true,
    });

    // Multi-word French street prepositions ("de la", "de l'") and single-segment street prefixes
    expect(detectTunisiaLocation({ address: "Rue de la Marsa, Ariana" })).toEqual({
      governorate: "Ariana",
      city: "Ariana",
      inTunisia: true,
    });
    expect(detectTunisiaLocation({ address: "Route de la Soukra, Tunis" })).toEqual({
      governorate: "Tunis",
      city: "Tunis",
      inTunisia: true,
    });
    expect(detectTunisiaLocation({ address: "Route de l'Ariana, Tunis" })).toEqual({
      governorate: "Tunis",
      city: "Tunis",
      inTunisia: true,
    });
    expect(detectTunisiaLocation({ address: "Avenue de la Goulette, Sousse" })).toEqual({
      governorate: "Sousse",
      city: "Sousse",
      inTunisia: true,
    });
    expect(detectTunisiaLocation({ address: "Route de Sidi Bou Said Tunis" })).toEqual({
      governorate: "Tunis",
      city: "Tunis",
      inTunisia: true,
    });

    // Downtown Tunis streets named after foreign cities still resolve to Tunis
    expect(detectTunisiaLocation({ address: "Avenue de Paris, Tunis" })).toEqual({
      governorate: "Tunis",
      city: "Tunis",
      inTunisia: true,
    });
    expect(detectTunisiaLocation({ address: "Rue de Marseille, Lafayette, Tunis" })).toEqual({
      governorate: "Tunis",
      city: "Lafayette",
      inTunisia: true,
    });
  });

  it("rejects foreign text-only and street-only addresses without Tunisia indicators", () => {
    expect(detectTunisiaLocation({ address: "Café de Tunis, Paris" })).toEqual({
      governorate: null,
      city: null,
      inTunisia: false,
    });
    expect(
      detectTunisiaLocation({ address: "Avenue de Tunis, 13001 Marseille, France" }),
    ).toEqual({ governorate: null, city: null, inTunisia: false });
    expect(
      detectTunisiaLocation({ address: "Rue de Carthage, 69002 Lyon, France" }),
    ).toEqual({ governorate: null, city: null, inTunisia: false });
    expect(
      detectTunisiaLocation({ address: "80 Lafayette St, New York, 10013" }),
    ).toEqual({ governorate: null, city: null, inTunisia: false });
    expect(
      detectTunisiaLocation({ address: "Rue de Sousse, Paris, France" }),
    ).toEqual({ governorate: null, city: null, inTunisia: false });
    expect(
      detectTunisiaLocation({ address: "Avenue de Carthage, Lyon" }),
    ).toEqual({ governorate: null, city: null, inTunisia: false });
    expect(detectTunisiaLocation({ address: "Rue de Tunis, Paris" })).toEqual({
      governorate: null,
      city: null,
      inTunisia: false,
    });
    expect(
      detectTunisiaLocation({ address: "Avenue de Carthage, Tunisie" }),
    ).toEqual({ governorate: null, city: null, inTunisia: true });
  });

  it("maps Menzah 5-8 to Ariana, contains every coordinate-bearing city in its parent governorate bbox, and guards cross-governorate GPS overrides", () => {
    expect(
      detectTunisiaLocation({
        address: "7, Avenue d'Afrique, Menzah 5, Ariana",
        latitude: 36.848148,
        longitude: 10.180107,
      }),
    ).toEqual({ governorate: "Ariana", city: "El Menzah", inTunisia: true });

    expect(
      detectTunisiaLocation({
        address: "Menzah 6, Ariana",
        latitude: 36.8505,
        longitude: 10.1695,
      }),
    ).toEqual({ governorate: "Ariana", city: "El Menzah", inTunisia: true });

    // Every coordinate-bearing city must lie strictly within its parent governorate's bbox (e.g. Ettadhamen in Ariana)
    for (const gov of TUNISIA_GOVERNORATES) {
      for (const city of gov.cities) {
        if (city.lat === undefined || city.lng === undefined) continue;
        expect(
          city.lng >= gov.bbox[0] &&
            city.lng <= gov.bbox[2] &&
            city.lat >= gov.bbox[1] &&
            city.lat <= gov.bbox[3],
          `${gov.name} / ${city.name} (${city.lat}, ${city.lng}) outside bbox ${JSON.stringify(gov.bbox)}`,
        ).toBe(true);
      }
    }

    // Noisy multi-city address mentioning La Goulette (~10.5km away in Tunis) must not override accurate Ariana GPS match
    expect(
      detectTunisiaLocation({
        address: "Points de vente: La Goulette, Ariana",
        latitude: 36.8612,
        longitude: 10.202,
      }),
    ).toEqual({ governorate: "Ariana", city: "Ariana", inTunisia: true });
  });

  it("disambiguates bare Arabic Medina across Tunisian cities without hijacking non-Tunis cities", () => {
    expect(detectTunisiaLocation({ address: "المدينة العتيقة، سوسة" })).toEqual({
      governorate: "Sousse",
      city: "Sousse",
      inTunisia: true,
    });
    expect(detectTunisiaLocation({ address: "المدينة العتيقة سوسة" })).toEqual({
      governorate: "Sousse",
      city: "Sousse",
      inTunisia: true,
    });
    expect(detectTunisiaLocation({ address: "المدينة العتيقة، صفاقس" })).toEqual({
      governorate: "Sfax",
      city: "Sfax",
      inTunisia: true,
    });
    expect(detectTunisiaLocation({ address: "المدينة العتيقة، القيروان" })).toEqual({
      governorate: "Kairouan",
      city: "Kairouan",
      inTunisia: true,
    });
    expect(detectTunisiaLocation({ address: "المدينة العتيقة، المنستير" })).toEqual({
      governorate: "Monastir",
      city: "Monastir",
      inTunisia: true,
    });
    expect(detectTunisiaLocation({ address: "المدينة العتيقة، المهدية" })).toEqual({
      governorate: "Mahdia",
      city: "Mahdia",
      inTunisia: true,
    });
    expect(detectTunisiaLocation({ address: "المدينة العتيقة، توزر" })).toEqual({
      governorate: "Tozeur",
      city: "Tozeur",
      inTunisia: true,
    });
    expect(
      detectTunisiaLocation({ address: "مطعم المدينة العتيقة، سوسة" }),
    ).toEqual({
      governorate: "Sousse",
      city: "Sousse",
      inTunisia: true,
    });

    // Tunis Medina still resolves to Médina de Tunis
    expect(detectTunisiaLocation({ address: "المدينة العتيقة، تونس" })).toEqual({
      governorate: "Tunis",
      city: "Médina de Tunis",
      inTunisia: true,
    });
    expect(detectTunisiaLocation({ address: "المدينة العتيقة بتونس" })).toEqual({
      governorate: "Tunis",
      city: "Médina de Tunis",
      inTunisia: true,
    });
  });

  it("preserves Tunisian venues whose names include foreign words while still rejecting foreign addresses (FR/EN/AR)", () => {
    // Real Tunisian index rows and European-named venues with Tunisian addresses
    expect(
      detectTunisiaLocation({
        address: "نهج المختار عطية 35, تونس",
        text: "Salon de Thé Roma Café",
      }),
    ).toEqual({ governorate: "Tunis", city: "Tunis", inTunisia: true });
    expect(
      detectTunisiaLocation({
        address: "route de la marsa GP9, تونس, 2046",
        text: "Le petit coin de france",
      }),
    ).toEqual({ governorate: "Tunis", city: "Tunis", inTunisia: true });
    expect(
      detectTunisiaLocation({
        address: "Avenue Habib Bourguiba, Tunis",
        text: "Café de Paris",
      }),
    ).toEqual({ governorate: "Tunis", city: "Tunis", inTunisia: true });
    expect(
      detectTunisiaLocation({
        address: "Café de Paris, Avenue Habib Bourguiba, Tunis",
      }),
    ).toEqual({ governorate: "Tunis", city: "Tunis", inTunisia: true });
    expect(
      detectTunisiaLocation({
        address: "La Marsa",
        text: "Pizzeria Roma",
      }),
    ).toEqual({ governorate: "Tunis", city: "La Marsa", inTunisia: true });
    expect(
      detectTunisiaLocation({
        address: "Pizzeria Roma, La Marsa",
      }),
    ).toEqual({ governorate: "Tunis", city: "La Marsa", inTunisia: true });
    expect(
      detectTunisiaLocation({
        address: "Café Milano, Les Berges du Lac, Tunis",
      }),
    ).toEqual({
      governorate: "Tunis",
      city: "Les Berges du Lac",
      inTunisia: true,
    });
    expect(
      detectTunisiaLocation({ address: "Café de France, Sousse" }),
    ).toEqual({ governorate: "Sousse", city: "Sousse", inTunisia: true });
    expect(
      detectTunisiaLocation({ address: "Café London, Ennasr" }),
    ).toEqual({ governorate: "Ariana", city: "Ennasr", inTunisia: true });

    // Arabic foreign addresses are properly rejected
    expect(
      detectTunisiaLocation({ address: "مقهى تونس، باريس، فرنسا" }),
    ).toEqual({ governorate: null, city: null, inTunisia: false });
  });
});
