import type { z } from "zod";
import { sampleReplies, type SampleTask } from "../sample/replies.ts";
import { HttpError } from "../security.ts";
import { humanizeDeep } from "../text.ts";
import { askJson, hasAi, type Part, type Watch } from "./provider.ts";
import { VOICE } from "./prompts.ts";

/**
 * One door to the AI. The sample project can run with no key at all, using
 * lessons written by hand. A student's own project never gets canned content.
 */
export async function ask<S extends z.ZodType>(
  task: SampleTask, sample: boolean, ctx: Record<string, unknown>,
  req: { prompt: string; parts?: Part[]; schema: S; light?: boolean } & Watch,
): Promise<z.infer<S>> {
  if (!hasAi()) {
    if (sample) return humanizeDeep(req.schema.parse(await sampleReplies[task](ctx)));
    throw new HttpError(503, "Connect a free AI key to study your own material. The sample project works without one.");
  }
  return askJson({ system: VOICE, parts: [...(req.parts ?? []), { text: req.prompt }], schema: req.schema, light: req.light, onText: req.onText, onSwitch: req.onSwitch });
}
