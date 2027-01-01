import { z } from "zod";
import { config } from "../config.ts";
import { HttpError } from "../security.ts";
import { humanizeDeep } from "../text.ts";
import type { AiStatus } from "../../shared/types.ts";

export type Part = { text: string } | { mime: string; data: Buffer } | { youtube: string };
export type Watch = {
  /** Called with everything written so far, each time more arrives. */
  onText?: (soFar: string) => void;
  /** Called when a second model is brought in because the first is slow or unavailable. */
  onSwitch?: () => void;
};
export type Ask<S extends z.ZodType> = Watch & {
  system: string;
  parts: Part[];
  schema: S;
  /** The lighter models answer in seconds and have a larger free allowance. The others think longer. */
  light?: boolean;
};

export function aiStatus(): AiStatus {
  if (config.gemini.key) return { provider: "gemini", vision: true, label: "Gemini free tier" };
  if (config.groq.key) return { provider: "groq", vision: false, label: "Groq free plan" };
  if (config.ollama.url) return { provider: "ollama", vision: false, label: `Ollama (${config.ollama.model})` };
  return { provider: "none", vision: false, label: "No AI connected" };
}
export const hasAi = () => aiStatus().provider !== "none";

/** How many characters of source material fit the free limits. */
export const materialBudget = () => ({ gemini: 140_000, groq: 13_000, ollama: 16_000, none: 0 })[aiStatus().provider];

class Busy extends Error {}

const coolUntil = new Map<string, number>();
export const cooling = (m: string) => (coolUntil.get(m) ?? 0) > Date.now();

/** Skips a model for a while. */
export const rest = (m: string, seconds: number) => void coolUntil.set(m, Date.now() + seconds * 1000);

export async function post(url: string, headers: Record<string, string>, body: unknown, timeout: number) {
  try {
    return await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
  } catch {
    throw new Busy("The AI service did not answer.");
  }
}

/** Reads the wait time out of a 429 and benches that model until it passes. */
export async function bench(model: string, res: Response) {
  const text = (await res.text()).slice(0, 4000);
  if (res.status === 429) {
    const header = Number(res.headers.get("retry-after"));
    const hinted = Number(/"retryDelay":\s*"(\d+)/.exec(text)?.[1] ?? 0);
    const daily = /per ?day|PerDay/i.test(text);
    coolUntil.set(model, Date.now() + 1000 * (daily ? 3600 : header || hinted || 30));
  } else coolUntil.set(model, Date.now() + (res.status === 404 ? 864e5 : 60_000));
  console.warn(`[ai] ${model} answered ${res.status}`);
  return new Busy(`${model} is unavailable`);
}

const NOISE = ["$schema", "maxLength", "minLength", "pattern", "additionalProperties"];
/** Gemini refuses schemas with many size limits. It gets those in words instead, and zod still checks them. */
const LIMITS = ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "minItems", "maxItems"];

function schemaFor(s: z.ZodType, drop = NOISE) {
  const strip = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(strip);
    if (!v || typeof v !== "object") return v;
    return Object.fromEntries(
      Object.entries(v)
        .filter(([k]) => !drop.includes(k))
        .map(([k, x]) => [k, strip(x)]),
    );
  };
  return strip(z.toJSONSchema(s));
}

async function gemini(ask: Ask<z.ZodType>): Promise<string> {
  const parts = ask.parts.map((p) =>
    "text" in p ? { text: p.text }
    : "youtube" in p ? { fileData: { fileUri: p.youtube } }
    : { inlineData: { mimeType: p.mime, data: p.data.toString("base64") } },
  );
  const body = (strict: boolean) => ({
    systemInstruction: { parts: [{ text: `${ask.system}\n\nReply with one JSON object that follows this JSON Schema, including its size limits:\n${JSON.stringify(schemaFor(ask.schema))}` }] },
    contents: [{ role: "user", parts }],
    generationConfig: { responseMimeType: "application/json", ...(strict && { responseJsonSchema: schemaFor(ask.schema, [...NOISE, ...LIMITS]) }) },
  });
  const send = (m: string, strict: boolean) =>
    post(`${config.gemini.base}/models/${encodeURIComponent(m)}:streamGenerateContent?alt=sse`, { "x-goog-api-key": config.gemini.key }, body(strict), ask.light ? 40_000 : 100_000);
  const tryModel = async (m: string, alive: () => void): Promise<string | null> => {
    let res: Response;
    try {
      res = await send(m, true);
      if (res.status === 400 && /schema/i.test(await res.clone().text())) {
        console.warn(`[ai] ${m} refused the schema, asking again without it`);
        res = await send(m, false);
      }
      if (res.ok) {
        let text = "", why = "blocked";
        for await (const j of events(res)) {
          const c = j.candidates?.[0];
          text += c?.content?.parts?.filter((p) => !p.thought).map((p) => p.text ?? "").join("") ?? "";
          why = c?.finishReason ?? why;
          if (!text) continue;
          alive();
          ask.onText?.(text);
        }
        if (!text) console.warn(`[ai] ${m} returned nothing (${why})`);
        return text || null;
      }
    } catch {
      // A model that hangs once usually keeps hanging, so skip it for a while.
      rest(m, 300);
      console.warn(`[ai] ${m} did not answer in time`);
      return null;
    }
    if ([429, 404, 500, 502, 503, 504].includes(res.status)) {
      await bench(m, res);
      return null;
    }
    const detail = await res.text();
    console.error(`[ai] ${m} ${res.status}`, detail.slice(0, 500));
    if (/API_KEY_INVALID|API key/i.test(detail) || res.status === 403) throw new HttpError(502, "Gemini rejected the API key. Check GEMINI_API_KEY in your .env file.");
    throw new HttpError(502, "Gemini could not process that. If you added an unusual file, try pasting its text.");
  };
  // For careful work the best model goes first. If it keeps the student waiting, a quick one steps in.
  const [best, ...others] = config.gemini.models;
  const order = ask.light ? config.gemini.lightModels : [...new Set([best!, ...config.gemini.lightModels, ...others])];
  const text = await firstAnswer(order.filter((m) => !cooling(m)).map((m, i) => (alive) => {
    if (i) ask.onSwitch?.();
    return tryModel(m, alive);
  }), ask.light ? 7_000 : 12_000);
  if (text) return text;
  throw new Busy("Gemini is at its free limit.");
}

type Chunk = { candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[] };
/** Reads a reply piece by piece while the model is still writing it. */
async function* events(res: Response): AsyncGenerator<Chunk> {
  const words = new TextDecoder();
  let held = "";
  for await (const bytes of res.body!) {
    held += words.decode(bytes, { stream: true });
    const lines = held.split(/\r?\n/);
    held = lines.pop()!;
    for (const l of lines) if (l.startsWith("data:")) yield JSON.parse(l.slice(5)) as Chunk;
  }
  if (held.startsWith("data:")) yield JSON.parse(held.slice(5)) as Chunk;
}

/**
 * Tries each option in turn and returns the first real answer. An option that
 * fails is replaced at once. One that is only slow keeps going while the next starts.
 * Calling `alive` shows that an answer is on its way, which buys it more time.
 */
export function firstAnswer(options: ((alive: () => void) => Promise<string | null>)[], patience: number): Promise<string | null> {
  return new Promise((resolve, reject) => {
    let next = 0, running = 0, timer: NodeJS.Timeout | undefined;
    const start = () => {
      clearTimeout(timer);
      const option = options[next++];
      if (!option) {
        if (!running) resolve(null);
        return;
      }
      const mine = next;
      running++;
      timer = setTimeout(start, patience);
      const alive = () => {
        if (mine !== next) return;
        clearTimeout(timer);
        timer = setTimeout(start, patience);
      };
      option(alive).then((answer) => {
        running--;
        if (answer) {
          clearTimeout(timer);
          next = options.length;
          resolve(answer);
        } else if (mine === next || !running) start();
      }, (e) => {
        clearTimeout(timer);
        next = options.length;
        reject(e);
      });
    };
    start();
  });
}

/** Text-only services with small limits get a shorter copy of the material. */
function flat(ask: Ask<z.ZodType>, max: number) {
  if (ask.parts.some((p) => !("text" in p))) throw new Busy("This needs an AI that can see files.");
  const texts = ask.parts.map((p) => (p as { text: string }).text);
  const extra = texts.reduce((n, t) => n + t.length, 0) - max;
  if (extra > 0) {
    const big = texts.reduce((b, t, i) => (t.length > texts[b]!.length ? i : b), 0);
    texts[big] = texts[big]!.slice(0, Math.max(1500, texts[big]!.length - extra)) + "\n[cut short]\n</material>";
  }
  return texts.join("\n\n");
}

async function groq(ask: Ask<z.ZodType>): Promise<string> {
  const user = flat(ask, 16_000);
  for (const m of config.groq.models) {
    if (cooling(m)) continue;
    const res = await post("https://api.groq.com/openai/v1/chat/completions", { Authorization: `Bearer ${config.groq.key}` }, {
      model: m,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: `${ask.system}\n\nReply with one JSON object that follows this JSON Schema exactly:\n${JSON.stringify(schemaFor(ask.schema))}` },
        { role: "user", content: user },
      ],
    }, 90_000);
    if (!res.ok) {
      if (res.status === 401) throw new HttpError(502, "Groq rejected the API key. Check GROQ_API_KEY in your .env file.");
      await bench(m, res);
      continue;
    }
    const j = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    const text = j.choices?.[0]?.message?.content;
    if (text) return text;
  }
  throw new Busy("Groq is at its free limit.");
}

async function ollama(ask: Ask<z.ZodType>): Promise<string> {
  const res = await post(`${config.ollama.url.replace(/\/$/, "")}/api/chat`, {}, {
    model: config.ollama.model,
    stream: false,
    format: schemaFor(ask.schema),
    options: { num_ctx: 16384 },
    messages: [{ role: "system", content: ask.system }, { role: "user", content: flat(ask, 24_000) }],
  }, 600_000);
  if (!res.ok) throw new Busy(`Ollama answered ${res.status}. Is ${config.ollama.model} installed?`);
  return ((await res.json()) as { message?: { content?: string } }).message?.content ?? "";
}

function parse(raw: string): unknown {
  const t = raw.trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  return JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1));
}

/** Asks for JSON, checks it against the schema, and gives the model one chance to fix it. */
export async function askJson<S extends z.ZodType>(ask: Ask<S>): Promise<z.infer<S>> {
  const chain = [
    ...(config.gemini.key ? [gemini] : []),
    ...(config.groq.key ? [groq] : []),
    ...(config.ollama.url ? [ollama] : []),
  ];
  if (!chain.length) throw new HttpError(503, "No AI is connected yet. Add a free key to your .env file, then restart.");
  let problem = "";
  for (const call of chain) {
    let parts = ask.parts;
    for (let go = 0; go < 2; go++) {
      let raw: string;
      try {
        raw = await call({ ...ask, parts });
      } catch (e) {
        if (!(e instanceof Busy)) throw e;
        problem ||= e.message;
        break;
      }
      try {
        const r = ask.schema.safeParse(parse(raw));
        if (r.success) return humanizeDeep(r.data);
        problem = z.prettifyError(r.error).slice(0, 1200);
      } catch {
        problem = "The reply was not valid JSON.";
      }
      parts = [...ask.parts, { text: `Your last reply did not fit the format. Fix this and reply again in full:\n${problem}` }];
    }
  }
  console.warn("[ai] gave up:", problem);
  throw new HttpError(503, "The free AI limit is used up or the service is busy. Wait a minute and try again. Daily limits reset at midnight Pacific time.");
}
