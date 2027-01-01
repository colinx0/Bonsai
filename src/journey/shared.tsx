import { ArrowRight, Check, X } from "@phosphor-icons/react";
import { animate, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, type ReactNode } from "react";
import type { Activity, ActivityResult, Phase, Project } from "../../shared/types.ts";
import { Problem, Waiting } from "../components/ui.tsx";
import { pastel } from "../lib/color.ts";
import { api, useAct } from "../lib/api.ts";
import { playScore } from "../lib/sound.ts";

export type PhaseProps = { project: Project; activity: Activity | null };

export const useStart = (project: Project, phase: Phase) => useAct(project.id, (body: object) => api("POST", `/projects/${project.id}/start`, { phase, ...body }));
export const useAdvance = (project: Project) => useAct(project.id, (to?: Phase) => api("POST", `/projects/${project.id}/advance`, to ? { to } : {}));

export function Next({ project, children }: { project: Project; children: ReactNode }) {
  const adv = useAdvance(project);
  return (
    <>
      <button type="button" className="btn btn-main" disabled={adv.isPending} onClick={() => adv.mutate(undefined)}>{children} <ArrowRight size={18} /></button>
      <Problem error={adv.error} />
    </>
  );
}

export function Intro({ title, text, children, error }: { title: string; text: string; children: ReactNode; error?: unknown }) {
  return (
    <div className="max-w-2xl py-6">
      <h3 className="text-3xl font-semibold">{title}</h3>
      <p className="mt-3 text-lg leading-relaxed text-dim">{text}</p>
      <div className="mt-7 space-y-5">{children}<Problem error={error} /></div>
    </div>
  );
}

const MAKING: Record<Phase, string> = { test: "Making your questions", learn: "Making your lesson", gaps: "Getting ready", practice: "Making your exercise" };

/** Loading and failure look the same in every phase. */
export function Gate({ activity, retry, children }: { activity: Activity; retry: ReactNode; children: ReactNode }) {
  if (activity.status === "generating") return <Waiting progress={activity.progress} label={MAKING[activity.phase]} />;
  if (activity.status === "error") return <div className="max-w-2xl space-y-5 py-6"><Problem error={activity.error} />{retry}</div>;
  return children;
}

export function Changes({ changes }: { changes: ActivityResult["changes"] }) {
  const still = useReducedMotion();
  if (!changes.length) return null;
  return (
    <section>
      <h4 className="mb-3 text-lg font-semibold">What moved on your map</h4>
      <ul className="flex flex-wrap gap-x-7 gap-y-4">
        {changes.map((c) => (
          <li key={c.topic} className="flex items-center gap-3">
            <svg viewBox="-22 -22 44 44" className="size-11" aria-hidden>
              <circle r="21" fill="#4a5450" />
              <motion.circle fill={pastel(c.hue)} initial={{ r: 21 * Math.sqrt(c.before / 100) }} animate={{ r: 21 * Math.sqrt(c.after / 100) }} transition={{ duration: still ? 0 : 1.2, delay: still ? 0 : 0.3, ease: [0.16, 1, 0.3, 1] }} />
            </svg>
            <span><span className="block font-medium">{c.topic}</span><span className="block text-sm tabular-nums text-dim">{c.before} to {c.after}</span></span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Points({ result }: { result: ActivityResult }) {
  const list = (items: string[] | undefined, good: boolean) => !!items?.length && (
    <ul className="space-y-2">
      {items.map((x, i) => <li key={i} className="flex gap-3 leading-relaxed">{good ? <Check size={20} weight="bold" className="mt-0.5 shrink-0 text-good" /> : <X size={20} weight="bold" className="mt-0.5 shrink-0 text-bad" />}<span>{x}</span></li>)}
    </ul>
  );
  if (!result.good?.length && !result.fix?.length) return null;
  return (
    <div className="grid gap-6 sm:grid-cols-2">
      {!!result.good?.length && <section><h4 className="mb-2 font-semibold">What you got</h4>{list(result.good, true)}</section>}
      {!!result.fix?.length && <section><h4 className="mb-2 font-semibold">What to fix</h4>{list(result.fix, false)}</section>}
    </div>
  );
}

/** Results already celebrated, so coming back to one stays quiet. */
const heard = new Set<ActivityResult>();

export function Score({ result }: { result: ActivityResult }) {
  const still = useReducedMotion(), n = useRef<HTMLSpanElement>(null), goal = Math.round(result.score * 100);
  useEffect(() => {
    if (heard.has(result)) return;
    heard.add(result);
    if (still) return playScore(result.score);
    const run = animate(0, goal, { duration: 0.9, ease: [0.16, 1, 0.3, 1], onUpdate: (v) => { if (n.current) n.current.textContent = String(Math.round(v)); } });
    const t = setTimeout(() => playScore(result.score), 450);
    return () => { run.complete(); clearTimeout(t); };
  }, [result, goal, still]);
  return (
    <div>
      <p className="font-display text-5xl font-bold tabular-nums"><span ref={n}>{goal}</span>%</p>
      {result.summary && <p className="mt-2 max-w-2xl text-lg leading-relaxed">{result.summary}</p>}
    </div>
  );
}
