import type { Level, ProjectType } from "../shared/types.ts";
import { all, id, many, now, one, run, type TopicRow } from "./db.ts";

type Belief = { a: number; b: number; n: number };
const FADE = 0.92;

/**
 * Understanding from 0 to 100. `a` and `b` count recent right and wrong answers,
 * with older ones fading. The extra term starts every topic at zero and shrinks
 * as answers come in, so one lucky guess cannot fill a bubble.
 */
export function masteryOf({ a, b, n }: Belief): number {
  if (!n) return 0;
  return Math.round((100 * a) / (a + b + 1.5 * 0.85 ** n));
}
export function learnFrom(t: Belief, score: number, weight: number): Belief {
  const s = Math.min(1, Math.max(0, score));
  return { a: t.a * FADE + weight * s, b: t.b * FADE + weight * (1 - s), n: t.n + 1 };
}

export type Scored = TopicRow & { mastery: number; evidence: number };

export async function scoredTopics(projectId: string): Promise<Scored[]> {
  const rows = await all<TopicRow>("SELECT * FROM topics WHERE project_id=? ORDER BY pos", projectId);
  const under = new Map<string, TopicRow[]>();
  for (const r of rows) if (r.parent_id) under.set(r.parent_id, [...(under.get(r.parent_id) ?? []), r]);
  const done = new Map<string, { m: number; n: number }>();
  // Only the outermost bubbles are measured. Every other one is the weighted average of its children.
  const measure = (r: TopicRow): { m: number; n: number } => {
    const kids = under.get(r.id);
    let v = { m: masteryOf(r), n: r.n };
    if (kids) {
      const parts = kids.map((k) => ({ w: k.weight, ...measure(k) })), total = parts.reduce((s, k) => s + k.w, 0) || 1;
      v = { m: parts.reduce((s, k) => s + k.w * k.m, 0) / total, n: parts.reduce((s, k) => s + k.n, 0) };
    }
    done.set(r.id, v);
    return v;
  };
  rows.filter((r) => !r.parent_id).forEach(measure);
  return rows.map((r) => ({ ...r, mastery: Math.round(done.get(r.id)?.m ?? 0), evidence: done.get(r.id)?.n ?? 0 }));
}

/** Every outermost topic below this one, or the topic itself if nothing is below it. */
export function leavesUnder(t: TopicRow, rows: TopicRow[]): TopicRow[] {
  const kids = rows.filter((k) => k.parent_id === t.id);
  return kids.length ? kids.flatMap((k) => leavesUnder(k, rows)) : [t];
}

/** Applies one result. A result for a branch is shared with everything that grows from it. */
export async function addEvidence(projectId: string, topicId: string, kind: string, score: number, weight: number, note = "") {
  const t = await one<TopicRow>("SELECT * FROM topics WHERE id=? AND project_id=?", topicId, projectId);
  if (!t) return;
  const leaves = leavesUnder(t, await all<TopicRow>("SELECT * FROM topics WHERE project_id=? ORDER BY pos", projectId));
  await many("UPDATE topics SET a=?, b=?, n=? WHERE id=?", leaves.map((x) => {
    // The wider the branch, the less one result says about any single topic in it.
    const next = learnFrom(x, score, weight / (1 + Math.log2(leaves.length)));
    return [next.a, next.b, next.n, x.id];
  }));
  await run("INSERT INTO evidence VALUES (?,?,?,?,?,?,?)", id(), projectId, t.id, kind, score, note.slice(0, 300), now());
}

export function letterFor(p: number): string {
  const table: [number, string][] = [[93, "A"], [90, "A-"], [87, "B+"], [83, "B"], [80, "B-"], [77, "C+"], [73, "C"], [70, "C-"], [67, "D+"], [60, "D"]];
  return table.find(([min]) => p >= min)?.[1] ?? "F";
}

export async function levelOf(projectId: string, type: ProjectType, topics: Scored[]): Promise<Level> {
  const pillars = topics.filter((t) => !t.parent_id);
  const leaves = topics.filter((t) => !topics.some((k) => k.parent_id === t.id));
  const total = pillars.reduce((s, p) => s + p.weight, 0) || 1;
  const mastery = pillars.reduce((s, p) => s + p.weight * p.mastery, 0) / total;
  const seen = leaves.length ? leaves.filter((l) => l.n > 0).length / leaves.length : 0;
  const answers = leaves.reduce((s, l) => s + l.n, 0);
  const confidence = !answers ? "none" : seen < 0.4 || answers < 8 ? "low" : seen < 0.8 || answers < 24 ? "medium" : "high";
  if (type === "skill") return { value: Math.round(mastery), letter: null, confidence };

  // Someone who knows nothing still picks up about 30 percent. Full scores on
  // real or practice exams say more than the map, so recent ones get half the say.
  let grade = 30 + 0.68 * mastery;
  const exams = await all<{ percent: number }>("SELECT percent FROM scores WHERE project_id=? ORDER BY created DESC LIMIT 3", projectId);
  if (exams.length) {
    const w = [3, 2, 1].slice(0, exams.length);
    const avg = exams.reduce((s, e, i) => s + e.percent * w[i]!, 0) / w.reduce((x, y) => x + y, 0);
    grade = (grade + avg) / 2;
  }
  const value = confidence === "none" && !exams.length ? 0 : Math.round(grade);
  return { value, letter: value ? letterFor(value) : null, confidence: exams.length && confidence === "none" ? "low" : confidence };
}
