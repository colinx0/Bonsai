import { CaretLeft, CaretRight, Pause, Play, SkipBack, SkipForward } from "@phosphor-icons/react";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { VOICES, type Activity, type LearnView, type Visual, type VoiceId } from "../../shared/types.ts";
import { FrameView, StepView } from "../components/scene.tsx";
import { Problem } from "../components/ui.tsx";
import { api, sound, useAct, useMe } from "../lib/api.ts";
import { savedVoice, saveVoice, speak, useVoices } from "../lib/speech.ts";
import { Gate, Intro, Next, useStart, type PhaseProps } from "./shared.tsx";

const saved = (k: string, d: string) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } };
const save = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };

export function LearnPhase({ project, activity }: PhaseProps) {
  const start = useStart(project, "learn");
  const [visuals, setVisuals] = useState(() => saved("bonsai-visuals", "on") === "on");
  const names = project.topics.filter((t) => project.focus.includes(t.id)).map((t) => t.name);
  const begin = (
    <div className="space-y-5">
      <label className="flex w-fit cursor-pointer items-center gap-3">
        <input type="checkbox" role="switch" checked={visuals} onChange={(e) => { setVisuals(e.target.checked); save("bonsai-visuals", e.target.checked ? "on" : "off"); }} className="peer sr-only" />
        <span aria-hidden className="relative h-7 w-12 rounded-full bg-[#4a5450] transition-colors after:absolute after:left-1 after:top-1 after:size-5 after:rounded-full after:bg-ink after:transition-transform peer-checked:bg-leaf peer-checked:after:translate-x-5 peer-checked:after:bg-leaf-deep peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-leaf" />
        <span><span className="block font-medium">Visuals</span><span className="block text-[15px] text-dim">{visuals ? "On. Animations, running code and diagrams play along." : "Off. The lesson is written for listening only."}</span></span>
      </label>
      <button type="button" className="btn btn-main" disabled={start.isPending} onClick={() => start.mutate({ visuals, voice: savedVoice() })}>Make my lesson</button>
    </div>
  );
  if (!activity) return <Intro title="Sit back and listen" text={names.length ? `This lesson covers ${names.join(" and ")}, explained from first principles like a podcast.` : "A podcast-style lesson on your weakest topics, explained from first principles."} error={start.error}>{begin}</Intro>;
  return (
    <Gate activity={activity} retry={<>{begin}<Problem error={start.error} /></>}>
      {activity.view?.kind === "lecture" && (
        <div className="space-y-8">
          <Player key={activity.id} project={project.id} id={activity.id} view={activity.view} />
          <div className="flex flex-wrap gap-3">
            <Next project={project}>I have questions</Next>
            <button type="button" className="btn btn-soft" disabled={start.isPending} onClick={() => start.mutate({ visuals: !(activity.view as LearnView).visualsOn, voice: savedVoice() })}>{activity.view.visualsOn ? "Remake it for listening only" : "Remake it with visuals"}</button>
          </div>
          <Problem error={start.error} />
        </div>
      )}
    </Gate>
  );
}

const SPEEDS = [0.8, 1, 1.2, 1.5, 1.8];

function Player({ project, id, view }: { project: string; id: string; view: LearnView }) {
  const voices = useVoices(), me = useMe();
  const [i, setI] = useState(0), [playing, setPlaying] = useState(false), [silent, setSilent] = useState(false);
  const [rate, setRate] = useState(() => Number(saved("bonsai-rate", "1")) || 1);
  const seg = view.segments[i]!, n = view.segments.length, { audio } = view;
  const visual = view.visuals.find((v) => v.id === seg.visual) ?? null;
  const again = useAct(project, (voice: VoiceId) => api<Activity>("POST", `/projects/${project}/activities/${id}/voice`, { voice }), { phase: "learn" });
  const canRecord = me.data?.ai.provider === "gemini";

  // The recording, held in memory so jumping around in it is instant.
  const tape = useRef<HTMLAudioElement | null>(null);
  const [loaded, setLoaded] = useState<string | null>(null), [broken, setBroken] = useState(false);
  useEffect(() => {
    if (audio.status !== "ready" || !audio.mediaId) return;
    let live = true, url = "";
    const a = new Audio(), media = audio.mediaId;
    sound(`/projects/${project}/media/${media}`).then((u) => {
      if (!live) return URL.revokeObjectURL(u);
      url = a.src = u;
      tape.current = a;
      setBroken(false);
      setLoaded(media);
    }, () => live && setBroken(true));
    return () => { live = false; a.pause(); tape.current = null; setLoaded(null); if (url) URL.revokeObjectURL(url); };
  }, [project, audio.status, audio.mediaId]);
  const taped = !!loaded && loaded === audio.mediaId;
  const waiting = audio.status === "recording" || again.isPending || (audio.status === "ready" && !taped && !broken);

  const spot = useRef(i);
  spot.current = i;
  useEffect(() => {
    const a = tape.current;
    if (!playing || !taped || !a) return;
    const now = () => Math.max(0, audio.marks.findLastIndex((m) => m <= a.currentTime + 0.05));
    if (now() !== spot.current) a.currentTime = audio.marks[spot.current] ?? 0;
    const follow = () => { const k = now(); if (k !== spot.current && !a.seeking) setI(k); };
    const end = () => { setPlaying(false); a.currentTime = 0; };
    a.addEventListener("timeupdate", follow);
    a.addEventListener("ended", end);
    a.play().catch(() => setPlaying(false));
    return () => { a.pause(); a.removeEventListener("timeupdate", follow); a.removeEventListener("ended", end); };
  }, [playing, taped, audio.marks]);
  useEffect(() => { if (tape.current) { tape.current.defaultPlaybackRate = rate; tape.current.playbackRate = rate; } }, [rate, taped]);

  // Only when there is no recording: the browser's own voice.
  useEffect(() => {
    if (!playing || taped || waiting) return;
    return speak(seg.say, { voice: voices[0], rate, onSilent: () => setSilent(true), onEnd: () => (i + 1 < n ? setI(i + 1) : setPlaying(false)) });
  }, [playing, taped, waiting, i, rate, voices, seg.say, n]);

  const jump = (k: number) => {
    const to = Math.max(0, Math.min(n - 1, k));
    if (tape.current && taped) tape.current.currentTime = audio.marks[to] ?? 0;
    setI(to);
  };
  return (
    <section aria-label="Lesson player">
      <h3 className="mb-4 text-2xl font-semibold sm:text-3xl">{view.title}</h3>
      {view.dropped.length > 0 && <p className="mb-4 text-[15px] text-dim">Left out because it didn't pass its checks: {view.dropped.join(", ")}.</p>}
      <div className="panel overflow-hidden">
        {view.visualsOn && (
          <div className={`flex items-center justify-center p-4 sm:p-7 ${visual ? "min-h-[26rem]" : "min-h-[33rem]"}`}>
            {visual ? <VisualPane key={visual.id} project={project} v={visual} at={seg.at ?? 0} playing={playing} /> : <p className="max-w-xl text-center font-display text-2xl font-medium leading-snug sm:text-[1.7rem]">{seg.say}</p>}
          </div>
        )}
        {(visual || !view.visualsOn) && (
          <div className={view.visualsOn ? "min-h-28 border-t border-line px-5 py-5 sm:px-8" : "grid min-h-72 place-items-center px-5 py-5 sm:px-8"}>
            <p className={view.visualsOn ? "mx-auto max-w-3xl text-lg leading-relaxed" : "max-w-2xl text-center font-display text-2xl font-medium leading-snug"}>{seg.say}</p>
          </div>
        )}
        <div className="border-t border-line px-4 pb-4 pt-3 sm:px-6">
          <input type="range" min={0} max={n - 1} value={i} onChange={(e) => jump(Number(e.target.value))} aria-label="Position in lesson" aria-valuetext={`Part ${i + 1} of ${n}`} className="h-6 w-full cursor-pointer accent-leaf" />
          <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1">
              <button type="button" className="icon-btn" aria-label="Back one part" disabled={!i} onClick={() => jump(i - 1)}><SkipBack size={20} weight="fill" /></button>
              <button type="button" data-sound="press" disabled={waiting} className="press grid size-14 place-items-center rounded-full bg-leaf text-leaf-deep disabled:opacity-45" aria-label={playing ? "Pause" : "Play"} onClick={() => { if (!playing && i === n - 1) jump(0); setPlaying(!playing); }}>{playing ? <Pause size={24} weight="fill" /> : <Play size={24} weight="fill" />}</button>
              <button type="button" className="icon-btn" aria-label="Forward one part" disabled={i === n - 1} onClick={() => jump(i + 1)}><SkipForward size={20} weight="fill" /></button>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[15px]">
              {waiting && <span role="status" className="animate-pulse text-dim">Recording the voice...</span>}
              {canRecord && <select aria-label="Voice" className="h-11 rounded-ctl bg-stone px-3" disabled={waiting} value={audio.voice} onChange={(e) => { const v = e.target.value as VoiceId; saveVoice(v); setPlaying(false); again.mutate(v); }}>{(Object.keys(VOICES) as VoiceId[]).map((v) => <option key={v} value={v}>{VOICES[v]} voice</option>)}</select>}
              <select aria-label="Speed" className="h-11 rounded-ctl bg-stone px-3" value={rate} onChange={(e) => { setRate(Number(e.target.value)); save("bonsai-rate", e.target.value); }}>{SPEEDS.map((s) => <option key={s} value={s}>{s}x</option>)}</select>
            </div>
          </div>
          {!waiting && (!taped || audio.limited) && (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-dim">
              <p>{!canRecord ? "Your browser reads this lesson." : taped ? "The new recording didn't work, so you still have the last one. The free voice may be at its daily limit." : audio.limited ? "The recording didn't work, so your browser reads this lesson. The free voice may be at its daily limit." : "This lesson has no recording yet, so your browser reads it."}{silent && " It has no working voice, so you get captions."}</p>
              {canRecord && <button type="button" className="btn btn-soft" onClick={() => { setPlaying(false); again.mutate(audio.voice); }}>{audio.limited ? "Try again" : "Record it"}</button>}
            </div>
          )}
          <Problem error={again.error} />
        </div>
      </div>
      <details className="mt-4">
        <summary className="w-fit rounded py-2 text-[15px] text-dim hover:text-ink">Transcript</summary>
        <ol className="mt-1 max-h-96 space-y-1 overflow-y-auto">
          {view.segments.map((s, k) => <li key={k}><button type="button" aria-current={k === i} onClick={() => jump(k)} className={`w-full rounded-ctl px-3 py-2 text-left leading-relaxed ${k === i ? "bg-stone" : "text-dim hover:bg-soil"}`}>{s.say}</button></li>)}
        </ol>
      </details>
    </section>
  );
}

/** Walks to the target step one at a time, so nothing on screen jumps. */
function useWalk(target: number, count: number) {
  const still = useReducedMotion();
  const [at, setAt] = useState(target);
  const goal = useRef(target);
  goal.current = target;
  useEffect(() => {
    if (at === target) return;
    if (still || target < at) return setAt(target);
    const gap = target - at;
    const t = setTimeout(() => setAt((a) => Math.min(goal.current, a + 1)), gap > 8 ? 130 : gap > 3 ? 380 : 700);
    return () => clearTimeout(t);
  }, [at, target, still]);
  return [Math.min(at, count - 1), setAt] as const;
}

function VisualPane({ project, v, at, playing }: { project: string; v: Visual; at: number; playing: boolean }) {
  if (v.type === "diagram") return <Diagram project={project} v={v} at={at} />;
  return <Steps v={v} at={at} playing={playing} />;
}

function Steps({ v, at, playing }: { v: Exclude<Visual, { type: "diagram" }>; at: number; playing: boolean }) {
  const count = v.type === "algorithm" ? v.frames.length : v.steps.length;
  // While paused, the arrows let you step through on your own.
  const [own, setOwn] = useState<number | null>(null);
  useEffect(() => setOwn(null), [at, playing]);
  const [shown] = useWalk(own ?? at, count);
  const step = (d: number) => setOwn(Math.max(0, Math.min(count - 1, shown + d)));
  return (
    <div className="flex w-full flex-col items-center gap-4">
      {v.type === "algorithm" ? <FrameView frame={v.frames[shown]!} /> : <StepView code={v.code} step={v.steps[shown]!} prev={v.steps[shown - 1]} />}
      <div className="flex w-full items-center justify-center gap-2 text-[15px] text-dim">
        <button type="button" className="icon-btn" aria-label="Previous step" disabled={!shown} onClick={() => step(-1)}><CaretLeft size={18} /></button>
        <p className="min-w-0 max-w-xl text-center">{v.type === "algorithm" ? v.frames[shown]!.note : `Step ${shown + 1} of ${count}`}</p>
        <button type="button" className="icon-btn" aria-label="Next step" disabled={shown === count - 1} onClick={() => step(1)}><CaretRight size={18} /></button>
      </div>
    </div>
  );
}

function Diagram({ project, v, at }: { project: string; v: Extract<Visual, { type: "diagram" }>; at: number }) {
  const still = useReducedMotion();
  const p = v.parts[at] ?? v.parts[0]!;
  return (
    <figure className="flex flex-col items-center gap-3">
      <div className="relative rounded-ctl bg-white p-4">
        <div className="relative">
          <img src={`/api/projects/${project}/media/${v.mediaId}`} alt={v.title} width={v.width} height={v.height} className="block h-auto max-h-[24rem] w-auto max-w-full" />
          <motion.div className="pointer-events-none absolute size-0" initial={false} animate={{ left: `${p.x}%`, top: `${p.y}%` }} transition={still ? { duration: 0 } : { type: "spring", stiffness: 90, damping: 17 }}>
            <svg viewBox="0 0 48 48" className="absolute size-12 drop-shadow-md" role="img" aria-label={`Pointing at ${p.name}`}>
              <path d="M2 2 L40 18 L24 24 L18 40 Z" fill="var(--color-pointer)" stroke="#fff" strokeWidth="2.5" strokeLinejoin="round" />
            </svg>
          </motion.div>
        </div>
      </div>
      <p className="font-medium">{p.name}</p>
      <figcaption className="max-w-lg text-center text-sm text-dim">Image by {v.credit.author}, {v.credit.license}, <a href={v.credit.url} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2">Wikimedia Commons</a></figcaption>
    </figure>
  );
}
