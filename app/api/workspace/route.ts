import { z } from "zod";
import { getVitrineUser } from "../../vitrine-auth";
import { dayNames, dietaryTags, DEMO_VENUE, localNow, optionsCurrency, optionsTimezone, toMinutes, validDate } from "../../../lib/vitrine";
import { draftSource } from "../../../lib/vitrine-source";
import { reviewedMenuReference } from "../../../lib/vitrine-menu-references";
import { MAX_MENU_DRAFT_ROWS } from "../../../lib/vitrine-menu-import";
import { draftVenueDesign, layouts, typography, type Layout } from "../../../lib/vitrine-design";
import { checkOrigin, database, getWorkspace, listVenues, ownVenue } from "../../../lib/vitrine-db";

export const dynamic = "force-dynamic";

const slugSchema = z.string().regex(/^[a-z0-9-]{1,65}$/);
const idSchema = z.string().uuid();
const field = (max: number) => z.string().trim().max(max);
const draftPhoto = z.string().max(480000).regex(/^(?:data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/=]+)?$/);
const draftMenuRow = z.object({
  name: field(100).min(1), category: field(60).min(1), details: field(220), price: z.number().int().min(0).max(99999999),
});
const createSchema = z.object({
  name: field(75).min(2), source: field(2048), address: field(200).default(""), phone: field(36).regex(/^[+\d(). -]*$/).default(""),
  layout: z.custom<Layout>(value => layouts.some(layout => layout.id === value)).optional(),
  currency: z.string().refine(value => optionsCurrency.includes(value)).default("TND"),
  description: field(600).default(""), photo: draftPhoto.default(""), menuItems: z.array(draftMenuRow).max(MAX_MENU_DRAFT_ROWS).default([]), kind: z.enum(["restaurant", "cafe"]),
});
const settingsSchema = z.object({
  slug: slugSchema, name: field(75).min(2), source: field(2048), description: field(600), address: field(200),
  phone: field(36).regex(/^[+\d().\s-]*$/), photo: z.string().max(480000),
  currency: z.string().refine(value => optionsCurrency.includes(value)),
  timezone: z.string().refine(value => optionsTimezone.includes(value)),
  theme: z.enum(["olive", "clay", "ink"]), days: z.array(z.number().int().min(0).max(dayNames.length - 1)).max(7),
  open: z.string(), close: z.string(), duration: z.number().int().min(30).max(240), booking: z.boolean(),
});
const designSchema = z.object({
  layout: z.string().refine(value => layouts.some(layout => layout.id === value)),
  font: z.string().refine(value => typography.some(font => font.id === value)),
  accent: z.string().regex(/^(#[0-9a-f]{6})?$/i), headline: field(110), cta: field(28),
  logo: z.string().max(150000).regex(/^(data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+)?$/),
  showMenu: z.boolean(), showVisit: z.boolean(),
});
const serviceSchema = z.object({ qrService: z.boolean(), waitlist: z.boolean() });
const menuSchema = z.object({
  slug: slugSchema, id: idSchema.optional(), name: field(100).min(1), category: field(60).min(1),
  details: field(220), price: z.number().int().min(0).max(999999999),
  available: z.boolean().optional(),
  featured: z.boolean().optional(),
  photo: z.string().max(185000).regex(/^(data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/=]+)?$/).optional(),
  tags: z.array(z.string().refine(value => dietaryTags.some(tag => tag.id === value))).max(dietaryTags.length).optional(),
});
const tableSchema = z.object({
  slug: slugSchema, id: idSchema.optional(), name: field(36).min(1), area: field(50).min(1),
  seats: z.number().int().min(1).max(24), enabled: z.boolean(),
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
  if (Number(request.headers.get("content-length")) > 600000) return error("The upload is too large.", 413);
  const payload = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!payload) return error("Invalid request.");

  const db = database();
  if (payload.action === "create") {
    const parsed = createSchema.safeParse(payload);
    if (!parsed.success) return error("Enter a business name and select a type.");
    const { name, kind, address, phone, description, photo, menuItems, layout, currency } = parsed.data;
    let source: string;
    try { source = draftSource(parsed.data.source); } catch (problem) { return error((problem as Error).message); }
    const stem = name.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 45).replace(/-$/, "") || "business";
    const id = crypto.randomUUID();
    const slug = stem === DEMO_VENUE.slug ? `${stem}-${id.slice(0, 8)}` : stem;
    const reference = reviewedMenuReference(source);
    const design = draftVenueDesign(layout ?? (reference ? "bistro" : "courtyard"), Boolean(reference));
    const items = menuItems.map(item => ({ ...item, id: crypto.randomUUID() }));
    async function create(candidate: string) {
      const hours = reference?.bookingHours;
      const venue = db.prepare(`
        INSERT INTO venues (id, owner, slug, name, kind, source, address, phone, description, photo, booking, design, theme, days, open, close, currency)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(slug) DO NOTHING
      `).bind(id, user!.userId, candidate, name, kind, source, address, phone, description, photo || (reference?.maps && reference.photo) || "", Number(kind === "restaurant"),
        JSON.stringify(design), reference ? "clay" : "olive", hours?.days ?? "1,2,3,4,5,6", hours?.open ?? 720, hours?.close ?? 1320, currency);

      if (!items.length) return (await venue.run()).meta.changes;
      const dishes = db.prepare(`
        INSERT INTO menu (id, venue, name, category, details, price)
        SELECT json_extract(item.value, '$.id'), venues.id, json_extract(item.value, '$.name'),
          json_extract(item.value, '$.category'), json_extract(item.value, '$.details'), json_extract(item.value, '$.price')
        FROM venues JOIN json_each(?) AS item WHERE venues.id=?
      `).bind(JSON.stringify(items), id);
      const [result] = await db.batch([venue, dishes]);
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
      const { name, description, address, phone, photo, currency, timezone, theme, days, duration, booking } = parsed.data;
      let source: string;
      try { source = parsed.data.source === venue.source ? venue.source : draftSource(parsed.data.source); } catch (problem) { return error((problem as Error).message); }
      if (photo && !/^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/=]+$/.test(photo)) return error("Choose a JPEG, PNG, or WebP photo.");
      const open = toMinutes(parsed.data.open);
      const close = toMinutes(parsed.data.close);
      if (open < 0 || close < 0 || close - open < duration) return error("Service hours must fit at least one reservation duration.");
      await db.prepare("UPDATE venues SET name=?, source=?, description=?, address=?, phone=?, photo=?, currency=?, timezone=?, theme=?, days=?, open=?, close=?, duration=?, booking=? WHERE id=?")
        .bind(name, source, description, address, phone, photo, currency, timezone, theme, [...new Set(days)].sort().join(","), open, close, duration, Number(booking), venue.id).run();
      return reply({ ok: true });
    }
    case "design": {
      const parsed = designSchema.safeParse(payload.design);
      if (!parsed.success) return error("Review the design settings and logo size.");
      await db.prepare("UPDATE venues SET design=? WHERE id=?").bind(JSON.stringify(parsed.data), venue.id).run();
      return reply({ ok: true });
    }
    case "service-settings": {
      const parsed = serviceSchema.safeParse(payload);
      if (!parsed.success) return error("Review the guest service settings.");
      await db.prepare("UPDATE venues SET qr_service=?, waitlist=? WHERE id=?")
        .bind(Number(parsed.data.qrService), Number(parsed.data.waitlist), venue.id).run();
      return reply({ ok: true });
    }
    case "publish": {
      const publish = payload.published === true;
      if (publish && !venue.description) return error("Add a short description in Business settings before publishing.");
      await db.prepare("UPDATE venues SET published=? WHERE id=?").bind(Number(publish), venue.id).run();
      return reply({ ok: true });
    }
    case "menu": {
      const parsed = menuSchema.safeParse(payload);
      if (!parsed.success) return error("Enter a menu item name, category, and valid price.");
      const { id, name, category, details, price, available, tags, featured, photo } = parsed.data;
      const labels = tags ? [...new Set(tags)].join(",") : null;
      if (id) {
        const result = await db.prepare("UPDATE menu SET name=?, category=?, details=?, price=?, available=COALESCE(?,available), tags=COALESCE(?,tags), featured=COALESCE(?,featured), photo=COALESCE(?,photo) WHERE id=? AND venue=?")
          .bind(name, category, details, price, available === undefined ? null : Number(available), labels, featured === undefined ? null : Number(featured), photo ?? null, id, venue.id).run();
        if (!result.meta.changes) return error("Menu item not found.", 404);
      } else {
        await db.prepare("INSERT INTO menu (id, venue, name, category, details, price, available, tags, featured, photo) VALUES (?,?,?,?,?,?,?,?,?,?)")
          .bind(crypto.randomUUID(), venue.id, name, category, details, price, Number(available ?? true), labels ?? "", Number(featured ?? false), photo ?? "").run();
      }
      return reply({ ok: true });
    }
    case "menu-availability": {
      const id = idSchema.safeParse(payload.id);
      if (!id.success || typeof payload.available !== "boolean") return error("Invalid menu item.");
      const result = await db.prepare("UPDATE menu SET available=? WHERE id=? AND venue=?")
        .bind(Number(payload.available), id.data, venue.id).run();
      return result.meta.changes ? reply({ ok: true }) : error("Menu item not found.", 404);
    }
    case "remove-menu": {
      const id = idSchema.safeParse(payload.id);
      if (!id.success) return error("Menu item not found.", 404);
      const result = await db.prepare("DELETE FROM menu WHERE id=? AND venue=?").bind(id.data, venue.id).run();
      return result.meta.changes ? reply({ ok: true }) : error("Menu item not found.", 404);
    }
    case "table": {
      const parsed = tableSchema.safeParse(payload);
      if (!parsed.success) return error("Enter a table name, section, and seat count between 1 and 24.");
      const { id, name, area, seats, enabled } = parsed.data;
      if (id) {
        const result = await db.prepare("UPDATE venue_tables SET name=?, area=?, seats=?, enabled=? WHERE id=? AND venue=?")
          .bind(name, area, seats, Number(enabled), id, venue.id).run();
        if (!result.meta.changes) return error("Table not found.", 404);
      } else {
        await db.prepare("INSERT INTO venue_tables (id, venue, name, area, seats, enabled) VALUES (?,?,?,?,?,?)")
          .bind(crypto.randomUUID(), venue.id, name, area, seats, Number(enabled)).run();
      }
      return reply({ ok: true });
    }
    case "reservation-status": {
      const id = idSchema.safeParse(payload.id);
      const status = z.enum(["seated", "completed", "cancelled"]).safeParse(payload.status);
      if (!id.success || !status.success) return error("Invalid reservation status.");
      const result = await db.prepare(`
        UPDATE reservations SET status=? WHERE id=? AND venue=? AND (
          (status='confirmed' AND ? IN ('seated','cancelled')) OR
          (status='seated' AND ? IN ('completed','cancelled'))
        )
      `).bind(status.data, id.data, venue.id, status.data, status.data).run();
      return result.meta.changes ? reply({ ok: true }) : error("The reservation has already changed. Refresh and try again.", 409);
    }
    default:
      return error("Unknown workspace action.");
  }
}
