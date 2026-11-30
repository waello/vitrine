import { z } from "zod";
import { getVitrineUser } from "../../vitrine-auth";
import { checkOrigin, database, getVenue, ownVenue } from "../../../lib/vitrine-db";
import { addTableRequest, addWaitEntry, getTable, guestWaitlistOpen, serviceBoard, tableOpenForService } from "../../../lib/vitrine-service";

export const dynamic = "force-dynamic";

const slugSchema = z.string().regex(/^[a-z0-9-]{1,65}$/);
const codeSchema = z.string().regex(/^(?:t[1-4]|[0-9a-f-]{36})$/i);
const idSchema = z.string().uuid();
const entrySchema = z.object({
  name: z.string().trim().min(1).max(85),
  phone: z.string().trim().max(36).regex(/^[+\d().\s-]+$/).refine(value => {
    const normalized = value.replace(/[^\d+]/g, "");
    return /^\+?\d{6,16}$/.test(normalized);
  }),
  party: z.number().int().min(1).max(24),
});

function send(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

function failure(error: string, status = 400) {
  return send({ error }, status);
}

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const slug = slugSchema.safeParse(query.get("slug"));
  if (!slug.success) return failure("Business not found.", 404);
  const code = query.get("table");
  if (code !== null) {
    const venue = await getVenue(slug.data);
    if (!venue || !codeSchema.safeParse(code).success) return failure("Table not found.", 404);
    const table = await getTable(venue, code);
    if (!table) return failure("Table not found.", 404);
    return send({ enabled: Boolean(venue.qr_service), active: await tableOpenForService(venue, table) });
  }
  const user = await getVitrineUser();
  if (!user) return failure("Sign in to open service.", 401);
  const venue = await ownVenue(user.userId, slug.data);
  if (!venue) return failure("Business not found.", 404);
  return send(await serviceBoard(venue));
}

export async function POST(request: Request) {
  if (!checkOrigin(request)) return failure("Invalid request origin.", 403);
  if (Number(request.headers.get("content-length")) > 8192) return failure("Request too large.", 413);
  const value = await request.json().catch(() => null) as Record<string, unknown> | null;
  const slug = slugSchema.safeParse(value?.slug);
  if (!slug.success || !value) return failure("Business not found.", 404);

  if (value.action === "request-table") {
    const code = codeSchema.safeParse(value.table);
    const kind = z.enum(["server", "bill"]).safeParse(value.kind);
    if (!code.success || !kind.success) return failure("Check the table and try again.");
    const venue = await getVenue(slug.data);
    const table = venue ? await getTable(venue, code.data) : null;
    if (!venue || !table) return failure("Table not found.", 404);
    if (venue.id === "demo") return send({ ok: true, demo: true });
    return await addTableRequest(venue, table, kind.data)
      ? send({ ok: true }) : failure("Table service is available once staff have seated your party.", 409);
  }

  if (value.action === "join-waitlist") {
    const venue = await getVenue(slug.data);
    if (!venue || !(await guestWaitlistOpen(venue))) return failure("The walk-in waitlist is closed right now.", 409);
    const entry = entrySchema.safeParse(value);
    if (!entry.success) return failure("Enter your name, a phone number, and the number of guests.");
    if (venue.id === "demo") return send({ ok: true, demo: true });
    return await addWaitEntry(venue, entry.data, false)
      ? send({ ok: true }) : failure("The waitlist is full. Please contact the venue.", 409);
  }

  const user = await getVitrineUser();
  if (!user) return failure("Sign in to manage service.", 401);
  const venue = await ownVenue(user.userId, slug.data);
  if (!venue) return failure("Business not found.", 404);

  if (value.action === "add-waitlist") {
    const entry = entrySchema.safeParse(value);
    if (!entry.success) return failure("Enter the guest’s name, phone number, and party size.");
    return await addWaitEntry(venue, entry.data, true)
      ? send({ ok: true }) : failure("The waitlist is full.", 409);
  }

  const id = idSchema.safeParse(value.id);
  if (!id.success) return failure("Item not found.", 404);
  const db = database();
  if (value.action === "handle-request") {
    const result = await db.prepare("UPDATE service_requests SET handled_at=? WHERE venue=? AND id=? AND handled_at IS NULL")
      .bind(Date.now(), venue.id, id.data).run();
    return result.meta.changes ? send({ ok: true }) : failure("Request already handled or unavailable.", 409);
  }
  if (value.action === "waitlist-status") {
    const status = z.enum(["contacted", "closed"]).safeParse(value.status);
    if (!status.success) return failure("Choose a valid waitlist status.");
    const result = await db.prepare(`
      UPDATE waitlist_entries SET status=? WHERE venue=? AND id=? AND
      (status='waiting' OR (status='contacted' AND ?='closed'))
    `).bind(status.data, venue.id, id.data, status.data).run();
    return result.meta.changes ? send({ ok: true }) : failure("Waitlist entry already updated or unavailable.", 409);
  }
  return failure("Unknown service action.");
}
