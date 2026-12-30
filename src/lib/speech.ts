import { useCallback, useEffect, useRef, useState } from "react";
import { VOICES, type VoiceId } from "../../shared/types.ts";

/** The voice this person picked. It carries over to every lesson and chat. */
export function savedVoice(): VoiceId {
  try { const v = localStorage.getItem("bonsai-lesson-voice"); return v && v in VOICES ? (v as VoiceId) : "Sulafat"; } catch { return "Sulafat"; }
}
export function saveVoice(v: VoiceId) { try { localStorage.setItem("bonsai-lesson-voice", v); } catch { /* private mode */ } }

const synth = typeof window !== "undefined" && "speechSynthesis" in window ? window.speechSynthesis : null;

/** Browser voices, only used when the real one is at its free limit. The most natural come first. */
export function useVoices() {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  useEffect(() => {
    if (!synth) return;
    const score = (v: SpeechSynthesisVoice) => (/natural|neural|premium|enhanced/i.test(v.name) ? 4 : 0) + (/google|siri|online/i.test(v.name) ? 2 : 0) + (v.lang === "en-US" ? 1 : 0);
    const load = () => setVoices(synth.getVoices().filter((v) => v.lang.startsWith("en")).sort((a, b) => score(b) - score(a)));
    load();
    synth.addEventListener("voiceschanged", load);
    return () => synth.removeEventListener("voiceschanged", load);
  }, []);
  return voices;
}

const sentences = (s: string) => s.match(/[^.!?]+[.!?]+["')]*\s*|[^.!?]+$/g)?.map((x) => x.trim()).filter(Boolean) ?? [];

/**
 * Speaks one passage and returns a stop function. Works sentence by sentence,
 * because some browsers go silent partway through long passages. If there is no
 * working voice, it waits as long as reading aloud would take, so lessons still play.
 */
export function speak(text: string, opts: { voice?: SpeechSynthesisVoice; rate: number; onEnd: () => void; onSilent?: () => void }): () => void {
  const parts = sentences(text);
  let live = true, i = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let silent = !synth || !opts.voice;
  // Keeping a reference stops some browsers from dropping the end event.
  let current: SpeechSynthesisUtterance | null = null;
  if (silent) opts.onSilent?.();
  const next = () => {
    if (!live) return;
    clearTimeout(timer);
    const s = parts[i++];
    if (!s) { live = false; return opts.onEnd(); }
    const wait = () => (timer = setTimeout(next, (900 + s.split(" ").length * 340) / opts.rate));
    if (silent) return void wait();
    const u = (current = new SpeechSynthesisUtterance(s));
    u.voice = opts.voice!;
    u.lang = opts.voice!.lang;
    u.rate = opts.rate;
    u.onstart = () => clearTimeout(timer);
    const asked = performance.now();
    // Some browsers say they finished without making a sound. Nobody talks this fast, so treat it as no voice.
    u.onend = () => { if (current === u) performance.now() - asked < (s.split(" ").length * 80) / opts.rate ? fail() : next(); };
    const fail = () => {
      if (!live || current !== u) return;
      silent = true;
      current = null;
      synth!.cancel();
      opts.onSilent?.();
      wait();
    };
    u.onerror = (e) => e.error !== "canceled" && e.error !== "interrupted" && fail();
    timer = setTimeout(fail, 5000);
    synth!.speak(u);
  };
  synth?.cancel();
  // Some browsers drop speech queued in the same moment as a cancel.
  timer = setTimeout(next, 60);
  return () => {
    live = false;
    current = null;
    clearTimeout(timer);
    synth?.cancel();
  };
}

type Recognizer = { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void; abort(): void; onresult: ((e: any) => void) | null; onend: (() => void) | null; onerror: ((e: any) => void) | null };
const Rec = typeof window !== "undefined" ? ((window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition) as (new () => Recognizer) | undefined : undefined;
export const canListen = !!Rec;

export function useListener(onFinal: (text: string) => void) {
  const [listening, setListening] = useState(false), [heard, setHeard] = useState(""), [problem, setProblem] = useState<string | null>(null);
  const rec = useRef<Recognizer | null>(null), done = useRef(onFinal);
  done.current = onFinal;
  const start = useCallback(() => {
    if (!Rec || rec.current) return;
    const r = new Rec();
    let final = "";
    r.lang = "en-US";
    r.interimResults = true;
    r.continuous = false;
    r.onresult = (e) => {
      let live = "";
      for (let i = e.resultIndex; i < e.results.length; i++) e.results[i].isFinal ? (final += e.results[i][0].transcript) : (live += e.results[i][0].transcript);
      setHeard(final + live);
    };
    r.onerror = (e) => setProblem(e.error === "not-allowed" ? "Bonsai needs permission to use your microphone. Allow it in your browser, or type instead." : e.error === "no-speech" ? "I didn't hear anything. Try again." : e.error === "aborted" ? null : "Voice input isn't working in this browser. You can type instead.");
    r.onend = () => {
      rec.current = null;
      setListening(false);
      setHeard("");
      if (final.trim()) done.current(final.trim());
    };
    rec.current = r;
    setProblem(null);
    setListening(true);
    r.start();
  }, []);
  const stop = useCallback(() => rec.current?.stop(), []);
  useEffect(() => () => rec.current?.abort(), []);
  return { listening, heard, problem, start, stop };
}
