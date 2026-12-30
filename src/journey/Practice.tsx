import { Bug, ChatCircleText, Check, Path, TextT, X, type Icon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import type { Activity, PracticeKind, PracticeView } from "../../shared/types.ts";
import { Code } from "../components/code.tsx";
import { FrameView, StepView } from "../components/scene.tsx";
import { Problem } from "../components/ui.tsx";
import { api, useAct } from "../lib/api.ts";
import { play } from "../lib/sound.ts";
import { Changes, Gate, Intro, Next, Points, Score, useStart, type PhaseProps } from "./shared.tsx";

const KINDS: { kind: PracticeKind; name: string; Icon: Icon }[] = [
  { kind: "explain", name: "Explain it back", Icon: ChatCircleText }, { kind: "blanks", name: "Growing blanks", Icon: TextT },
  { kind: "bug", name: "Find the bug", Icon: Bug }, { kind: "trace", name: "Trace the steps", Icon: Path },
];
type V<K extends PracticeKind> = Extract<PracticeView, { kind: K }>;
type Part<K extends PracticeKind> = { project: PhaseProps["project"]; activity: Activity; view: V<K> };

export function PracticePhase({ project, activity }: PhaseProps) {
  const start = useStart(project, "practice");
  const pick = (main: string) => (
    <div className="space-y-4">
      <button type="button" className="btn btn-main" disabled={start.isPending} onClick={() => start.mutate({ kind: null })}>{main}</button>
      <div>
        <p className="mb-2 text-[15px] text-dim">Or choose for yourself</p>
        <div className="flex flex-wrap gap-2">{KINDS.map(({ kind, name, Icon }) => <button key={kind} type="button" className="btn btn-soft" disabled={start.isPending} onClick={() => start.mutate({ kind })}><Icon size={18} /> {name}</button>)}</div>
      </div>
    </div>
  );
  if (!activity) return <Intro title="Now you do it" text="Bonsai picks an exercise that fits what you just learned. This is the part that makes it stick." error={start.error}>{pick("Pick one for me")}</Intro>;
  const view = activity.view as PracticeView | null, props = { project, activity };
  return (
    <Gate activity={activity} retry={<>{pick("Try again")}<Problem error={start.error} /></>}>
      {view && (
        <div className="space-y-6">
          <div><p className="font-medium text-leaf">{KINDS.find((k) => k.kind === view.kind)!.name}: {view.topic}</p>{activity.status !== "done" && <p className="text-dim">{view.reason}</p>}</div>
          {activity.status === "done" ? (
            <div className="space-y-9">
              <Score result={activity.result!} />
              <Changes changes={activity.result!.changes} />
              <Aftermath activity={activity} view={view} />
              <div className="flex flex-wrap items-start gap-3"><Next project={project}>Finish this round</Next></div>
              {pick("One more exercise")}
              <Problem error={start.error} />
            </div>
          ) : view.kind === "explain" ? <Explain key={activity.id} {...props} view={view} />
            : view.kind === "blanks" ? <Blanks key={`${activity.id}.${view.round}`} {...props} view={view} />
            : view.kind === "bug" ? <FindBug key={activity.id} {...props} view={view} />
            : <Trace key={`${activity.id}.${view.index}`} {...props} view={view} />}
        </div>
      )}
    </Gate>
  );
}

const useSend = (project: PhaseProps["project"], a: Activity, where: "submit" | "step") => useAct(project.id, (body: object) => api<Activity>("POST", `/projects/${project.id}/activities/${a.id}/${where}`, body), { phase: "practice" });

function Aftermath({ activity, view }: { activity: Activity; view: PracticeView }) {
  const r = activity.result!;
  if (view.kind === "bug") return (
    <div className="space-y-4">
      <p className="max-w-2xl leading-relaxed">{r.fix?.[0]}</p>
      <div><p className="mb-2 text-[15px] text-dim">The line should read</p><Code code={r.answer ?? ""} /></div>
    </div>
  );
  if (view.kind === "trace") return (
    <ol className="space-y-2">{view.log.map((l, i) => (
      <li key={i} className="flex gap-3">{l.correct ? <Check size={20} weight="bold" className="mt-0.5 shrink-0 text-good" aria-label="Right" /> : <X size={20} weight="bold" className="mt-0.5 shrink-0 text-bad" aria-label="Wrong" />}<span>{l.question} <span className="font-mono text-leaf">{l.answer}</span>{!l.correct && <span className="text-dim">, you said {l.given || "nothing"}</span>}</span></li>
    ))}</ol>
  );
  return (
    <div className="space-y-6">
      <Points result={r} />
      {r.answer && <section><h4 className="mb-2 font-semibold">{view.kind === "blanks" ? "The original" : "A full answer"}</h4>{view.kind === "blanks" && view.isCode ? <Code code={r.answer} /> : <p className="panel max-w-3xl p-5 leading-relaxed">{r.answer}</p>}</section>}
    </div>
  );
}

/** Plays the sound for a checked answer once, even if you leave and come back. */
const echoed = new Set<string>();
function echo(key: string, name: "good" | "partly" | "bad") {
  if (echoed.has(key)) return;
  echoed.add(key);
  play(name);
}

function Explain({ project, activity, view }: Part<"explain">) {
  const [text, setText] = useState(""), [hints, setHints] = useState(0);
  const send = useSend(project, activity, "submit");
  return (
    <form className="max-w-3xl space-y-5" onSubmit={(e) => { e.preventDefault(); send.mutate({ text }); }}>
      <h3 className="font-sans text-xl font-medium leading-relaxed tracking-normal">{view.prompt}</h3>
      <textarea aria-label="Your explanation" className="field min-h-52 leading-relaxed" maxLength={8000} placeholder="Explain it the way you'd tell a friend" value={text} onChange={(e) => setText(e.target.value)} />
      {hints > 0 && <ul className="list-disc space-y-1 pl-5 text-dim">{view.hints.slice(0, hints).map((h) => <li key={h}>{h}</li>)}</ul>}
      <Problem error={send.error} />
      <div className="flex gap-3">
        <button className="btn btn-main" disabled={send.isPending || text.trim().length < 10}>{send.isPending ? "Reading..." : "Hand it in"}</button>
        {hints < view.hints.length && <button type="button" className="btn btn-ghost" onClick={() => setHints(hints + 1)}>Give me a hint</button>}
      </div>
    </form>
  );
}

function Blanks({ project, activity, view }: Part<"blanks">) {
  const count = view.pieces.filter((p) => "blank" in p).length;
  const [vals, setVals] = useState<string[]>(() => Array(count).fill(""));
  const send = useSend(project, activity, "step");
  const missed = view.last?.filter((x) => !x.ok) ?? [];
  useEffect(() => { if (view.last) echo(`${activity.id}.${view.round}`, missed.length ? "partly" : "good"); }, []);
  const set = (i: number, v: string) => setVals((a) => a.map((x, k) => (k === i ? v : x)));
  return (
    <form className="max-w-3xl space-y-5" onSubmit={(e) => { e.preventDefault(); send.mutate({ answers: vals }); }}>
      <div className="flex flex-wrap items-baseline justify-between gap-2"><h3 className="text-2xl font-semibold">{view.title}</h3><p className="text-dim">Round {view.round} of {view.rounds}</p></div>
      {view.last && <div className="rounded-ctl border border-line px-4 py-3 text-[15px] leading-relaxed">{missed.length ? <>Last round you got {view.last.length - missed.length} of {view.last.length}. Look again at: {missed.map((m, i) => <span key={i}>{i > 0 && ", "}<span className="font-medium text-leaf">{m.answer.replace(/[.,;:]+$/, "")}</span></span>)}.</> : "You got every blank. Here's a harder one."}</div>}
      {view.full ? (
        <><p className="text-dim">Everything is hidden now. Write it out from memory.{!view.isCode && " It doesn't have to match word for word."}</p><textarea aria-label="The whole passage" autoFocus spellCheck={!view.isCode} className={`field min-h-60 leading-relaxed ${view.isCode ? "font-mono text-sm" : ""}`} maxLength={6000} value={vals[0]} onChange={(e) => set(0, e.target.value)} /></>
      ) : (
        <div className={`panel whitespace-pre-wrap p-5 sm:p-7 ${view.isCode ? "overflow-x-auto font-mono text-sm leading-9" : "text-lg leading-[2.4]"}`}>
          {view.pieces.map((p, i) => "text" in p ? <span key={i}>{p.text}</span> : (
            <input key={i} aria-label={`Blank ${p.blank + 1}`} autoComplete="off" autoCapitalize="none" spellCheck={false} autoFocus={p.blank === 0} value={vals[p.blank]} onChange={(e) => set(p.blank, e.target.value)} style={{ width: `${Math.max(4, p.width + 2)}ch` }} className="mx-0.5 max-w-full rounded-md border-b-2 border-dim bg-bed px-2 py-0.5 leading-normal focus:border-leaf focus:outline-none" />
          ))}
        </div>
      )}
      <Problem error={send.error} />
      <button className="btn btn-main" disabled={send.isPending || vals.every((v) => !v.trim())}>{send.isPending ? "Checking..." : view.full ? "Finish" : "Check"}</button>
    </form>
  );
}

function FindBug({ project, activity, view }: Part<"bug">) {
  const [line, setLine] = useState<number | null>(null);
  const send = useSend(project, activity, "submit");
  return (
    <div className="space-y-5">
      <p className="max-w-3xl text-lg leading-relaxed">{view.task}</p>
      <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Code code={view.code} onPick={setLine} picked={line} />
        <div className="space-y-4">
          {[["It should print", view.expected], ["It really prints", view.actual]].map(([l, t]) => <div key={l}><p className="mb-1.5 text-[15px] text-dim">{l}</p><pre className="overflow-x-auto whitespace-pre-wrap rounded-ctl bg-soil px-4 py-3 font-mono text-sm">{t}</pre></div>)}
        </div>
      </div>
      <Problem error={send.error} />
      <button type="button" className="btn btn-main" disabled={!line || send.isPending} onClick={() => send.mutate({ line })}>{line ? `It's line ${line}` : "Pick the broken line"}</button>
    </div>
  );
}

function Trace({ project, activity, view }: Part<"trace">) {
  const [answer, setAnswer] = useState("");
  const send = useSend(project, activity, "step");
  const last = view.log.at(-1);
  useEffect(() => { if (last && send.isIdle) echo(`${activity.id}.${view.index}`, last.correct ? "good" : "bad"); }, []);
  return (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); send.mutate({ answers: [answer] }); }}>
      <div className="flex flex-wrap items-baseline justify-between gap-2"><h3 className="text-2xl font-semibold">{view.title}</h3><p className="text-dim">Step {view.index + 1} of {view.total}</p></div>
      <p role="status" className="flex min-h-7 items-center gap-2 text-[15px]">{last && (last.correct ? <><Check size={18} weight="bold" className="text-good" /> Right, it was {last.answer}.</> : <><X size={18} weight="bold" className="text-bad" /> Not quite. It was {last.answer}.</>)}</p>
      <div className="panel flex flex-col items-center gap-5 p-4 sm:p-7">
        {view.frame && <><p className="max-w-xl text-center text-dim">{view.frame.note}</p><FrameView frame={view.frame} onPick={setAnswer} picked={answer} /></>}
        {view.code && view.step && <StepView code={view.code} step={view.step} onPick={view.answerWith === "line" ? (l) => setAnswer(String(l)) : undefined} picked={view.answerWith === "line" ? Number(answer) : null} />}
      </div>
      <p className="text-lg font-medium">{view.question}</p>
      {view.answerWith === "value" && <input aria-label="Value" autoFocus autoComplete="off" spellCheck={false} className="field max-w-xs font-mono" value={answer} onChange={(e) => setAnswer(e.target.value)} />}
      <Problem error={send.error} />
      <button className="btn btn-main" disabled={!answer.trim() || send.isPending}>{answer || view.answerWith === "value" ? "Lock it in" : view.answerWith === "line" ? "Pick a line above" : "Pick it in the diagram"}</button>
    </form>
  );
}
