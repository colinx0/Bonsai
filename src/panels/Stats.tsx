import { ArrowsClockwise, Crosshair, X } from "@phosphor-icons/react";
import { motion, useReducedMotion } from "motion/react";
import { useState } from "react";
import type { Level, Project, ProjectType, Topic } from "../../shared/types.ts";
import { MindMap } from "../components/mindmap.tsx";
import { Problem, Waiting } from "../components/ui.tsx";
import { api, useAct } from "../lib/api.ts";
import { pastel } from "../lib/color.ts";

const GRADES = [{ at: 60, name: "D" }, { at: 70, name: "C" }, { at: 80, name: "B" }, { at: 90, name: "A" }];
export function LevelBar({ level, type }: { level: Level; type: ProjectType }) {
  const still = useReducedMotion();
  const exam = type === "exam", empty = level.confidence === "none";
  return (
    <section aria-label="Level" className="panel p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-1">
        <h2 className="text-lg font-semibold">{exam ? "Predicted grade" : "Mastery"}</h2>
        <p className="font-display text-4xl font-bold leading-none tabular-nums">
          {empty ? <span className="text-dim">{exam ? "?" : "0"}</span> : exam ? <>{level.letter} <span className="text-2xl font-semibold text-dim">{level.value}%</span></> : level.value}
          {!exam && <span className="text-2xl font-semibold text-dim"> / 100</span>}
        </p>
      </div>
      <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={level.value} aria-valuetext={exam ? `${level.letter ?? "No grade yet"} ${level.value}%` : `${level.value} out of 100`} className="relative h-5 overflow-hidden rounded-full bg-[#4a5450]">
        <motion.div className="h-full w-full origin-left bg-leaf" initial={{ scaleX: 0 }} animate={{ scaleX: level.value / 100 }} transition={{ duration: still ? 0 : 1.1, ease: [0.16, 1, 0.3, 1] }} />
        {exam && GRADES.map((g) => <span key={g.at} className="absolute inset-y-0 w-0.5 bg-soil" style={{ left: `${g.at}%` }} />)}
      </div>
      {exam && (
        <div className="relative mt-1.5 h-5 text-sm text-dim" aria-hidden>
          {GRADES.map((g) => <span key={g.at} className="absolute -translate-x-1/2" style={{ left: `${g.at + 5}%` }}>{g.name}</span>)}
        </div>
      )}
    </section>
  );
}

export function Stats({ project, go }: { project: Project; go: (tab: "sources" | "journey") => void }) {
  const [sel, setSel] = useState<string | null>(null);
  const build = useAct(project.id, () => api("POST", `/projects/${project.id}/map`));
  const topic = project.topics.find((t) => t.id === sel);
  const readable = project.sources.some((s) => s.status === "ready");

  if (project.mapStatus === "building") return <Waiting progress={project.mapProgress} label={project.topics.length ? "Updating your map" : "Growing your map"} />;
  if (!project.topics.length)
    return (
      <div className="mx-auto max-w-md py-20 text-center">
        <h2 className="text-2xl font-semibold">{readable ? "Your sources are ready" : "Nothing to map yet"}</h2>
        <p className="mt-2 text-dim">{readable ? "Build the map to see the main topics and where you stand on each one." : "Add your notes, slides or a link first. Your map grows out of them."}</p>
        <div className="mt-6 space-y-4">
          {readable ? <button type="button" className="btn btn-main" disabled={build.isPending} onClick={() => build.mutate()}>Build my map</button> : <button type="button" className="btn btn-main" onClick={() => go("sources")}>Add sources</button>}
          <Problem error={build.error ?? project.mapError} />
        </div>
      </div>
    );
  return (
    <div className="space-y-6">
      <LevelBar level={project.level} type={project.type} />
      {(project.mapStale || project.mapError || depth(project.topics) < 4) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-ctl border border-line px-4 py-3">
          <p className="text-[15px] text-dim">{project.mapError ?? (project.mapStale ? "Your sources changed since this map was made. Updating keeps your progress." : "This map can go deeper now. Updating keeps your progress.")}</p>
          <button type="button" className="btn btn-soft" disabled={build.isPending} onClick={() => build.mutate()}><ArrowsClockwise size={18} /> Update map</button>
        </div>
      )}
      <Problem error={build.error} />
      <div className={`grid items-start gap-6 ${topic ? "xl:grid-cols-[minmax(0,1fr)_340px]" : ""}`}>
        <MindMap name={project.name} topics={project.topics} overall={project.topics.length ? overall(project.topics) : 0} selected={sel} onSelect={setSel} />
        {topic && <Detail project={project} topic={topic} onClose={() => setSel(null)} go={go} />}
      </div>
    </div>
  );
}

function depth(topics: Topic[]) {
  const up = new Map(topics.map((t) => [t.id, t.parentId]));
  return Math.max(0, ...topics.map((t) => { let n = 1; for (let p = t.parentId; p; p = up.get(p) ?? null) n++; return n; }));
}

function overall(topics: Topic[]) {
  const p = topics.filter((t) => !t.parentId), w = p.reduce((n, t) => n + t.weight, 0) || 1;
  return Math.round(p.reduce((n, t) => n + t.weight * t.mastery, 0) / w);
}

function Detail({ project, topic, onClose, go }: { project: Project; topic: Topic; onClose: () => void; go: (t: "journey") => void }) {
  const focus = useAct(project.id, () => api("PATCH", `/projects/${project.id}`, { focus: [topic.id] }), { onDone: () => go("journey") });
  const below = (id: string): Topic[] => project.topics.filter((t) => t.parentId === id).flatMap((t) => [t, ...below(t.id)]);
  const kids = below(topic.id).map((t) => t.name);
  const seen = project.history.filter((h) => h.topic && (h.topic === topic.name || kids.includes(h.topic))).slice(0, 6);
  return (
    <aside className="panel p-5 xl:sticky xl:top-24" aria-label={topic.name}>
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-xl font-semibold">{topic.name}</h3>
        <button type="button" className="icon-btn -mr-2 -mt-2" onClick={onClose} aria-label="Close details"><X size={18} /></button>
      </div>
      <p className="font-display text-3xl font-bold" style={{ color: topic.mastery ? pastel(topic.hue) : undefined }}>{topic.mastery}<span className="text-lg font-semibold text-dim"> / 100</span></p>
      <p className="mt-3 leading-relaxed">{topic.summary}</p>
      <button type="button" className="btn btn-main mt-5 w-full" disabled={focus.isPending} onClick={() => focus.mutate()}><Crosshair size={18} /> Focus on this next</button>
      <div className="mt-3"><Problem error={focus.error} /></div>
      <h4 className="mt-6 text-[15px] font-medium">Recent results</h4>
      {seen.length ? (
        <ul className="mt-2 space-y-2.5 text-[15px]">
          {seen.map((h) => (
            <li key={h.id}>
              <span className="flex justify-between gap-3"><span>{h.kind}</span><span className="tabular-nums text-dim">{Math.round(h.score * 100)}%</span></span>
              {h.note && <span className="block text-sm text-dim">{h.note}</span>}
            </li>
          ))}
        </ul>
      ) : <p className="mt-1 text-[15px] text-dim">You haven't been tested on this yet.</p>}
    </aside>
  );
}
