/**
 * Small sounds made on the spot, so there are no audio files to load.
 * One listener covers every button, link and choice in the app. Add
 * data-sound="none" to an element that makes its own sound.
 */
import { useSyncExternalStore } from "react";

let ctx: AudioContext | null = null, out: GainNode | null = null;
let on = (() => { try { return localStorage.getItem("bonsai-sound") !== "off"; } catch { return true; } })();
const watchers = new Set<() => void>();

export function setSound(v: boolean) {
  on = v;
  try { localStorage.setItem("bonsai-sound", v ? "on" : "off"); } catch { /* private mode */ }
  watchers.forEach((w) => w());
  if (v) play("press");
}
export const useSound = () => useSyncExternalStore((w) => (watchers.add(w), () => watchers.delete(w)), () => on);

type Note = { f: number; to?: number; at?: number; len: number; vol: number; shape?: OscillatorType };
function notes(list: Note[]) {
  for (const n of list) {
    const o = ctx!.createOscillator(), g = ctx!.createGain(), t = ctx!.currentTime + (n.at ?? 0);
    o.type = n.shape ?? "sine";
    o.frequency.setValueAtTime(n.f, t);
    if (n.to) o.frequency.exponentialRampToValueAtTime(n.to, t + n.len);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(n.vol, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + n.len);
    o.connect(g).connect(out!);
    o.start(t);
    o.stop(t + n.len + 0.02);
  }
}
/** The dry tap at the front of a click. */
function tap(vol: number, tone: number) {
  const len = Math.round(ctx!.sampleRate * 0.014), b = ctx!.createBuffer(1, len, ctx!.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
  const s = ctx!.createBufferSource(), f = ctx!.createBiquadFilter(), g = ctx!.createGain();
  s.buffer = b;
  f.type = "bandpass";
  f.frequency.value = tone;
  g.gain.value = vol;
  s.connect(f).connect(g).connect(out!);
  s.start();
}

export type Sound = "click" | "press" | "tick" | "flip" | "pop" | "good" | "partly" | "bad" | "win";
/** `pitch` shifts the note, so a row of similar things does not sound the same. */
export function play(name: Sound, pitch = 1) {
  if (!on || typeof AudioContext === "undefined") return;
  if (!ctx) {
    ctx = new AudioContext();
    out = ctx.createGain();
    out.gain.value = 0.55;
    out.connect(ctx.destination);
  }
  void ctx.resume();
  const p = pitch * (0.98 + Math.random() * 0.04);
  if (name === "click") { tap(0.5, 2600); notes([{ f: 620 * p, to: 380 * p, len: 0.045, vol: 0.1 }]); }
  if (name === "press") { tap(0.65, 1900); notes([{ f: 440 * p, to: 230 * p, len: 0.08, vol: 0.2 }, { f: 880 * p, at: 0.03, len: 0.07, vol: 0.05 }]); }
  if (name === "tick") { tap(0.35, 3800); notes([{ f: 1180 * p, to: 940 * p, len: 0.035, vol: 0.06 }]); }
  if (name === "flip") { tap(0.4, 1300); notes([{ f: 300 * p, to: 620 * p, len: 0.09, vol: 0.09 }]); }
  if (name === "pop") notes([{ f: 260 * p, to: 640 * p, len: 0.09, vol: 0.2 }, { f: 1000 * p, at: 0.045, len: 0.06, vol: 0.04 }]);
  if (name === "good") notes([{ f: 659, len: 0.14, vol: 0.13 }, { f: 988, at: 0.08, len: 0.26, vol: 0.13 }]);
  if (name === "partly") notes([{ f: 587, len: 0.13, vol: 0.11 }, { f: 659, at: 0.09, len: 0.2, vol: 0.1 }]);
  if (name === "bad") notes([{ f: 262, to: 233, len: 0.16, vol: 0.13, shape: "triangle" }, { f: 196, at: 0.1, len: 0.22, vol: 0.12, shape: "triangle" }]);
  if (name === "win") notes([523, 659, 784, 1047].map((f, i) => ({ f, at: i * 0.085, len: 0.34, vol: 0.11 })));
}
export const playScore = (score: number) => play(score >= 0.85 ? "win" : score >= 0.5 ? "good" : "partly");

export function listenForClicks() {
  document.addEventListener("click", (e) => {
    const el = (e.target as Element).closest?.<HTMLElement>("[data-sound], button, a, summary, [role=button], input[type=radio], input[type=checkbox]");
    if (!el || (el as HTMLButtonElement).disabled) return;
    const own = el.dataset.sound as Sound | "none" | undefined;
    if (own === "none") return;
    play(own ?? (el instanceof HTMLInputElement ? "tick" : el.classList.contains("btn-main") ? "press" : "click"));
  }, true);
  document.addEventListener("change", (e) => e.target instanceof HTMLSelectElement && play("tick"), true);
}
