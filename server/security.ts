import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import { getConnInfo } from "@hono/node-server/conninfo";
import { config, secureCookies } from "./config.ts";
import { now, one, run } from "./db.ts";
import { HEADERS } from "./headers.ts";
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

export async function startSession(c: Context, userId: string) {
  const token = randomBytes(32).toString("base64url");
  await run("DELETE FROM sessions WHERE expires < ?", now());
  await run("INSERT INTO sessions VALUES (?,?,?)", hashToken(token), userId, now() + DAYS * 864e5);
  setCookie(c, COOKIE, token, { httpOnly: true, sameSite: "Strict", path: "/", secure: secureCookies, maxAge: DAYS * 86400 });
}
export async function endSession(c: Context) {
  const t = getCookie(c, COOKIE);
  if (t) await run("DELETE FROM sessions WHERE token_hash=?", hashToken(t));
  deleteCookie(c, COOKIE, { path: "/", secure: secureCookies });
}
export async function currentUser(c: Context): Promise<User | undefined> {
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

/** Counted in the database, so the limits hold however many copies of the server are running. */
export async function limit(key: string, max: number, windowMs: number, message = "Too many tries. Wait a little and try again.") {
  const t = now();
  if (Math.random() < 0.02) await run("DELETE FROM limits WHERE reset<?", t);
  const r = await one<{ n: number }>(
    "INSERT INTO limits VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET n=CASE WHEN reset<? THEN 1 ELSE n+1 END, reset=CASE WHEN reset<? THEN excluded.reset ELSE reset END RETURNING n",
    createHash("sha256").update(key).digest("hex"), t + windowMs, t, t,
  );
  if (r!.n > max) throw new HttpError(429, message);
}
// Vercel sets this header itself, so a visitor cannot fake it. Anywhere else it is not trusted.
export const clientIp = (c: Context) => (config.onVercel ? c.req.header("x-real-ip") : getConnInfo(c).remote.address) ?? "unknown";

export const headers: MiddlewareHandler = async (c, next) => {
  await next();
  for (const [k, v] of Object.entries(HEADERS)) c.res.headers.set(k, v);
  if (secureCookies) c.res.headers.set("Strict-Transport-Security", "max-age=31536000");
};
