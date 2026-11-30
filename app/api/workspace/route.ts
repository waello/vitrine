import { z } from "zod";
import { getVitrineUser } from "../../vitrine-auth";
import {
  MenuVariantSchema,
  OpeningHoursEntrySchema,
  VenueLanguageSchema,
  type MenuVariant,
  type OpeningHoursEntry,
  type VenueLanguage,
} from "../../../lib/schema/venue-ingestion";
import { computeDedupeKeys } from "../../../lib/tunisia/dedupe";
import { detectTunisiaLocation } from "../../../lib/tunisia/geography";
import { detectLanguage } from "../../../lib/tunisia/normalize";
import {
  dayNames,
  dietaryTags,
  DEMO_VENUE,
  localNow,
  optionsCurrency,
  optionsTimezone,
  toMinutes,
  validDate,
} from "../../../lib/vitrine";
import { checkOrigin, database, getWorkspace, listVenues, ownVenue } from "../../../lib/vitrine-db";
import { draftVenueDesign, layouts, typography, type Layout } from "../../../lib/vitrine-design";
import { MAX_MENU_DRAFT_ROWS } from "../../../lib/vitrine-menu-import";
import { draftSource } from "../../../lib/vitrine-source";
import { isPrivateOrBlockedHost } from "../../../lib/vitrine-website-url";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 1_500_000;
const DATA_IMAGE_RE = /^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/=]+$/;
const STATIC_ASSET_RE = /^\/[a-z0-9/_-]+\.(?:webp|jpg|jpeg|png)$/i;

const slugSchema = z.string().regex(/^[a-z0-9-]{1,65}$/);
const idSchema = z.string().uuid();
const field = (max: number) => z.string().trim().max(max);

function isSafePublicHttpsUrl(value: string): boolean {
  if (!value || value.length > 2048) return false;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password || parsed.port) return false;
    if (!parsed.hostname || isPrivateOrBlockedHost(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

function isSafePhotoValue(value: string, maxDataBytes: number): boolean {
  if (value === "") return true;
  if (value.startsWith("data:")) {
    return value.length <= maxDataBytes && DATA_IMAGE_RE.test(value);
  }
  if (value.startsWith("/")) {
    return value.length <= 256 && STATIC_ASSET_RE.test(value);
  }
  return isSafePublicHttpsUrl(value);
}

const venuePhotoSchema = z
  .string()
  .max(480_000)
  .refine((val) => isSafePhotoValue(val, 480_000), {
    message: "Choose a JPEG, PNG, or WebP photo or a valid public HTTPS image URL.",
  });

const dishPhotoSchema = z
  .string()
  .max(185_000)
  .refine((val) => isSafePhotoValue(val, 185_000), {
    message: "Choose a JPEG, PNG, or WebP dish photo or a valid public HTTPS image URL.",
  });

const optionalSafeHttpsUrl = z
  .union([z.string().trim().max(2048), z.null(), z.undefined()])
  .refine(
    (val) =>
      val === undefined ||
      val === null ||
      val === "" ||
      isSafePublicHttpsUrl(val),
    { message: "Must be a valid public HTTPS URL." },
  )
  .transform((val) => {
    if (val === undefined) return undefined;
    if (val === null || val === "") return null;
    return val;
  });

const socialLinksInputSchema = z
  .object({
    website: optionalSafeHttpsUrl,
    instagram: optionalSafeHttpsUrl,
    tiktok: optionalSafeHttpsUrl,
    facebook: optionalSafeHttpsUrl,
  })
  .optional();

function parseValidHoursJson(raw: string | null | undefined): OpeningHoursEntry[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    const checked = z.array(OpeningHoursEntrySchema).max(21).safeParse(parsed);
    return checked.success ? checked.data : null;
  } catch {
    return null;
  }
}

function parseValidVariantsJson(raw: string | null | undefined): MenuVariant[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    const checked = z.array(MenuVariantSchema).max(20).safeParse(parsed);
    return checked.success ? checked.data : null;
  } catch {
    return null;
  }
}

function isValidJsonObjectString(raw: string): boolean {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Boolean(parsed && typeof parsed === "object" && !Array.isArray(parsed));
  } catch {
    return false;
  }
}

function deriveLegacySchedule(hours: OpeningHoursEntry[] | null | undefined): {
  days: string;
  open: number;
  close: number;
} {
  const fallback = { days: "1,2,3,4,5,6", open: 720, close: 1320 };
  if (!hours || hours.length === 0) return fallback;

  const openDays = new Set<number>();
  let minOpen = Number.POSITIVE_INFINITY;
  let maxClose = Number.NEGATIVE_INFINITY;

  for (const entry of hours) {
    if (entry.closed) continue;
    openDays.add(entry.day);
    const o = toMinutes(entry.open);
    const c = entry.close === "24:00" ? 1440 : toMinutes(entry.close);
    if (o >= 0) minOpen = Math.min(minOpen, o);
    if (c > 0) maxClose = Math.max(maxClose, c);
  }

  if (openDays.size === 0) return fallback;
  const days = Array.from(openDays)
    .sort((a, b) => a - b)
    .join(",");
  const open = Number.isFinite(minOpen) ? minOpen : fallback.open;
  const close =
    Number.isFinite(maxClose) && maxClose > open
      ? Math.min(1439, maxClose)
      : fallback.close;
  return { days, open, close };
}

const draftMenuRow = z
  .object({
    name: field(200).min(1),
    category: field(100).min(1).default("Menu"),
    details: field(500).default(""),
    price: z.number().int().min(0).max(999_999_999).optional(),
    priceMillimes: z.number().int().min(0).max(999_999_999).nullable().optional(),
    variants: z.array(MenuVariantSchema).max(20).optional(),
    variantsJson: z.string().max(8000).nullable().optional(),
    confidence: z.number().min(0).max(1).nullable().optional(),
    sortOrder: z.number().int().min(0).max(10_000).optional(),
    sort_order: z.number().int().min(0).max(10_000).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
    photo: dishPhotoSchema.optional(),
    available: z.boolean().optional(),
    featured: z.boolean().optional(),
  })
  .refine((row) => row.price !== undefined || row.priceMillimes !== undefined, {
    message: "Menu item must include price or priceMillimes.",
  });

const createSchema = z.object({
  name: field(120).min(2),
  source: field(2048).default(""),
  address: field(300).default(""),
  phone: field(40).regex(/^[+\d().\s-]*$/).default(""),
  layout: z.custom<Layout>((value) => layouts.some((layout) => layout.id === value)).optional(),
  currency: z.string().refine((value) => optionsCurrency.includes(value)).default("TND"),
  description: field(1200).default(""),
  photo: venuePhotoSchema.default(""),
  menuItems: z.array(draftMenuRow).max(MAX_MENU_DRAFT_ROWS).default([]),
  kind: z.enum(["restaurant", "cafe"]),
  language: VenueLanguageSchema.optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  governorate: field(80).nullable().optional(),
  city: field(120).nullable().optional(),
  placeId: field(200).nullable().optional(),
  mapsCid: field(64).nullable().optional(),
  cid: field(64).nullable().optional(),
  mapsFtid: field(128).nullable().optional(),
  featureId: field(128).nullable().optional(),
  websiteUrl: optionalSafeHttpsUrl,
  instagramUrl: optionalSafeHttpsUrl,
  tiktokUrl: optionalSafeHttpsUrl,
  facebookUrl: optionalSafeHttpsUrl,
  socialLinks: socialLinksInputSchema,
  rating: z.number().min(0).max(5).nullable().optional(),
  reviewCount: z.number().int().min(0).max(10_000_000).nullable().optional(),
  hours: z.array(OpeningHoursEntrySchema).max(21).optional(),
  hoursJson: z.string().max(8000).nullable().optional(),
  dedupeKey: field(300).nullable().optional(),
  sourceMetadataJson: z.string().max(32_000).nullable().optional(),
});

const settingsSchema = z.object({
  slug: slugSchema,
  name: field(120).min(2),
  source: field(2048),
  description: field(1200),
  address: field(300),
  phone: field(40).regex(/^[+\d().\s-]*$/),
  photo: venuePhotoSchema,
  currency: z.string().refine((value) => optionsCurrency.includes(value)),
  timezone: z.string().refine((value) => optionsTimezone.includes(value)),
  theme: z.enum(["olive", "clay", "ink"]),
  days: z.array(z.number().int().min(0).max(dayNames.length - 1)).max(7),
  open: z.string(),
  close: z.string(),
  duration: z.number().int().min(30).max(240),
  booking: z.boolean(),
  language: VenueLanguageSchema.optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  governorate: field(80).nullable().optional(),
  city: field(120).nullable().optional(),
  placeId: field(200).nullable().optional(),
  mapsCid: field(64).nullable().optional(),
  cid: field(64).nullable().optional(),
  mapsFtid: field(128).nullable().optional(),
  featureId: field(128).nullable().optional(),
  websiteUrl: optionalSafeHttpsUrl,
  instagramUrl: optionalSafeHttpsUrl,
  tiktokUrl: optionalSafeHttpsUrl,
  facebookUrl: optionalSafeHttpsUrl,
  socialLinks: socialLinksInputSchema,
  rating: z.number().min(0).max(5).nullable().optional(),
  reviewCount: z.number().int().min(0).max(10_000_000).nullable().optional(),
  hours: z.array(OpeningHoursEntrySchema).max(21).optional(),
  hoursJson: z.string().max(8000).nullable().optional(),
  dedupeKey: field(300).nullable().optional(),
  sourceMetadataJson: z.string().max(32_000).nullable().optional(),
});

const designSchema = z.object({
  layout: z.string().refine((value) => layouts.some((layout) => layout.id === value)),
  font: z.string().refine((value) => typography.some((font) => font.id === value)),
  accent: z.string().regex(/^(#[0-9a-f]{6})?$/i),
  headline: field(110),
  cta: field(28),
  logo: z.string().max(150_000).regex(/^(data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+)?$/),
  showMenu: z.boolean(),
  showVisit: z.boolean(),
});

const serviceSchema = z.object({ qrService: z.boolean(), waitlist: z.boolean() });

const menuSchema = z
  .object({
    slug: slugSchema,
    id: idSchema.optional(),
    name: field(200).min(1),
    category: field(100).min(1),
    details: field(500).default(""),
    price: z.number().int().min(0).max(999_999_999).optional(),
    priceMillimes: z.number().int().min(0).max(999_999_999).nullable().optional(),
    available: z.boolean().optional(),
    featured: z.boolean().optional(),
    photo: dishPhotoSchema.optional(),
    tags: z
      .array(z.string().refine((value) => dietaryTags.some((tag) => tag.id === value)))
      .max(dietaryTags.length)
      .optional(),
    variants: z.array(MenuVariantSchema).max(20).optional(),
    variantsJson: z.string().max(8000).nullable().optional(),
    confidence: z.number().min(0).max(1).nullable().optional(),
    sortOrder: z.number().int().min(0).max(10_000).optional(),
    sort_order: z.number().int().min(0).max(10_000).optional(),
  })
  .refine((row) => row.price !== undefined || row.priceMillimes !== undefined, {
    message: "Menu item must include a valid price.",
  });

const tableSchema = z.object({
  slug: slugSchema,
  id: idSchema.optional(),
  name: field(36).min(1),
  area: field(50).min(1),
  seats: z.number().int().min(1).max(24),
  enabled: z.boolean(),
});

function reply(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
}

function error(message: string, status = 400) {
  return reply({ error: message }, status);
}

export async function GET(request: Request) {
  const user = await getVitrineUser();
  if (!user) return error("Sign in to open your dashboard.", 401);
  const query = new URL(request.url).searchParams;
  const slug = query.get("slug");
  if (!slug) return reply({ venues: await listVenues(user.userId) });
  const venue = await ownVenue(user.userId, slug);
  if (!venue) return error("Business not found.", 404);
  const date = query.get("date") ?? localNow(venue.timezone).date;
  if (!validDate(date)) return error("Choose a valid date.");
  return reply(await getWorkspace(venue, date));
}

export async function POST(request: Request) {
  if (!checkOrigin(request)) return error("Invalid request origin.", 403);
  const user = await getVitrineUser();
  if (!user) return error("Sign in to manage a business.", 401);
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES) {
    return error("The upload is too large.", 413);
  }
  const raw = await request.text().catch(() => "");
  if (raw.length > MAX_BODY_BYTES) {
    return error("The upload is too large.", 413);
  }
  let payload: Record<string, unknown> | null = null;
  try {
    const parsedJson = JSON.parse(raw) as unknown;
    if (parsedJson && typeof parsedJson === "object" && !Array.isArray(parsedJson)) {
      payload = parsedJson as Record<string, unknown>;
    }
  } catch {
    payload = null;
  }
  if (!payload) return error("Invalid request.");

  const db = database();
  if (payload.action === "create") {
    const parsed = createSchema.safeParse(payload);
    if (!parsed.success) return error("Enter a business name and select a type.");
    const d = parsed.data;
    let source: string;
    try {
      source = draftSource(d.source);
    } catch (problem) {
      return error((problem as Error).message);
    }

    if (
      d.sourceMetadataJson !== undefined &&
      d.sourceMetadataJson !== null &&
      !isValidJsonObjectString(d.sourceMetadataJson)
    ) {
      return error("Invalid source metadata JSON.");
    }

    let resolvedHours: OpeningHoursEntry[] | null = null;
    if (d.hours && d.hours.length > 0) {
      resolvedHours = d.hours;
    } else if (d.hoursJson) {
      resolvedHours = parseValidHoursJson(d.hoursJson);
      if (!resolvedHours) return error("Invalid opening hours JSON.");
    }
    const hoursJsonStr = resolvedHours ? JSON.stringify(resolvedHours) : null;
    const schedule = deriveLegacySchedule(resolvedHours);

    const detectedLoc = detectTunisiaLocation({
      address: d.address,
      text: `${d.name} ${d.description}`,
      latitude: d.latitude ?? undefined,
      longitude: d.longitude ?? undefined,
    });
    const governorate = (d.governorate?.trim() || detectedLoc.governorate || null);
    const city = (d.city?.trim() || detectedLoc.city || null);

    const language: VenueLanguage =
      d.language ??
      detectLanguage(
        [d.name, d.description, d.address].filter(Boolean).join(" "),
      );

    const mapsCid = d.mapsCid ?? d.cid ?? null;
    const mapsFtid = d.mapsFtid ?? d.featureId ?? null;
    const websiteUrl = d.websiteUrl ?? d.socialLinks?.website ?? null;
    const instagramUrl = d.instagramUrl ?? d.socialLinks?.instagram ?? null;
    const tiktokUrl = d.tiktokUrl ?? d.socialLinks?.tiktok ?? null;
    const facebookUrl = d.facebookUrl ?? d.socialLinks?.facebook ?? null;

    const computedKeys = computeDedupeKeys({
      name: d.name,
      placeId: d.placeId ?? undefined,
      cid: mapsCid ?? undefined,
      featureId: mapsFtid ?? undefined,
      phone: d.phone || undefined,
      latitude: d.latitude ?? undefined,
      longitude: d.longitude ?? undefined,
      socialLinks: {
        ...(websiteUrl ? { website: websiteUrl } : {}),
        ...(instagramUrl ? { instagram: instagramUrl } : {}),
        ...(tiktokUrl ? { tiktok: tiktokUrl } : {}),
        ...(facebookUrl ? { facebook: facebookUrl } : {}),
      },
    });
    const dedupeKey = d.dedupeKey?.trim() || computedKeys[0] || null;

    const stem =
      d.name
        .toLowerCase()
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 45)
        .replace(/-$/, "") || "business";
    const id = crypto.randomUUID();
    const slug = stem === DEMO_VENUE.slug ? `${stem}-${id.slice(0, 8)}` : stem;
    const design = draftVenueDesign(d.layout ?? "courtyard", language === "fr");

    const items: Array<{
      id: string;
      name: string;
      category: string;
      details: string;
      price: number;
      available: number;
      tags: string;
      photo: string;
      featured: number;
      variants_json: string | null;
      confidence: number | null;
      sort_order: number;
    }> = [];

    for (let idx = 0; idx < d.menuItems.length; idx++) {
      const row = d.menuItems[idx];
      let variantsJson: string | null = null;
      if (row.variants && row.variants.length > 0) {
        variantsJson = JSON.stringify(row.variants);
      } else if (row.variantsJson) {
        const parsedVars = parseValidVariantsJson(row.variantsJson);
        if (!parsedVars) return error("Invalid menu variants JSON.");
        variantsJson = parsedVars.length > 0 ? JSON.stringify(parsedVars) : null;
      }
      items.push({
        id: crypto.randomUUID(),
        name: row.name,
        category: row.category || "Menu",
        details: row.details ?? "",
        price: row.price ?? row.priceMillimes ?? 0,
        available: Number(row.available ?? true),
        tags: row.tags ? [...new Set(row.tags)].join(",") : "",
        photo: row.photo ?? "",
        featured: Number(row.featured ?? false),
        variants_json: variantsJson,
        confidence: row.confidence ?? null,
        sort_order: row.sortOrder ?? row.sort_order ?? idx,
      });
    }

    async function create(candidate: string) {
      const venueStmt = db
        .prepare(
          `INSERT INTO venues (
            id, owner, slug, name, kind, source, address, phone, description, photo,
            booking, design, theme, days, open, close, currency,
            latitude, longitude, governorate, city, place_id, maps_cid, maps_ftid,
            website_url, instagram_url, tiktok_url, facebook_url,
            rating, review_count, hours_json, language, dedupe_key, source_metadata_json
          ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(slug) DO NOTHING`,
        )
        .bind(
          id,
          user!.userId,
          candidate,
          d.name,
          d.kind,
          source,
          d.address,
          d.phone,
          d.description,
          d.photo,
          Number(d.kind === "restaurant"),
          JSON.stringify(design),
          "olive",
          schedule.days,
          schedule.open,
          schedule.close,
          d.currency,
          d.latitude ?? null,
          d.longitude ?? null,
          governorate,
          city,
          d.placeId ?? null,
          mapsCid,
          mapsFtid,
          websiteUrl,
          instagramUrl,
          tiktokUrl,
          facebookUrl,
          d.rating ?? null,
          d.reviewCount ?? null,
          hoursJsonStr,
          language,
          dedupeKey,
          d.sourceMetadataJson ?? null,
        );

      if (!items.length) return (await venueStmt.run()).meta.changes;
      const dishesStmt = db
        .prepare(
          `INSERT INTO menu (
            id, venue, name, category, details, price, available, tags, photo, featured,
            variants_json, confidence, sort_order
          )
          SELECT
            json_extract(item.value, '$.id'),
            venues.id,
            json_extract(item.value, '$.name'),
            json_extract(item.value, '$.category'),
            json_extract(item.value, '$.details'),
            json_extract(item.value, '$.price'),
            json_extract(item.value, '$.available'),
            json_extract(item.value, '$.tags'),
            json_extract(item.value, '$.photo'),
            json_extract(item.value, '$.featured'),
            json_extract(item.value, '$.variants_json'),
            json_extract(item.value, '$.confidence'),
            json_extract(item.value, '$.sort_order')
          FROM venues JOIN json_each(?) AS item WHERE venues.id=?`,
        )
        .bind(JSON.stringify(items), id);
      const [result] = await db.batch([venueStmt, dishesStmt]);
      return result.meta.changes;
    }

    if (await create(slug)) return reply({ slug }, 201);
    const uniqueSlug = `${stem}-${id.slice(0, 8)}`;
    if (await create(uniqueSlug)) return reply({ slug: uniqueSlug }, 201);
    return error("This draft could not be saved. Try again.", 409);
  }

  const slug = slugSchema.safeParse(payload.slug);
  if (!slug.success) return error("Business not found.", 404);
  const venue = await ownVenue(user.userId, slug.data);
  if (!venue) return error("Business not found.", 404);

  switch (payload.action) {
    case "settings": {
      const parsed = settingsSchema.safeParse(payload);
      if (!parsed.success) return error("Review the business details and service hours.");
      const d = parsed.data;
      let source: string;
      try {
        source = d.source === venue.source ? venue.source : draftSource(d.source);
      } catch (problem) {
        return error((problem as Error).message);
      }
      const open = toMinutes(d.open);
      const close = toMinutes(d.close);
      if (open < 0 || close < 0 || close - open < d.duration) {
        return error("Service hours must fit at least one reservation duration.");
      }

      if (
        d.sourceMetadataJson !== undefined &&
        d.sourceMetadataJson !== null &&
        !isValidJsonObjectString(d.sourceMetadataJson)
      ) {
        return error("Invalid source metadata JSON.");
      }

      let nextHoursJson: string | null = venue.hours_json ?? null;
      if (d.hours !== undefined) {
        nextHoursJson = d.hours.length > 0 ? JSON.stringify(d.hours) : null;
      } else if (d.hoursJson !== undefined) {
        if (d.hoursJson === null || d.hoursJson === "") {
          nextHoursJson = null;
        } else {
          const validHours = parseValidHoursJson(d.hoursJson);
          if (!validHours) return error("Invalid opening hours JSON.");
          nextHoursJson = JSON.stringify(validHours);
        }
      }

      const nextLatitude = d.latitude !== undefined ? d.latitude : (venue.latitude ?? null);
      const nextLongitude = d.longitude !== undefined ? d.longitude : (venue.longitude ?? null);
      const nextGovernorate =
        d.governorate !== undefined ? (d.governorate || null) : (venue.governorate ?? null);
      const nextCity = d.city !== undefined ? (d.city || null) : (venue.city ?? null);
      const nextPlaceId = d.placeId !== undefined ? (d.placeId || null) : (venue.place_id ?? null);
      const incomingCid = d.mapsCid !== undefined ? d.mapsCid : d.cid;
      const nextMapsCid = incomingCid !== undefined ? (incomingCid || null) : (venue.maps_cid ?? null);
      const incomingFtid = d.mapsFtid !== undefined ? d.mapsFtid : d.featureId;
      const nextMapsFtid = incomingFtid !== undefined ? (incomingFtid || null) : (venue.maps_ftid ?? null);

      const incomingWebsite = d.websiteUrl !== undefined ? d.websiteUrl : d.socialLinks?.website;
      const nextWebsiteUrl = incomingWebsite !== undefined ? incomingWebsite : (venue.website_url ?? null);
      const incomingInstagram = d.instagramUrl !== undefined ? d.instagramUrl : d.socialLinks?.instagram;
      const nextInstagramUrl = incomingInstagram !== undefined ? incomingInstagram : (venue.instagram_url ?? null);
      const incomingTiktok = d.tiktokUrl !== undefined ? d.tiktokUrl : d.socialLinks?.tiktok;
      const nextTiktokUrl = incomingTiktok !== undefined ? incomingTiktok : (venue.tiktok_url ?? null);
      const incomingFacebook = d.facebookUrl !== undefined ? d.facebookUrl : d.socialLinks?.facebook;
      const nextFacebookUrl = incomingFacebook !== undefined ? incomingFacebook : (venue.facebook_url ?? null);

      const nextRating = d.rating !== undefined ? d.rating : (venue.rating ?? null);
      const nextReviewCount = d.reviewCount !== undefined ? d.reviewCount : (venue.review_count ?? null);
      const nextLanguage: VenueLanguage = d.language ?? venue.language ?? "fr";
      const nextDedupeKey = d.dedupeKey !== undefined ? (d.dedupeKey || null) : (venue.dedupe_key ?? null);
      const nextSourceMetadata =
        d.sourceMetadataJson !== undefined
          ? d.sourceMetadataJson
          : (venue.source_metadata_json ?? null);

      await db
        .prepare(
          `UPDATE venues SET
            name=?, source=?, description=?, address=?, phone=?, photo=?, currency=?, timezone=?,
            theme=?, days=?, open=?, close=?, duration=?, booking=?,
            latitude=?, longitude=?, governorate=?, city=?, place_id=?, maps_cid=?, maps_ftid=?,
            website_url=?, instagram_url=?, tiktok_url=?, facebook_url=?,
            rating=?, review_count=?, hours_json=?, language=?, dedupe_key=?, source_metadata_json=?
          WHERE id=?`,
        )
        .bind(
          d.name,
          source,
          d.description,
          d.address,
          d.phone,
          d.photo,
          d.currency,
          d.timezone,
          d.theme,
          [...new Set(d.days)].sort().join(","),
          open,
          close,
          d.duration,
          Number(d.booking),
          nextLatitude,
          nextLongitude,
          nextGovernorate,
          nextCity,
          nextPlaceId,
          nextMapsCid,
          nextMapsFtid,
          nextWebsiteUrl,
          nextInstagramUrl,
          nextTiktokUrl,
          nextFacebookUrl,
          nextRating,
          nextReviewCount,
          nextHoursJson,
          nextLanguage,
          nextDedupeKey,
          nextSourceMetadata,
          venue.id,
        )
        .run();
      return reply({ ok: true });
    }
    case "design": {
      const parsed = designSchema.safeParse(payload.design);
      if (!parsed.success) return error("Review the design settings and logo size.");
      await db
        .prepare("UPDATE venues SET design=? WHERE id=?")
        .bind(JSON.stringify(parsed.data), venue.id)
        .run();
      return reply({ ok: true });
    }
    case "service-settings": {
      const parsed = serviceSchema.safeParse(payload);
      if (!parsed.success) return error("Review the guest service settings.");
      await db
        .prepare("UPDATE venues SET qr_service=?, waitlist=? WHERE id=?")
        .bind(Number(parsed.data.qrService), Number(parsed.data.waitlist), venue.id)
        .run();
      return reply({ ok: true });
    }
    case "publish": {
      const publish = payload.published === true;
      if (publish && !venue.description) {
        return error("Add a short description in Business settings before publishing.");
      }
      await db
        .prepare("UPDATE venues SET published=? WHERE id=?")
        .bind(Number(publish), venue.id)
        .run();
      return reply({ ok: true });
    }
    case "menu": {
      const parsed = menuSchema.safeParse(payload);
      if (!parsed.success) return error("Enter a menu item name, category, and valid price.");
      const d = parsed.data;
      const effectivePrice = d.price ?? d.priceMillimes ?? 0;
      const labels = d.tags ? [...new Set(d.tags)].join(",") : null;

      const hasVariants = d.variants !== undefined || d.variantsJson !== undefined;
      let resolvedVariantsJson: string | null = null;
      if (d.variants !== undefined) {
        resolvedVariantsJson = d.variants.length > 0 ? JSON.stringify(d.variants) : null;
      } else if (d.variantsJson !== undefined) {
        if (d.variantsJson === null || d.variantsJson === "") {
          resolvedVariantsJson = null;
        } else {
          const parsedVars = parseValidVariantsJson(d.variantsJson);
          if (!parsedVars) return error("Invalid menu variants JSON.");
          resolvedVariantsJson = parsedVars.length > 0 ? JSON.stringify(parsedVars) : null;
        }
      }

      const hasConfidence = d.confidence !== undefined;
      const resolvedSortOrder = d.sortOrder ?? d.sort_order;

      if (d.id) {
        const result = await db
          .prepare(
            `UPDATE menu SET
              name=?, category=?, details=?, price=?,
              available=COALESCE(?,available),
              tags=COALESCE(?,tags),
              featured=COALESCE(?,featured),
              photo=COALESCE(?,photo),
              variants_json=CASE WHEN ?=1 THEN ? ELSE variants_json END,
              confidence=CASE WHEN ?=1 THEN ? ELSE confidence END,
              sort_order=COALESCE(?,sort_order)
            WHERE id=? AND venue=?`,
          )
          .bind(
            d.name,
            d.category,
            d.details,
            effectivePrice,
            d.available === undefined ? null : Number(d.available),
            labels,
            d.featured === undefined ? null : Number(d.featured),
            d.photo ?? null,
            Number(hasVariants),
            resolvedVariantsJson,
            Number(hasConfidence),
            d.confidence ?? null,
            resolvedSortOrder ?? null,
            d.id,
            venue.id,
          )
          .run();
        if (!result.meta.changes) return error("Menu item not found.", 404);
      } else {
        await db
          .prepare(
            `INSERT INTO menu (
              id, venue, name, category, details, price, available, tags, photo, featured,
              variants_json, confidence, sort_order
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          )
          .bind(
            crypto.randomUUID(),
            venue.id,
            d.name,
            d.category,
            d.details,
            effectivePrice,
            Number(d.available ?? true),
            labels ?? "",
            d.photo ?? "",
            Number(d.featured ?? false),
            resolvedVariantsJson,
            d.confidence ?? null,
            resolvedSortOrder ?? 0,
          )
          .run();
      }
      return reply({ ok: true });
    }
    case "menu-availability": {
      const id = idSchema.safeParse(payload.id);
      if (!id.success || typeof payload.available !== "boolean") {
        return error("Invalid menu item.");
      }
      const result = await db
        .prepare("UPDATE menu SET available=? WHERE id=? AND venue=?")
        .bind(Number(payload.available), id.data, venue.id)
        .run();
      return result.meta.changes ? reply({ ok: true }) : error("Menu item not found.", 404);
    }
    case "remove-menu": {
      const id = idSchema.safeParse(payload.id);
      if (!id.success) return error("Menu item not found.", 404);
      const result = await db
        .prepare("DELETE FROM menu WHERE id=? AND venue=?")
        .bind(id.data, venue.id)
        .run();
      return result.meta.changes ? reply({ ok: true }) : error("Menu item not found.", 404);
    }
    case "table": {
      const parsed = tableSchema.safeParse(payload);
      if (!parsed.success) {
        return error("Enter a table name, section, and seat count between 1 and 24.");
      }
      const { id, name, area, seats, enabled } = parsed.data;
      if (id) {
        const result = await db
          .prepare("UPDATE venue_tables SET name=?, area=?, seats=?, enabled=? WHERE id=? AND venue=?")
          .bind(name, area, seats, Number(enabled), id, venue.id)
          .run();
        if (!result.meta.changes) return error("Table not found.", 404);
      } else {
        await db
          .prepare("INSERT INTO venue_tables (id, venue, name, area, seats, enabled) VALUES (?,?,?,?,?,?)")
          .bind(crypto.randomUUID(), venue.id, name, area, seats, Number(enabled))
          .run();
      }
      return reply({ ok: true });
    }
    case "reservation-status": {
      const id = idSchema.safeParse(payload.id);
      const status = z.enum(["seated", "completed", "cancelled"]).safeParse(payload.status);
      if (!id.success || !status.success) return error("Invalid reservation status.");
      const result = await db
        .prepare(
          `UPDATE reservations SET status=? WHERE id=? AND venue=? AND (
            (status='confirmed' AND ? IN ('seated','cancelled')) OR
            (status='seated' AND ? IN ('completed','cancelled'))
          )`,
        )
        .bind(status.data, id.data, venue.id, status.data, status.data)
        .run();
      return result.meta.changes
        ? reply({ ok: true })
        : error("The reservation has already changed. Refresh and try again.", 409);
    }
    default:
      return error("Unknown workspace action.");
  }
}
