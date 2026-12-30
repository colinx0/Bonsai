import { ChatText, Check, Keyboard, Microphone, PaperPlaneRight, SpeakerHigh, Stop } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import type { Activity, GapsView } from "../../shared/types.ts";
import { Prose } from "../components/code.tsx";
import { Problem } from "../components/ui.tsx";
import { api, sound, useAct, useMe } from "../lib/api.ts";
import { canListen, savedVoice, speak, useListener, useVoices } from "../lib/speech.ts";
import { Gate, Intro, useAdvance, useStart, type PhaseProps } from "./shared.tsx";

export function GapsPhase({ project, activity }: PhaseProps) {
  const start = useStart(project, "gaps");
  const [mode, setMode] = useState<"text" | "voice" | null>(null);
  const live = activity && activity.status !== "done" ? activity : null;
  const choose = (m: "text" | "voice") => { setMode(m); if (!live) start.mutate({}); };
  if (!mode || !live)
    return (
      <Intro title="What didn't click?" text="Ask anything about the lesson. No question is too small, and this only lasts as long as you need it to." error={start.error}>
        <div className="flex flex-wrap gap-3">
          <button type="button" className="btn btn-main" disabled={start.isPending} onClick={() => choose("text")}><ChatText size={20} /> Type</button>
          <button type="button" className="btn btn-soft" disabled={start.isPending || !canListen} onClick={() => choose("voice")}><Microphone size={20} /> Talk out loud</button>
        </div>
        <p className="text-sm text-dim">{canListen ? "Talking uses your browser's speech service, which may send audio to its maker." : "This browser can't listen. Chrome, Edge and Safari can."}</p>
      </Intro>
    );
  return <Gate activity={live} retry={null}><Chat project={project} activity={live} view={live.view as GapsView} mode={mode} setMode={setMode} /></Gate>;
}

function Chat({ project, activity, view, mode, setMode }: { project: PhaseProps["project"]; activity: Activity; view: GapsView; mode: "text" | "voice"; setMode: (m: "text" | "voice") => void }) {
  const [text, setText] = useState(""), [pending, setPending] = useState<string | null>(null), [talking, setTalking] = useState(false);
  const voices = useVoices();
  const stop = useRef<(() => void) | null>(null), end = useRef<HTMLDivElement>(null), modeNow = useRef(mode);
  modeNow.current = mode;
  const adv = useAdvance(project);
  const hush = () => { stop.current?.(); stop.current = null; setTalking(false); };
  const real = useMe().data?.ai.provider === "gemini";
  const kept = useRef(new Map<number, string>());
  const say = (t: string, index: number, then?: () => void) => {
    hush();
    setTalking(true);
    let live = true, inner: (() => void) | null = null;
    stop.current = () => { live = false; inner?.(); };
    const end = () => { if (live) { setTalking(false); then?.(); } };
    // Falls back to the browser's voice when the real one can't be reached.
    const plain = () => { if (live) inner = speak(t.replace(/```[\s\S]*?```/g, " There's some code on screen. ").replace(/`/g, ""), { voice: voices[0], rate: 1, onEnd: end }); };
    if (!real) return plain();
    const ready = kept.current.get(index);
    (ready ? Promise.resolve(ready) : sound(`/projects/${project.id}/activities/${activity.id}/read`, { index, voice: savedVoice() })).then((url) => {
      kept.current.set(index, url);
      if (!live) return;
      const a = new Audio(url);
      inner = () => a.pause();
      a.onended = end;
      a.play().catch(plain);
    }, plain);
  };
  useEffect(() => { const m = kept.current; return () => m.forEach((u) => URL.revokeObjectURL(u)); }, []);
  const send = useAct(project.id, (t: string) => { setPending(t); return api<Activity>("POST", `/projects/${project.id}/activities/${activity.id}/message`, { text: t }); }, {
    phase: "gaps",
    onDone: (r) => {
      setPending(null);
      const all = (r.view as GapsView).messages, last = all.at(-1);
      // In a spoken chat the mic opens again once the tutor is done.
      if (modeNow.current === "voice" && last) say(last.text, all.length - 1, () => modeNow.current === "voice" && mic.start());
    },
  });
  const mic = useListener((t) => send.mutate(t));
  const ask = (t: string) => { const q = t.trim(); if (q && !send.isPending) { setText(""); send.mutate(q, { onError: () => { setPending(null); setText(q); } }); } };
  useEffect(() => { end.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [view.messages.length, pending]);
  useEffect(() => () => stop.current?.(), []);
  const empty = !view.messages.length && !pending;
  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <button type="button" className="btn btn-ghost -ml-4" disabled={mode === "text" && !canListen} onClick={() => { hush(); mic.stop(); setMode(mode === "text" ? "voice" : "text"); }}>{mode === "text" ? <><Microphone size={18} /> Switch to talking</> : <><Keyboard size={18} /> Switch to typing</>}</button>
        <button type="button" className="btn btn-main" disabled={adv.isPending} onClick={() => { hush(); adv.mutate(undefined); }}><Check size={18} weight="bold" /> I understand</button>
      </div>
      <Problem error={adv.error} />
      <div className="panel flex min-h-[24rem] flex-col">
        <div className="max-h-[52dvh] flex-1 space-y-6 overflow-y-auto p-5 sm:p-7" aria-live="polite">
          {empty && (
            <div>
              <p className="mb-3 text-dim">Not sure where to start? Try one of these.</p>
              <div className="flex flex-col items-start gap-2">{view.starters.map((s) => <button key={s} type="button" className="rounded-ctl bg-stone px-4 py-2.5 text-left hover:bg-line" onClick={() => ask(s)}>{s}</button>)}</div>
            </div>
          )}
          {view.messages.map((m, i) => m.role === "user" ? <p key={i} className="ml-auto w-fit max-w-[85%] whitespace-pre-line rounded-panel bg-stone px-4 py-2.5">{m.text}</p> : (
            <div key={i}><Prose text={m.text} /><button type="button" className="mt-1 inline-flex min-h-9 items-center gap-1.5 rounded text-sm text-dim hover:text-ink" onClick={() => (talking ? hush() : say(m.text, i))}>{talking ? <><Stop size={16} /> Stop</> : <><SpeakerHigh size={16} /> Read aloud</>}</button></div>
          ))}
          {pending && <><p className="ml-auto w-fit max-w-[85%] rounded-panel bg-stone px-4 py-2.5">{pending}</p><p className="animate-pulse text-dim">Thinking...</p></>}
          <div ref={end} />
        </div>
        <div className="space-y-3 border-t border-line p-4">
          <Problem error={send.error ?? mic.problem} />
          {mode === "text" ? (
            <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); ask(text); }}>
              <textarea aria-label="Your question" rows={1} className="field max-h-40 min-h-11 resize-none [field-sizing:content]" placeholder="Ask a question" maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); ask(text); } }} />
              <button className="btn btn-main" aria-label="Send" disabled={!text.trim() || send.isPending}><PaperPlaneRight size={20} weight="fill" /></button>
            </form>
          ) : (
            <div className="flex flex-col items-center gap-3 py-2">
              <button type="button" disabled={send.isPending} aria-label={talking ? "Stop talking" : mic.listening ? "Done speaking" : "Start speaking"} onClick={() => (talking ? hush() : mic.listening ? mic.stop() : mic.start())} className={`press grid size-16 place-items-center rounded-full disabled:opacity-45 ${mic.listening ? "bg-warn text-[#2b240b]" : "bg-leaf text-leaf-deep"}`}>{talking || mic.listening ? <Stop size={26} weight="fill" /> : <Microphone size={26} weight="fill" />}</button>
              <p className="min-h-6 text-center text-dim">{send.isPending ? "Thinking..." : talking ? "Tap to interrupt" : mic.listening ? mic.heard || "Listening..." : "Tap and ask your question"}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
