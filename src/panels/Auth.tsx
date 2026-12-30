import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { MindMap } from "../components/mindmap.tsx";
import { Field, Problem } from "../components/ui.tsx";
import { api, client } from "../lib/api.ts";
import type { Topic } from "../../shared/types.ts";

const demo = (id: string, parentId: string | null, name: string, mastery: number, hue: number): Topic => ({ id, parentId, name, mastery, hue, summary: "", weight: 1, evidence: 1 });
const DEMO: Topic[] = [
  demo("a", null, "Processes", 78, 20), demo("a1", "a", "Scheduling", 90, 35), demo("a11", "a1", "Round robin", 95, 40), demo("a12", "a1", "Priorities", 84, 45), demo("a2", "a", "Threads", 66, 55), demo("a21", "a2", "Stacks", 80, 60), demo("a22", "a2", "Races", 48, 65), demo("a221", "a22", "Atomic steps", 40, 68), demo("a222", "a22", "Visibility", 56, 72),
  demo("b", null, "Memory", 45, 110), demo("b1", "b", "Paging", 62, 125), demo("b11", "b1", "Page tables", 72, 128), demo("b12", "b1", "Page faults", 50, 132), demo("b121", "b12", "Eviction", 34, 136), demo("b122", "b12", "Thrashing", 66, 140), demo("b2", "b", "Caches", 28, 145), demo("b21", "b2", "Locality", 44, 150), demo("b22", "b2", "Misses", 12, 155),
  demo("c", null, "Storage", 22, 200), demo("c1", "c", "File systems", 30, 215), demo("c11", "c1", "Inodes", 46, 220), demo("c12", "c1", "Directories", 14, 225), demo("c2", "c", "Journaling", 14, 235), demo("c21", "c2", "Crash recovery", 20, 240), demo("c22", "c2", "Write order", 8, 246),
  demo("d", null, "Locks", 60, 290), demo("d1", "d", "Deadlock", 84, 305), demo("d11", "d1", "Lock order", 92, 308), demo("d12", "d1", "Circular wait", 76, 313), demo("d2", "d", "Semaphores", 36, 325), demo("d21", "d2", "Counting", 52, 330), demo("d22", "d2", "Signaling", 20, 335), demo("d221", "d22", "Lost wakeups", 10, 338), demo("d222", "d22", "Turnstiles", 30, 342),
];

export function Auth({ signups }: { signups: boolean }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [f, setF] = useState({ name: "", email: "", password: "" });
  const go = useMutation({ mutationFn: () => api("POST", `/${mode}`, mode === "login" ? { email: f.email, password: f.password } : f), onSuccess: () => void client.resetQueries() });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const isNew = mode === "signup";
  return (
    <main className="mx-auto grid min-h-dvh max-w-7xl items-center gap-10 px-5 py-10 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)] lg:gap-16 lg:px-10">
      <div>
        <p className="mb-8 flex items-center gap-3 font-display text-2xl font-bold"><img src="/icon.svg" alt="" className="size-9" /> Bonsai</p>
        <h1 className="text-4xl font-bold leading-tight sm:text-5xl">See what you know. Grow the rest.</h1>
        <p className="mt-4 text-lg leading-relaxed text-dim">Bonsai turns your notes into a living map, then tests, teaches and drills you until it fills in.</p>
        <form className="mt-8 space-y-4" onSubmit={(e) => { e.preventDefault(); go.mutate(); }}>
          {isNew && <Field label="Name"><input className="field" required maxLength={60} autoComplete="name" value={f.name} onChange={set("name")} /></Field>}
          <Field label="Email"><input className="field" type="email" required autoComplete="email" value={f.email} onChange={set("email")} /></Field>
          <Field label="Password" hint={isNew ? "At least 10 characters." : undefined}><input className="field" type="password" required minLength={isNew ? 10 : undefined} autoComplete={isNew ? "new-password" : "current-password"} value={f.password} onChange={set("password")} /></Field>
          <Problem error={go.error} />
          <button className="btn btn-main w-full" disabled={go.isPending}>{isNew ? "Create account" : "Sign in"}</button>
        </form>
        {signups && <button type="button" className="btn btn-ghost mt-2 w-full" onClick={() => { go.reset(); setMode(isNew ? "login" : "signup"); }}>{isNew ? "I have an account" : "I'm new here"}</button>}
      </div>
      <div className="hidden lg:block" inert aria-hidden><MindMap picture name="Operating Systems" topics={DEMO} overall={51} selected={null} onSelect={() => {}} /></div>
    </main>
  );
}
