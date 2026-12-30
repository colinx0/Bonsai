import type { IncomingMessage, ServerResponse } from "node:http";
import { getRequestListener } from "@hono/node-server";
import { HEADERS } from "./headers.ts";

type Handler = (req: IncomingMessage, res: ServerResponse) => unknown;

/** Without a database there is nowhere to keep accounts, so say that instead of crashing. */
const notReady: Handler = (_, res) => {
  res.writeHead(503, { ...HEADERS, "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify({ error: "Bonsai is almost ready. Its database still has to be connected." }));
};

/** Vercel serves the pages itself and sends everything under /api here. */
const handler: Handler = process.env.TURSO_DATABASE_URL ? getRequestListener((await import("./app.ts")).app.fetch) : notReady;
export default handler;
