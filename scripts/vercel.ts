/**
 * Builds Bonsai for Vercel: the pages as plain files, plus one function for
 * everything under /api. Vercel runs this by itself, see vercel.json.
 */
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { build } from "vite";
import { HEADERS } from "../server/headers.ts";

const out = ".vercel/output", fn = `${out}/functions/api.func`;
rmSync(out, { recursive: true, force: true });

await build();
cpSync("dist", `${out}/static`, { recursive: true });

await build({
  configFile: false,
  ssr: { noExternal: true, target: "node" },
  build: { ssr: "server/vercel.ts", outDir: `${fn}/server`, emptyOutDir: true, copyPublicDir: false, target: "node24", minify: false, rolldownOptions: { output: { entryFileNames: "index.mjs", chunkFileNames: "[name]-[hash].mjs" } } },
});
// Read from disk while running, so they cannot be part of the bundle.
mkdirSync(`${fn}/server/visuals`, { recursive: true });
cpSync("server/visuals/sandbox-child.mjs", `${fn}/server/visuals/sandbox-child.mjs`);
cpSync("server/sample/graph.png", `${fn}/server/sample/graph.png`);
cpSync("node_modules/pyodide", `${fn}/node_modules/pyodide`, { recursive: true });
writeFileSync(`${fn}/package.json`, JSON.stringify({ type: "module" }));
writeFileSync(`${fn}/.vc-config.json`, JSON.stringify({
  runtime: "nodejs24.x", handler: "server/index.mjs", launcherType: "Nodejs", shouldAddHelpers: false,
  supportsResponseStreaming: true, maxDuration: 300, regions: [process.env.BONSAI_REGION || "pdx1"],
}));

const headers = { ...HEADERS, "Strict-Transport-Security": "max-age=31536000" };
writeFileSync(`${out}/config.json`, JSON.stringify({
  version: 3,
  routes: [
    { src: "/api/(.*)", dest: "/api" },
    { src: "/(.*)", headers, continue: true },
    { src: "/assets/(.*)", headers: { "Cache-Control": "public, max-age=31536000, immutable" }, continue: true },
    { handle: "filesystem" },
    { src: "/assets/(.*)", status: 404 },
    { src: "/(.*)", dest: "/index.html" },
  ],
}, null, 2));
console.log("Ready for Vercel.");
