import { describe, it, expect } from "vitest";
import {
  BatchInputItemSchema,
  BatchJobItemSchema,
  BatchJobItemStatusSchema,
  BatchJobSchema,
  BatchJobStatusSchema,
  BatchProgressSchema,
  BatchSummarySchema,
  ExtractedMenuItemSchema,
  ExtractedVenueSchema,
  ExtractionDiagnosticSchema,
  ExtractionResultSchema,
  MenuVariantSchema,
  OpeningHoursEntrySchema,
  SocialLinksSchema,
  SourcePlatformSchema,
  VenueKindSchema,
  VenueLanguageSchema,
  type TransportOptions,
} from "@/lib/schema/venue-ingestion";

describe("M1 Canonical Venue Ingestion Schemas", () => {
  it("validates SourcePlatform, VenueKind, and VenueLanguage enums", () => {
    expect(SourcePlatformSchema.parse("google_maps")).toBe("google_maps");
    expect(SourcePlatformSchema.parse("instagram")).toBe("instagram");
    expect(SourcePlatformSchema.parse("tiktok")).toBe("tiktok");
    expect(SourcePlatformSchema.parse("linkinbio")).toBe("linkinbio");
    expect(SourcePlatformSchema.parse("website")).toBe("website");
    expect(SourcePlatformSchema.safeParse("Google Maps").success).toBe(false);

    expect(VenueKindSchema.parse("cafe")).toBe("cafe");
    expect(VenueKindSchema.parse("restaurant")).toBe("restaurant");
    expect(VenueKindSchema.safeParse("hotel").success).toBe(false);

    expect(VenueLanguageSchema.parse("fr")).toBe("fr");
    expect(VenueLanguageSchema.parse("ar")).toBe("ar");
    expect(VenueLanguageSchema.parse("en")).toBe("en");
    expect(VenueLanguageSchema.safeParse("de").success).toBe(false);
  });

  it("applies ExtractedVenueSchema defaults and accepts Unicode/relative URLs", () => {
    const parsed = ExtractedVenueSchema.parse({
      name: "  Café El Ali  ",
      kind: "cafe",
      sourceUrl: "https://www.google.com/maps/place/مقهى+العالي/",
      canonicalUrl: "https://www.google.com/maps/place/مقهى+العالي/",
      platform: "google_maps",
      photos: ["/courtyard.webp"],
    });

    expect(parsed.name).toBe("Café El Ali");
    expect(parsed.language).toBe("fr");
    expect(parsed.currency).toBe("TND");
    expect(parsed.photos).toEqual(["/courtyard.webp"]);
    expect(parsed.gallery).toEqual([]);
    expect(parsed.reviews).toEqual([]);
    expect(parsed.socialLinks).toEqual({});
    expect(parsed.menu).toEqual([]);
    expect(parsed.dedupeKeys).toEqual([]);
    expect(parsed.diagnostics).toEqual([]);
  });

  it("validates MenuVariant, ExtractedMenuItem, OpeningHoursEntry, SocialLinks, and ExtractionDiagnostic", () => {
    expect(
      MenuVariantSchema.parse({ label: "Grande", priceMillimes: 18500 }),
    ).toEqual({ label: "Grande", priceMillimes: 18500 });

    const item = ExtractedMenuItemSchema.parse({
      name: "Couscous au mérou",
      priceMillimes: 34500,
      variants: [
        { label: "1 personne", priceMillimes: 34500 },
        { label: "2 personnes", priceMillimes: 65000 },
      ],
      tags: ["tunisien", "poisson"],
      confidence: 0.92,
    });
    expect(item.category).toBe("Menu");
    expect(item.currency).toBe("TND");
    expect(item.variants?.length).toBe(2);

    const marketPriceItem = ExtractedMenuItemSchema.parse({
      name: "Dorade royale",
      priceMillimes: null,
      priceText: "au poids",
    });
    expect(marketPriceItem.priceMillimes).toBeNull();
    expect(marketPriceItem.priceText).toBe("au poids");

    expect(
      OpeningHoursEntrySchema.parse({ day: 0, open: "08:00", close: "23:30" }),
    ).toEqual({ day: 0, open: "08:00", close: "23:30" });
    expect(
      OpeningHoursEntrySchema.parse({
        day: 6,
        open: "",
        close: "",
        closed: true,
      }),
    ).toEqual({ day: 6, open: "", close: "", closed: true });

    const socials = SocialLinksSchema.parse({
      instagram: "https://instagram.com/cafeelali",
      tiktok: "https://www.tiktok.com/@cafeelali",
      whatsapp: "https://wa.me/21622123456",
      orderingUrls: ["https://glovoapp.com/tn/en/tunis/cafe-el-ali/"],
    });
    expect(socials.orderingUrls?.length).toBe(1);

    const diag = ExtractionDiagnosticSchema.parse({
      stage: "instagram",
      code: "instagram_auth_wall",
      message: "Login wall encountered",
      recoverable: true,
      hint: "Configure VITRINE_IG_SESSIONID",
    });
    expect(diag.recoverable).toBe(true);
  });

  it("rejects out-of-bounds and malformed values across schemas", () => {
    // Non-integer priceMillimes
    expect(
      ExtractedMenuItemSchema.safeParse({
        name: "Brik",
        priceMillimes: 12.5,
      }).success,
    ).toBe(false);

    // Negative priceMillimes
    expect(
      MenuVariantSchema.safeParse({ label: "Small", priceMillimes: -100 })
        .success,
    ).toBe(false);

    // Confidence out of [0, 1]
    expect(
      ExtractedMenuItemSchema.safeParse({
        name: "Brik",
        priceMillimes: 6000,
        confidence: 1.5,
      }).success,
    ).toBe(false);

    // Opening hours day out of 0..6, invalid clock format, or empty times when not closed
    expect(
      OpeningHoursEntrySchema.safeParse({
        day: 7,
        open: "08:00",
        close: "22:00",
      }).success,
    ).toBe(false);
    expect(
      OpeningHoursEntrySchema.safeParse({
        day: 1,
        open: "25:00",
        close: "22:00",
      }).success,
    ).toBe(false);
    expect(
      OpeningHoursEntrySchema.safeParse({
        day: 1,
        open: "",
        close: "",
      }).success,
    ).toBe(false);
    expect(
      OpeningHoursEntrySchema.safeParse({
        day: 1,
        open: "",
        close: "",
        closed: false,
      }).success,
    ).toBe(false);
    expect(
      OpeningHoursEntrySchema.safeParse({
        day: 1,
        open: "08:00",
        close: "",
      }).success,
    ).toBe(false);
    expect(
      OpeningHoursEntrySchema.safeParse({
        day: 0,
        open: "",
        close: "",
        closed: true,
      }).success,
    ).toBe(true);

    // Rating > 5 or invalid coordinates
    expect(
      ExtractedVenueSchema.safeParse({
        name: "Test",
        kind: "cafe",
        sourceUrl: "https://example.com",
        canonicalUrl: "https://example.com",
        platform: "website",
        rating: 5.5,
      }).success,
    ).toBe(false);
    expect(
      ExtractedVenueSchema.safeParse({
        name: "Test",
        kind: "cafe",
        sourceUrl: "https://example.com",
        canonicalUrl: "https://example.com",
        platform: "website",
        latitude: 95,
      }).success,
    ).toBe(false);
  });

  it("validates ExtractionResult and Batch schemas with defaults", () => {
    const result = ExtractionResultSchema.parse({
      ok: false,
      venue: null,
      durationMs: 142,
    });
    expect(result.diagnostics).toEqual([]);
    expect(result.attemptedStrategies).toEqual([]);

    expect(BatchJobStatusSchema.parse("partial")).toBe("partial");
    expect(BatchJobItemStatusSchema.parse("duplicate")).toBe("duplicate");

    const inputItem = BatchInputItemSchema.parse({
      url: "https://maps.app.goo.gl/abc123",
      governorate: "Tunis",
      kind: "cafe",
    });
    expect(inputItem.governorate).toBe("Tunis");

    const job = BatchJobSchema.parse({
      id: "job-1",
      createdAt: 1700000000000,
      updatedAt: 1700000001000,
    });
    expect(job.name).toBe("Tunisia Batch Import");
    expect(job.status).toBe("pending");
    expect(job.total).toBe(0);

    const jobItem = BatchJobItemSchema.parse({
      id: "item-1",
      jobId: "job-1",
      inputUrl: "https://maps.app.goo.gl/abc123",
    });
    expect(jobItem.status).toBe("pending");
    expect(jobItem.attempts).toBe(0);
    expect(jobItem.diagnostics).toEqual([]);

    const progress = BatchProgressSchema.parse({
      jobId: "job-1",
      total: 100,
      processed: 42,
      succeeded: 35,
      failed: 2,
      skippedDuplicates: 5,
      mergedCount: 4,
      withMenuCount: 28,
      elapsedMs: 12345,
    });
    expect(progress.processed).toBe(42);

    const summary = BatchSummarySchema.parse({
      jobId: "job-1",
      total: 100,
      succeeded: 85,
      failed: 5,
      skippedDuplicates: 10,
      mergedCount: 8,
      withMenuCount: 64,
      byPlatform: { google_maps: 70, instagram: 15 },
      byGovernorate: { Tunis: 40, Sousse: 25, Sfax: 20 },
      checkpointPath: "/tmp/out/checkpoint.jsonl",
      outputJsonlPath: "/tmp/out/venues.jsonl",
      deadLetterPath: "/tmp/out/dead-letter.jsonl",
    });
    expect(summary.byGovernorate.Sousse).toBe(25);
  });

  it("supports TransportOptions contract shape at compile time and runtime", () => {
    const opts: TransportOptions = {
      timeoutMs: 15000,
      enableOcr: true,
      sidecarUrl: "http://127.0.0.1:4100",
      ocrRunner: async (imageUrl: string) => `OCR:${imageUrl}`,
      resolveDns: async () => ["93.184.216.34"],
    };
    expect(opts.timeoutMs).toBe(15000);
    expect(opts.enableOcr).toBe(true);
  });
});
