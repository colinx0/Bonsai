process.env.BONSAI_DB = ":memory:";
process.env.BONSAI_SKIP_ENV = "1";
process.env.GEMINI_API_KEY = "test-key";
process.env.GEMINI_MODELS = "one,two";
import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import type { BlankPiece } from "../shared/types.ts";

const { answersMatch, humanize, humanizeDeep, chunk } = await import("../server/text.ts");
const { isPublicIp, safeFetch } = await import("../server/net.ts");
const { learnFrom, masteryOf, letterFor } = await import("../server/mastery.ts");
const { makeBlanks, overlap } = await import("../server/journey.ts");
const { askJson, firstAnswer } = await import("../server/ai/provider.ts");
const { sniff, youtubeId } = await import("../server/ingest.ts");

test("no long dash survives", () => {
  assert.equal(humanize("BFS \u2014 a search"), "BFS, a search");
  assert.equal(humanize("pages 3\u20135"), "pages 3-5");
  assert.equal(humanize("it works.\u2014 Next"), "it works. Next");
  assert.equal(humanize("\u2014 item\n\u2013 two"), "- item\n- two");
  assert.equal(humanize("a&mdash;b"), "a, b");
  assert.equal(humanizeDeep({ code: "x = 1 \u2013 2", say: ["a \u2014 b"] }).code, "x = 1 - 2");
  for (let i = 0; i < 500; i++) {
    const s = Array.from({ length: 12 }, () => "a \n1.\u2014\u2013\u2015"[Math.floor(Math.random() * 8)]).join("");
    assert.doesNotMatch(humanize(s), /[\u2012-\u2015]/, JSON.stringify(s));
  }
});

test("answers forgive typos but not wrong numbers", () => {
  assert.ok(answersMatch(" Queue ", ["queue"]));
  assert.ok(answersMatch("heirarchy", ["hierarchy"]));
  assert.ok(answersMatch("adjacancy", ["adjacency"]));
  assert.ok(answersMatch("v+e", ["V + E"]));
  assert.ok(!answersMatch("O(n)", ["O(1)"]));
  assert.ok(!answersMatch("push", ["pop"]));
  assert.ok(!answersMatch("", ["x"]));
});

test("private addresses are refused", async () => {
  for (const ip of ["127.0.0.1", "10.1.2.3", "192.168.1.1", "169.254.169.254", "172.20.0.1", "0.0.0.0", "::1", "fd00::1", "::ffff:127.0.0.1", "fe80::1", "2002:7f00:1::"]) assert.ok(!isPublicIp(ip), ip);
  for (const ip of ["1.1.1.1", "2606:4700::1111"]) assert.ok(isPublicIp(ip), ip);
  for (const u of ["http://localhost/", "http://127.0.0.1/", "http://2130706433/", "http://[::1]/", "file:///etc/passwd", "http://a:b@example.com/", "http://example.com:4870/"]) await assert.rejects(safeFetch(u), u);
});

test("mastery starts at zero, rises with right answers and falls with wrong ones", () => {
  let t = { a: 0, b: 0, n: 0 };
  assert.equal(masteryOf(t), 0);
  t = learnFrom(t, 1, 1);
  const one = masteryOf(t);
  assert.ok(one > 25 && one < 60);
  for (let i = 0; i < 11; i++) t = learnFrom(t, 1, 1);
  assert.ok(masteryOf(t) >= 95);
  const high = masteryOf(t);
  t = learnFrom(t, 0, 1);
  assert.ok(masteryOf(t) < high);
  assert.equal(letterFor(92), "A-");
});

test("blank rounds hide more each time and always rebuild the text", () => {
  const text = "A queue is first in, first out. BFS uses a queue to visit vertices in rings. Each vertex is marked when it enters.";
  const rounds = makeBlanks(text, ["queue", "rings", "enters", "first"], false);
  const hidden = rounds.map((r) => r.answers.join("").length);
  assert.equal(rounds.length, 4);
  assert.ok(hidden[0]! < hidden[1]! && hidden[1]! < hidden[3]!);
  for (const r of rounds) assert.equal(r.pieces.map((p: BlankPiece) => ("text" in p ? p.text : r.answers[p.blank])).join(""), text);
  const code = "def f(n):\n    total = 0\n    for i in range(n):\n        total += i\n    return total";
  for (const r of makeBlanks(code, ["total", "range", "return"], true)) assert.equal(r.pieces.map((p: BlankPiece) => ("text" in p ? p.text : r.answers[p.blank])).join(""), code);
  assert.ok(overlap(text, text) === 1 && overlap("nothing alike", text) < 0.1);
});

test("files are judged by their bytes", () => {
  const b = (s: string) => new Uint8Array(Buffer.from(s, "latin1"));
  assert.equal(sniff(b("%PDF-1.7 ....."), "x.txt")?.kind, "pdf");
  assert.equal(sniff(b("MZ\x00\x01 program"), "notes.txt"), null);
  assert.equal(sniff(b("MZ program"), "a.exe"), null);
  assert.equal(youtubeId("https://youtu.be/dQw4w9WgXcQ?t=3"), "dQw4w9WgXcQ");
  assert.equal(youtubeId("https://evil.com/watch?v=dQw4w9WgXcQ"), null);
  assert.ok(chunk("word ".repeat(2000)).every((c) => c.length <= 1400));
});

test("Gemini: falls back when a model hits its limit, repairs bad JSON, strips dashes", async () => {
  const real = globalThis.fetch;
  const heard: string[] = [];
  const calls: { url: string; body: any; key: string | null }[] = [];
  const reply = (text: string) => {
    // Arrives in two pieces, cut in the middle of a line, as real replies do.
    const line = (t: string) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: "hidden", thought: true }, { text: t }] } }] })}\r\n\r\n`;
    const all = new TextEncoder().encode(line(text.slice(0, 5)) + line(text.slice(5)));
    return new Response(new ReadableStream({ start(c) { c.enqueue(all.slice(0, 40)); c.enqueue(all.slice(40)); c.close(); } }));
  };
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(init.body as string), key: new Headers(init.headers).get("x-goog-api-key") });
    if (url.includes("/models/one:")) return new Response('{"error":{"details":[{"retryDelay":"17s"}]}}', { status: 429 });
    return calls.length === 2 ? reply('{"n":"wrong"}') : reply('{"n":4,"s":"yes \u2014 really"}');
  }) as typeof fetch;
  try {
    const ask = { system: "s", parts: [{ text: "hi" }, { mime: "image/png", data: Buffer.from("x") }], schema: z.object({ n: z.number(), s: z.string().max(40) }), onText: (t: string) => void heard.push(t) };
    assert.deepEqual(await askJson(ask), { n: 4, s: "yes, really" });
    assert.equal(calls.length, 3);
    assert.deepEqual(heard.slice(0, 2), ['{"n":', '{"n":"wrong"}'], "the text is heard while it grows");
    assert.equal(calls[0]!.key, "test-key");
    assert.ok(!calls[0]!.url.includes("test-key"));
    assert.equal(calls[0]!.body.contents[0].parts[1].inlineData.mimeType, "image/png");
    assert.match(calls[2]!.body.contents[0].parts.at(-1).text, /did not fit/);
    await askJson(ask);
    assert.equal(calls.filter((c) => c.url.includes("one:")).length, 1, "a limited model rests");
  } finally {
    globalThis.fetch = real;
  }
});

test("a slow AI model is overtaken and a failed one is replaced at once", async () => {
  const after = (ms: number, v: string | null) => () => new Promise<string | null>((r) => setTimeout(r, ms, v));
  assert.equal(await firstAnswer([after(400, "slow"), after(5, "quick")], 30), "quick");
  assert.equal(await firstAnswer([after(1, null), after(5, "backup")], 5000), "backup");
  assert.equal(await firstAnswer([after(60, "first"), after(200, "second")], 20), "first");
  assert.equal(await firstAnswer([after(1, null), after(1, null)], 20), null);
  await assert.rejects(firstAnswer([() => Promise.reject(new Error("bad key")), after(5, "no")], 20), /bad key/);
  let spare = 0;
  const talking = (alive: () => void) => new Promise<string>((r) => { const t = setInterval(alive, 10); setTimeout(() => { clearInterval(t); r("steady"); }, 120); });
  assert.equal(await firstAnswer([talking, async () => (spare++, "extra")], 60), "steady");
  assert.equal(spare, 0, "a model that is already writing is not overtaken");
  let calls = 0;
  await firstAnswer([after(1, "done"), async () => (calls++, "extra")], 10);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(calls, 0, "no spare request once an answer is in");
});

test("a map must be four to six levels deep", async () => {
  const { mapSchema } = await import("../server/ai/prompts.ts");
  const { SAMPLE_MAP } = await import("../server/sample/replies.ts");
  const levels = (ls: number[]) => ({ topics: ls.map((level, i) => ({ level, name: `T${i}`, summary: "s", weight: 3 })) });
  assert.ok(mapSchema.safeParse({ topics: SAMPLE_MAP }).success);
  assert.ok(mapSchema.safeParse(levels([1, 2, 3, 4, 4, 2, 1, 2, 3, 4, 5, 6])).success);
  assert.ok(!mapSchema.safeParse(levels([1, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2])).success, "too shallow");
  assert.ok(!mapSchema.safeParse(levels([1, 3, 4, 4, 4, 2, 1, 2, 3, 4, 5, 6])).success, "skips a level");
});

test("captions line up with the pauses in a recording", async () => {
  const { findMarks, samplesOf, speakable } = await import("../server/ai/voice.ts");
  const R = 24000, parts = [[3, 1], [5, 0.9], [2, 1.2], [4, 0]] as const, out: number[] = [], starts: number[] = [];
  for (const [talk, gap] of parts) {
    starts.push(out.length / R);
    // A short breath in the middle must not be mistaken for the end of a passage.
    for (let i = 0; i < talk * R; i++) out.push(Math.abs(i / R - talk / 2) < 0.16 ? 0 : Math.sin(i / 9) * 6000);
    for (let i = 0; i < gap * R; i++) out.push(0);
  }
  const marks = findMarks(Int16Array.from(out), [30, 58, 17, 41]);
  assert.equal(marks.length, 4);
  marks.forEach((m, i) => assert.ok(Math.abs(m - starts[i]!) < 0.2, `${m} is far from ${starts[i]}`));
  assert.equal(findMarks(new Int16Array(R), [5, 5, 5]).length, 3, "still gives a guess when there are no pauses");
  assert.equal(samplesOf(Buffer.from([1, 0, 2, 0]))[1], 2);
  assert.equal(speakable("It is O(n log n), and `x^2` too."), "It is O of n log n, and x squared too.");
});

test("a branch averages its tips, and a result for a branch reaches all of them", async () => {
  const { leavesUnder } = await import("../server/mastery.ts");
  const row = (id: string, parent_id: string | null) => ({ id, parent_id }) as Parameters<typeof leavesUnder>[0];
  const rows = [row("p", null), row("a", "p"), row("b", "p"), row("a1", "a"), row("a2", "a"), row("a2x", "a2")];
  assert.deepEqual(leavesUnder(rows[0]!, rows).map((r) => r.id), ["a1", "a2x", "b"]);
  assert.deepEqual(leavesUnder(rows[2]!, rows).map((r) => r.id), ["b"]);
});

test("progress only moves forward and counts what has been written", async () => {
  const { progressOf, track } = await import("../server/progress.ts");
  const saved: string[] = [];
  const go = track([["Reading", 2], ["Writing", 6], ["Checking", 2]], async (s) => void saved.push(s), 1);
  const read = () => progressOf(saved.at(-1)!)!, wait = () => new Promise((r) => setTimeout(r, 15));
  const w = go.writing(1, "name", 4, (n, newest) => `${n}: ${newest}`);
  w.onText('{"a":[{"name":"Heaps"},{"name":"Has');
  await wait();
  assert.deepEqual([read().at, read().note, read().part, read().from, read().to], [1, "1: Heaps", 0.25, 0.2, 0.8]);
  w.onText('{"a":[{"na');
  go.step(0, "back");
  await wait();
  assert.equal(read().at, 1);
  assert.equal(read().part, 0.25);
  await go.end();
  const n = saved.length;
  go.step(2);
  await wait();
  assert.equal(saved.length, n, "nothing is saved after the end");
  assert.equal(progressOf("Reading your sources"), null);
});
