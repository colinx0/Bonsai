import { humanize } from "./text.ts";
import type { Progress } from "../shared/types.ts";

/** One part of a longer job, and about how many seconds it usually takes. */
export type Step = readonly [name: string, seconds: number];
type Saved = { steps: string[]; at: number; note: string; from: number; to: number; part: number | null; expect: number; started: number; stepped: number };

/**
 * Keeps a job's progress where the browser can see it. Writes are spaced out,
 * never overlap, and never hold up the job itself.
 */
export function track(steps: readonly Step[], save: (json: string) => Promise<unknown>, gap = 400) {
  const total = steps.reduce((n, s) => n + s[1], 0), edge = (i: number) => steps.slice(0, i).reduce((n, s) => n + s[1], 0) / total;
  const begun = Date.now();
  const now: Saved = { steps: steps.map((s) => s[0]), at: 0, note: "", from: 0, to: edge(1), part: null, expect: steps[0]![1], started: begun, stepped: begun };
  let last = 0, timer: NodeJS.Timeout | undefined, writing = Promise.resolve<unknown>(undefined), over = false;
  const flush = () => {
    timer = undefined;
    last = Date.now();
    writing = writing.then(() => (over ? undefined : save(JSON.stringify(now)))).catch(() => {});
  };
  const changed = () => {
    if (!over && !timer) timer = setTimeout(flush, Math.max(0, last + gap - Date.now()));
  };
  const p = {
    first: () => JSON.stringify(now),
    /** Moves on to a step. Going back is ignored, so the bar never shrinks. */
    step(at: number, note = "") {
      if (at > now.at) Object.assign(now, { at, from: edge(at), to: edge(at + 1), part: null, expect: steps[at]![1], stepped: Date.now() });
      now.note = note;
      changed();
    },
    part(f: number, note = now.note) {
      now.part = Math.max(now.part ?? 0, Math.min(1, f));
      now.note = note;
      changed();
    },
    /** Follows a reply while it is being written, by counting a field that appears once per item. */
    writing(at: number, field: string, expected: number, say: (n: number, newest: string) => string) {
      const find = new RegExp(`"${field}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`, "g");
      let most = -1;
      return {
        onText(text: string) {
          const found = [...text.matchAll(find)];
          // Two models may be writing at once. Show the one that is further along.
          if (found.length <= most) return;
          most = found.length;
          p.step(at, most ? say(most, humanize(found.at(-1)![1]!)) : "");
          p.part(Math.min(0.97, most / expected));
        },
        onSwitch: () => { if (most < 0) { now.note = "The first AI is busy, so another one is helping."; changed(); } },
      };
    },
    /** Waits for the last write, so nothing lands after the result. */
    async end() {
      over = true;
      clearTimeout(timer);
      await writing;
    },
  };
  return p;
}
export type Tracker = ReturnType<typeof track>;

/** What the browser gets. Ages instead of times, because its clock may be off. */
export function progressOf(json: string | null): Progress | null {
  if (!json?.startsWith("{")) return null;
  const { started, stepped, ...rest } = JSON.parse(json) as Saved;
  return { ...rest, age: Date.now() - started, stepAge: Date.now() - stepped };
}
