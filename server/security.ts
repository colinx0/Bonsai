import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { getConnInfo } from "@hono/node-server/conninfo";
import { config, secureCookies } from "./config.ts";
import { now, one, run } from "./db.ts";
import type { User } from "../shared/types.ts";

export class HttpError extends Error {
  status: 400 | 401 | 403 | 404 | 409 | 413 | 422 | 429 | 502 | 503;
  constructor(status: HttpError["status"], message: string) {
    super(message);
    this.status = status;
  }
}

/* ---------- passwords ---------- */

const N = 2 ** 16;
const scrypt = (pw: string, salt: Buffer) =>
  new Promise<Buffer>((ok, no) =>
    scryptCb(pw.normalize("NFKC"), salt, 32, { N, r: 8, p: 1, maxmem: 128 * N * 8 * 2 }, (e, k) => (e ? no(e) : ok(k))),
  );

export async function hashPassword(pw: string) {
  const salt = randomBytes(16);
  return `${salt.toString("base64")}.${(await scrypt(pw, salt)).toString("base64")}`;
}
export async function checkPassword(pw: string, stored: string | undefined) {
  // Unknown accounts do the same work, so timing does not reveal who has one.
  const [salt, hash] = (stored ?? `${randomBytes(16).toString("base64")}.${randomBytes(32).toString("base64")}`).split(".");
  const got = await scrypt(pw, Buffer.from(salt!, "base64"));
  return timingSafeEqual(got, Buffer.from(hash!, "base64")) && stored !== undefined;
}

/* ---------- sessions ---------- */

const COOKIE = secureCookies ? "__Host-bonsai" : "bonsai";
const DAYS = 30;
const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

export function startSession(c: Context, userId: string) {
  const token = randomBytes(32).toString("base64url");
  run("DELETE FROM sessions WHERE expires < ?", now());
  run("INSERT INTO sessions VALUES (?,?,?)", hashToken(token), userId, now() + DAYS * 864e5);
  setCookie(c, COOKIE, token, { httpOnly: true, sameSite: "Strict", path: "/", secure: secureCookies, maxAge: DAYS * 86400 });
}
export function endSession(c: Context) {
  const t = getCookie(c, COOKIE);
  if (t) run("DELETE FROM sessions WHERE token_hash=?", hashToken(t));
  deleteCookie(c, COOKIE, { path: "/", secure: secureCookies });
}
export function currentUser(c: Context): User | undefined {
  const t = getCookie(c, COOKIE);
  if (!t) return;
  return one<User>(
    "SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires>?",
    hashToken(t),
    now(),
  );
}

/* ---------- request guards ---------- */

const hosts = new Set(config.origins.map((o) => new URL(o).host));

/** Blocks cross-site writes, and DNS rebinding through an unexpected Host. */
export const guardOrigin: MiddlewareHandler = async (c, next) => {
  if (!hosts.has(c.req.header("host") ?? "")) throw new HttpError(403, "This address is not allowed. Add it to APP_ORIGINS.");
  if (!["GET", "HEAD"].includes(c.req.method)) {
    if (!config.origins.includes(c.req.header("origin") ?? "")) throw new HttpError(403, "That request came from another site.");
  }
  await next();
};

const buckets = new Map<string, { n: number; reset: number }>();
setInterval(() => {
  for (const [k, b] of buckets) if (b.reset < now()) buckets.delete(k);
}, 60_000).unref();

export function limit(key: string, max: number, windowMs: number, message = "Too many tries. Wait a little and try again.") {
  const b = buckets.get(key);
  if (!b || b.reset < now()) return void buckets.set(key, { n: 1, reset: now() + windowMs });
  if (++b.n > max) throw new HttpError(429, message);
}
export const clientIp = (c: Context) => getConnInfo(c).remote.address ?? "unknown";

export const headers: MiddlewareHandler = async (c, next) => {
  await next();
  const h = c.res.headers;
  h.set(
    "Content-Security-Policy",
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob:; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  );
  h.set("X-Content-Type-Options", "nosniff");
  h.set("X-Frame-Options", "DENY");
  h.set("Referrer-Policy", "no-referrer");
  h.set("Cross-Origin-Opener-Policy", "same-origin");
  h.set("Cross-Origin-Resource-Policy", "same-origin");
  h.set("Permissions-Policy", "camera=(), geolocation=(), payment=(), microphone=(self)");
  if (secureCookies) h.set("Strict-Transport-Security", "max-age=31536000");
};
