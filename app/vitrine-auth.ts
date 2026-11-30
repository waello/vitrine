import { env } from "cloudflare:workers";
import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { database } from "../lib/vitrine-db";
import { accountReturnPath } from "../lib/vitrine-auth-input";

export type VitrineUser = { userId: string; email: string; role: "user" | "admin" };
const cookie = "__Host-vitrine_session";
const sessionSeconds = 7 * 24 * 3600;
const settings = { N: 32768, r: 8, p: 3, maxmem: 48 * 1024 * 1024 };

export function adminEmail() { return (env.VITRINE_ADMIN_EMAIL ?? "").trim().toLowerCase(); }

export function adminSetupEnabled() {
  return Boolean(adminEmail() && /^[a-f0-9]{64}$/.test(env.VITRINE_ADMIN_SETUP_HASH ?? "") &&
    Number(env.VITRINE_ADMIN_SETUP_EXPIRES) > Date.now());
}

export function adminSetupAllowed(email: string, code: unknown) {
  if (!adminSetupEnabled() || email !== adminEmail() || typeof code !== "string") return false;
  const supplied = code.trim();
  if (!/^[A-Za-z0-9_-]{32,100}$/.test(supplied)) return false;
  return timingSafeEqual(Buffer.from(digest(supplied), "hex"), Buffer.from(env.VITRINE_ADMIN_SETUP_HASH!, "hex"));
}

export async function getVitrineUser(): Promise<VitrineUser | null> {
  const token = (await cookies()).get(cookie)?.value;
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  return database().prepare(`
    SELECT a.id AS userId, a.email, a.role FROM accounts a JOIN account_sessions s ON a.id=s.account
    WHERE s.token_hash=? AND s.expires_at>? AND a.disabled=0
  `).bind(digest(token), Date.now()).first<VitrineUser>();
}

export function loginPath(path: string) {
  return "/login?" + new URLSearchParams({ return_to: accountReturnPath(path) });
}

export async function requireVitrineUser(path: string) {
  const user = await getVitrineUser();
  if (user) return user;
  redirect(loginPath(path));
}

function digest(value: string) { return createHash("sha256").update(value).digest("hex"); }

function derive(secret: string, salt: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(secret, salt, 32, settings, (error, key) => error ? reject(error) : resolve(key));
  });
}

export async function hashPassword(password: string) {
  const salt = randomBytes(16);
  return "scrypt-v1:" + salt.toString("hex") + ":" + (await derive(password, salt)).toString("hex");
}

export async function matchesPassword(password: string, stored = "") {
  const match = /^scrypt-v1:([a-f0-9]{32}):([a-f0-9]{64})$/.exec(stored);
  const salt = Buffer.from(match?.[1] ?? "00".repeat(16), "hex");
  const expected = Buffer.from(match?.[2] ?? "00".repeat(32), "hex");
  const verified = timingSafeEqual(await derive(password, salt), expected);
  return Boolean(match && verified);
}

export async function sessionHeader(account: string) {
  const token = randomBytes(32).toString("hex");
  const now = Date.now();
  const db = database();
  await db.batch([
    db.prepare("DELETE FROM account_sessions WHERE account=? AND expires_at<=?").bind(account, now),
    db.prepare("INSERT INTO account_sessions (token_hash, account, expires_at) VALUES (?,?,?)")
      .bind(digest(token), account, now + sessionSeconds * 1000),
  ]);
  return `${cookie}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${sessionSeconds}`;
}

export async function revokeSession() {
  const token = (await cookies()).get(cookie)?.value;
  if (token && /^[a-f0-9]{64}$/.test(token)) await database().prepare("DELETE FROM account_sessions WHERE token_hash=?").bind(digest(token)).run();
  return `${cookie}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}

export async function authRateAllowed(action: string, email: string, ip: string) {
  const now = Date.now();
  const emailWindow = 15 * 60 * 1000;
  const ipWindow = 60 * 60 * 1000;
  const isLogin = action === "login";
  const constraints = [
    { key: `${action}:email:${email}`, duration: emailWindow, limit: isLogin ? 7 : 4 },
    { key: `${action}:client:${ip}`, duration: ipWindow, limit: isLogin ? 45 : 16 },
  ];
  const db = database();
  const results = await db.batch(constraints.map(({ key, duration }) => db.prepare(`
    INSERT INTO account_throttle (bucket, count, expires_at) VALUES (?,1,?)
    ON CONFLICT(bucket) DO UPDATE SET count=CASE WHEN expires_at<=? THEN 1 ELSE count+1 END,
      expires_at=CASE WHEN expires_at<=? THEN excluded.expires_at ELSE expires_at END
    RETURNING count
  `).bind(digest(key), now + duration, now, now)));
  if (Math.random() < .01) await db.prepare("DELETE FROM account_throttle WHERE expires_at<=?").bind(now).run();
  return results.every((result,i) => Number((result.results[0] as {count:number}).count) <= constraints[i].limit);
}
