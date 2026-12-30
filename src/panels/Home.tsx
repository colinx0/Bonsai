import { Plus, Trash } from "@phosphor-icons/react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useLocation } from "wouter";
import type { ProjectCard } from "../../shared/types.ts";
import { Dialog, Field, Problem, TypePicker } from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { pastel } from "../lib/color.ts";

export function Home() {
  const [, nav] = useLocation(), qc = useQueryClient();
  const [making, setMaking] = useState(false);
  const list = useQuery({ queryKey: ["projects"], queryFn: () => api<ProjectCard[]>("GET", "/projects") });
  const sample = useMutation({ mutationFn: () => api<{ id: string }>("POST", "/projects/sample"), onSuccess: (r) => { void qc.invalidateQueries({ queryKey: ["projects"] }); nav(`/p/${r.id}/stats`); } });
  const remove = useMutation({ mutationFn: (id: string) => api("DELETE", `/projects/${id}`), onSuccess: () => qc.invalidateQueries({ queryKey: ["projects"] }) });
  const empty = list.data?.length === 0;
  return (
    <main className="mx-auto max-w-6xl px-4 py-10 sm:px-8">
      <div className="mb-8 flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-4xl font-bold">Projects</h1>
        <div className="flex flex-wrap gap-2">
          {!!list.data && !list.data.some((p) => p.sample) && !empty && <button type="button" className="btn btn-ghost" disabled={sample.isPending} onClick={() => sample.mutate()}>Open the sample</button>}
          {!empty && <button type="button" className="btn btn-main" onClick={() => setMaking(true)}><Plus size={18} weight="bold" /> New project</button>}
        </div>
      </div>
      <Problem error={list.error ?? sample.error ?? remove.error} />
      {list.isPending && <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{[0, 1, 2].map((i) => <div key={i} className="panel h-64 animate-pulse" />)}</div>}
      {empty && (
        <div className="panel px-6 py-16 sm:px-14">
          <h2 className="max-w-xl text-3xl font-semibold">Start with something you need to learn</h2>
          <p className="mt-3 max-w-lg text-lg leading-relaxed text-dim">Add your notes and Bonsai maps out the topics, checks what you know, and teaches you the rest.</p>
          <div className="mt-7 flex flex-wrap gap-3"><button type="button" className="btn btn-main" onClick={() => setMaking(true)}><Plus size={18} weight="bold" /> New project</button><button type="button" className="btn btn-soft" disabled={sample.isPending} onClick={() => sample.mutate()}>Open the sample</button></div>
        </div>
      )}
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {list.data?.map((p) => (
          <li key={p.id} className="panel press group relative hover:bg-stone">
            <Link href={`/p/${p.id}/${p.pillars.length ? "stats" : "sources"}`} className="block rounded-panel p-5">
              <Cluster p={p} />
              <span className="mt-4 block truncate pr-10 font-display text-xl font-semibold">{p.name}</span>
              <span className="mt-0.5 flex justify-between gap-3 text-[15px] text-dim">
                <span>{p.type === "exam" ? "Exam Prep" : "Skill Acquisition"}</span>
                <span className="font-medium tabular-nums text-ink">{p.level.confidence === "none" ? "Not tested yet" : p.type === "exam" ? `${p.level.letter} (${p.level.value}%)` : `${p.level.value} / 100`}</span>
              </span>
            </Link>
            <button type="button" className="icon-btn absolute right-2 top-2 opacity-0 focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100" aria-label={`Delete ${p.name}`} disabled={remove.isPending} onClick={() => confirm(`Delete "${p.name}" with all its sources and progress? This can't be undone.`) && remove.mutate(p.id)}><Trash size={18} /></button>
          </li>
        ))}
      </ul>
      {making && <NewProject onClose={() => setMaking(false)} onMade={(id) => { void qc.invalidateQueries({ queryKey: ["projects"] }); nav(`/p/${id}/sources`); }} />}
    </main>
  );
}

/** A tiny version of the project's real map. */
function Cluster({ p }: { p: ProjectCard }) {
  const n = p.pillars.length;
  return (
    <svg viewBox="0 0 240 130" className="h-36 w-full" aria-hidden>
      {p.pillars.map((x, i) => {
        const a = (2 * Math.PI * i) / n - Math.PI / 2, cx = 120 + 82 * Math.cos(a), cy = 65 + 44 * Math.sin(a);
        return (
          <g key={i}>
            <line x1="120" y1="65" x2={cx} y2={cy} stroke="#4a5450" strokeWidth="2" />
            <circle cx={cx} cy={cy} r="14" fill="#4a5450" stroke="#fff" strokeWidth="1.5" />
            <circle cx={cx} cy={cy} r={13.2 * Math.sqrt(x.mastery / 100)} fill={pastel(x.hue)} />
          </g>
        );
      })}
      <circle cx="120" cy="65" r="20" fill="#4a5450" stroke="#fff" strokeWidth="3.5" />
      <circle cx="120" cy="65" r={18.2 * Math.sqrt((n ? p.pillars.reduce((s, x) => s + x.mastery, 0) / n : 0) / 100)} fill={pastel(130)} />
    </svg>
  );
}

function NewProject({ onClose, onMade }: { onClose: () => void; onMade: (id: string) => void }) {
  const [name, setName] = useState(""), [type, setType] = useState<"exam" | "skill">("exam");
  const make = useMutation({ mutationFn: () => api<{ id: string }>("POST", "/projects", { name, type }), onSuccess: (r) => onMade(r.id) });
  return (
    <Dialog title="New project" onClose={onClose}>
      <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); make.mutate(); }}>
        <Field label="Name"><input className="field" autoFocus required maxLength={60} placeholder="Operating Systems midterm" value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <TypePicker value={type} onChange={setType} />
        <Problem error={make.error} />
        <button className="btn btn-main" disabled={make.isPending || !name.trim()}>Create project</button>
      </form>
    </Dialog>
  );
}
