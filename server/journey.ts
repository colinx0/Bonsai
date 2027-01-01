import { readFileSync } from "node:fs";
import { join } from "node:path";
import { config, ROOT } from "./config.ts";
import * as p from "./ai/prompts.ts";
import { hasAi, materialBudget, aiStatus, type Part } from "./ai/provider.ts";
import { ask } from "./ai/run.ts";
import { canSpeak, record as recordVoice } from "./ai/voice.ts";
import { all, id, LONGEST, many, now, one, run, saveMedia, tx, type ActivityRow, type ProjectRow } from "./db.ts";
import { material } from "./ingest.ts";
import { later } from "./later.ts";
import { addEvidence, scoredTopics, type Scored } from "./mastery.ts";
import { HttpError } from "./security.ts";
import { progressOf, track, type Step, type Tracker } from "./progress.ts";
import { answersMatch } from "./text.ts";
import { runAlgorithm } from "./visuals/algorithms.ts";
import { findDiagram, storeDiagram } from "./visuals/diagrams.ts";
import { runPython } from "./visuals/sandbox.ts";
import type {
  Activity, ActivityResult, ActivityView, BlankPiece, Frame, GapsView, LearnView, LessonAudio, Phase, PracticeKind, PracticeView, Question, QuestionResult, TraceStep, Visual, VoiceId,
} from "../shared/types.ts";

/* ---------- what is stored (never sent to the browser as is) ---------- */

type StoredQ = { q: Question; correct: number | null; accepted: string[] | null; answer: string; explanation: string };
type TestData = { kind: "test"; exam: boolean; format: "flashcards" | "mcq" | "blanks" | "mixed"; reason: string; minutes: number; qs: StoredQ[] };
type BlankRound = { pieces: BlankPiece[]; answers: string[] };
type TraceItem = { question: string; with: "click" | "line" | "value"; accept: string[]; show: string; frame: Frame | null; step: TraceStep | null };
type PracticeData = { kind: "practice"; topicId: string; topic: string; reason: string } & (
  | { type: "explain"; prompt: string; hints: string[]; rubric: string[] }
  | { type: "blanks"; title: string; isCode: boolean; text: string; rounds: BlankRound[]; round: number; scores: number[]; last: { answer: string; given: string; ok: boolean }[] | null }
  | { type: "bug"; task: string; code: string; fixed: string; line: number; expected: string; actual: string; explanation: string }
  | { type: "trace"; title: string; mode: "algorithm" | "code"; code: string | null; items: TraceItem[]; index: number; log: { question: string; correct: boolean; given: string; answer: string }[] }
);
type SavedAudio = LessonAudio & { since?: number };
type Saved = Omit<LearnView, "audio"> & { audio?: SavedAudio };
type Data = TestData | Saved | (GapsView & { topics: string[] }) | PracticeData;

/* ---------- helpers ---------- */

const leavesOf = (ts: Scored[]) => ts.filter((t) => !ts.some((k) => k.parent_id === t.id));
const newest = (projectId: string, phase: Phase) => one<ActivityRow>("SELECT * FROM activities WHERE project_id=? AND phase=? ORDER BY created DESC LIMIT 1", projectId, phase);
const studentNotes = async (projectId: string) => (await all<{ text: string }>("SELECT text FROM notes WHERE project_id=? ORDER BY created DESC LIMIT 8", projectId)).map((n) => n.text);
const quote = (s: string) => `<student>\n${s.replace(/<\/?\s*student/gi, "[student")}\n</student>`;

export async function remember(projectId: string, text: string) {
  await run("INSERT INTO notes VALUES (?,?,?,?)", id(), projectId, text.slice(0, 300), now());
  await run("DELETE FROM notes WHERE project_id=? AND id NOT IN (SELECT id FROM notes WHERE project_id=? ORDER BY created DESC LIMIT 30)", projectId, projectId);
}

/** The topics from this one up to its pillar. */
function lineage(t: Scored, topics: Scored[]): Scored[] {
  const up = topics.find((x) => x.id === t.parent_id);
  return up ? [t, ...lineage(up, topics)] : [t];
}

/**
 * What one test question set or lesson can cover: the last branch before the
 * tips, so closely related details are studied together. In a shallow map, the tips.
 */
export function studyUnits(topics: Scored[]): Scored[] {
  const kids = (t: Scored) => topics.filter((k) => k.parent_id === t.id);
  const isUnit = (t: Scored) => !!t.parent_id && kids(t).length > 0 && kids(t).every((k) => !kids(k).length);
  const units = new Set(topics.filter(isUnit).map((t) => t.id));
  return topics.filter((t) => units.has(t.id) || (!kids(t).length && !units.has(t.parent_id ?? "")));
}

const trailNames = (focus: Scored[], topics: Scored[]) => focus.flatMap((t) => lineage(t, topics).map((x) => x.name));

/** The student's own pick first, then whatever is weakest, least tested and most important. */
function chooseTopics(project: ProjectRow, topics: Scored[], count: number, testing: boolean): Scored[] {
  const picked = new Set(JSON.parse(project.focus) as string[]);
  const units = studyUnits(topics);
  const wanted = units.flatMap((u) => {
    if (lineage(u, topics).some((x) => picked.has(x.id))) return [u];
    return topics.filter((k) => k.parent_id === u.id && picked.has(k.id));
  });
  const need = (t: Scored) => (100 - t.mastery) * (0.6 + t.weight / 5) + (testing && !t.evidence ? 60 : 0);
  const rest = units.filter((u) => !wanted.some((w) => w.id === u.id || w.parent_id === u.id)).sort((a, b) => need(b) - need(a) || a.pos - b.pos);
  wanted.sort((a, b) => need(b) - need(a));
  return (wanted.length && !testing ? wanted : [...wanted, ...rest]).slice(0, count);
}

async function mapped(project: ProjectRow) {
  const topics = await scoredTopics(project.id);
  if (!topics.length) throw new HttpError(409, "Add a source and build your map first.");
  return topics;
}

/* ---------- background jobs ---------- */

type Job = (go: Tracker) => Promise<Data>;

async function begin(project: ProjectRow, phase: Phase, topics: Scored[], steps: readonly Step[], job: Job, after?: (aid: string) => Promise<void>): Promise<string> {
  if (await one("SELECT 1 FROM activities WHERE project_id=? AND status='generating'", project.id)) throw new HttpError(409, "Something is already being made. Give it a moment.");
  const aid = id();
  const go = track(steps, (s) => run("UPDATE activities SET stage=? WHERE id=? AND status='generating'", s, aid));
  await run("DELETE FROM activities WHERE project_id=? AND phase=? AND status IN ('error','ready')", project.id, phase);
  await run("INSERT INTO activities (id,project_id,phase,cycle,status,stage,topics,created) VALUES (?,?,?,?,'generating',?,?,?)", aid, project.id, phase, project.cycle, go.first(), JSON.stringify(topics.map((t) => t.name)), now());
  later((async () => {
    try {
      const d = await job(go).finally(go.end);
      await run("UPDATE activities SET status='ready', data=?, stage='' WHERE id=? AND status='generating'", JSON.stringify(d), aid);
    } catch (e) {
      if (!(e instanceof HttpError)) console.error("[job]", e);
      return void (await run("UPDATE activities SET status='error', error=? WHERE id=?", e instanceof HttpError ? e.message : "That did not work out. Try again.", aid));
    }
    await after?.(aid);
  })());
  return aid;
}

/* ---------- map ---------- */

const MAP_STEPS = [["Reading your sources", 4], ["Mapping the topics", 7], ["Drawing the map", 1]] as const;

export async function buildMap(project: ProjectRow) {
  if (project.map_status === "building") throw new HttpError(409, "The map is already growing.");
  if (!(await one("SELECT 1 FROM sources WHERE project_id=? AND status='ready'", project.id))) throw new HttpError(409, "Add a source first.");
  if (!hasAi() && !project.sample) throw new HttpError(503, "Connect a free AI key to study your own material. The sample project works without one.");
  const go = track(MAP_STEPS, (s) => run("UPDATE projects SET map_stage=? WHERE id=?", s, project.id));
  await run("UPDATE projects SET map_status='building', map_error=NULL, map_stale=0, map_stage=?, updated=? WHERE id=?", go.first(), now(), project.id);
  later(growMap(project, go).finally(go.end).then(
    () => run("UPDATE projects SET map_status='idle', updated=? WHERE id=?", now(), project.id),
    async (e) => {
      if (!(e instanceof HttpError)) console.error("[map]", e);
      await run("UPDATE projects SET map_status='error', map_stale=1, map_error=? WHERE id=?", e instanceof HttpError ? e.message : "The map could not be built. Try again.", project.id);
    },
  ));
}

async function growMap(project: ProjectRow, go: Tracker) {
  const old = await scoredTopics(project.id);
  const r = await ask("map", !!project.sample, {}, {
    prompt: p.P.map(project.name, project.type, old.map((t) => t.name)),
    parts: hasAi() ? [{ text: await material(project.id, [], materialBudget()) }] : [],
    schema: p.mapSchema, light: true, ...go.writing(1, "name", 52, (n, newest) => `${n} ${n === 1 ? "topic" : "topics"} so far. Just added ${newest}.`),
  });
  go.step(2, `${r.topics.length} topics`);
  await saveMap(project.id, r.topics, old);
}

export async function saveMap(projectId: string, outline: p.Outline, old: Scored[]) {
  const key = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  // A topic keeps its place in the history when one with the same name still exists.
  const past = new Map(old.map((t) => [key(t.name), t]));
  const wasLeaf = new Set(leavesOf(old).map((t) => t.id));
  await tx(async () => {
    const links = await all<{ id: string; topic_id: string }>("SELECT id, topic_id FROM evidence WHERE project_id=? AND topic_id IS NOT NULL", projectId);
    await run("DELETE FROM topics WHERE project_id=?", projectId);
    // Every bubble gets its own hue, and everything under a pillar stays near its color.
    const pillars = outline.filter((t) => t.level === 1).length, slice = 360 / pillars;
    const sizes: number[] = [];
    for (const t of outline) t.level === 1 ? sizes.push(1) : sizes[sizes.length - 1]!++;
    type Known = { a: number; b: number; n: number };
    const trail: { id: string; inherit: Known | null }[] = [];
    const rows: (string | number | null)[][] = [];
    let pillar = -1, step = 0;
    outline.forEach((t, pos) => {
      if (t.level === 1) { pillar++; step = 0; }
      const hue = (20 + pillar * slice + (slice * 0.8 * step++) / sizes[pillar]!) % 360;
      const was = past.get(key(t.name));
      past.delete(key(t.name));
      trail.length = t.level - 1;
      const up = trail.at(-1);
      const branch = (outline[pos + 1]?.level ?? 0) > t.level;
      // What was known about a topic carries over, at half strength when that topic has now been split into parts.
      const half = (k: Known | null): Known | null => k && { a: k.a / 2, b: k.b / 2, n: Math.ceil(k.n / 2) };
      const own = was && wasLeaf.has(was.id) && was.n ? was : null;
      const known = own ?? up?.inherit ?? null;
      const now = branch ? null : known, tid = was?.id ?? id();
      rows.push([tid, projectId, up?.id ?? null, t.name, t.summary, t.weight, hue, pos, now?.a ?? 0, now?.b ?? 0, now?.n ?? 0]);
      trail.push({ id: tid, inherit: own ? half(own) : up?.inherit ?? null });
    });
    await many("INSERT INTO topics (id,project_id,parent_id,name,summary,weight,hue,pos,a,b,n) VALUES (?,?,?,?,?,?,?,?,?,?,?)", rows);
    // Deleting the old topics unlinked their history, so link what survived.
    await many("UPDATE evidence SET topic_id=? WHERE id=? AND EXISTS (SELECT 1 FROM topics WHERE id=?)", links.map((l) => [l.topic_id, l.id, l.topic_id]));
  });
}

/* ---------- test ---------- */

export async function startTest(project: ProjectRow, exam: boolean) {
  const topics = await mapped(project);
  const focus = exam ? topics.filter((t) => !t.parent_id) : chooseTopics(project, topics, 5, true);
  const steps = [["Reading your sources", 3], [exam ? "Writing your practice exam" : "Writing the questions", exam ? 14 : 6], ["Checking the questions", 1]] as const;
  return begin(project, "test", focus, steps, async (go) => {
    const names = focus.map((t) => t.name);
    const parts: Part[] = hasAi() ? [{ text: await material(project.id, exam ? [] : names, materialBudget()) }] : [];
    const watch = go.writing(1, "prompt", exam ? 17 : 8, (n) => `${n} ${n === 1 ? "question" : "questions"} written`);
    const sample = !!project.sample, list = p.topicList(topics);
    const r = exam
      ? { ...(await ask("exam", sample, { topics }, { prompt: p.P.exam(project.name, list), parts, schema: p.examSchema, light: true, ...watch })), format: "mixed" as const, reason: "A full run at everything on your map." }
      : { ...(await ask("quick", sample, { topics, focus: trailNames(focus, topics), cycle: project.cycle }, { prompt: p.P.quick(list, names), parts, schema: p.quickSchema, light: true, ...watch })), minutes: 4 };
    go.step(2);
    const qs = r.questions.flatMap((q) => toStored(q, topics, exam ? null : r.format as "flashcards" | "mcq" | "blanks"));
    if (qs.length < 3) throw new HttpError(503, "The questions came out badly this time. Try again.");
    return { kind: "test", exam, format: r.format, reason: r.reason, minutes: r.minutes, qs };
  });
}

function toStored(q: p.RawQuestion, topics: Scored[], only: "flashcards" | "mcq" | "blanks" | null): StoredQ[] {
  const topic = topics[q.topic - 1];
  if (!topic) return [];
  if (only && { flashcards: "flashcard", mcq: "mcq", blanks: "blank" }[only] !== q.type) return [];
  const base = { id: id(), topicId: topic.id, prompt: q.prompt }, code = q.code?.trim() ? q.code : null;
  const rest = { answer: q.answer, explanation: q.explanation, correct: null, accepted: null };
  if (q.type === "flashcard") return [{ ...rest, q: { ...base, type: "flashcard", answer: q.answer } }];
  if (q.type === "short") return [{ ...rest, q: { ...base, type: "short", code } }];
  if (q.type === "blank") {
    const accepted = [...(q.accepted ?? []), q.answer].filter((a) => a.trim());
    if (!accepted.length || !/_{3,}/.test(q.prompt + (code ?? ""))) return [];
    return [{ ...rest, accepted, answer: accepted[0]!, q: { ...base, type: "blank", code } }];
  }
  const right = q.options?.[q.answerIndex ?? -1];
  if (!right || new Set(q.options).size !== q.options!.length || q.options!.length < 3) return [];
  // Models lean toward putting the answer first, so shuffle.
  const options = q.options!.map((o) => [Math.random(), o] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  return [{ ...rest, answer: right, correct: options.indexOf(right), q: { ...base, type: "mcq", code, options } }];
}

async function gradeTest(project: ProjectRow, row: ActivityRow, d: TestData, answers: Record<string, string>): Promise<ActivityResult> {
  const results: QuestionResult[] = d.qs.map(({ q, correct, accepted, answer, explanation }) => {
    const given = (answers[q.id] ?? "").trim();
    const base = { id: q.id, answer, given, explanation };
    if (q.type === "flashcard") return { ...base, score: { yes: 1, partly: 0.5 }[given] ?? 0, given: { yes: "Knew it", partly: "Partly", no: "Missed it" }[given] ?? "Skipped" };
    if (q.type === "mcq") return { ...base, given: q.options[Number(given || -1)] ?? "", score: given !== "" && Number(given) === correct ? 1 : 0 };
    if (q.type === "blank") return { ...base, score: answersMatch(given, accepted!) ? 1 : 0 };
    return { ...base, score: 0 };
  });
  const shorts = d.qs.filter((x) => x.q.type === "short" && (answers[x.q.id] ?? "").trim());
  if (shorts.length) {
    const r = await ask("grade", !!project.sample, { items: shorts.map((s) => ({ answer: s.answer, given: answers[s.q.id] })) }, {
      prompt: p.P.grade, schema: p.gradeSchema, light: true,
      parts: shorts.map((s, i) => ({ text: `Question ${i + 1}: ${s.q.prompt}\n${"code" in s.q && s.q.code ? s.q.code : ""}\nModel answer: ${s.answer}\nTheir answer:\n${quote(answers[s.q.id]!)}` })),
    });
    for (const g of r.grades) {
      const s = shorts[g.number - 1];
      const hit = s && results.find((x) => x.id === s.q.id);
      if (hit) Object.assign(hit, { score: g.score, explanation: g.feedback });
    }
  }
  const score = results.reduce((n, r) => n + r.score, 0) / results.length;
  const weight = { flashcard: 0.7, mcq: 0.85, blank: 1, short: 1.3 };
  const kind = d.exam ? "Practice exam" : "Quick test";
  return record(project, row, score, async () => {
    for (const [i, r] of results.entries()) await addEvidence(project.id, d.qs[i]!.q.topicId, kind, r.score, weight[d.qs[i]!.q.type], r.score < 0.5 ? `Missed: ${d.qs[i]!.q.prompt}` : "");
    if (d.exam) await run("INSERT INTO scores VALUES (?,?,?,?,?)", id(), project.id, "practice", score * 100, now());
    // The lesson that follows covers the weakest topics from this test.
    const by = new Map<string, number[]>();
    results.forEach((r, i) => by.set(d.qs[i]!.q.topicId, [...(by.get(d.qs[i]!.q.topicId) ?? []), r.score]));
    const weak = [...by].map(([t, s]) => ({ t, s: s.reduce((a, b) => a + b, 0) / s.length })).sort((a, b) => a.s - b.s);
    await run("UPDATE projects SET focus=? WHERE id=?", JSON.stringify(weak.filter((w) => w.s < 0.85).slice(0, 2).map((w) => w.t)), project.id);
  }, (c) => ({
    summary: score >= 0.85 ? "You know this well. The lesson will push further." : score >= 0.5 ? "A solid base with some gaps. The lesson starts with what you missed." : "Good, now we know where to start. The lesson begins from the ground up.",
    questions: results, changes: c,
  }));
}

/** Saves a result and works out which bubbles moved. */
function record(project: ProjectRow, row: ActivityRow | null, score: number, apply: () => Promise<void>, build: (c: ActivityResult["changes"]) => Omit<ActivityResult, "score">): Promise<ActivityResult> {
  return tx(async () => {
    if (row && !(await run("UPDATE activities SET status='done' WHERE id=? AND status='ready'", row.id)).changes) throw new HttpError(409, "That was already handed in.");
    const before = new Map((await scoredTopics(project.id)).map((t) => [t.id, t.mastery]));
    await apply();
    const changes = (await scoredTopics(project.id)).filter((t, _, ts) => t.mastery !== before.get(t.id) && !ts.some((k) => k.parent_id === t.id)).sort((a, b) => Math.abs(b.mastery - (before.get(b.id) ?? 0)) - Math.abs(a.mastery - (before.get(a.id) ?? 0))).slice(0, 8).map((t) => ({ topic: t.name, before: before.get(t.id) ?? 0, after: t.mastery, hue: t.hue }));
    const result = { score, ...build(changes) };
    if (row) await run("UPDATE activities SET result=? WHERE id=?", JSON.stringify(result), row.id);
    await run("UPDATE projects SET updated=? WHERE id=?", now(), project.id);
    return result;
  });
}

/* ---------- learn ---------- */

const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}...` : s);

function describe(v: Visual): string {
  if (v.type === "algorithm") return `[${v.id}] Animation "${v.title}". Frames:\n${v.frames.map((f, i) => `  ${i}: ${f.note}`).join("\n")}`;
  if (v.type === "diagram") return `[${v.id}] Diagram "${v.title}". A red pointer can show these parts:\n${v.parts.map((x, i) => `  ${i}: ${x.name}`).join("\n")}`;
  const lines = v.code.split("\n");
  return `[${v.id}] Code "${v.title}". It really ran. Source:\n${lines.map((l, i) => `  L${i + 1} ${l}`).join("\n")}\nIt printed: ${short(v.stdout.trim(), 400)}\nSteps (the line about to run, and the variables before it runs):\n${v.steps.slice(0, 90).map((s, i) => `  ${i}: L${s.line} ${short(Object.entries(s.vars).map(([k, x]) => `${k}=${x}`).join(", "), 160)}`).join("\n")}`;
}
const lengthOf = (v: Visual) => (v.type === "algorithm" ? v.frames.length : v.type === "code" ? Math.min(90, v.steps.length) : v.parts.length);

async function makeVisual(project: ProjectRow, need: p.VisualNeed, key: string): Promise<Visual | null> {
  if (need.kind === "algorithm") return { id: key, type: "algorithm", title: need.title, frames: runAlgorithm(need.algorithm) };
  if (need.kind === "diagram") {
    if (project.sample && !hasAi()) {
      const hit = { title: "Undirected graph", url: "", page: "https://commons.wikimedia.org/wiki/File:Undirected_graph_for_adjacencylist.svg", width: 1280, height: 1280, author: "Wdvorak", license: "CC0" };
      return storeDiagram(project.id, key, need.title, hit, { mime: "image/png", body: readFileSync(join(ROOT, "server/sample/graph.png")) }, [
        { name: "Node a", x: 50, y: 50 }, { name: "Edge between b and c", x: 50, y: 12 }, { name: "Node e", x: 12, y: 88 }, { name: "Two edges between a and d", x: 79, y: 62 },
      ]);
    }
    if (!aiStatus().vision || !need.query) return null;
    return findDiagram(project.id, key, need.query, need.purpose);
  }
  let code = need.code ?? "";
  for (let go = 0; go < 2; go++) {
    const [r] = await runPython([{ code, trace: true }]);
    if (r!.ok && r!.stdout.trim() && r!.steps.length > 1) return { id: key, type: "code", title: need.title, code, steps: r!.steps, stdout: r!.stdout };
    if (go || !hasAi()) return null;
    code = (await ask("map", false, {}, { prompt: `This Python program must run cleanly and print something. Fix it. ${p.CODE_RULES}\nError: ${r!.error ?? "It printed nothing."}\n\n${code}`, schema: p.fixCodeSchema, light: true })).code;
  }
  return null;
}

const silent = (voice: VoiceId): LessonAudio => ({ status: "none", voice, mediaId: null, marks: [], seconds: 0 });
/** The app may have been stopped half way through a recording, so nobody waits for it forever. */
const born = config.onVercel ? 0 : now();
const isRecording = (a: SavedAudio | undefined) => a?.status === "recording" && (a.since ?? 0) > Math.max(born - 1, now() - LONGEST);

/** Records in the background, so the lesson can be read while its voice is made. */
export async function recordLesson(projectId: string, aid: string, voice: VoiceId) {
  const row = await one<ActivityRow>("SELECT * FROM activities WHERE id=? AND project_id=? AND phase='learn' AND data IS NOT NULL", aid, projectId);
  if (!row) throw new HttpError(404, "That lesson does not exist.");
  const lesson = JSON.parse(row.data!) as Saved;
  if (isRecording(lesson.audio)) throw new HttpError(409, "The voice is already being recorded.");
  const save = async (audio: SavedAudio) => (await run("UPDATE activities SET data=json_set(data, '$.audio', json(?)) WHERE id=?", JSON.stringify(audio), aid)).changes > 0;
  if (!canSpeak()) return void (await save(silent(voice)));
  // A failed try must not cost the student the recording they already had.
  const before: LessonAudio = lesson.audio?.status === "ready" ? lesson.audio : silent(voice);
  await save({ ...silent(voice), status: "recording", since: now() });
  later((async () => {
    try {
      const r = await recordVoice(lesson.segments.map((x) => x.say), voice);
      if (!r) return void (await save({ ...before, limited: true }));
      const old = await all<{ id: string }>("SELECT id FROM media WHERE project_id=? AND mime='audio/wav'", projectId);
      const mediaId = await saveMedia(projectId, "audio/wav", r.wav);
      await save({ status: "ready", voice, mediaId, marks: r.marks, seconds: r.seconds });
      // One recording per project is plenty. They are large.
      await many("DELETE FROM media WHERE id=?", old.map((m) => [m.id]));
    } catch (e) {
      console.error("[voice]", e);
      await save({ ...before, limited: true });
    }
  })());
}

/** One chat reply, read aloud. */
export async function readReply(row: ActivityRow, index: number, voice: VoiceId) {
  const d = row.data ? (JSON.parse(row.data) as Data) : null;
  const m = d?.kind === "chat" ? d.messages[index] : undefined;
  if (m?.role !== "tutor") throw new HttpError(404, "There is nothing to read there.");
  const r = await recordVoice([m.text], voice, true);
  if (!r) throw new HttpError(503, "The voice is at its free limit for now.");
  return r.wav;
}

export async function startLearn(project: ProjectRow, visualsOn: boolean, voice: VoiceId) {
  const topics = await mapped(project);
  const focus = chooseTopics(project, topics, 2, false);
  const write = visualsOn ? 2 : 0;
  const steps: Step[] = [...(visualsOn ? [["Choosing visuals", 5], ["Making the visuals", 10]] as const : []), ["Planning the lesson", 12], ["Writing the lesson", 12]];
  const aid = await begin(project, "learn", focus, steps, async (go) => {
    const names = focus.map((t) => t.name), sample = !!project.sample;
    const list = p.topicList(topics);
    const parts: Part[] = hasAi() ? [{ text: await material(project.id, names, Math.min(60_000, materialBudget())) }] : [];
    const visuals: Visual[] = [], dropped: string[] = [];
    if (visualsOn) {
      const plan = await ask("plan", sample, { focus: trailNames(focus, topics) }, { prompt: p.P.plan(names, list), parts, schema: p.planSchema, light: true, onSwitch: go.writing(0, "title", 3, () => "").onSwitch });
      const doing = { algorithm: "Working through", code: "Running the code for", diagram: "Finding and checking a diagram for" };
      const say = (v: p.VisualNeed) => `${doing[v.kind]} ${v.title}`;
      go.step(1, say(plan.visuals[0]!));
      let made = 0;
      const left = new Set(plan.visuals);
      const all = await Promise.all(plan.visuals.map(async (need, i) => {
        const v = await makeVisual(project, need, `v${i + 1}`).catch((e) => (console.warn("[visual]", String(e).slice(0, 300)), null));
        left.delete(need);
        const [next] = left;
        go.part(++made / plan.visuals.length, next ? say(next) : "");
        return v;
      }));
      all.forEach((v, i) => { if (v) visuals.push(v); else dropped.push(plan.visuals[i]!.title); });
    }
    go.step(write);
    const r = await ask("lecture", sample, { focus: trailNames(focus, topics), visuals: visuals.map((v) => v.id), visualsOn: visuals.length > 0 }, {
      prompt: p.P.lecture(names, list, await studentNotes(project.id), visuals.length ? visuals.map(describe).join("\n\n") : null), parts, schema: p.lectureSchema, ...go.writing(write + 1, "say", 20, (n) => `Part ${n} of about 20`),
    });
    const segments = r.segments.map((s) => {
      const v = visuals.find((x) => x.id === s.visual);
      return { say: s.say, visual: v?.id ?? null, at: v ? Math.min(lengthOf(v) - 1, Math.max(0, s.at ?? 0)) : null };
    });
    await remember(project.id, `Had a lesson on ${names.join(" and ")}.`);
    await run("UPDATE projects SET focus=? WHERE id=?", JSON.stringify(focus.map((t) => t.id)), project.id);
    return { kind: "lecture", title: r.title, visualsOn: visuals.length > 0, visuals, segments, dropped, starters: r.starters, audio: { status: "none", voice, mediaId: null, marks: [], seconds: 0 } } as LearnView;
  }, (made) => recordLesson(project.id, made, voice));
  return aid;
}

/* ---------- fill gaps ---------- */

export async function startGaps(project: ProjectRow): Promise<string> {
  const topics = await mapped(project);
  const focus = chooseTopics(project, topics, 2, false);
  const lesson = await newest(project.id, "learn");
  const starters = lesson?.data ? ((JSON.parse(lesson.data) as { starters?: string[] }).starters ?? []) : [];
  const aid = id();
  const data: Data = { kind: "chat", messages: [], topics: focus.map((t) => t.name), starters: starters.length ? starters.slice(0, 4) : focus.map((t) => `Can you explain ${t.name} a different way?`) };
  await run("DELETE FROM activities WHERE project_id=? AND phase='gaps' AND status IN ('error','ready')", project.id);
  await run("INSERT INTO activities (id,project_id,phase,cycle,status,topics,data,created) VALUES (?,?,'gaps',?,'ready',?,?,?)", aid, project.id, project.cycle, JSON.stringify(data.topics), JSON.stringify(data), now());
  return aid;
}

export async function chat(project: ProjectRow, row: ActivityRow, text: string) {
  const d = JSON.parse(row.data!) as GapsView & { topics: string[] };
  if (row.phase !== "gaps" || row.status !== "ready") throw new HttpError(409, "This conversation is closed.");
  if (d.messages.length >= 80) throw new HttpError(409, "This conversation is getting long. Head to practice and come back next round.");
  const topics = await scoredTopics(project.id);
  const lesson = await newest(project.id, "learn");
  const said = lesson?.data ? (JSON.parse(lesson.data) as LearnView).segments.map((s) => s.say).join(" ").slice(0, 7000) : "";
  const history = d.messages.slice(-10).map((m) => `${m.role === "user" ? "Student" : "You"}: ${m.text}`).join("\n");
  const r = await ask("chat", !!project.sample, { text, projectId: project.id }, {
    prompt: `${p.P.chat(d.topics, p.topicList(topics))}\n\nThe lesson they heard:\n${said}\n\nConversation so far:\n${history}\n\nTheir new message:\n${quote(text)}`,
    parts: hasAi() ? [{ text: await material(project.id, [text, ...d.topics], Math.min(24_000, materialBudget())) }] : [], schema: p.chatSchema, light: true,
  });
  // Read again, in case two messages were sent close together.
  await tx(async () => {
    const fresh = JSON.parse((await one<ActivityRow>("SELECT * FROM activities WHERE id=?", row.id))!.data!) as typeof d;
    fresh.messages.push({ role: "user", text }, { role: "tutor", text: r.reply });
    await run("UPDATE activities SET data=? WHERE id=?", JSON.stringify(fresh), row.id);
    if (r.confusion) await remember(project.id, r.confusion);
  });
}

/* ---------- practice ---------- */

export async function startPractice(project: ProjectRow, kind: PracticeKind | null) {
  const topics = await mapped(project);
  const focus = chooseTopics(project, topics, 2, false);
  const steps = [["Reading your sources", 3], ["Writing the exercise", 4], ["Checking that it works", 5]] as const;
  return begin(project, "practice", focus, steps, async (go) => {
    const names = focus.map((t) => t.name);
    const parts: Part[] = hasAi() ? [{ text: await material(project.id, names, Math.min(60_000, materialBudget())) }] : [];
    const nth = (await one<{ n: number }>("SELECT count(*) n FROM activities WHERE project_id=? AND phase='practice'", project.id))!.n;
    let problem = "";
    for (let round = 0; round < 3; round++) {
      const r = await ask("practice", !!project.sample, { kind, topics, nth }, { prompt: p.P.practice(p.topicList(topics), names, round === 2 && !kind ? "explain" : kind, problem), parts, schema: p.practiceSchema, light: true, ...(round ? {} : go.writing(1, "reason", 1, () => "")) });
      const topic = topics[r.topic - 1] ?? focus[0]!;
      go.step(2, round ? "Checking the new version" : "");
      const built = await buildPractice(r).catch((e) => (e instanceof Error ? e.message : "It did not work."));
      if (typeof built !== "string") return { kind: "practice", topicId: topic.id, topic: topic.name, reason: r.reason, ...built } as PracticeData;
      problem = built;
      console.warn(`[practice] ${r.kind} failed a check: ${built.slice(0, 200)}`);
      go.step(2, "That one failed a check, so a new one is being written.");
      if (!hasAi()) break;
    }
    throw new HttpError(503, "The exercise did not pass its checks. Try again or pick another kind.");
  });
}

/** Sometimes a model writes the two characters \\n where it means a new line. */
const codeLines = (s: string) => (s.includes("\n") ? s : s.replaceAll("\\n", "\n")).replace(/\s+$/, "").split("\n").map((l) => l.trimEnd());

async function buildPractice(r: p.RawPractice): Promise<object> {
  if (r.kind === "explain" && r.explain) return { type: "explain", ...r.explain };
  if (r.kind === "blanks" && r.blanks) {
    const rounds = makeBlanks(r.blanks.text, r.blanks.keyTerms, r.blanks.isCode);
    return { type: "blanks", title: r.blanks.title, isCode: r.blanks.isCode, text: r.blanks.text, rounds, round: 0, scores: [], last: null };
  }
  if (r.kind === "bug" && r.bug) {
    const good = codeLines(r.bug.fixedCode), at = good.findIndex((l) => l.trim() === r.bug!.line.trim());
    if (at < 0 || !r.bug.line.trim()) throw new Error("line must be copied exactly from fixedCode.");
    const indent = /^\s*/.exec(good[at]!)![0];
    const tries = r.bug.broken.map((x) => ({ ...x, code: good.with(at, indent + x.line.trim()) })).filter((x) => x.line.trim() && !x.line.trim().includes("\n") && x.code[at] !== good[at]);
    // Every version really runs, so the bug is a real one. The first that shows is used.
    const [a, ...rest] = await runPython([good, ...tries.map((x) => x.code)].map((x) => ({ code: x.join("\n") })));
    if (!a!.ok || !a!.stdout.trim()) throw new Error(`fixedCode failed: ${a!.error ?? "it printed nothing"}`);
    // A typo is no puzzle, so a version that cannot even start does not count.
    const hit = rest.findIndex((b) => b.stdout !== a!.stdout && !b.error?.startsWith("SyntaxError"));
    if (hit < 0) throw new Error("None of the broken lines changed what the program prints. Use an input where the mistake shows.");
    const bug = tries[hit]!, b = rest[hit]!;
    return { type: "bug", task: r.bug.task, code: bug.code.join("\n"), fixed: good[at]!.trim(), line: at + 1, expected: short(a!.stdout.trim(), 600), actual: short((b.stdout + (b.error ? `\n${b.error}` : "")).trim(), 600), explanation: bug.explanation };
  }
  if (r.kind === "trace" && r.trace) {
    if (r.trace.algorithm) {
      const items = algorithmItems(runAlgorithm(r.trace.algorithm));
      if (items.length < 2) throw new Error("That algorithm has no clear next step to predict. Pick a search, traversal or graph algorithm.");
      return { type: "trace", title: r.trace.title, mode: "algorithm", code: null, items, index: 0, log: [] };
    }
    if (r.trace.code) {
      const code = codeLines(r.trace.code).join("\n");
      const [run1] = await runPython([{ code, trace: true }]);
      if (!run1!.ok) throw new Error(`The code failed: ${run1!.error}`);
      const items = codeItems(code, run1!.steps);
      if (items.length < 2) throw new Error("The code is too simple to trace. Use a loop or recursion.");
      return { type: "trace", title: r.trace.title, mode: "code", code, items, index: 0, log: [] };
    }
  }
  throw new Error(`The "${r.kind}" part was empty.`);
}

/** Hides more each round: key terms, longer phrases, whole sentences or lines, everything. */
export function makeBlanks(text: string, terms: string[], isCode: boolean): BlankRound[] {
  const src = text.trim();
  const tokens = src.match(/[\p{L}\p{N}_]+(?:['.-][\p{L}\p{N}_]+)*|\s+|[^\s]/gu) ?? [];
  const isWord = (t: string) => /[\p{L}\p{N}]/u.test(t);
  const want = new Set(terms.flatMap((t) => t.toLowerCase().split(/\s+/)).map((t) => t.replace(/^[^\p{L}\p{N}_]+|[^\p{L}\p{N}_]+$/gu, "")).filter(Boolean));
  const key = tokens.map((t) => want.has(t.toLowerCase()));
  if (key.filter(Boolean).length < 2) throw new Error("keyTerms must be single words copied exactly from the text.");
  // In prose each term is hidden once, so a round stays short.
  const once = new Set<string>();
  const first = key.map((k, i) => k && !once.has(tokens[i]!.toLowerCase()) && !!once.add(tokens[i]!.toLowerCase()));

  const wide = first.map(() => false);
  first.forEach((k, i) => {
    if (!k) return;
    let n = 0;
    for (let j = i; j < tokens.length && n < 3 && !tokens[j]!.includes("\n") && !/^[.;!?]$/.test(tokens[j]!); j++) {
      wide[j] = true;
      if (isWord(tokens[j]!)) n++;
    }
  });

  const unit: number[] = [];
  let u = 0;
  tokens.forEach((t, i) => {
    unit.push(u);
    if (isCode ? t.includes("\n") : /^[.!?]$/.test(t) && /^\s/.test(tokens[i + 1] ?? " ")) u++;
  });
  const alternate = unit.map((n) => n % 2 === 1);

  const build = (hide: boolean[]): BlankRound => {
    const pieces: BlankPiece[] = [], answers: string[] = [];
    const text = (s: string) => {
      const p = pieces.at(-1);
      if (!s) return;
      if (p && "text" in p) p.text += s;
      else pieces.push({ text: s });
    };
    for (let i = 0; i < tokens.length; ) {
      if (!hide[i]) { text(tokens[i++]!); continue; }
      let j = i;
      while (j < tokens.length && hide[j] && !(isCode && j > i && tokens[j]!.includes("\n"))) j++;
      const raw = tokens.slice(i, j).join("");
      const lead = /^\s*/.exec(raw)![0], tail = raw.length > lead.length ? /\s*$/.exec(raw)![0] : "";
      const body = raw.trim();
      text(lead);
      if (body) { pieces.push({ blank: answers.length, width: Math.min(60, body.length) }); answers.push(body); }
      text(tail);
      i = j;
    }
    return { pieces, answers };
  };
  const rounds = [build(first), build(wide)];
  if (u > 1) rounds.push(build(alternate));
  rounds.push({ pieces: [{ blank: 0, width: 60 }], answers: [src] });
  return rounds.filter((r) => r.answers.length);
}

/** 0 to 1: how much of the expected wording is there, in order. */
export function overlap(given: string, expected: string): number {
  const w = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_.,;!?'"]/gu) ?? [];
  const a = w(given).slice(0, 400), b = w(expected);
  if (!a.length || !b.length) return 0;
  let prev = Array<number>(b.length + 1).fill(0);
  for (const x of a) {
    const row = [0];
    b.forEach((y, j) => row.push(x === y ? prev[j]! + 1 : Math.max(prev[j + 1]!, row[j]!)));
    prev = row;
  }
  return (2 * prev[b.length]!) / (a.length + b.length);
}

function algorithmItems(frames: Frame[]): TraceItem[] {
  return frames.flatMap((f, i) => {
    if (!f.ask || !i) return [];
    // The start node is a given, so asking for it teaches nothing.
    if (i === 1 && frames[0]!.focus.includes(f.focus[0]!)) return [];
    // Queues and stacks on screen would give the answer away.
    const { aux: _, ask: __, ...shown } = frames[i - 1]!;
    const id = f.focus[0]!;
    return [{ question: f.ask, with: "click" as const, accept: [id], show: labelFor(f, id), frame: { ...shown, focus: [] }, step: null }];
  }).slice(0, 7);
}
const labelFor = (f: Frame, x: string) => f.graph?.nodes.find((n) => n.id === x)?.label ?? (f.array ? `${f.array.cells[Number(x)]?.label} (index ${x})` : x);

function codeItems(code: string, steps: TraceStep[]): TraceItem[] {
  const branches = new Set(code.split("\n").flatMap((l, i) => (/^\s*(for|while|if|elif|return)\b/.test(l) ? [i + 1] : [])));
  const items: TraceItem[] = [];
  let sinceLine = 0;
  for (let i = 1; i + 1 < steps.length && items.length < 8; i++) {
    const s = steps[i]!, n = steps[i + 1]!;
    const changed = s.depth === n.depth && s.fn === n.fn ? Object.keys(n.vars).filter((k) => n.vars[k] !== s.vars[k] && n.vars[k]!.length <= 24 && !n.vars[k]!.startsWith("<")) : [];
    if (changed.length === 1 && !branches.has(s.line)) {
      const k = changed[0]!;
      items.push({ question: `After line ${s.line} runs, what is ${k}?`, with: "value", accept: [n.vars[k]!], show: n.vars[k]!, frame: null, step: s });
    } else if (branches.has(s.line) && (n.line !== s.line + 1 || sinceLine > 1)) {
      sinceLine = 0;
      items.push({ question: `Line ${s.line} is about to run. Which line runs after it?`, with: "line", accept: [String(n.line)], show: `Line ${n.line}`, frame: null, step: s });
    } else sinceLine++;
  }
  return items;
}

const plainValue = (s: string) => s.replace(/\s+/g, "").replace(/"/g, "'").replace(/^'(.*)'$/, "$1").toLowerCase();

/** Handles exercises with several steps: blanks rounds and tracing. */
export async function step(project: ProjectRow, row: ActivityRow, answers: string[]) {
  const d = JSON.parse(row.data!) as Data;
  if (row.status !== "ready" || d.kind !== "practice") throw new HttpError(409, "This exercise is finished.");
  const save = async () => {
    // Only the first of two identical requests may move the exercise forward.
    if (!(await run("UPDATE activities SET data=? WHERE id=? AND data=? AND status='ready'", JSON.stringify(d), row.id, row.data)).changes) throw new HttpError(409, "That step was already handed in.");
  };
  if (d.type === "trace") {
    const it = d.items[d.index]!;
    const given = (answers[0] ?? "").trim();
    const ok = it.accept.some((a) => a === given || (it.with === "value" && plainValue(a) === plainValue(given)));
    const shown = it.with === "line" ? (given ? `Line ${given}` : "") : it.with === "click" && it.frame ? labelFor(it.frame, given) : given;
    d.log.push({ question: it.question, correct: ok, given: shown, answer: it.show });
    d.index++;
    await save();
    if (d.index < d.items.length) return;
    const score = d.log.filter((l) => l.correct).length / d.log.length;
    await finishPractice(project, await fresh(row.id), d, score, "Trace", { summary: score === 1 ? "Every step was right." : `You predicted ${d.log.filter((l) => l.correct).length} of ${d.log.length} steps.` });
    return;
  }
  if (d.type !== "blanks") throw new HttpError(409, "This exercise is handed in all at once.");
  const cur = d.rounds[d.round]!, last = d.round === d.rounds.length - 1;
  if (last) {
    const given = (answers[0] ?? "").slice(0, 6000);
    let score = overlap(given, d.text), good: string[] = [], fix: string[] = [];
    if (!d.isCode && given.trim()) {
      const g = await ask("recall", !!project.sample, { given, text: d.text }, { prompt: p.P.recall(d.text), parts: [{ text: quote(given) }], schema: p.explainGradeSchema, light: true });
      ({ score, good, fix } = g);
    }
    d.scores.push(score);
    d.round++;
    await save();
    const w = d.scores.map((_, i) => i + 1);
    const total = d.scores.reduce((n, s, i) => n + s * w[i]!, 0) / w.reduce((a, b) => a + b, 0);
    await finishPractice(project, await fresh(row.id), d, total, "Blanks", { summary: score >= 0.8 ? "You rebuilt it from nothing. That one is yours now." : "You got through every round. Compare your version with the original.", good, fix, answer: d.text });
    return;
  }
  d.last = cur.answers.map((a, i) => {
    const given = (answers[i] ?? "").trim();
    return { answer: a, given, ok: answersMatch(given, [a]) || (a.includes(" ") && overlap(given, a) >= (d.isCode ? 0.9 : 0.6)) };
  });
  d.scores.push(d.last.filter((x) => x.ok).length / d.last.length);
  d.round++;
  await save();
}
const fresh = async (aid: string) => (await one<ActivityRow>("SELECT * FROM activities WHERE id=?", aid))!;

function finishPractice(project: ProjectRow, row: ActivityRow, d: PracticeData, score: number, kind: string, extra: Partial<ActivityResult> & { summary: string }) {
  return record(project, row, score, () => addEvidence(project.id, d.topicId, `Practice: ${kind.toLowerCase()}`, score, 1.6), (changes) => ({ ...extra, changes }));
}

/* ---------- handing in ---------- */

const busy = new Set<string>();
export async function submit(project: ProjectRow, row: ActivityRow, body: { answers?: Record<string, string>; text?: string; line?: number }) {
  if (row.status !== "ready" || !row.data) throw new HttpError(409, "That was already handed in.");
  if (busy.has(row.id)) throw new HttpError(409, "That is being graded right now.");
  busy.add(row.id);
  try {
    const d = JSON.parse(row.data) as Data;
    if (d.kind === "test") return void (await gradeTest(project, row, d, body.answers ?? {}));
    if (d.kind === "practice" && d.type === "bug") {
      const ok = body.line === d.line;
      return void await finishPractice(project, row, d, ok ? 1 : 0, "Find the bug", { summary: ok ? `Yes, line ${d.line} is the problem.` : `The problem is on line ${d.line}.`, fix: [d.explanation], answer: d.fixed });
    }
    if (d.kind === "practice" && d.type === "explain") {
      const text = (body.text ?? "").trim();
      if (text.length < 10) throw new HttpError(422, "Write at least a sentence first.");
      const g = await ask("explainGrade", !!project.sample, { text, rubric: d.rubric }, { prompt: p.P.explainGrade(d.prompt, d.rubric), parts: [{ text: quote(text) }], schema: p.explainGradeSchema });
      if (g.misconception) await remember(project.id, g.misconception);
      return void await finishPractice(project, row, d, g.score, "Explain it back", { summary: g.summary, good: g.good, fix: g.fix, answer: g.answer });
    }
    throw new HttpError(409, "There is nothing to hand in here.");
  } finally {
    busy.delete(row.id);
  }
}

/* ---------- learned offline ---------- */

export async function learnedOffline(project: ProjectRow, input: { text: string; score: number | null; right: string; wrong: string; parts: Part[] }): Promise<ActivityResult> {
  const topics = await mapped(project);
  const facts = [
    input.text && `What they did:\n${input.text}`, input.score !== null && `Score they reported: ${input.score}%`,
    input.right && `Questions they got right: ${input.right}`, input.wrong && `Questions they got wrong: ${input.wrong}`,
  ].filter(Boolean).join("\n\n");
  const r = await ask("offline", !!project.sample, { ...input, topics }, {
    prompt: p.P.offline(p.topicList(topics)), parts: [{ text: quote(short(facts || "See the attached file.", 60_000)) }, ...input.parts], schema: p.offlineSchema,
  });
  // The student's own number always wins over the AI's count.
  const percent = input.score ?? r.percent;
  const hits = r.results.filter((x) => topics[x.topic - 1]);
  const score = percent !== null ? percent / 100 : hits.length ? hits.reduce((n, x) => n + x.score, 0) / hits.length : 0;
  return record(project, null, score, async () => {
    for (const x of hits) await addEvidence(project.id, topics[x.topic - 1]!.id, "Learned offline", x.score, 2, x.note);
    if (percent !== null) await run("INSERT INTO scores VALUES (?,?,?,?,?)", id(), project.id, "offline", percent, now());
    for (const m of r.misconceptions) await remember(project.id, m);
    await remember(project.id, `Offline work: ${r.summary}`);
  }, (changes) => ({ summary: r.summary, changes }));
}

/* ---------- moving on ---------- */

const NEXT: Record<Phase, Phase> = { test: "learn", learn: "gaps", gaps: "practice", practice: "test" };
export async function advance(project: ProjectRow, to?: Phase) {
  const open = await newest(project.id, project.phase);
  if (open?.status === "ready" && (project.phase === "learn" || project.phase === "gaps")) await run("UPDATE activities SET status='done' WHERE id=?", open.id);
  const next = to ?? NEXT[project.phase];
  const wrapped = !to && project.phase === "practice";
  await run("UPDATE projects SET phase=?, cycle=cycle+?, focus=CASE WHEN ? THEN '[]' ELSE focus END, updated=? WHERE id=?", next, wrapped ? 1 : 0, wrapped ? 1 : 0, now(), project.id);
}

/* ---------- what the browser may see ---------- */

export function viewOf(row: ActivityRow): Activity {
  return {
    id: row.id, phase: row.phase, status: row.status, progress: row.status === "generating" ? progressOf(row.stage) : null, error: row.error, topics: JSON.parse(row.topics),
    view: row.data ? safeView(JSON.parse(row.data) as Data) : null, result: row.result ? JSON.parse(row.result) : null,
  };
}

function safeView(d: Data): ActivityView {
  if (d.kind === "test") return { kind: d.exam ? "exam" : "quick", format: d.format, reason: d.reason, minutes: d.minutes, questions: d.qs.map((x) => x.q) };
  if (d.kind === "lecture") return { kind: "lecture", title: d.title, visualsOn: d.visualsOn, visuals: d.visuals, segments: d.segments, dropped: d.dropped, audio: !d.audio || (d.audio.status === "recording" && !isRecording(d.audio)) ? silent(d.audio?.voice ?? "Sulafat") : d.audio };
  if (d.kind === "chat") return { kind: "chat", messages: d.messages, starters: d.starters };
  const base = { reason: d.reason, topic: d.topic };
  if (d.type === "explain") return { kind: "explain", ...base, prompt: d.prompt, hints: d.hints };
  if (d.type === "bug") return { kind: "bug", ...base, task: d.task, code: d.code, expected: d.expected, actual: d.actual };
  if (d.type === "blanks") {
    const i = Math.min(d.round, d.rounds.length - 1);
    return { kind: "blanks", ...base, title: d.title, isCode: d.isCode, round: i + 1, rounds: d.rounds.length, pieces: d.rounds[i]!.pieces, full: i === d.rounds.length - 1, last: d.last };
  }
  const i = Math.min(d.index, d.items.length - 1), it = d.items[i]!;
  return { kind: "trace", ...base, title: d.title, mode: d.mode, question: it.question, answerWith: it.with, index: i, total: d.items.length, frame: it.frame, code: d.code, step: it.step, log: d.log } satisfies PracticeView;
}

export const latest = async (project: ProjectRow, phase: Phase) => {
  const r = await newest(project.id, phase);
  return r && r.cycle === project.cycle ? viewOf(r) : null;
};
