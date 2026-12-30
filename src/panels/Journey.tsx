import { NotePencil } from "@phosphor-icons/react";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useState, type FormEvent } from "react";
import { PHASES, type ActivityResult, type Phase, type Project } from "../../shared/types.ts";
import { Dialog, Field, Growing, Problem } from "../components/ui.tsx";
import { GapsPhase } from "../journey/Gaps.tsx";
import { LearnPhase } from "../journey/Learn.tsx";
import { PracticePhase } from "../journey/Practice.tsx";
import { Changes, useAdvance } from "../journey/shared.tsx";
import { TestPhase } from "../journey/Test.tsx";
import { api, useAct, useActivity } from "../lib/api.ts";
import { pastel } from "../lib/color.ts";
import { play } from "../lib/sound.ts";

const INFO: Record<Phase, { name: string; hue: number }> = {
  test: { name: "Test", hue: 85 },
  learn: { name: "Learn", hue: 235 },
  gaps: { name: "Fill Gaps", hue: 20 },
  practice: { name: "Practice", hue: 130 },
};

export function Journey({ project, go }: { project: Project; go: (t: "sources" | "stats") => void }) {
  const [offline, setOffline] = useState(false);
  const act = useActivity(project.id, project.phase);
  const adv = useAdvance(project);
  if (!project.topics.length)
    return (
      <div className="mx-auto max-w-md py-20 text-center">
        <h2 className="text-2xl font-semibold">Your journey starts with a map</h2>
        <p className="mt-2 text-dim">Bonsai needs to know what you're studying before it can teach you.</p>
        <button type="button" className="btn btn-main mt-6" onClick={() => go(project.sources.length ? "stats" : "sources")}>{project.sources.length ? "Build my map" : "Add sources"}</button>
      </div>
    );
  const props = { project, activity: act.data ?? null };
  return (
    <div>
      <button type="button" className="btn btn-soft mb-6" onClick={() => setOffline(true)}><NotePencil size={20} /> I learned Offline</button>
      <PhaseBar project={project} onPick={(p) => adv.mutate(p)} busy={adv.isPending || act.data?.status === "generating"} />
      <Problem error={adv.error} />
      <div className="mt-8">
        {act.isPending ? <Growing label="Loading..." hue={INFO[project.phase].hue} /> : act.error ? <Problem error={act.error} />
          : project.phase === "test" ? <TestPhase {...props} /> : project.phase === "learn" ? <LearnPhase {...props} /> : project.phase === "gaps" ? <GapsPhase {...props} /> : <PracticePhase {...props} />}
      </div>
      {offline && <Offline project={project} onClose={() => setOffline(false)} />}
    </div>
  );
}

/** Four stops on a loop. The bubble moves along as you go. */
function PhaseBar({ project, onPick, busy }: { project: Project; onPick: (p: Phase) => void; busy: boolean }) {
  const now = PHASES.indexOf(project.phase), still = useReducedMotion();
  return (
    <section aria-label="Learning cycle" className="panel px-3 pb-4 pt-5 sm:px-6">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-x-4 px-2">
        <h2 className="text-2xl font-semibold">{INFO[project.phase].name} phase</h2>
        <p className="text-[15px] text-dim">Round {project.cycle}</p>
      </div>
      <ol className="relative grid grid-cols-4">
        <span aria-hidden className="absolute left-[12.5%] right-[12.5%] top-[17px] h-0.5 bg-line" />
        {PHASES.map((p, i) => (
          <li key={p}>
            <button type="button" disabled={busy || i === now} aria-current={i === now ? "step" : undefined} onClick={() => onPick(p)} className="press group relative flex w-full flex-col items-center gap-2 rounded-ctl px-1 pb-1 text-center disabled:cursor-default">
              <span className={`relative grid size-9 place-items-center rounded-full border-2 bg-[#4a5450] ${i === now ? "border-white" : "border-soil group-hover:border-dim"}`}>
                {i < now && <span className="size-full rounded-full" style={{ background: pastel(INFO[p].hue) }} />}
                {i === now && <motion.span layoutId="phase" layoutDependency={now} className="absolute size-5 rounded-full" style={{ background: pastel(INFO[p].hue) }} transition={still ? { duration: 0 } : { type: "spring", stiffness: 140, damping: 20 }} />}
              </span>
              <span className={`text-[15px] font-medium leading-tight ${i === now ? "" : "text-dim group-enabled:group-hover:text-ink"}`}>{INFO[p].name}</span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Offline({ project, onClose }: { project: Project; onClose: () => void }) {
  const [result, setResult] = useState<ActivityResult | null>(null);
  const send = useAct(project.id, (f: FormData) => api<ActivityResult>("POST", `/projects/${project.id}/offline`, f), { onDone: setResult });
  useEffect(() => { if (result) play("good"); }, [result]);
  if (result)
    return (
      <Dialog title="Got it" onClose={onClose}>
        <div className="space-y-6"><p className="leading-relaxed">{result.summary}</p><Changes changes={result.changes} /><button type="button" className="btn btn-main" onClick={onClose}>Done</button></div>
      </Dialog>
    );
  return (
    <Dialog title="I learned Offline" onClose={onClose}>
      <form className="space-y-4" onSubmit={(e: FormEvent<HTMLFormElement>) => { e.preventDefault(); send.mutate(new FormData(e.currentTarget)); }}>
        <p className="text-dim">Hand in a practice test or anything else you worked on. Fill in what you have and skip the rest.</p>
        <Field label="Your work"><input name="file" type="file" accept=".pdf,.docx,.pptx,.txt,.md,.py,.java,.js,.ts,.c,.cpp,.ipynb,.png,.jpg,.jpeg,.webp,.heic" className="field file:mr-3 file:rounded-md file:border-0 file:bg-stone file:px-3 file:py-1.5 file:text-ink" /></Field>
        <Field label="What did you do?"><textarea name="text" className="field min-h-24" maxLength={60000} placeholder="Worked through chapter 4 and the problems on trees" /></Field>
        <Field label="Score in percent (optional)"><input name="score" className="field max-w-32" inputMode="decimal" maxLength={6} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Got right (optional)"><textarea name="right" className="field min-h-20" maxLength={2000} placeholder="1, 2, 4, BFS" /></Field>
          <Field label="Got wrong (optional)"><textarea name="wrong" className="field min-h-20" maxLength={2000} placeholder="3, Dijkstra" /></Field>
        </div>
        <Problem error={send.error} />
        <button className="btn btn-main" disabled={send.isPending}>{send.isPending ? "Reading your work..." : "Update my map"}</button>
      </form>
    </Dialog>
  );
}
