import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { config } from "./config.ts";
import { aiStatus } from "./ai/provider.ts";
import { all, clearStuck, id, now, one, readMedia, run, type ActivityRow, type ProjectRow } from "./db.ts";
import * as ingest from "./ingest.ts";
import * as journey from "./journey.ts";
import { later } from "./later.ts";
import { progressOf } from "./progress.ts";
import { levelOf, scoredTopics } from "./mastery.ts";
import { SAMPLE_NAME, SAMPLE_SOURCE, SAMPLE_TITLE } from "./sample/source.ts";
import { SAMPLE_MAP } from "./sample/replies.ts";
import { checkPassword, clientIp, currentUser, endSession, guardOrigin, hashPassword, headers, HttpError, limit, startSession } from "./security.ts";
import { humanize } from "./text.ts";
import type { Part } from "./ai/provider.ts";
import { VOICES, type Project, type ProjectCard, type Source, type User, type VoiceId } from "../shared/types.ts";

type Env = { Variables: { user: User; project: ProjectRow } };
export const app = new Hono<Env>();
app.use(headers);
app.use("/api/*", guardOrigin);
app.use("/api/*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  await next();
});

app.onError((e, c) => {
  if (e instanceof HttpError) return c.json({ error: e.message }, e.status);
  if (e instanceof z.ZodError) return c.json({ error: e.issues[0]?.message ?? "Something in that request was not right." }, 422);
  if (e instanceof SyntaxError) return c.json({ error: "That request was not readable." }, 400);
  console.error(e);
  return c.json({ error: "Something went wrong on our side. Try again." }, 500);
});

const json = bodyLimit({ maxSize: 2_000_000, onError: () => { throw new HttpError(413, "That is too much text at once."); } });
const upload = bodyLimit({ maxSize: ingest.MAX_FILE + 100_000, onError: () => { throw new HttpError(413, "Files can be up to 18 MB."); } });

/* ---------- accounts ---------- */

const email = z.string().trim().toLowerCase().max(200).pipe(z.email("Enter a valid email address."));
const password = z.string().min(10, "Use at least 10 characters for your password.").max(200);

app.get("/api/me", async (c) => c.json({ user: (await currentUser(c)) ?? null, ai: aiStatus(), signups: config.allowSignups }));

app.post("/api/signup", json, async (c) => {
  if (!config.allowSignups) throw new HttpError(403, "New accounts are turned off.");
  await limit(`signup:${clientIp(c)}`, 8, 3600_000);
  const b = z.object({ email, password, name: z.string().trim().min(1, "Enter your name.").max(60) }).parse(await c.req.json());
  if (await one("SELECT 1 FROM users WHERE email=?", b.email)) throw new HttpError(409, "There is already an account with that email.");
  const uid = id();
  await run("INSERT INTO users VALUES (?,?,?,?,?)", uid, b.email, humanize(b.name), await hashPassword(b.password), now());
  await startSession(c, uid);
  return c.json({ ok: true });
});
app.post("/api/login", json, async (c) => {
  const b = z.object({ email, password: z.string().max(200) }).parse(await c.req.json());
  await limit(`login:${clientIp(c)}`, 30, 900_000);
  await limit(`login:${b.email}`, 8, 900_000);
  const u = await one<{ id: string; pass_hash: string }>("SELECT id, pass_hash FROM users WHERE email=?", b.email);
  if (!(await checkPassword(b.password, u?.pass_hash))) throw new HttpError(401, "That email and password do not match.");
  await startSession(c, u!.id);
  return c.json({ ok: true });
});
app.post("/api/logout", async (c) => {
  await endSession(c);
  return c.json({ ok: true });
});

app.use("/api/projects/*", needUser);
app.use("/api/projects", needUser);
async function needUser(c: Parameters<typeof currentUser>[0], next: () => Promise<void>) {
  const u = await currentUser(c);
  if (!u) throw new HttpError(401, "Please sign in.");
  c.set("user", u);
  await next();
}

/* ---------- projects ---------- */

const projectBody = z.object({ name: z.string().trim().min(1, "Give your project a name.").max(60), type: z.enum(["exam", "skill"]) });

app.get("/api/projects", async (c) => {
  const rows = await all<ProjectRow>("SELECT * FROM projects WHERE user_id=? ORDER BY updated DESC", c.get("user").id);
  return c.json(await Promise.all(rows.map(async (p): Promise<ProjectCard> => {
    const [topics, count] = await Promise.all([scoredTopics(p.id), one<{ n: number }>("SELECT count(*) n FROM sources WHERE project_id=?", p.id)]);
    return {
      id: p.id, name: p.name, type: p.type, sample: !!p.sample, updatedAt: p.updated, phase: p.phase, level: await levelOf(p.id, p.type, topics), sourceCount: count!.n,
      pillars: topics.filter((t) => !t.parent_id).map((t) => ({ name: t.name, mastery: t.mastery, hue: t.hue })),
    };
  })));
});

async function newProject(userId: string, name: string, type: "exam" | "skill", sample = 0) {
  if ((await one<{ n: number }>("SELECT count(*) n FROM projects WHERE user_id=?", userId))!.n >= 100) throw new HttpError(409, "You have 100 projects. Delete one first.");
  const pid = id();
  await run("INSERT INTO projects (id,user_id,name,type,sample,created,updated) VALUES (?,?,?,?,?,?,?)", pid, userId, humanize(name), type, sample, now(), now());
  return pid;
}
app.post("/api/projects", json, async (c) => {
  const b = projectBody.parse(await c.req.json());
  return c.json({ id: await newProject(c.get("user").id, b.name, b.type) });
});
app.post("/api/projects/sample", async (c) => {
  const pid = await newProject(c.get("user").id, SAMPLE_NAME, "exam", 1);
  await ingest.finishSource(pid, await ingest.beginSource(pid, "text", SAMPLE_TITLE, null), SAMPLE_TITLE, SAMPLE_SOURCE);
  await journey.saveMap(pid, SAMPLE_MAP, []);
  await run("UPDATE projects SET map_stale=0 WHERE id=?", pid);
  return c.json({ id: pid });
});

app.use("/api/projects/:id/*", loadProject);
app.use("/api/projects/:id", loadProject);
async function loadProject(c: any, next: () => Promise<void>) {
  if (c.req.param("id") === "sample") return next();
  // Another person's project looks exactly like one that does not exist.
  const p = await one<ProjectRow>("SELECT * FROM projects WHERE id=? AND user_id=?", c.req.param("id"), c.get("user").id);
  if (!p) throw new HttpError(404, "That project does not exist.");
  c.set("project", p);
  await next();
}

const sourceView = `SELECT id, kind, title, origin, length(text) chars, status, error, created createdAt FROM sources`;

app.get("/api/projects/:id", async (c) => {
  const pid = c.get("project").id;
  await clearStuck(pid);
  const [fresh, topics, sources, history, notes] = await Promise.all([
    one<ProjectRow>("SELECT * FROM projects WHERE id=?", pid),
    scoredTopics(pid),
    all<Source>(`${sourceView} WHERE project_id=? ORDER BY created DESC`, pid),
    all<Project["history"][number]>("SELECT e.id, e.kind, t.name topic, e.score, e.note, e.created createdAt FROM evidence e LEFT JOIN topics t ON t.id=e.topic_id WHERE e.project_id=? ORDER BY e.created DESC LIMIT 60", pid),
    all<Project["notes"][number]>("SELECT id, text, created createdAt FROM notes WHERE project_id=? ORDER BY created DESC LIMIT 12", pid),
  ]);
  if (!fresh) throw new HttpError(404, "That project does not exist.");
  const p = fresh;
  const body: Project = {
    id: p.id, name: p.name, type: p.type, sample: !!p.sample, phase: p.phase, cycle: p.cycle, mapStale: !!p.map_stale, mapStatus: p.map_status, mapError: p.map_error, mapProgress: p.map_status === "building" ? progressOf(p.map_stage) : null,
    focus: JSON.parse(p.focus), level: await levelOf(p.id, p.type, topics), canExam: topics.length > 0,
    sources, history, notes,
    topics: topics.map((t) => ({ id: t.id, parentId: t.parent_id, name: t.name, summary: t.summary, weight: t.weight, hue: t.hue, mastery: t.mastery, evidence: t.evidence })),
  };
  return c.json(body);
});
app.patch("/api/projects/:id", json, async (c) => {
  const b = projectBody.partial().extend({ focus: z.array(z.string().max(40)).max(5).optional() }).parse(await c.req.json());
  const p = c.get("project");
  const known = b.focus && new Set((await all<{ id: string }>("SELECT id FROM topics WHERE project_id=?", p.id)).map((t) => t.id));
  const focus = b.focus?.filter((t) => known!.has(t));
  await run("UPDATE projects SET name=?, type=?, focus=?, updated=? WHERE id=?", b.name ? humanize(b.name) : p.name, b.type ?? p.type, focus ? JSON.stringify(focus) : p.focus, now(), p.id);
  return c.json({ ok: true });
});
app.delete("/api/projects/:id", async (c) => {
  const p = c.get("project");
  await run("DELETE FROM chunks WHERE project_id=?", p.id);
  await run("DELETE FROM projects WHERE id=?", p.id);
  return c.json({ ok: true });
});

/* ---------- sources ---------- */

/** Reading a source can take a while, so it happens after the reply. */
function readLater(p: ProjectRow, sid: string, work: () => Promise<{ title: string; text: string; kind?: Source["kind"] }>) {
  later(work()
    .then((r) => ingest.finishSource(p.id, sid, r.title, r.text, r.kind))
    .catch(async (e) => {
      if (!(e instanceof HttpError)) console.warn("[source]", e);
      await run("UPDATE sources SET status='error', error=? WHERE id=?", e instanceof HttpError ? e.message : "That could not be read. The file may be damaged or locked.", sid);
    }));
}

/* Vercel takes at most 4.5 MB per request, so the browser sends bigger files in pieces first. */
const PIECE = 4_000_000, HOUR = 3600_000;
app.use("/api/uploads/*", needUser);
app.put("/api/uploads/:uid/:n", bodyLimit({ maxSize: PIECE, onError: () => { throw new HttpError(413, "That piece of the file is too large."); } }), async (c) => {
  const user = c.get("user").id;
  await limit(`piece:${user}`, 600, HOUR);
  const uid = z.uuid().parse(c.req.param("uid"));
  const n = z.coerce.number().int().min(0).max(Math.ceil(ingest.MAX_FILE / 1_000_000)).parse(c.req.param("n"));
  await run("DELETE FROM uploads WHERE created<?", now() - HOUR);
  const held = (await one<{ size: number }>("SELECT coalesce(sum(length(bytes)),0) size FROM uploads WHERE user_id=?", user))!.size;
  const bytes = new Uint8Array(await c.req.arrayBuffer());
  if (held + bytes.length > ingest.MAX_FILE * 3) throw new HttpError(429, "Too many files at once. Wait a little and try again.");
  await run("INSERT OR REPLACE INTO uploads VALUES (?,?,?,?,?)", uid, user, n, bytes, now());
  return c.json({ ok: true });
});
/** The file in a form, whether it came along or was sent ahead in pieces. */
async function fileFrom(userId: string, form: Record<string, unknown>): Promise<{ name: string; bytes: Uint8Array } | null> {
  if (form.file instanceof File && form.file.size) return { name: form.file.name, bytes: new Uint8Array(await form.file.arrayBuffer()) };
  if (typeof form.upload !== "string") return null;
  const parts = await all<{ n: number; bytes: Uint8Array }>("SELECT n, bytes FROM uploads WHERE id=? AND user_id=? ORDER BY n", form.upload, userId);
  await run("DELETE FROM uploads WHERE id=? AND user_id=?", form.upload, userId);
  if (!parts.length || parts.length !== Number(form.pieces) || parts.some((p, i) => p.n !== i)) throw new HttpError(422, "Part of that file did not arrive. Try again.");
  const bytes = Buffer.concat(parts.map((p) => p.bytes));
  if (bytes.length > ingest.MAX_FILE) throw new HttpError(413, "Files can be up to 18 MB.");
  return { name: String(form.fileName ?? "file").slice(0, 200), bytes: new Uint8Array(bytes) };
}

async function roomForSource(c: any) {
  const p = c.get("project") as ProjectRow;
  await limit(`src:${c.get("user").id}`, 80, 3600_000, "That is a lot of sources in one hour. Take a short break.");
  if ((await one<{ n: number }>("SELECT count(*) n FROM sources WHERE project_id=?", p.id))!.n >= 50) throw new HttpError(409, "A project can hold 50 sources.");
  return p;
}

app.post("/api/projects/:id/sources/file", upload, async (c) => {
  const p = await roomForSource(c);
  const f = await fileFrom(c.get("user").id, await c.req.parseBody());
  if (!f) throw new HttpError(422, "Pick a file first.");
  const bytes = f.bytes;
  if (!ingest.sniff(bytes, f.name)) throw new HttpError(422, "That file type is not supported. Try PDF, Word, PowerPoint, text, code, images or audio.");
  const sid = await ingest.beginSource(p.id, "file", f.name, null);
  readLater(p, sid, () => ingest.readFile(f.name, bytes));
  return c.json({ id: sid });
});
app.post("/api/projects/:id/sources/text", json, async (c) => {
  const p = await roomForSource(c);
  const b = z.object({ title: z.string().trim().max(120), text: z.string().trim().min(20, "Paste at least a sentence or two.").max(1_500_000) }).parse(await c.req.json());
  const title = b.title || b.text.split("\n")[0]!.slice(0, 80);
  const sid = await ingest.beginSource(p.id, "text", title, null);
  await ingest.finishSource(p.id, sid, title, b.text);
  return c.json({ id: sid });
});
app.post("/api/projects/:id/sources/link", json, async (c) => {
  const p = await roomForSource(c);
  const { url } = z.object({ url: z.string().trim().max(2000).pipe(z.url({ protocol: /^https?$/, error: "Enter a full link that starts with https://" })) }).parse(await c.req.json());
  const sid = await ingest.beginSource(p.id, ingest.youtubeId(url) ? "youtube" : "web", url, url);
  readLater(p, sid, () => ingest.readLink(url));
  return c.json({ id: sid });
});
app.get("/api/projects/:id/wikipedia", async (c) => {
  await limit(`wiki:${c.get("user").id}`, 60, 600_000);
  return c.json(await ingest.searchWikipedia(z.string().trim().min(2, "Type a topic to search for.").max(100).parse(c.req.query("q"))));
});
app.post("/api/projects/:id/sources/wikipedia", json, async (c) => {
  const p = await roomForSource(c);
  const b = z.object({ pageId: z.number().int().positive(), title: z.string().max(200) }).parse(await c.req.json());
  const sid = await ingest.beginSource(p.id, "wikipedia", b.title, `https://en.wikipedia.org/?curid=${b.pageId}`);
  readLater(p, sid, () => ingest.readWikipedia(b.pageId));
  return c.json({ id: sid });
});
app.get("/api/projects/:id/sources/:sid", async (c) => {
  const s = await one<{ title: string; text: string }>("SELECT title, substr(text,1,200000) text FROM sources WHERE id=? AND project_id=?", c.req.param("sid"), c.get("project").id);
  if (!s) throw new HttpError(404, "That source does not exist.");
  return c.json(s);
});
app.delete("/api/projects/:id/sources/:sid", async (c) => {
  await ingest.removeSource(c.get("project").id, c.req.param("sid"));
  return c.json({ ok: true });
});

app.get("/api/projects/:id/media/:mid", async (c) => {
  const m = await one<{ mime: string; bytes: Uint8Array }>("SELECT mime, bytes FROM media WHERE id=? AND project_id=?", c.req.param("mid"), c.get("project").id);
  if (!m) throw new HttpError(404, "That image does not exist.");
  c.header("Content-Type", m.mime);
  c.header("Cache-Control", "private, max-age=86400");
  const parts = readMedia(c.req.param("mid"), m.bytes);
  return c.body(new ReadableStream<Uint8Array>({
    pull: async (out) => { const { done, value } = await parts.next(); done ? out.close() : out.enqueue(value); },
  }));
});

/* ---------- map and journey ---------- */

const useAi = (c: any, max = 60) => limit(`ai:${c.get("user").id}`, max, 3600_000, "You have used a lot of AI this hour. Take a short break and come back.");

app.post("/api/projects/:id/map", async (c) => {
  await useAi(c);
  await journey.buildMap(c.get("project"));
  return c.json({ ok: true });
});
const voiceId = z.enum(Object.keys(VOICES) as [VoiceId, ...VoiceId[]]).catch("Sulafat");
const phase = z.enum(["test", "learn", "gaps", "practice"]);
app.get("/api/projects/:id/journey/:phase", async (c) => c.json(await journey.latest(c.get("project"), phase.parse(c.req.param("phase")))));
app.post("/api/projects/:id/start", json, async (c) => {
  await useAi(c);
  const p = c.get("project");
  const b = z.discriminatedUnion("phase", [
    z.object({ phase: z.literal("test"), exam: z.boolean() }),
    z.object({ phase: z.literal("learn"), visuals: z.boolean(), voice: voiceId }),
    z.object({ phase: z.literal("gaps") }),
    z.object({ phase: z.literal("practice"), kind: z.enum(["explain", "blanks", "bug", "trace"]).nullable() }),
  ]).parse(await c.req.json());
  const aid = await (b.phase === "test" ? journey.startTest(p, b.exam) : b.phase === "learn" ? journey.startLearn(p, b.visuals, b.voice) : b.phase === "gaps" ? journey.startGaps(p) : journey.startPractice(p, b.kind));
  return c.json({ id: aid });
});
app.post("/api/projects/:id/advance", json, async (c) => {
  const b = z.object({ to: phase.optional() }).parse(await c.req.json());
  await journey.advance(c.get("project"), b.to);
  return c.json({ ok: true });
});

async function activity(c: any): Promise<ActivityRow> {
  const r = await one<ActivityRow>("SELECT * FROM activities WHERE id=? AND project_id=?", c.req.param("aid"), c.get("project").id);
  if (!r) throw new HttpError(404, "That activity does not exist.");
  return r;
}
const back = async (c: any) => c.json(journey.viewOf(await activity(c)));

app.post("/api/projects/:id/activities/:aid/submit", json, async (c) => {
  const b = z.object({ answers: z.record(z.string().max(40), z.string().max(6000)).optional(), text: z.string().max(8000).optional(), line: z.number().int().optional() }).parse(await c.req.json());
  await journey.submit(c.get("project"), await activity(c), b);
  return back(c);
});
app.post("/api/projects/:id/activities/:aid/step", json, async (c) => {
  const b = z.object({ answers: z.array(z.string().max(6000)).max(80) }).parse(await c.req.json());
  await journey.step(c.get("project"), await activity(c), b.answers);
  return back(c);
});
app.post("/api/projects/:id/activities/:aid/message", json, async (c) => {
  await useAi(c, 120);
  const b = z.object({ text: z.string().trim().min(1, "Type a question first.").max(2000) }).parse(await c.req.json());
  await journey.chat(c.get("project"), await activity(c), b.text);
  return back(c);
});

app.post("/api/projects/:id/activities/:aid/voice", json, async (c) => {
  await useAi(c);
  const b = z.object({ voice: voiceId }).parse(await c.req.json());
  await journey.recordLesson(c.get("project").id, (await activity(c)).id, b.voice);
  return back(c);
});
app.post("/api/projects/:id/activities/:aid/read", json, async (c) => {
  await useAi(c, 120);
  const b = z.object({ index: z.number().int().min(0), voice: voiceId }).parse(await c.req.json());
  const wav = await journey.readReply(await activity(c), b.index, b.voice);
  c.header("Content-Type", "audio/wav");
  return c.body(new Uint8Array(wav));
});

app.post("/api/projects/:id/offline", upload, async (c) => {
  await useAi(c);
  const p = c.get("project"), b = await c.req.parseBody();
  const str = (k: string, max: number) => z.string().max(max).catch("").parse(b[k] ?? "").trim();
  const rawScore = str("score", 10).replace("%", "");
  const score = rawScore === "" ? null : z.coerce.number({ error: "The score should be a number from 0 to 100." }).min(0, "The score should be from 0 to 100.").max(100, "The score should be from 0 to 100.").parse(rawScore);
  const parts: Part[] = [];
  const file = await fileFrom(c.get("user").id, b);
  if (file) {
    const bytes = file.bytes, kind = ingest.sniff(bytes, file.name);
    if (kind?.kind === "image" && aiStatus().vision) parts.push({ mime: kind.mime, data: Buffer.from(bytes) });
    else if (!p.sample || aiStatus().provider !== "none") parts.push({ text: `<student>\n${(await ingest.readFile(file.name, bytes)).text.slice(0, 60_000)}\n</student>` });
  }
  const input = { text: str("text", 60_000), right: str("right", 2000), wrong: str("wrong", 2000), score, parts };
  if (!input.text && !input.right && !input.wrong && score === null && !parts.length) throw new HttpError(422, "Add a file, a score, or a few words about what you did.");
  return c.json(await journey.learnedOffline(p, input));
});

app.all("/api/*", () => { throw new HttpError(404, "There is nothing here."); });
