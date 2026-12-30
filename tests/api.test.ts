import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import type { Activity, Phase, Project } from "../shared/types.ts";

const PORT = 14870, BASE = `http://localhost:${PORT}`;
const dir = mkdtempSync(join(tmpdir(), "bonsai-test-"));
let server: ChildProcess;

before(async () => {
  server = spawn(process.execPath, ["server/index.ts"], {
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, BONSAI_SKIP_ENV: "1", BONSAI_DATA_DIR: dir, PORT: String(PORT), APP_ORIGINS: BASE },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await new Promise<void>((ok) => server.stdout!.on("data", (d) => String(d).includes("running") && ok()));
});
after(async () => {
  const gone = new Promise((r) => server.once("exit", r));
  server.kill();
  await gone;
  rmSync(dir, { recursive: true, force: true });
});

const client = (cookie = "") => async (method: string, path: string, body?: unknown, extra: Record<string, string> = {}) => {
  const form = body instanceof FormData;
  const r = await fetch(BASE + "/api" + path, { method, headers: { Origin: BASE, Cookie: cookie, ...(body && !form ? { "Content-Type": "application/json" } : {}), ...extra }, body: form || body instanceof Blob ? body : body ? JSON.stringify(body) : undefined });
  return { status: r.status, headers: r.headers, body: (await r.json()) as any };
};
async function signup(email: string) {
  const r = await client()("POST", "/signup", { email, name: "Test Person", password: "correct horse battery" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const set = r.headers.get("set-cookie")!;
  assert.match(set, /HttpOnly/i);
  assert.match(set, /SameSite=Strict/i);
  return client(set.split(";")[0]);
}
async function ready(me: ReturnType<typeof client>, pid: string, phase: Phase): Promise<Activity> {
  for (let i = 0; i < 100; i++) {
    const a = (await me("GET", `/projects/${pid}/journey/${phase}`)).body as Activity;
    if (a && a.status !== "generating") return a;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error("took too long");
}

test("strangers, other sites and other users are kept out", async () => {
  const a = await signup("ada@example.com"), b = await signup("bob@example.com");
  assert.equal((await client()("GET", "/projects")).status, 401);
  assert.equal((await a("POST", "/projects", { name: "x", type: "exam" }, { Origin: "https://evil.example" })).status, 403);
  const pid = (await a("POST", "/projects", { name: "Mine", type: "exam" })).body.id;
  for (const [m, p] of [["GET", ""], ["DELETE", ""], ["POST", "/map"], ["GET", "/sources/x"], ["GET", "/journey/test"]] as const) assert.equal((await b(m, `/projects/${pid}${p}`, m === "POST" ? {} : undefined)).status, 404, m + p);
  assert.equal((await client()("POST", "/login", { email: "ada@example.com", password: "nope nope nope" })).status, 401);
  assert.equal((await a("GET", `/projects/${pid}`)).headers.get("x-content-type-options"), "nosniff");
  assert.equal((await a("POST", `/projects/${pid}/sources/text`, { title: "t", text: "A long enough note \u2014 about graphs and trees." })).status, 200);
  const p = (await a("GET", `/projects/${pid}`)).body as Project;
  assert.equal(p.sources[0]!.status, "ready");
  assert.equal((await a("GET", `/projects/${pid}/sources/${p.sources[0]!.id}`)).body.text, "A long enough note, about graphs and trees.");
  const map = await a("POST", `/projects/${pid}/map`, {});
  assert.equal(map.status, 503, "own material needs a real AI, never canned content");
  for (const url of ["http://127.0.0.1:14870/api/me", "http://localhost/"]) {
    await a("POST", `/projects/${pid}/sources/link`, { url });
  }
  await new Promise((r) => setTimeout(r, 500));
  const s = ((await a("GET", `/projects/${pid}`)).body as Project).sources.filter((x) => x.kind === "web");
  assert.equal(s.length, 2);
  assert.ok(s.every((x) => x.status === "error"));
});

test("password guessing is slowed down", async () => {
  let last = 0;
  for (let i = 0; i < 9; i++) last = (await client()("POST", "/login", { email: "guess@example.com", password: "wrong password" })).status;
  assert.equal(last, 429);
});

test("the sample project goes all the way around the cycle", async () => {
  const me = await signup("cy@example.com");
  const pid = (await me("POST", "/projects/sample", {})).body.id as string;
  const get = async () => (await me("GET", `/projects/${pid}`)).body as Project;
  const url = `/projects/${pid}`;
  assert.equal((await get()).level.confidence, "none");

  // Test: answers must not leak, and results must move the map.
  await me("POST", `${url}/start`, { phase: "test", exam: true });
  let a = await ready(me, pid, "test");
  assert.equal(a.status, "ready", a.error ?? "");
  assert.doesNotMatch(JSON.stringify(a.view), /"(correct|accepted|explanation|answerIndex)"/);
  if (a.view?.kind !== "exam") throw new Error("wrong view");
  const answers = Object.fromEntries(a.view.questions.map((q) => [q.id, q.type === "mcq" ? "0" : "a back edge into a vertex that is still on the call stack"]));
  a = (await me("POST", `${url}/activities/${a.id}/submit`, { answers })).body;
  assert.equal(a.status, "done");
  assert.ok(a.result!.score > 0 && a.result!.changes.length > 0);
  assert.equal((await me("POST", `${url}/activities/${a.id}/submit`, { answers })).status, 409);
  let p = await get();
  assert.ok(p.level.value > 0 && p.level.letter);

  // Learn, with all three kinds of visuals.
  await me("PATCH", url, { focus: [p.topics.find((t) => t.name === "Queue order")!.id] });
  await me("POST", `${url}/advance`, {});
  await me("POST", `${url}/start`, { phase: "learn", visuals: true, voice: "Sulafat" });
  a = await ready(me, pid, "learn");
  if (a.view?.kind !== "lecture") throw new Error(a.error ?? "wrong view");
  assert.deepEqual(a.view.visuals.map((v) => v.type), ["diagram", "algorithm", "code"]);
  assert.equal(a.view.dropped.length, 0);
  const pic = a.view.visuals[0]!;
  assert.equal((await fetch(`${BASE}/api${url}/media/${pic.type === "diagram" ? pic.mediaId : ""}`)).status, 401);
  await me("POST", `${url}/start`, { phase: "learn", visuals: false });
  a = await ready(me, pid, "learn");
  if (a.view?.kind !== "lecture") throw new Error("wrong view");
  assert.ok(a.view.segments.every((s) => s.visual === null && !/\b(look at|on screen)\b/i.test(s.say)));

  // Fill gaps.
  await me("POST", `${url}/advance`, {});
  await me("POST", `${url}/start`, { phase: "gaps" });
  a = await ready(me, pid, "gaps");
  a = (await me("POST", `${url}/activities/${a.id}/message`, { text: "Why does BFS need a queue?" })).body;
  if (a.view?.kind !== "chat") throw new Error("wrong view");
  assert.match(a.view.messages[1]!.text, /queue/i);
  await me("POST", `${url}/advance`, {});

  // Practice: all four kinds.
  await me("POST", `${url}/start`, { phase: "practice", kind: "trace" });
  a = await ready(me, pid, "practice");
  assert.doesNotMatch(JSON.stringify(a.view), /"accept"|"items":\[\{"question/);
  for (let i = 0; a.status === "ready"; i++) {
    assert.ok(i < 20);
    a = (await me("POST", `${url}/activities/${a.id}/step`, { answers: [["b", "c", "d", "e", "f"][i] ?? "a"] })).body;
  }
  assert.ok(a.result!.score > 0.5, JSON.stringify(a.view));

  await me("POST", `${url}/start`, { phase: "practice", kind: "bug" });
  a = await ready(me, pid, "practice");
  if (a.view?.kind !== "bug") throw new Error(a.error ?? "wrong view");
  assert.notEqual(a.view.expected, a.view.actual);
  const line = a.view.code.split("\n").findIndex((l) => l.includes("queue.pop()")) + 1;
  a = (await me("POST", `${url}/activities/${a.id}/submit`, { line })).body;
  assert.equal(a.result!.score, 1);

  await me("POST", `${url}/start`, { phase: "practice", kind: "blanks" });
  a = await ready(me, pid, "practice");
  const seen: number[] = [];
  while (a.status === "ready") {
    if (a.view?.kind !== "blanks") throw new Error("wrong view");
    seen.push(a.view.round);
    a = (await me("POST", `${url}/activities/${a.id}/step`, { answers: ["queue"] })).body;
  }
  assert.deepEqual(seen, [1, 2, 3, 4]);

  await me("POST", `${url}/start`, { phase: "practice", kind: "explain" });
  a = await ready(me, pid, "practice");
  a = (await me("POST", `${url}/activities/${a.id}/submit`, { text: "Dijkstra makes the smallest distance final and never revisits a vertex. A negative edge can make a later path cheaper than the finished distance. Bellman-Ford handles negative edges." })).body;
  assert.ok(a.result!.score >= 0.5);
  await me("POST", `${url}/advance`, {});
  p = await get();
  assert.equal(p.phase, "test");
  assert.equal(p.cycle, 2);

  // Learned offline.
  const before = p.topics.find((t) => t.name === "Spanning trees")!.mastery;
  const form = new FormData();
  form.set("wrong", "Spanning trees");
  form.set("score", "80");
  assert.equal((await me("POST", `${url}/offline`, form)).status, 200);
  p = await get();
  assert.ok(p.topics.find((t) => t.name === "Spanning trees")!.mastery <= before);
  form.set("score", "300");
  assert.equal((await me("POST", `${url}/offline`, form)).status, 422);

  // Growing the map again must keep progress.
  const sum = p.topics.reduce((n, t) => n + t.evidence, 0);
  await me("POST", `${url}/map`, {});
  for (let i = 0; i < 20 && (p = await get()).mapStatus === "building"; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(p.topics.reduce((n, t) => n + t.evidence, 0), sum);
  assert.doesNotMatch(JSON.stringify(p), /\u2014/);
});

test("a big file can arrive in pieces, and only its owner can use it", async () => {
  const a = await signup("dee@example.com"), b = await signup("eve@example.com");
  const pid = (await a("POST", "/projects", { name: "Big", type: "exam" })).body.id, other = (await b("POST", "/projects", { name: "Other", type: "exam" })).body.id;
  const text = "Graphs have vertices and edges. ".repeat(120_000), uid = crypto.randomUUID(), size = 3_500_000;
  const cookie = async (me: typeof a, n: number) => me("PUT", `/uploads/${uid}/${n}`, new Blob([text.slice(n * size, (n + 1) * size)]) as unknown, { "Content-Type": "application/octet-stream" });
  assert.equal((await cookie(a, 0)).status, 200);
  assert.equal((await cookie(a, 1)).status, 200);
  const form = () => { const f = new FormData(); f.set("upload", uid); f.set("pieces", "2"); f.set("fileName", "notes.txt"); return f; };
  assert.equal((await b("POST", `/projects/${other}/sources/file`, form())).status, 422);
  assert.equal((await a("POST", `/projects/${pid}/sources/file`, form())).status, 200);
  let s = [] as Project["sources"];
  for (let i = 0; i < 40 && s[0]?.status !== "ready"; i++) { await new Promise((r) => setTimeout(r, 150)); s = ((await a("GET", `/projects/${pid}`)).body as Project).sources; }
  assert.equal(s[0]!.status, "ready", s[0]!.error ?? "");
  assert.ok(s[0]!.chars > 1_000_000);
  assert.equal((await a("POST", `/projects/${pid}/sources/file`, form())).status, 422, "pieces are used once");
  assert.equal((await client()("PUT", `/uploads/${uid}/0`, "x")).status, 401);
});
