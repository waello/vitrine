import { z } from "zod";
import { getVitrineUser } from "../../vitrine-auth";
import { chooseStarts, validDate, walkInTime } from "../../../lib/vitrine";
import { checkOrigin, getSlots, getVenue, insertBooking, ownVenue } from "../../../lib/vitrine-db";

export const dynamic = "force-dynamic";

const requestSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]{1,65}$/), date: z.string().refine(validDate), party: z.coerce.number().int().min(1).max(24),
  channel: z.enum(["website", "phone", "walk-in"]).default("website"),
});
const bookSchema = requestSchema.extend({
  start: z.number().int().min(0).max(1439), name: z.string().trim().min(1).max(85),
  contact: z.string().trim().max(36).regex(/^[+\d().\s-]*$/),
  id: z.string().uuid(), table: z.string().uuid().optional(),
});

function send(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
}

async function venueFor(slug: string, channel: string) {
  if (channel === "website") {
    const venue = await getVenue(slug);
    return venue?.booking ? venue : null;
  }
  const user = await getVitrineUser();
  return user ? ownVenue(user.userId, slug) : null;
}

export async function GET(request: Request) {
  const parsed = requestSchema.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return send({ error: "Choose a valid date and party size." }, 400);
  const { slug, date, party, channel } = parsed.data;
  const venue = await venueFor(slug, channel);
  if (!venue) return send({ error: "Online reservations are unavailable." }, 404);
  const slots = await getSlots(venue, date, party, channel);
  return send({ slots: channel === "website" ? slots.map(({ start }) => ({ start })) : slots });
}

export async function POST(request: Request) {
  if (!checkOrigin(request)) return send({ error: "Invalid request origin." }, 403);
  if (Number(request.headers.get("content-length")) > 8192) return send({ error: "Reservation is too large." }, 413);
  const parsed = bookSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return send({ error: "Check the reservation details and try again." }, 400);
  const booking = parsed.data;
  const { slug, channel, date, start, contact, id } = booking;
  if (channel === "website" && contact.replace(/\D/g, "").length < 6) return send({ error: "Enter a valid phone number." }, 400);
  const venue = await venueFor(slug, channel);
  if (!venue) return send({ error: "Reservations are unavailable for this business." }, 404);
  const current = channel === "walk-in" ? walkInTime(venue, date) : null;
  const isWalkIn = current !== null && start >= venue.open && start <= current && current - start <= 5;
  if (!isWalkIn && !chooseStarts(venue, date).includes(start)) return send({ error: "Choose one of the available reservation times." }, 409);
  if (venue.id === "demo") {
    if (!(await getSlots(venue, date, booking.party)).some(slot => slot.start === start)) return send({ error: "Choose an available party size." }, 409);
    return send({ id, demo: true }, 201);
  }
  const saved = await insertBooking(venue, { ...booking, table: channel === "website" ? "" : booking.table ?? "" });
  return saved
    ? send({ id: saved.id }, 201)
    : send({ error: "That table was just taken. Pick another time or table." }, 409);
}
