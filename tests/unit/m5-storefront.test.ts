import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { MenuItem, Venue } from "../../lib/vitrine";
import {
  formatDishPrice,
  GuestMenu,
  matchesMenuItemWithVariants,
  parseMenuVariantsJson,
} from "../../components/vitrine-guest";
import {
  parseOpeningHours,
  safeHttpUrl,
  VenueContact,
  VenueHero,
  VenueHours,
} from "../../components/vitrine-venue";
import { readDesign } from "../../lib/vitrine-design";

const mockVenues = new Map<string, { venue: Venue; items: MenuItem[] }>();

vi.mock("../../app/vitrine-auth", () => ({
  getVitrineUser: async () => null,
}));

vi.mock("../../lib/vitrine-db", () => ({
  getVenue: async (slug: string) => mockVenues.get(slug)?.venue ?? null,
  getMenu: async (venue: Venue) => mockVenues.get(venue.slug)?.items ?? [],
}));

vi.mock("../../lib/vitrine-service", () => ({
  guestWaitlistOpen: async () => false,
}));

import HostedSite from "../../app/s/[slug]/page";

function makeVenue(overrides: Partial<Venue>): Venue {
  return {
    id: "v-1",
    slug: "test-venue",
    name: "Test Venue",
    kind: "restaurant",
    source: "https://example.tn/",
    description: "Description",
    address: "Tunis",
    phone: "+216 71 000 000",
    photo: "",
    currency: "TND",
    timezone: "Africa/Tunis",
    theme: "olive",
    days: "1,2,3,4,5,6",
    open: 480,
    close: 1380,
    duration: 90,
    booking: 0,
    published: 1,
    design: "{}",
    qr_service: 0,
    waitlist: 0,
    language: "fr",
    ...overrides,
  };
}

function makeItem(overrides: Partial<MenuItem>): MenuItem {
  return {
    id: "m-1",
    name: "Couscous Agneau",
    category: "Plats",
    details: "Semoule fine et légumes",
    price: 22000,
    available: 1,
    tags: "spicy",
    photo: "",
    featured: 0,
    variants_json: null,
    ...overrides,
  };
}

describe("M5 Multilingual Storefront (AR-RTL / FR / EN)", () => {
  it("renders Arabic storefront with lang=ar, dir=rtl, Arabic labels, structured hours, socials, rating, and variants", async () => {
    const arVenue = makeVenue({
      slug: "matam-almedina-kairouan",
      name: "مطعم المدينة القيروان",
      description: "أشهى المأكولات التونسية التقليدية في قلب القيروان",
      address: "شارع الحبيب بورقيبة، القيروان",
      governorate: "Kairouan",
      city: "Kairouan",
      language: "ar",
      rating: 4.7,
      review_count: 312,
      instagram_url: "https://www.instagram.com/matamalmedina/",
      tiktok_url: "https://www.tiktok.com/@matamalmedina",
      website_url: "https://matam-almedina.tn/",
      hours_json: JSON.stringify([
        { day: 1, open: "09:00", close: "23:00" },
        { day: 0, open: "", close: "", closed: true },
      ]),
    });
    const arItems = [
      makeItem({
        id: "ar-1",
        name: "كسكسي بالعلوش",
        category: "الأطباق الرئيسية",
        details: "كسكسي قيرواني أصيل",
        price: 24500,
        variants_json: JSON.stringify([
          { label: "شخص واحد", priceMillimes: 24500 },
          { label: "عائلي", priceMillimes: 72000 },
        ]),
      }),
    ];
    mockVenues.set(arVenue.slug, { venue: arVenue, items: arItems });

    const element = await HostedSite({
      params: Promise.resolve({ slug: arVenue.slug }),
      searchParams: Promise.resolve({}),
    });
    const html = renderToStaticMarkup(element);

    expect(html).toMatch(/lang="ar"/i);
    expect(html).toMatch(/dir="rtl"/i);
    expect(html).toContain("قائمة الطعام");
    expect(html).toContain("معلومات الزيارة");
    expect(html).toContain("أوقات العمل");
    expect(html).toContain("د.ت");
    expect(html).toContain("4.7");
    expect(html).toContain("312");
    expect(html).toContain("Instagram");
    expect(html).toContain("TikTok");
    expect(html).toContain("شخص واحد");
    expect(html).toContain("مغلق");
  });

  it("renders French storefront with lang=fr, French labels, and NEVER emits dir=rtl", async () => {
    const frVenue = makeVenue({
      slug: "cafe-el-ali",
      name: "Café El Ali",
      description: "Café culturel au cœur de la Médina de Tunis",
      governorate: "Tunis",
      city: "Médina",
      language: "fr",
    });
    const frItems = [
      makeItem({ id: "fr-1", name: "Thé aux pignons", category: "Boissons", price: 7500 }),
    ];
    mockVenues.set(frVenue.slug, { venue: frVenue, items: frItems });

    const element = await HostedSite({
      params: Promise.resolve({ slug: frVenue.slug }),
      searchParams: Promise.resolve({}),
    });
    const html = renderToStaticMarkup(element);

    expect(html).toMatch(/lang="fr"/i);
    expect(html).not.toMatch(/dir="rtl"/i);
    expect(html).toContain("La carte");
    expect(html).toContain("Infos pratiques");
    expect(html).toContain("Horaires");
    expect(html).toContain("DT");
  });

  it("renders English storefront with lang=en, English labels, and no dir=rtl", async () => {
    const enVenue = makeVenue({
      slug: "cafe-des-nattes-djerba",
      name: "Café des Nattes",
      description: "Traditional mint tea terrace overlooking the sea",
      governorate: "Medenine",
      city: "Houmt Souk",
      language: "en",
    });
    const enItems = [
      makeItem({ id: "en-1", name: "Mint tea", category: "Drinks", price: 6000 }),
    ];
    mockVenues.set(enVenue.slug, { venue: enVenue, items: enItems });

    const element = await HostedSite({
      params: Promise.resolve({ slug: enVenue.slug }),
      searchParams: Promise.resolve({}),
    });
    const html = renderToStaticMarkup(element);

    expect(html).toMatch(/lang="en"/i);
    expect(html).not.toMatch(/dir="rtl"/i);
    expect(html).toContain("The menu");
    expect(html).toContain("Plan your visit");
    expect(html).toContain("Opening hours");
  });

  it("blocks javascript:/data: XSS social URLs and handles structured hours & multilingual variant search", () => {
    expect(safeHttpUrl("javascript:alert(1)")).toBe("");
    expect(safeHttpUrl("data:text/html,<script>alert(1)</script>")).toBe("");
    expect(safeHttpUrl("https://instagram.com/safe_cafe")).toBe(
      "https://instagram.com/safe_cafe",
    );

    const contactHtml = renderToStaticMarkup(
      React.createElement(VenueContact, {
        address: "La Marsa",
        phone: "+216 71 000 000",
        instagramUrl: "javascript:alert(1)",
        tiktokUrl: "https://www.tiktok.com/@safe",
        language: "fr",
      }),
    );
    expect(contactHtml).not.toContain("javascript:");
    expect(contactHtml).toContain("https://www.tiktok.com/@safe");

    // Hours parsing & fallback
    expect(parseOpeningHours("not-json")).toEqual([]);
    expect(
      parseOpeningHours(JSON.stringify([{ day: 1, open: "08:00", close: "20:00" }])),
    ).toHaveLength(1);
    const hoursHtml = renderToStaticMarkup(
      React.createElement(VenueHours, {
        hours: [{ day: 1, open: "08:00", close: "20:00" }],
        language: "fr",
      }),
    );
    expect(hoursHtml).toContain("Lun");
    expect(hoursHtml).toContain("08:00–20:00");

    // Variants & multilingual search (Arabic tashkeel/alef, French accents, variant labels)
    const item = makeItem({
      name: "كُسْكُسِي بالعلوش",
      category: "الأطباق",
      details: "Épices de Kairouan",
      variants_json: JSON.stringify([
        { label: "Grande Portion", priceMillimes: 32000 },
      ]),
    });
    expect(parseMenuVariantsJson(item.variants_json)).toHaveLength(1);
    expect(matchesMenuItemWithVariants(item, "كسكسي")).toBe(true);
    expect(matchesMenuItemWithVariants(item, "epices")).toBe(true);
    expect(matchesMenuItemWithVariants(item, "grande portion")).toBe(true);
    expect(matchesMenuItemWithVariants(item, "sushi")).toBe(false);

    // Price formatting
    expect(formatDishPrice(12500, "TND", "ar")).toContain("د.ت");
    expect(formatDishPrice(12500, "TND", "fr")).toContain("DT");

    // Backward-compatible french prop still works on GuestMenu and VenueHero
    const legacyGuestHtml = renderToStaticMarkup(
      React.createElement(GuestMenu, {
        items: [item],
        currency: "TND",
        french: true,
      }),
    );
    expect(legacyGuestHtml).toContain("Rechercher un plat");
    expect(legacyGuestHtml).toContain("Grande Portion");

    const legacyHeroHtml = renderToStaticMarkup(
      React.createElement(VenueHero, {
        venue: { name: "Test", address: "Tunis", description: "", photo: "" },
        design: readDesign("{}"),
        hasMenu: true,
        canBook: false,
        french: true,
      }),
    );
    expect(legacyHeroHtml).toContain("Voir la carte");
  });
});
