import { existsSync } from "node:fs";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { aiStatus } from "./ai/provider.ts";
import { app } from "./app.ts";
import { config, ROOT } from "./config.ts";
import { close } from "./db.ts";

/* Bonsai on your own computer. Vercel starts from server/vercel.ts instead. */

if (existsSync(`${ROOT}/dist/index.html`)) {
  const root = "./dist";
  process.chdir(ROOT);
  app.use("/assets/*", async (c, next) => {
    await next();
    if (c.res.ok) c.header("Cache-Control", "public, max-age=31536000, immutable");
  });
  app.use("*", serveStatic({ root }));
  app.get("*", serveStatic({ root, path: "index.html" }));
}

const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, () => {
  console.log(`Bonsai is running on http://localhost:${config.port} using ${aiStatus().label}.`);
});
server.on("error", (e: NodeJS.ErrnoException) => {
  console.error(e.code === "EADDRINUSE" ? `Port ${config.port} is already in use. Set a different PORT in .env.` : e);
  process.exit(1);
});
for (const s of ["SIGINT", "SIGTERM"] as const) process.on(s, () => { server.close(); close(); process.exit(0); });
