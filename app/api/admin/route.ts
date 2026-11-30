import { z } from "zod";
import { checkOrigin, database } from "../../../lib/vitrine-db";
import { getVitrineUser } from "../../vitrine-auth";

const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("access"), accountId: z.string().min(1).max(128), enabled: z.boolean() }),
  z.object({ action: z.literal("unpublish"), slug: z.string().min(1).max(128) }),
]);

function respond(data: unknown, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  if (!checkOrigin(request)) return respond({ error: "Open the admin page and try again." }, 403);
  const admin = await getVitrineUser();
  if (admin?.role !== "admin") return respond({ error: "Admin access required." }, 403);
  const parsed = command.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return respond({ error: "Choose a valid account or website." }, 400);
  const db = database();
  const change = parsed.data;

  if (change.action === "unpublish") {
    const result = await db.prepare("UPDATE venues SET published=0 WHERE slug=?").bind(change.slug).run();
    return result.meta.changes ? respond({ ok: true }) : respond({ error: "Website not found." }, 404);
  }

  const update = db.prepare("UPDATE accounts SET disabled=? WHERE id=? AND role='user'")
    .bind(Number(!change.enabled), change.accountId);
  const results = await db.batch(change.enabled ? [update] : [
    update,
    db.prepare(`DELETE FROM account_sessions WHERE account IN (
      SELECT id FROM accounts WHERE id=? AND role='user' AND disabled=1
    )`).bind(change.accountId),
  ]);
  return results[0].meta.changes ? respond({ ok: true }) : respond({ error: "User account not found." }, 404);
}
