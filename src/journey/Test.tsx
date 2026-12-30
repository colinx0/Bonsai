import { ArrowLeft, ArrowRight, Check, Clock, X } from "@phosphor-icons/react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import type { Activity, Question, TestView } from "../../shared/types.ts";
import { Code } from "../components/code.tsx";
import { Problem } from "../components/ui.tsx";
import { api, useAct } from "../lib/api.ts";
import { play } from "../lib/sound.ts";
import { Changes, Gate, Intro, Next, Score, useStart, type PhaseProps } from "./shared.tsx";

export function TestPhase({ project, activity }: PhaseProps) {
  const start = useStart(project, "test");
  const buttons = (
    <div className="flex flex-wrap gap-3">
      <button type="button" className="btn btn-main" disabled={start.isPending} onClick={() => start.mutate({ exam: false })}>Start a quick test</button>
      <button type="button" className="btn btn-soft" disabled={start.isPending || !project.canExam} onClick={() => start.mutate({ exam: true })}>Take a practice exam</button>
    </div>
  );
  if (!activity) return <Intro title="Let's see where you stand" text="A few minutes of questions, picked to suit the material and what you already know. Guessing is fine. When you feel ready, take a full practice exam instead." error={start.error}>{buttons}</Intro>;
  return (
    <Gate activity={activity} retry={<>{buttons}<Problem error={start.error} /></>}>
      {activity.status === "done" ? <Review project={project} activity={activity} /> : <Run key={activity.id} project={project} activity={activity} view={activity.view as TestView} />}
    </Gate>
  );
}

const answered = (q: Question, a: Record<string, string>) => (a[q.id] ?? "").trim() !== "";

function Run({ project, activity, view }: { project: PhaseProps["project"]; activity: Activity; view: TestView }) {
  const key = `bonsai-draft-${activity.id}`;
  const [answers, setAnswers] = useState<Record<string, string>>(() => { try { return JSON.parse(sessionStorage.getItem(key) ?? "{}"); } catch { return {}; } });
  const [i, setI] = useState(() => Math.max(0, view.questions.findIndex((x) => !answered(x, answers))));
  useEffect(() => { try { sessionStorage.setItem(key, JSON.stringify(answers)); } catch { /* private mode */ } }, [answers, key]);
  const hand = useAct(project.id, () => api<Activity>("POST", `/projects/${project.id}/activities/${activity.id}/submit`, { answers }), { phase: "test", onDone: () => sessionStorage.removeItem(key) });
  const q = view.questions[i]!, n = view.questions.length, last = i === n - 1;
  const left = view.questions.filter((x) => !answered(x, answers)).length;
  const set = (v: string) => setAnswers((a) => ({ ...a, [q.id]: v }));
  const rate = (v: string) => { play(v === "yes" ? "good" : v === "partly" ? "partly" : "tick"); set(v); if (!last) setI(i + 1); };
  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3 text-[15px] text-dim">
        <p>{view.reason}</p>
        {view.kind === "exam" && <Timer minutes={view.minutes} id={activity.id} />}
      </div>
      <nav aria-label="Questions" className="mb-6 flex gap-1">
        {view.questions.map((x, k) => (
          <button key={x.id} type="button" aria-label={`Question ${k + 1}${answered(x, answers) ? ", answered" : ""}`} aria-current={k === i} onClick={() => setI(k)} className="group min-w-0 flex-1 py-3">
            <span className={`block h-1.5 rounded-full transition-colors ${k === i ? "bg-ink" : answered(x, answers) ? "bg-leaf" : "bg-line group-hover:bg-dim"}`} />
          </button>
        ))}
      </nav>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={q.id} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: 0.16 }}>
          {q.type === "flashcard" ? <Flashcard q={q} value={answers[q.id]} onRate={rate} /> : (
            <div className="space-y-5">
              <h3 className="font-sans text-xl font-medium leading-relaxed tracking-normal">{q.prompt}</h3>
              {q.code && <Code code={q.code} />}
              {q.type === "mcq" && (
                <div role="radiogroup" aria-label="Answers" className="space-y-2">
                  {q.options.map((o, k) => {
                    const on = answers[q.id] === String(k);
                    return (
                      <label key={k} className={`press flex cursor-pointer gap-3 rounded-ctl border px-4 py-3.5 leading-relaxed has-focus-visible:outline-2 has-focus-visible:outline-leaf ${on ? "border-leaf bg-leaf/10" : "border-line hover:bg-soil"}`}>
                        <input type="radio" name={q.id} className="mt-1.5 size-4 shrink-0 accent-leaf" checked={on} onChange={() => set(String(k))} />{o}
                      </label>
                    );
                  })}
                </div>
              )}
              {q.type === "blank" && <label className="block"><span className="mb-1.5 block text-[15px] text-dim">Fill in the blank</span><input key={q.id} autoFocus autoComplete="off" spellCheck={false} className="field max-w-md font-mono" value={answers[q.id] ?? ""} onChange={(e) => set(e.target.value)} onKeyDown={(e) => e.key === "Enter" && !last && setI(i + 1)} /></label>}
              {q.type === "short" && <label className="block"><span className="mb-1.5 block text-[15px] text-dim">Your answer</span><textarea className="field min-h-40" maxLength={6000} value={answers[q.id] ?? ""} onChange={(e) => set(e.target.value)} /></label>}
            </div>
          )}
        </motion.div>
      </AnimatePresence>
      <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
        <button type="button" className="btn btn-ghost" disabled={!i} onClick={() => setI(i - 1)}><ArrowLeft size={18} /> Back</button>
        <div className="flex items-center gap-3">
          {last && left > 0 && <span className="text-[15px] text-dim">{left} unanswered</span>}
          {last ? <button type="button" className="btn btn-main" disabled={hand.isPending || left === n} onClick={() => hand.mutate()}>{hand.isPending ? "Grading..." : "Finish"}</button> : <button type="button" className="btn btn-soft" onClick={() => setI(i + 1)}>{answered(q, answers) ? "Next" : "Skip"} <ArrowRight size={18} /></button>}
        </div>
      </div>
      <div className="mt-4"><Problem error={hand.error} /></div>
    </div>
  );
}

function Flashcard({ q, value, onRate }: { q: Extract<Question, { type: "flashcard" }>; value?: string; onRate: (v: string) => void }) {
  const [open, setOpen] = useState(!!value);
  return (
    <div>
      <button type="button" data-sound="flip" onClick={() => setOpen(true)} disabled={open} className="panel press flex min-h-64 w-full cursor-pointer flex-col items-center justify-center gap-5 px-8 py-10 text-center enabled:hover:bg-stone disabled:cursor-default">
        <span className="font-display text-2xl font-semibold">{q.prompt}</span>
        {open ? <motion.span initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="max-w-lg text-lg leading-relaxed text-leaf">{q.answer}</motion.span> : <span className="text-[15px] text-dim">Say the answer to yourself, then tap to check</span>}
      </button>
      {open && (
        <div role="group" aria-label="How did you do?" className="mt-3 grid grid-cols-3 gap-2">
          {[["no", "Missed it"], ["partly", "Partly"], ["yes", "Knew it"]].map(([v, l]) => <button key={v} type="button" data-sound="none" aria-pressed={value === v} onClick={() => onRate(v!)} className={`btn btn-soft ${value === v ? "outline-2 outline-leaf" : ""}`}>{l}</button>)}
        </div>
      )}
    </div>
  );
}

function Timer({ minutes, id }: { minutes: number; id: string }) {
  const key = `bonsai-clock-${id}`;
  const began = useRef(0);
  if (!began.current) {
    began.current = Number(sessionStorage.getItem(key)) || Date.now();
    sessionStorage.setItem(key, String(began.current));
  }
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const s = Math.round(minutes * 60 - (now - began.current) / 1000), abs = Math.abs(s);
  return <p className={`flex items-center gap-2 tabular-nums ${s < 0 ? "text-bad" : ""}`}><Clock size={18} /> {Math.floor(abs / 60)}:{String(abs % 60).padStart(2, "0")} {s < 0 ? "over" : "left"}</p>;
}

function Review({ project, activity }: { project: PhaseProps["project"]; activity: Activity }) {
  const r = activity.result!, view = activity.view as TestView;
  const start = useStart(project, "test");
  const [all, setAll] = useState(false);
  const rows = view.questions.map((q) => ({ q, r: r.questions!.find((x) => x.id === q.id)! }));
  const missed = rows.filter((x) => x.r.score < 0.85), shown = all ? rows : missed;
  return (
    <div className="space-y-9">
      <Score result={r} />
      <Changes changes={r.changes} />
      <div className="flex flex-wrap gap-3">
        <Next project={project}>Go to the lesson</Next>
        <button type="button" className="btn btn-soft" disabled={start.isPending} onClick={() => start.mutate({ exam: view.kind === "exam" })}>{view.kind === "exam" ? "New exam" : "Test me again"}</button>
      </div>
      <Problem error={start.error} />
      <section>
        <div className="mb-3 flex items-center justify-between gap-3">
          <h4 className="text-lg font-semibold">{all ? "Every question" : missed.length ? "What you missed" : "You didn't miss any"}</h4>
          {missed.length < rows.length && <button type="button" className="btn btn-ghost" onClick={() => setAll(!all)}>{all ? "Only what I missed" : "Show all"}</button>}
        </div>
        <ul className="space-y-3">
          {shown.map(({ q, r }) => (
            <li key={q.id} className="panel flex gap-4 p-5">
              {r.score >= 0.85 ? <Check size={22} weight="bold" className="mt-0.5 shrink-0 text-good" aria-label="Right" /> : <X size={22} weight="bold" className={`mt-0.5 shrink-0 ${r.score > 0 ? "text-warn" : "text-bad"}`} aria-label={r.score > 0 ? "Partly right" : "Wrong"} />}
              <div className="min-w-0 flex-1 space-y-2 leading-relaxed">
                <p className="font-medium">{q.prompt}</p>
                {"code" in q && q.code && <Code code={q.code} />}
                {q.type !== "flashcard" && r.score < 0.85 && <p className="whitespace-pre-line text-dim">You said: {r.given || "nothing"}</p>}
                <p className="whitespace-pre-line text-leaf">{r.answer}</p>
                {r.explanation !== r.answer && <p className="text-dim">{r.explanation}</p>}
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
