import type { ReactNode } from "react";

const TOKEN = /(#.*$)|("""[\s\S]*?"""|f?"(?:\\.|[^"\\])*"|f?'(?:\\.|[^'\\])*')|\b(\d+(?:\.\d+)?)\b|\b(def|class|return|if|elif|else|for|while|in|not|and|or|is|import|from|as|with|try|except|finally|raise|lambda|yield|pass|break|continue|None|True|False|const|let|var|function|new|int|void|public|static)\b/gm;
const STYLE = ["", "text-[#84938b]", "text-[#ecd99a]", "text-[#f3c1b6]", "text-[#b5d5f2]"];

/** Light syntax color. Builds elements, never HTML strings, so code stays inert. */
export function paint(line: string): ReactNode {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of line.matchAll(TOKEN)) {
    if (m.index > at) out.push(line.slice(at, m.index));
    const k = [1, 2, 3, 4].find((i) => m[i] !== undefined)!;
    out.push(<span key={m.index} className={STYLE[k]}>{m[0]}</span>);
    at = m.index + m[0].length;
  }
  out.push(line.slice(at));
  return out;
}

export function Code({ code, active, onPick, picked, marks = {} }: {
  code: string; active?: number; onPick?: (line: number) => void; picked?: number | null; marks?: Record<number, "good" | "bad">;
}) {
  return (
    <div className="overflow-x-auto rounded-ctl border border-line bg-bed py-2 font-mono text-[13.5px] leading-6" role={onPick ? "radiogroup" : undefined} aria-label={onPick ? "Pick a line" : undefined}>
      <div className="min-w-max">
        {code.replace(/\s+$/, "").split("\n").map((l, i) => {
          const n = i + 1;
          const tone = marks[n] === "good" ? "bg-good/20" : marks[n] === "bad" ? "bg-bad/20" : picked === n ? "bg-leaf/20" : active === n ? "bg-warn/15" : "";
          const body = (
            <>
              <span className={`w-10 shrink-0 select-none pr-3 text-right ${active === n ? "text-warn" : "text-[#84938b]"}`}>{n}</span>
              <span className="whitespace-pre pr-6">{l ? paint(l) : " "}</span>
            </>
          );
          return onPick && l.trim() ? (
            <button key={n} type="button" role="radio" aria-checked={picked === n} aria-label={`Line ${n}: ${l.trim()}`} onClick={() => onPick(n)} className={`flex w-full text-left hover:bg-stone focus-visible:-outline-offset-2 ${tone}`}>{body}</button>
          ) : (
            <div key={n} className={`flex ${tone}`}>{body}</div>
          );
        })}
      </div>
    </div>
  );
}

/** Tutor text: paragraphs, with code fences and inline code. */
export function Prose({ text }: { text: string }) {
  return (
    <div className="space-y-3 leading-relaxed">
      {text.split(/```(?:\w+\n)?/).map((part, i) => i % 2 ? <Code key={i} code={part.trim()} /> : part.trim().split(/\n{2,}/).filter(Boolean).map((p, j) => (
        <p key={`${i}.${j}`} className="whitespace-pre-line">
          {p.split(/`([^`\n]+)`/).map((s, k) => (k % 2 ? <code key={k} className="rounded bg-stone px-1.5 py-0.5 font-mono text-[0.9em]">{s}</code> : s))}
        </p>
      )))}
    </div>
  );
}
