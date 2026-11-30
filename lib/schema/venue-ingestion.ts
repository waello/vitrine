import { z } from "zod";

const urlString = z.string().trim().min(1).max(2048);
const timeString = z.string().trim().regex(/^(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)?$/);

export const SourcePlatformSchema = z.enum([
  "google_maps",
  "instagram",
  "tiktok",
  "linkinbio",
  "website",
]);
export type SourcePlatform = z.infer<typeof SourcePlatformSchema>;

export const VenueKindSchema = z.enum(["cafe", "restaurant"]);
export type VenueKind = z.infer<typeof VenueKindSchema>;

export const VenueLanguageSchema = z.enum(["fr", "ar", "en"]);
export type VenueLanguage = z.infer<typeof VenueLanguageSchema>;

export const MenuVariantSchema = z.object({
  label: z.string().trim().min(1).max(80),
  priceMillimes: z.number().int().nonnegative(),
});
export type MenuVariant = z.infer<typeof MenuVariantSchema>;

export const ExtractedMenuItemSchema = z.object({
  name: z.string().trim().min(1).max(200),
  category: z.string().trim().min(1).max(100).default("Menu"),
  details: z.string().trim().max(500).optional(),
  priceMillimes: z.number().int().nonnegative().nullable(),
  priceText: z.string().trim().max(100).optional(),
  currency: z.string().trim().min(3).max(6).default("TND"),
  variants: z.array(MenuVariantSchema).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).optional(),
  language: z.string().trim().min(2).max(12).optional(),
  photoUrl: urlString.optional(),
  menuImageUrl: urlString.optional(),
  sourceUrl: urlString.optional(),
  confidence: z.number().min(0).max(1).optional(),
  scrapedAt: z.string().trim().max(40).optional(),
});
export type ExtractedMenuItem = z.infer<typeof ExtractedMenuItemSchema>;

/** Opening hours entry using consistent 0=Sun..6=Sat weekday indexing. */
export const OpeningHoursEntrySchema = z
  .object({
    day: z.number().int().min(0).max(6),
    open: timeString,
    close: timeString,
    closed: z.boolean().optional(),
  })
  .refine(
    (entry) =>
      entry.closed === true || (entry.open.length > 0 && entry.close.length > 0),
    {
      message: "open and close times are required when closed is not true",
    },
  );
export type OpeningHoursEntry = z.infer<typeof OpeningHoursEntrySchema>;

export const SocialLinksSchema = z.object({
  instagram: urlString.optional(),
  tiktok: urlString.optional(),
  facebook: urlString.optional(),
  whatsapp: urlString.optional(),
  linkinbio: urlString.optional(),
  website: urlString.optional(),
  orderingUrls: z.array(urlString).optional(),
});
export type SocialLinks = z.infer<typeof SocialLinksSchema>;

export const ExtractionDiagnosticSchema = z.object({
  stage: z.string().trim().min(1).max(80),
  code: z.string().trim().min(1).max(80),
  message: z.string().trim().min(1).max(1000),
  recoverable: z.boolean(),
  hint: z.string().trim().max(500).optional(),
});
export type ExtractionDiagnostic = z.infer<typeof ExtractionDiagnosticSchema>;

export const ExtractedVenueSchema = z.object({
  name: z.string().trim().min(1).max(200),
  kind: VenueKindSchema,
  sourceUrl: urlString,
  canonicalUrl: urlString,
  platform: SourcePlatformSchema,
  placeId: z.string().trim().min(1).max(200).optional(),
  cid: z.string().trim().min(1).max(64).optional(),
  featureId: z.string().trim().min(1).max(128).optional(),
  description: z.string().trim().max(2000).optional(),
  address: z.string().trim().max(500).optional(),
  governorate: z.string().trim().min(1).max(80).optional(),
  city: z.string().trim().min(1).max(120).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  phone: z.string().trim().max(40).optional(),
  rating: z.number().min(0).max(5).optional(),
  reviewCount: z.number().int().nonnegative().optional(),
  language: VenueLanguageSchema.default("fr"),
  currency: z.string().trim().min(3).max(6).default("TND"),
  hours: z.array(OpeningHoursEntrySchema).optional(),
  photos: z.array(urlString).default([]),
  gallery: z.array(urlString).default([]),
  reviews: z.array(z.string().trim().min(1).max(2000)).default([]),
  socialLinks: SocialLinksSchema.default({}),
  menuUrl: urlString.optional(),
  menu: z.array(ExtractedMenuItemSchema).default([]),
  dedupeKeys: z.array(z.string().trim().min(1).max(300)).default([]),
  diagnostics: z.array(ExtractionDiagnosticSchema).default([]),
});
export type ExtractedVenue = z.infer<typeof ExtractedVenueSchema>;

export const ExtractionResultSchema = z.object({
  ok: z.boolean(),
  venue: ExtractedVenueSchema.nullable(),
  diagnostics: z.array(ExtractionDiagnosticSchema).default([]),
  attemptedStrategies: z.array(z.string().trim().min(1).max(120)).default([]),
  durationMs: z.number().nonnegative(),
});
export type ExtractionResult = z.infer<typeof ExtractionResultSchema>;

export const BatchJobStatusSchema = z.enum([
  "pending",
  "running",
  "completed",
  "failed",
  "partial",
  "cancelled",
]);
export type BatchJobStatus = z.infer<typeof BatchJobStatusSchema>;

export const BatchJobItemStatusSchema = z.enum([
  "pending",
  "running",
  "succeeded",
  "failed",
  "duplicate",
  "skipped",
]);
export type BatchJobItemStatus = z.infer<typeof BatchJobItemStatusSchema>;

export const BatchInputItemSchema = z.object({
  id: z.string().trim().min(1).max(120).optional(),
  url: urlString,
  name: z.string().trim().min(1).max(200).optional(),
  governorate: z.string().trim().min(1).max(80).optional(),
  city: z.string().trim().min(1).max(120).optional(),
  kind: VenueKindSchema.optional(),
  website: urlString.optional(),
});
export type BatchInputItem = z.infer<typeof BatchInputItemSchema>;

export const BatchJobItemSchema = z.object({
  id: z.string().trim().min(1).max(120),
  jobId: z.string().trim().min(1).max(120),
  inputUrl: urlString,
  platform: SourcePlatformSchema.optional(),
  status: BatchJobItemStatusSchema.default("pending"),
  attempts: z.number().int().nonnegative().default(0),
  dedupeKey: z.string().trim().min(1).max(300).optional(),
  venueSlug: z.string().trim().min(1).max(160).optional(),
  errorCode: z.string().trim().min(1).max(80).optional(),
  errorMessage: z.string().trim().max(1000).optional(),
  diagnostics: z.array(ExtractionDiagnosticSchema).default([]),
  startedAt: z.number().int().nonnegative().optional(),
  finishedAt: z.number().int().nonnegative().optional(),
});
export type BatchJobItem = z.infer<typeof BatchJobItemSchema>;

export const BatchJobSchema = z.object({
  id: z.string().trim().min(1).max(120),
  name: z.string().trim().min(1).max(200).default("Tunisia Batch Import"),
  status: BatchJobStatusSchema.default("pending"),
  governorate: z.string().trim().min(1).max(80).optional(),
  total: z.number().int().nonnegative().default(0),
  completed: z.number().int().nonnegative().default(0),
  succeeded: z.number().int().nonnegative().default(0),
  failed: z.number().int().nonnegative().default(0),
  skippedDuplicates: z.number().int().nonnegative().default(0),
  mergedCount: z.number().int().nonnegative().default(0),
  withMenuCount: z.number().int().nonnegative().default(0),
  createdAt: z.number().int().nonnegative(),
  updatedAt: z.number().int().nonnegative(),
  finishedAt: z.number().int().nonnegative().optional(),
});
export type BatchJob = z.infer<typeof BatchJobSchema>;

export const BatchProgressSchema = z.object({
  jobId: z.string().trim().min(1).max(120),
  total: z.number().int().nonnegative(),
  processed: z.number().int().nonnegative(),
  succeeded: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  skippedDuplicates: z.number().int().nonnegative(),
  mergedCount: z.number().int().nonnegative(),
  withMenuCount: z.number().int().nonnegative(),
  currentUrl: urlString.optional(),
  elapsedMs: z.number().nonnegative(),
});
export type BatchProgress = z.infer<typeof BatchProgressSchema>;

export const BatchSummarySchema = z.object({
  jobId: z.string().trim().min(1).max(120),
  total: z.number().int().nonnegative(),
  succeeded: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  skippedDuplicates: z.number().int().nonnegative(),
  mergedCount: z.number().int().nonnegative(),
  withMenuCount: z.number().int().nonnegative(),
  byPlatform: z.record(z.string(), z.number().int().nonnegative()).default({}),
  byGovernorate: z.record(z.string(), z.number().int().nonnegative()).default({}),
  checkpointPath: z.string().trim().min(1).max(1024),
  outputJsonlPath: z.string().trim().min(1).max(1024),
  deadLetterPath: z.string().trim().min(1).max(1024),
});
export type BatchSummary = z.infer<typeof BatchSummarySchema>;

export interface TransportOptions {
  fetch?: typeof fetch;
  resolveDns?: (host: string) => Promise<string[]>;
  sidecarUrl?: string;
  sidecarUrls?: string[];
  sidecarToken?: string;
  sidecarFetcher?: { fetch: typeof fetch };
  enableOcr?: boolean;
  ocrRunner?: (imageUrl: string) => Promise<string>;
  visionApiKey?: string;
  visionProvider?: "openai" | "gemini" | "anthropic";
  visionModel?: string;
  visionBaseUrl?: string;
  visionMaxImages?: number;
  visionMenuLanguage?: string;
  visionMinConfidence?: number;
  visionPreferExtraction?: boolean;
  extractionMode?: "hybrid" | "vision_only" | "ai_agent";
  agentMaxSteps?: number;
  googlePlacesApiKey?: string;
  igSessionId?: string;
  socialProxyUrl?: string;
  timeoutMs?: number;
}
