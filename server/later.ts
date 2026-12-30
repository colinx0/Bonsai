import { waitUntil } from "@vercel/functions";
import { config } from "./config.ts";

/** Work that goes on after the reply. Vercel freezes a server that has answered unless it is told to wait. */
export function later(work: Promise<unknown>) {
  const safe = work.catch((e) => console.error("[later]", e));
  if (config.onVercel) waitUntil(safe);
}
