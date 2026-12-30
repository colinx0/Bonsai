import { getRequestListener } from "@hono/node-server";
import { app } from "./app.ts";

/** Vercel serves the pages itself and sends everything under /api here. */
export default getRequestListener(app.fetch);
