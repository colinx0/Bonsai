/**
 * Reads lessons and replies aloud with Gemini's voices, on the same free key.
 * A lesson is one recording, because the free tier counts requests, not words.
 * The writing is split into paragraphs with a pause between them, and those
 * pauses are found again in the sound so captions and visuals stay in step.
 */
import { config } from "../config.ts";
import { VOICES, type VoiceId } from "../../shared/types.ts";
import { bench, cooling, post, rest } from "./provider.ts";

const RATE = 24_000, STEP = 480; // 20 ms
export type Recording = { wav: Buffer; marks: number[]; seconds: number };
export const canSpeak = () => !!config.gemini.key && config.gemini.voiceModels.length > 0;

/** Written forms a voice tends to stumble over. */
export const speakable = (s: string) => s
  .replace(/```[\s\S]*?```/g, " There's some code on screen. ")
  .replace(/`/g, "")
  .replace(/\bO\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g, "O of $1")
  .replace(/\^2\b/g, " squared").replace(/\^3\b/g, " cubed").replace(/\^/g, " to the power of ")
  .replace(/\s*->\s*/g, " to ").replace(/\s*==\s*/g, " equals ").replace(/\s*!=\s*/g, " is not equal to ").replace(/\s*<=\s*/g, " is at most ").replace(/\s*>=\s*/g, " is at least ")
  .replace(/(\w) \* (\w)/g, "$1 times $2").replace(/(\w) \+ (\w)/g, "$1 plus $2")
  .replace(/\*\*?|__|#+ /g, "")
  .replace(/[ \t]+/g, " ").trim();

/** Raw samples from either a WAV file or bare PCM. */
export function samplesOf(b: Buffer): Int16Array {
  let body = b;
  if (b.subarray(0, 4).toString("latin1") === "RIFF") {
    let at = 12;
    while (at + 8 <= b.length && b.subarray(at, at + 4).toString("latin1") !== "data") at += 8 + b.readUInt32LE(at + 4) + (b.readUInt32LE(at + 4) % 2);
    body = b.subarray(at + 8);
  }
  const n = body.length >> 1, out = new Int16Array(n);
  for (let i = 0; i < n; i++) out[i] = body.readInt16LE(i * 2);
  return out;
}

function toWav(s: Int16Array): Buffer {
  const h = Buffer.alloc(44), data = Buffer.from(s.buffer, s.byteOffset, s.byteLength);
  h.write("RIFF", 0); h.writeUInt32LE(36 + data.length, 4); h.write("WAVEfmt ", 8); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write("data", 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

/**
 * Finds the second at which each passage starts. Picks the set of pauses that
 * are long and close to where each passage should end, judged by its length.
 */
export function findMarks(s: Int16Array, lengths: number[]): number[] {
  const total = s.length / RATE, letters = lengths.reduce((a, b) => a + b, 0) || 1, cuts = lengths.length - 1;
  const loud: number[] = [];
  for (let i = 0; i + STEP <= s.length; i += STEP) {
    let e = 0;
    for (let k = i; k < i + STEP; k++) e += s[k]! * s[k]!;
    loud.push(Math.sqrt(e / STEP));
  }
  const floor = Math.max(120, [...loud].sort((a, b) => a - b)[Math.floor(loud.length * 0.9)]! * 0.045);
  const quiet: { from: number; to: number }[] = [];
  let open = -1;
  loud.forEach((v, i) => {
    if (v < floor && open < 0) open = i;
    if (v >= floor && open >= 0) {
      if (open > 0 && i - open >= 12) quiet.push({ from: (open * STEP) / RATE, to: (i * STEP) / RATE });
      open = -1;
    }
  });
  let sum = 0;
  const due = lengths.slice(0, -1).map((n) => ((sum += n) / letters) * total);
  if (!cuts) return [0];
  if (quiet.length < cuts) return [0, ...due];
  const usual = total / lengths.length;
  const value = (c: number, q: number) => Math.min(1.6, quiet[q]!.to - quiet[q]!.from) - Math.abs((quiet[q]!.from + quiet[q]!.to) / 2 - due[c]!) / usual;
  // best[q]: the best score with the current cut placed at pause q.
  let best = quiet.map((_, q) => value(0, q));
  const from: number[][] = [];
  for (let c = 1; c < cuts; c++) {
    const back: number[] = [];
    let lead = -Infinity, who = -1;
    const next = quiet.map((_, q) => {
      const v = who < 0 ? -Infinity : lead + value(c, q);
      back.push(who);
      if (best[q]! > lead) { lead = best[q]!; who = q; }
      return v;
    });
    from.push(back);
    best = next;
  }
  let q = best.indexOf(Math.max(...best));
  const picked = [q];
  for (let c = cuts - 2; c >= 0; c--) picked.unshift((q = from[c]![q]!));
  return [0, ...picked.map((k) => Math.max(0, quiet[k]!.to - 0.12))];
}

/** Returns null when every voice is at its free limit, so the caller can fall back. */
export async function record(passages: string[], voice: VoiceId, quick = false): Promise<Recording | null> {
  if (!canSpeak()) return null;
  const said = passages.map(speakable);
  const models = quick ? [...config.gemini.voiceModels].sort((a, b) => Number(b.includes("lite")) - Number(a.includes("lite"))) : config.gemini.voiceModels;
  const words = said.join(" ").split(/\s+/).length;
  for (const m of models) {
    if (cooling(m)) continue;
    try {
      const res = await post(`${config.gemini.base}/models/${encodeURIComponent(m)}:generateContent`, { "x-goog-api-key": config.gemini.key }, {
        // Only the script goes in. These models sometimes read instructions out loud.
        contents: [{ parts: [{ text: said.join("\n\n") }] }],
        generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice in VOICES ? voice : "Sulafat" } } } },
      }, 40_000 + words * 250);
      if (!res.ok) { await bench(m, res); continue; }
      const j = (await res.json()) as { candidates?: { content?: { parts?: { inlineData?: { data: string } }[] } }[] };
      const chunks = j.candidates?.[0]?.content?.parts?.flatMap((p) => (p.inlineData ? [samplesOf(Buffer.from(p.inlineData.data, "base64"))] : [])) ?? [];
      const all = new Int16Array(chunks.reduce((n, c) => n + c.length, 0));
      chunks.reduce((at, c) => (all.set(c, at), at + c.length), 0);
      const seconds = all.length / RATE;
      // Speech runs at about 2 to 4 words a second. Far less sound means it was cut off.
      if (seconds < words / 5.5) { console.warn(`[voice] ${m} stopped early: ${seconds.toFixed(0)} s for ${words} words`); continue; }
      return { wav: toWav(all), marks: findMarks(all, said.map((x) => x.length)), seconds };
    } catch {
      rest(m, 300);
      console.warn(`[voice] ${m} did not answer in time`);
    }
  }
  return null;
}
