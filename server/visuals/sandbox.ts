import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { TraceStep } from "../../shared/types.ts";

export type RunResult = { ok: boolean; stdout: string; steps: TraceStep[]; error: string | null };

const here = dirname(fileURLToPath(import.meta.url));
const CHILD = join(here, "sandbox-child.mjs");
const ROOT = resolve(here, "../..");
const PYODIDE = join(ROOT, "node_modules", "pyodide");
const TIMEOUT_MS = 30_000;
const MAX_OUTPUT = 4_000_000;

// Each run is a whole WebAssembly runtime, so only two may run at once.
let running = 0;
const waiting: (() => void)[] = [];
async function acquire() {
  if (running >= 2) await new Promise<void>((r) => waiting.push(r));
  else running++;
}
function release() {
  const next = waiting.shift();
  if (next) next();
  else running--;
}

/** Runs Python programs in an isolated process and returns what really happened. */
export async function runPython(
  programs: { code: string; trace?: boolean }[],
  maxSteps = 250,
): Promise<RunResult[]> {
  if (!existsSync(PYODIDE)) throw new Error("Pyodide is not installed. Run npm install.");
  await acquire();
  try {
    return await new Promise<RunResult[]>((done, fail) => {
      const child = spawn(
        process.execPath,
        [
          "--permission",
          `--allow-fs-read=${PYODIDE}`,
          `--allow-fs-read=${CHILD}`,
          `--allow-fs-read=${join(ROOT, "package.json")}`,
          "--max-old-space-size=256",
          "--no-warnings",
          CHILD,
        ],
        { env: {}, stdio: ["pipe", "pipe", "pipe"], windowsHide: true },
      );
      let out = "";
      let err = "";
      const timer = setTimeout(() => {
        child.kill("SIGKILL");
        fail(new Error("The code took too long to run."));
      }, TIMEOUT_MS);
      child.stdout.on("data", (d) => {
        out += d;
        if (out.length > MAX_OUTPUT) child.kill("SIGKILL");
      });
      child.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
      child.on("error", (e) => {
        clearTimeout(timer);
        fail(e);
      });
      child.on("close", () => {
        clearTimeout(timer);
        const at = out.lastIndexOf("@@RESULT@@");
        if (at < 0) return fail(new Error(`The code sandbox stopped early. ${err.slice(0, 500)}`));
        try {
          done(JSON.parse(out.slice(at + 10)));
        } catch {
          fail(new Error("The code sandbox returned something unreadable."));
        }
      });
      child.stdin.on("error", () => {});
      child.stdin.end(JSON.stringify({ programs, maxSteps }));
    });
  } finally {
    release();
  }
}
