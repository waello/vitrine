import { describe, it, expect } from "vitest";
import type { ExtractedVenue } from "@/lib/schema/venue-ingestion";
import {
  computeDedupeKeys,
  isSameVenue,
  mergeVenues,
} from "@/lib/tunisia/dedupe";

function makeVenue(overrides: Partial<ExtractedVenue> = {}): ExtractedVenue {
  return {
    name: "Café Le Jasmin",
    kind: "cafe",
    sourceUrl: "https://maps.google.com/?cid=123456789",
    canonicalUrl: "https://maps.google.com/?cid=123456789",
    platform: "google_maps",
    language: "fr",
    currency: "TND",
    photos: [],
    gallery: [],
    reviews: [],
    socialLinks: {},
    menu: [],
    dedupeKeys: [],
    diagnostics: [],
    ...overrides,
  };
}

describe("M1 Tunisia Multi-Signal Deduplication & Canonical Merge", () => {
  describe("computeDedupeKeys", () => {
    it("computes deterministic keys and derives cid from featureId hex2", () => {
      const keys = computeDedupeKeys({
        name: "Café Restaurant Le Jasmin",
        placeId: "ChIJN1t_tDeuEmsRUsoyG83frY4",
        featureId: "0x12fd337f5e7ef543:0x1a2b3c4d",
        phone: "22 123 456",
        latitude: 36.87812,
        longitude: 10.32541,
        socialLinks: {
          instagram: "https://www.instagram.com/LeJasmin.TN/",
          tiktok: "https://www.tiktok.com/@lejasmin_tn/video/12345",
        },
      });

      expect(keys).toEqual([
        "place_id:ChIJN1t_tDeuEmsRUsoyG83frY4",
        "cid:439041101",
        "ftid:0x12fd337f5e7ef543:0x1a2b3c4d",
        "phone:+21622123456",
        "ig:lejasmin.tn",
        "tt:lejasmin_tn",
        "geo_name:36.878,10.325:jasmin",
      ]);
    });

    it("extracts social handles directly from platform canonical URLs and ignores non-profile IG paths", () => {
      const igProfileKeys = computeDedupeKeys({
        platform: "instagram",
        canonicalUrl: "https://instagram.com/savorino.marsa/",
      });
      expect(igProfileKeys).toContain("ig:savorino.marsa");

      const igPostKeys = computeDedupeKeys({
        platform: "instagram",
        canonicalUrl: "https://www.instagram.com/p/C9abc123/",
      });
      expect(igPostKeys).toEqual([]);

      // Reject spoofed social hosts and TikTok short-link / non-@handle URLs
      expect(
        computeDedupeKeys({
          platform: "tiktok",
          sourceUrl: "https://vm.tiktok.com/ZM6abc123/",
          canonicalUrl: "https://vm.tiktok.com/ZM6abc123/",
        }),
      ).toEqual([]);
      expect(
        computeDedupeKeys({
          socialLinks: { tiktok: "https://vt.tiktok.com/ZS8xyz999/" },
        }),
      ).toEqual([]);
      expect(
        computeDedupeKeys({
          platform: "tiktok",
          canonicalUrl: "https://www.tiktok.com/t/ZTR123abc/",
        }),
      ).toEqual([]);
      expect(
        computeDedupeKeys({
          socialLinks: { instagram: "https://notinstagram.com/cafesavorino" },
        }),
      ).toEqual([]);
      expect(
        computeDedupeKeys({
          socialLinks: { tiktok: "https://evil-tiktok.com/@cafe.marsa" },
        }),
      ).toEqual([]);
      // Reject bare root social/generic domain strings
      expect(
        computeDedupeKeys({ socialLinks: { instagram: "instagram.com" } }),
      ).toEqual([]);
      expect(
        computeDedupeKeys({ socialLinks: { instagram: "www.instagram.com" } }),
      ).toEqual([]);
      expect(
        computeDedupeKeys({ socialLinks: { instagram: "instagr.am" } }),
      ).toEqual([]);
      expect(
        computeDedupeKeys({ socialLinks: { tiktok: "tiktok.com" } }),
      ).toEqual([]);
      expect(
        computeDedupeKeys({ socialLinks: { tiktok: "vm.tiktok.com" } }),
      ).toEqual([]);
      expect(
        computeDedupeKeys({ socialLinks: { instagram: "cafe.tn" } }),
      ).toEqual([]);
      // Explicit @-prefixed handles containing dots remain valid
      expect(
        computeDedupeKeys({ socialLinks: { instagram: "@savorino.tn" } }),
      ).toEqual(["ig:savorino.tn"]);
    });

    it("normalizes hex and leading-zero decimal cid strings cleanly and rejects non-numeric cid garbage", () => {
      expect(computeDedupeKeys({ cid: "0x1a2b" })).toEqual(["cid:6699"]);
      expect(computeDedupeKeys({ cid: "0x1a2b3c4d" })).toEqual(["cid:439041101"]);
      expect(computeDedupeKeys({ cid: "00123" })).toEqual(["cid:123"]);
      expect(computeDedupeKeys({ cid: "invalid-cid-12" })).toEqual([]);
      expect(
        isSameVenue({ cid: "00123" }, { featureId: "0x1:0x7b" }),
      ).toBe(true);
    });

    it("skips geo_name keys for generic hospitality-only names (FR & attached Arabic 'و') while preserving short distinctive names", () => {
      expect(
        computeDedupeKeys({
          name: "Dar",
          latitude: 36.8,
          longitude: 10.18,
        }),
      ).toEqual([]);
      expect(
        computeDedupeKeys({
          name: "Café Restaurant",
          latitude: 36.8,
          longitude: 10.18,
        }),
      ).toEqual([]);
      for (const genericArabic of [
        "مقهى ومطعم",
        "المقهى والمطعم",
        "مطعم ومقهى",
        "صالون شاي ومطعم",
        "بيتزيريا ومطعم",
        "مخبزة والمطعم",
        "مقهى وقاعة شاي",
      ]) {
        expect(
          computeDedupeKeys({
            name: genericArabic,
            latitude: 36.878,
            longitude: 10.325,
          }),
        ).toEqual([]);
      }
      expect(
        computeDedupeKeys({
          name: "Dar 18",
          latitude: 36.8,
          longitude: 10.18,
        }),
      ).toContain("geo_name:36.800,10.180:18");
    });

    it("rejects invalid +216 phone placeholders while preserving valid foreign E.164 phone keys", () => {
      expect(
        computeDedupeKeys({ name: "Café A", phone: "+216 00 000 000" }),
      ).toEqual([]);
      expect(
        computeDedupeKeys({ name: "Test", phone: "+216 12 345 678" }),
      ).toEqual([]);
      expect(
        computeDedupeKeys({ name: "Test", phone: "+216 61 234 567" }),
      ).toEqual([]);
      expect(
        isSameVenue(
          { name: "Café A", phone: "+216 00 000 000" },
          { name: "Restaurant B", phone: "+216 00 000 000" },
        ),
      ).toBe(false);
      expect(
        computeDedupeKeys({ name: "Paris Bistro", phone: "+33 6 12 34 56 78" }),
      ).toEqual(["phone:+33612345678"]);
    });

    it("strips detached Arabic 'و ' and French 'et ' hospitality conjunctions while preserving real names starting with 'و'", () => {
      expect(
        computeDedupeKeys({
          name: "مطعم و مقهى الياسمين",
          latitude: 36.878,
          longitude: 10.325,
        }),
      ).toEqual(["geo_name:36.878,10.325:ياسمين"]);

      expect(
        computeDedupeKeys({
          name: "مقهى و صالون شاي النخيل",
          latitude: 36.878,
          longitude: 10.325,
        }),
      ).toEqual(["geo_name:36.878,10.325:نخيل"]);

      expect(
        computeDedupeKeys({
          name: "Café et Restaurant Le Jasmin",
          latitude: 36.878,
          longitude: 10.325,
        }),
      ).toEqual(["geo_name:36.878,10.325:jasmin"]);

      // Non-hospitality names starting with 'و' stay intact
      expect(
        computeDedupeKeys({
          name: "مقهى وادي الليل",
          latitude: 36.878,
          longitude: 10.325,
        }),
      ).toEqual(["geo_name:36.878,10.325:وادي-الليل"]);
      expect(
        computeDedupeKeys({
          name: "مطعم وهران",
          latitude: 36.878,
          longitude: 10.325,
        }),
      ).toEqual(["geo_name:36.878,10.325:وهران"]);

      // Detached hospitality-only combinations emit no geo_name key
      expect(
        computeDedupeKeys({
          name: "مقهى و مطعم",
          latitude: 36.878,
          longitude: 10.325,
        }),
      ).toEqual([]);
      expect(
        computeDedupeKeys({
          name: "Café et Restaurant",
          latitude: 36.878,
          longitude: 10.325,
        }),
      ).toEqual([]);

      // Attached Arabic 'و' and 'وال' before multi-word hospitality prefixes strip cleanly without stranding 'شاي'
      for (const attachedVariant of [
        "مقهى وصالون شاي النخيل",
        "مقهى وقاعة شاي النخيل",
        "مقهى والصالون شاي النخيل",
        "مقهى والقاعة شاي النخيل",
      ]) {
        expect(
          computeDedupeKeys({
            name: attachedVariant,
            latitude: 36.878,
            longitude: 10.325,
          }),
        ).toEqual(["geo_name:36.878,10.325:نخيل"]);
      }

      // Attached multi-word hospitality-only names still emit no geo_name key
      for (const genericAttached of [
        "مقهى وصالون شاي",
        "مقهى والصالون شاي",
        "مقهى والقاعة شاي",
      ]) {
        expect(
          computeDedupeKeys({
            name: genericAttached,
            latitude: 36.878,
            longitude: 10.325,
          }),
        ).toEqual([]);
      }
    });
  });

  describe("isSameVenue", () => {
    it("matches unconditional strong IDs including ftid-to-cid derivation", () => {
      expect(
        isSameVenue(
          { featureId: "0x12fd337f5e7ef543:0x1a2b3c4d" },
          { cid: "439041101" },
        ),
      ).toBe(true);
    });

    it("matches cross-platform Maps + Instagram by phone or handle when not distant branches", () => {
      const mapsVenue = makeVenue({
        name: "Savorino",
        phone: "+216 52 185 828",
        latitude: 36.878,
        longitude: 10.325,
      });
      const igVenue = makeVenue({
        name: "Savorino La Marsa",
        platform: "instagram",
        canonicalUrl: "https://instagram.com/savorino.tn",
        phone: "52 185 828",
      });
      expect(isSameVenue(mapsVenue, igVenue)).toBe(true);
    });

    it("prevents false merges of multi-branch franchises sharing hotline/IG > 500m apart", () => {
      const branchA = makeVenue({
        name: "Baguette & Baguette Azur City",
        phone: "+21622988889",
        socialLinks: { instagram: "https://instagram.com/baguetteetbaguette" },
        latitude: 36.7256,
        longitude: 10.2571,
      });
      const branchB = makeVenue({
        name: "Baguette & Baguette Sortie Sud",
        phone: "+21622988889",
        socialLinks: { instagram: "https://instagram.com/baguetteetbaguette" },
        latitude: 36.7334,
        longitude: 10.2247,
      });
      expect(isSameVenue(branchA, branchB)).toBe(false);
    });

    it("matches nearby (<=150m) bilingual/prefixed duplicates and keeps distinct Dar venues separate", () => {
      // Prefixed French vs bare French within 50m
      expect(
        isSameVenue(
          {
            name: "Café Restaurant Le Jasmin",
            latitude: 36.878,
            longitude: 10.325,
          },
          {
            name: "Le Jasmin",
            latitude: 36.8783,
            longitude: 10.3252,
          },
        ),
      ).toBe(true);

      // Cross-script Arabic vs French within 50m
      expect(
        isSameVenue(
          {
            name: "Le Jasmin",
            latitude: 36.878,
            longitude: 10.325,
          },
          {
            name: "مقهى الياسمين",
            latitude: 36.8782,
            longitude: 10.3251,
          },
        ),
      ).toBe(true);

      // Same name > 150m apart without strong keys -> false
      expect(
        isSameVenue(
          {
            name: "Le Jasmin",
            latitude: 36.878,
            longitude: 10.325,
          },
          {
            name: "Le Jasmin",
            latitude: 36.882,
            longitude: 10.325,
          },
        ),
      ).toBe(false);

      // Distinct Tunisian "Dar ..." venues at same block remain distinct
      expect(
        isSameVenue(
          {
            name: "Dar El Jeld",
            latitude: 36.7985,
            longitude: 10.171,
          },
          {
            name: "Dar Zarrouk",
            latitude: 36.7986,
            longitude: 10.1711,
          },
        ),
      ).toBe(false);

      // Multi-prefix generic hospitality-only names must NEVER false-merge even at identical coordinates
      const identicalCoords = { latitude: 36.878, longitude: 10.325 };
      expect(
        isSameVenue(
          { name: "Café Restaurant", ...identicalCoords },
          { name: "Restaurant", ...identicalCoords },
        ),
      ).toBe(false);
      expect(
        isSameVenue(
          { name: "Café Restaurant", ...identicalCoords },
          { name: "Pizzeria Restaurant", ...identicalCoords },
        ),
      ).toBe(false);
      expect(
        isSameVenue(
          { name: "Café Salon de Thé", ...identicalCoords },
          { name: "Salon de Thé", ...identicalCoords },
        ),
      ).toBe(false);
      expect(
        isSameVenue(
          { name: "Café Le", ...identicalCoords },
          { name: "Le", ...identicalCoords },
        ),
      ).toBe(false);
      // Attached Arabic conjunction "و" hospitality-only names must NEVER false-merge
      expect(
        isSameVenue(
          { name: "مقهى ومطعم", ...identicalCoords },
          { name: "صالون شاي ومطعم", ...identicalCoords },
        ),
      ).toBe(false);
      expect(
        isSameVenue(
          { name: "مقهى ومطعم", ...identicalCoords },
          { name: "بيتزيريا ومطعم", ...identicalCoords },
        ),
      ).toBe(false);
      expect(
        isSameVenue(
          { name: "مطعم ومقهى", ...identicalCoords },
          { name: "صالون شاي ومقهى", ...identicalCoords },
        ),
      ).toBe(false);
      expect(
        isSameVenue(
          { name: "المقهى والمطعم", ...identicalCoords },
          { name: "مخبزة والمطعم", ...identicalCoords },
        ),
      ).toBe(false);
      expect(
        isSameVenue(
          { name: "مقهى ومطعم", ...identicalCoords },
          { name: "مقهى ومطعم", ...identicalCoords },
        ),
      ).toBe(false);
      // Distinctive name after attached Arabic hospitality prefix still matches
      expect(
        isSameVenue(
          { name: "مطعم ومقهى الياسمين", ...identicalCoords },
          { name: "Le Jasmin", ...identicalCoords },
        ),
      ).toBe(true);

      // Detached Arabic "و " and French "et " hospitality pairs match within 150m
      expect(
        isSameVenue(
          { name: "مطعم و مقهى الياسمين", latitude: 36.878, longitude: 10.325 },
          { name: "مقهى الياسمين", latitude: 36.8781, longitude: 10.325 },
        ),
      ).toBe(true);
      expect(
        isSameVenue(
          {
            name: "مقهى و صالون شاي النخيل",
            latitude: 36.878,
            longitude: 10.325,
          },
          { name: "صالون شاي النخيل", latitude: 36.8781, longitude: 10.325 },
        ),
      ).toBe(true);
      expect(
        isSameVenue(
          {
            name: "Café et Restaurant Le Jasmin",
            latitude: 36.878,
            longitude: 10.325,
          },
          { name: "Le Jasmin", latitude: 36.8781, longitude: 10.325 },
        ),
      ).toBe(true);

      // Attached Arabic 'و'/'وال' before multi-word hospitality prefixes match base and detached forms
      expect(
        isSameVenue(
          { name: "مقهى وصالون شاي النخيل", latitude: 36.878, longitude: 10.325 },
          { name: "صالون شاي النخيل", latitude: 36.8781, longitude: 10.325 },
        ),
      ).toBe(true);
      expect(
        isSameVenue(
          { name: "مقهى وصالون شاي النخيل", latitude: 36.878, longitude: 10.325 },
          {
            name: "مقهى و صالون شاي النخيل",
            latitude: 36.8781,
            longitude: 10.325,
          },
        ),
      ).toBe(true);
      expect(
        isSameVenue(
          { name: "مقهى وقاعة شاي النخيل", latitude: 36.878, longitude: 10.325 },
          { name: "قاعة شاي النخيل", latitude: 36.8781, longitude: 10.325 },
        ),
      ).toBe(true);
      expect(
        isSameVenue(
          {
            name: "مقهى والصالون شاي النخيل",
            latitude: 36.878,
            longitude: 10.325,
          },
          { name: "صالون شاي النخيل", latitude: 36.8781, longitude: 10.325 },
        ),
      ).toBe(true);
      expect(
        isSameVenue(
          {
            name: "مقهى والقاعة شاي النخيل",
            latitude: 36.878,
            longitude: 10.325,
          },
          { name: "قاعة شاي النخيل", latitude: 36.8781, longitude: 10.325 },
        ),
      ).toBe(true);
      expect(
        isSameVenue(
          { name: "مقهى وصالون شاي", latitude: 36.878, longitude: 10.325 },
          { name: "مقهى وقاعة شاي", latitude: 36.878, longitude: 10.325 },
        ),
      ).toBe(false);

      // Antipodal coordinates must clamp Haversine cleanly and enforce the >500m guard (never NaN)
      expect(
        isSameVenue(
          {
            name: "Venue A",
            phone: "+21622123456",
            latitude: 63.123456789,
            longitude: 107.1,
          },
          {
            name: "Venue B",
            phone: "+21622123456",
            latitude: -63.123456789,
            longitude: -72.9,
          },
        ),
      ).toBe(false);
      expect(
        isSameVenue(
          {
            name: "Venue C",
            phone: "+21622123456",
            latitude: -52.876543211,
            longitude: -90.1,
          },
          {
            name: "Venue D",
            phone: "+21622123456",
            latitude: 52.876543211,
            longitude: 89.9,
          },
        ),
      ).toBe(false);

      // TikTok short link never matches a TikTok profile handle
      expect(
        isSameVenue(
          {
            platform: "tiktok",
            sourceUrl: "https://vm.tiktok.com/ZM6abc123/",
          },
          {
            platform: "tiktok",
            sourceUrl: "https://www.tiktok.com/@zm6abc123",
          },
        ),
      ).toBe(false);
    });
  });

  describe("mergeVenues", () => {
    it("immutably merges Maps + Website/IG metadata, socials, photos, hours, and menu items", () => {
      const base = makeVenue({
        name: "Dar Olive",
        kind: "restaurant",
        placeId: "ChIJ123",
        address: "La Marsa",
        governorate: "Tunis",
        rating: 4.5,
        reviewCount: 40,
        photos: ["https://cdn.example.com/p1.jpg"],
        gallery: ["https://cdn.example.com/g1.jpg"],
        reviews: ["Great food"],
        socialLinks: {
          website: "https://darolive.tn",
          orderingUrls: ["https://order.darolive.tn"],
        },
        hours: [{ day: 1, open: "12:00", close: "23:00" }],
        menu: [
          {
            name: "Brik à l'œuf",
            category: "Menu",
            priceMillimes: null,
            currency: "TND",
            confidence: 0.4,
          },
          {
            name: "Couscous",
            category: "Plats",
            details: "Agneau",
            priceMillimes: 32000,
            currency: "TND",
            variants: [{ label: "Normal", priceMillimes: 32000 }],
            tags: ["tunisien"],
            confidence: 0.9,
          },
        ],
      });

      const incoming = makeVenue({
        name: "Dar Olive Restaurant",
        kind: "restaurant",
        platform: "instagram",
        sourceUrl: "https://instagram.com/darolive.tn",
        canonicalUrl: "https://instagram.com/darolive.tn",
        address: "Rue Salambo, La Marsa 2070, Tunis",
        city: "La Marsa",
        latitude: 36.878,
        longitude: 10.325,
        phone: "52 185 828",
        rating: 4.7,
        reviewCount: 120,
        description: "Cuisine tunisienne de saison à La Marsa.",
        photos: [
          "https://cdn.example.com/p1.jpg",
          "https://cdn.example.com/p2.jpg",
        ],
        gallery: ["https://cdn.example.com/g2.jpg"],
        reviews: ["Great food", "Superbe terrasse"],
        socialLinks: {
          instagram: "https://instagram.com/darolive.tn",
          orderingUrls: [
            "https://order.darolive.tn",
            "https://glovoapp.com/darolive",
          ],
        },
        hours: [
          { day: 1, open: "11:00", close: "22:00" },
          { day: 2, open: "12:00", close: "23:00" },
        ],
        menu: [
          {
            name: "Brik a l'oeuf",
            category: "Entrées",
            details: "Feuille malsouka croustillante, thon et câpres",
            priceMillimes: 8500,
            currency: "TND",
            confidence: 0.85,
          },
          {
            name: "Couscous",
            category: "Menu",
            details: "Couscous royal à l'agneau et légumes de saison",
            priceMillimes: 30000,
            currency: "TND",
            variants: [
              { label: "Normal", priceMillimes: 32000 },
              { label: "Royal", priceMillimes: 45000 },
            ],
            tags: ["tunisien", "signature"],
            confidence: 0.6,
          },
          {
            name: "Thé aux pignons",
            category: "Boissons",
            priceMillimes: 7000,
            currency: "TND",
          },
        ],
      });

      const baseSnapshot = JSON.stringify(base);
      const incomingSnapshot = JSON.stringify(incoming);

      const merged = mergeVenues(base, incoming);

      // Immutability check
      expect(JSON.stringify(base)).toBe(baseSnapshot);
      expect(JSON.stringify(incoming)).toBe(incomingSnapshot);

      // Scalar merges
      expect(merged.name).toBe("Dar Olive");
      expect(merged.placeId).toBe("ChIJ123");
      expect(merged.address).toBe("Rue Salambo, La Marsa 2070, Tunis");
      expect(merged.city).toBe("La Marsa");
      expect(merged.phone).toBe("+21652185828");
      expect(merged.rating).toBe(4.7);
      expect(merged.reviewCount).toBe(120);
      expect(merged.description).toBe("Cuisine tunisienne de saison à La Marsa.");

      // Socials & lists
      expect(merged.socialLinks).toEqual({
        website: "https://darolive.tn",
        instagram: "https://instagram.com/darolive.tn",
        orderingUrls: [
          "https://order.darolive.tn",
          "https://glovoapp.com/darolive",
        ],
      });
      expect(merged.photos).toEqual([
        "https://cdn.example.com/p1.jpg",
        "https://cdn.example.com/p2.jpg",
      ]);
      expect(merged.reviews).toEqual(["Great food", "Superbe terrasse"]);
      expect(merged.hours).toEqual([
        { day: 1, open: "12:00", close: "23:00" },
        { day: 2, open: "12:00", close: "23:00" },
      ]);

      // Menu merge semantics
      expect(merged.menu).toHaveLength(3);
      const brik = merged.menu[0];
      expect(brik.category).toBe("Entrées");
      expect(brik.priceMillimes).toBe(8500);
      expect(brik.confidence).toBe(0.85);
      expect(brik.details).toContain("malsouka");

      const couscous = merged.menu[1];
      expect(couscous.category).toBe("Plats");
      expect(couscous.priceMillimes).toBe(32000); // higher confidence (0.9 > 0.6) wins
      expect(couscous.variants).toHaveLength(2);
      expect(couscous.tags).toEqual(["tunisien", "signature"]);
      expect(couscous.details).toContain("légumes de saison");

      // Recomputed dedupe keys
      expect(merged.dedupeKeys).toContain("place_id:ChIJ123");
      expect(merged.dedupeKeys).toContain("phone:+21652185828");
      expect(merged.dedupeKeys).toContain("ig:darolive.tn");
    });

    it("selects coordinate pairs atomically and never mixes partial coordinates across records", () => {
      const base = makeVenue({
        name: "Café Sousse",
        latitude: 36.8,
        longitude: undefined,
      });
      const incoming = makeVenue({
        name: "Café Sousse",
        latitude: 35.8256,
        longitude: 10.6369,
      });
      const merged = mergeVenues(base, incoming);
      expect(merged.latitude).toBe(35.8256);
      expect(merged.longitude).toBe(10.6369);
    });
  });
});
