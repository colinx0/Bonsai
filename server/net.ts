import { lookup as dnsLookup } from "node:dns/promises";
import * as http from "node:http";
import * as https from "node:https";
import { BlockList, isIP } from "node:net";
import { HttpError } from "./security.ts";

const blocked = new BlockList();
for (const [net, bits] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(net, bits, "ipv4");

export function isPublicIp(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return !blocked.check(ip, "ipv4");
  if (kind !== 6) return false;
  // Only global unicast, minus ranges that tunnel to IPv4 or are for documentation.
  const low = ip.toLowerCase();
  return /^[23]/.test(low) && !/^(2002:|2001:0{0,4}:|2001::|2001:db8:)/.test(low);
}

export type Fetched = { url: string; mime: string; body: Buffer };

/**
 * Fetches a page the user linked. The address is resolved once, checked, and
 * then pinned, so a link cannot point the server at the local network.
 */
export async function safeFetch(input: string, opts: { maxBytes?: number; accept?: string } = {}): Promise<Fetched> {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new HttpError(422, "That does not look like a web address.");
  }
  for (let hop = 0; hop < 5; hop++) {
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new HttpError(422, "Only http and https links work.");
    if (url.username || url.password) throw new HttpError(422, "Links with a username or password are not allowed.");
    if (url.port && !["80", "443"].includes(url.port)) throw new HttpError(422, "Links with unusual ports are not allowed.");
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const found = isIP(host) ? [{ address: host, family: isIP(host) }] : await dnsLookup(host, { all: true }).catch(() => []);
    if (!found.length) throw new HttpError(422, "That site could not be found.");
    if (!found.every((a) => isPublicIp(a.address))) throw new HttpError(422, "That link points to a private address.");
    const res = await request(url, found[0]!, opts);
    if ("redirect" in res) {
      url = new URL(res.redirect, url);
      continue;
    }
    return { url: url.href, ...res };
  }
  throw new HttpError(422, "That link redirects too many times.");
}

function request(url: URL, addr: { address: string; family: number }, opts: { maxBytes?: number; accept?: string }) {
  const max = opts.maxBytes ?? 8_000_000;
  return new Promise<{ redirect: string } | { mime: string; body: Buffer }>((ok, no) => {
    const mod = url.protocol === "https:" ? https : http;
    const req = mod.get(
      url,
      {
        headers: { "User-Agent": "BonsaiStudyApp/1.0", Accept: opts.accept ?? "*/*", "Accept-Encoding": "identity" },
        lookup: (_h, o, cb) => {
          if ((o as { all?: boolean }).all) (cb as Function)(null, [addr]);
          else (cb as Function)(null, addr.address, addr.family);
        },
        signal: AbortSignal.timeout(20_000),
      },
      (res) => {
        const code = res.statusCode ?? 0;
        if (code >= 300 && code < 400 && res.headers.location) {
          res.destroy();
          return ok({ redirect: res.headers.location });
        }
        if (code !== 200) {
          res.destroy();
          return no(new HttpError(422, `That site answered with an error (${code}).`));
        }
        const parts: Buffer[] = [];
        let size = 0;
        res.on("data", (d: Buffer) => {
          size += d.length;
          if (size > max) {
            res.destroy();
            no(new HttpError(413, "That page is too large."));
          } else parts.push(d);
        });
        res.on("end", () => ok({ mime: (res.headers["content-type"] ?? "").split(";")[0]!.trim().toLowerCase(), body: Buffer.concat(parts) }));
        res.on("error", no);
      },
    );
    req.on("error", (e) => no(e instanceof HttpError ? e : new HttpError(422, "That site did not respond.")));
  });
}
