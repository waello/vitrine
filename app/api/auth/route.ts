import { z } from "zod";
import { checkOrigin, database } from "../../../lib/vitrine-db";
import { accountReturnPath, maximumPasswordLength, minimumPasswordLength } from "../../../lib/vitrine-auth-input";
import { adminEmail, adminSetupAllowed, authRateAllowed, hashPassword, matchesPassword, revokeSession, sessionHeader } from "../../vitrine-auth";

export const dynamic = "force-dynamic";
const emailSchema = z.string().trim().toLowerCase().email().max(254);
const passwordSchema = z.string().min(minimumPasswordLength).max(maximumPasswordLength);

function respond(data: unknown, status = 200, session?: string) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store", ...(session && { "Set-Cookie": session }) } });
}

export async function POST(request: Request) {
  if (!checkOrigin(request)) return respond({ error: "Open this page in Vitrine and try again." }, 403);
  if (Number(request.headers.get("content-length")) > 4096) return respond({ error: "Request too large." }, 413);
  const raw = await request.text();
  if (raw.length > 4096) return respond({ error: "Request too large." }, 413);
  let value;
  try { value = JSON.parse(raw) as Record<string, unknown> | null; } catch { return respond({ error: "Check your details and try again." }, 400); }
  if (value?.action === "logout") return respond({ ok: true, next: "/" }, 200, await revokeSession());
  const action = z.enum(["login", "register", "activate"]).safeParse(value?.action);
  const suppliedPassword = z.string().min(1).max(maximumPasswordLength).safeParse(value?.password);
  if (!action.success || !value || !suppliedPassword.success) return respond({ error: "Check your details and try again." }, 400);
  const email = emailSchema.safeParse(value.email);
  if (!email.success) return respond({ error: "Enter a valid email." }, 400);
  if (!await authRateAllowed(action.data, email.data, request.headers.get("cf-connecting-ip") ?? "unknown")) {
    return respond({ error: "Too many attempts. Please try again later." }, 429);
  }

  const db = database();
  const password = suppliedPassword.data;
  let account: { id: string; role: string };
  if (action.data === "login") {
    const existing = await db.prepare("SELECT id, password, role, disabled FROM accounts WHERE email=?").bind(email.data)
      .first<{ id: string; password: string; role: string; disabled: number }>();
    const matches = await matchesPassword(password, existing?.password);
    if (!existing || !matches || existing.disabled) return respond({ error: "Email or password is incorrect." }, 401);
    account = existing;
  } else {
    if (!passwordSchema.safeParse(password).success) return respond({ error: `Use at least ${minimumPasswordLength} characters for your password.` }, 400);
    if (action.data === "register" && email.data === adminEmail()) return respond({ error: "This account is reserved for the site owner. Use the admin setup link." }, 409);
    const activating = action.data === "activate";
    if (activating && !adminSetupAllowed(email.data, value.setupCode)) {
      return respond({ error: "Check the admin email and setup code, then try again." }, 403);
    }
    const existing = await db.prepare("SELECT id FROM accounts WHERE email=?").bind(email.data).first();
    if (existing) return respond({ error: "An account already uses these details. Sign in to continue." }, 409);
    account = { id: crypto.randomUUID(), role: activating ? "admin" : "user" };
    const secret = await hashPassword(password);
    const created = await db.prepare("INSERT INTO accounts (id,email,password,role,created_at) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING")
      .bind(account.id, email.data, secret, account.role, Date.now()).run();
    if (!created.meta.changes) return respond({ error: "An account already uses these details. Sign in to continue." }, 409);
  }
  const admin = account.role === "admin";
  const requested = accountReturnPath(value.returnTo, admin ? "/admin" : "/dashboard");
  const next = !admin && /^\/admin(?:[?#]|$)/.test(requested) ? "/dashboard" : requested;
  return respond({ ok: true, next }, 200, await sessionHeader(account.id));
}
