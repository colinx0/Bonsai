import { motion, useReducedMotion } from "motion/react";
import type { Frame, Mark, TraceStep } from "../../shared/types.ts";
import { Code } from "./code.tsx";

const FILL: Record<Mark, string> = { idle: "#2c3732", active: "#ecd99a", queued: "#b5d5f2", done: "#bfe3a6", path: "#bfe3a6", muted: "#1d2421", swap: "#f3c1b6" };
const TEXT: Record<Mark, string> = { idle: "#eaf0ec", active: "#2b240b", queued: "#0f2233", done: "#16200f", path: "#16200f", muted: "#84938b", swap: "#33150f" };

type Props = { frame: Frame; onPick?: (id: string) => void; picked?: string | null };

/** Draws one frame from the algorithm tool. When onPick is set, parts can be clicked. */
export function FrameView({ frame, onPick, picked }: Props) {
  return (
    <div className="flex w-full flex-col items-center gap-5">
      {frame.graph && <GraphView g={frame.graph} onPick={onPick} picked={picked} />}
      {frame.array && <ArrayView a={frame.array} onPick={onPick} picked={picked} />}
      {frame.grid && <GridView g={frame.grid} />}
      {frame.aux && (
        <dl className="flex w-full flex-wrap justify-center gap-x-8 gap-y-3">
          {frame.aux.map((x) => (
            <div key={x.label} className="flex items-center gap-3">
              <dt className="text-sm text-dim">{x.label}</dt>
              <dd className="flex min-h-8 flex-wrap gap-1 font-mono text-sm">
                {x.items.length ? x.items.map((v, i) => <span key={i} className="grid h-8 min-w-8 place-items-center rounded-md bg-stone px-2">{v}</span>) : <span className="self-center text-dim">empty</span>}
              </dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

function GraphView({ g, onPick, picked }: { g: NonNullable<Frame["graph"]>; onPick?: (id: string) => void; picked?: string | null }) {
  const still = useReducedMotion();
  const W = 640, H = g.nodes.every((n) => n.y === 50) ? 150 : 360, R = g.nodes.length > 12 ? 18 : 23;
  const px = (x: number) => 40 + (x / 100) * (W - 80), py = (y: number) => 30 + (y / 100) * (H - 60);
  const at = new Map(g.nodes.map((n) => [n.id, n]));
  const move = { duration: still ? 0 : 0.35, ease: [0.16, 1, 0.3, 1] as const };
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-2xl select-none" role={onPick ? "group" : "img"} aria-label={onPick ? "Pick a node" : `Graph with nodes ${g.nodes.map((n) => n.label).join(", ")}`}>
      {g.edges.map((e) => {
        const a = at.get(e.from), b = at.get(e.to);
        if (!a || !b) return null;
        const [x1, y1, x2, y2] = [px(a.x), py(a.y), px(b.x), py(b.y)];
        const len = Math.hypot(x2 - x1, y2 - y1) || 1, ux = (x2 - x1) / len, uy = (y2 - y1) / len;
        const ex = x2 - ux * (R + 3), ey = y2 - uy * (R + 3);
        const color = e.state === "path" ? "#bfe3a6" : e.state === "active" ? "#ecd99a" : e.state === "muted" ? "#28322d" : "#56655d";
        return (
          <g key={`${e.from}-${e.to}`}>
            <motion.line initial={false} animate={{ x1: x1 + ux * R, y1: y1 + uy * R, x2: ex, y2: ey, stroke: color }} transition={move} strokeWidth={e.state === "path" || e.state === "active" ? 3.5 : 2} />
            {e.directed && <path d={`M${ex} ${ey} L${ex - ux * 11 - uy * 6} ${ey - uy * 11 + ux * 6} L${ex - ux * 11 + uy * 6} ${ey - uy * 11 - ux * 6} Z`} fill={color} />}
            {e.label && (
              <g transform={`translate(${x1 + (x2 - x1) * 0.4} ${y1 + (y2 - y1) * 0.4})`}>
                <rect x="-13" y="-11" width="26" height="22" rx="6" fill="#19201d" />
                <text textAnchor="middle" dominantBaseline="central" fontSize="14" fill="#eaf0ec" className="font-mono">{e.label}</text>
              </g>
            )}
          </g>
        );
      })}
      {g.nodes.map((n) => {
        const pick = onPick && (() => onPick(n.id));
        return (
          <motion.g key={n.id} initial={false} animate={{ x: px(n.x), y: py(n.y) }} transition={move}
            {...(pick ? { role: "button", tabIndex: 0, "aria-label": `Node ${n.label}`, "aria-pressed": picked === n.id, onClick: pick, onKeyDown: (e: React.KeyboardEvent) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), pick()), className: "cursor-pointer outline-none [&:hover>circle]:stroke-leaf [&:focus-visible>circle]:stroke-leaf" } : {})}>
            <motion.circle r={R} initial={false} animate={{ fill: FILL[n.state] }} transition={{ duration: still ? 0 : 0.25 }} stroke={picked === n.id ? "#eaf0ec" : n.state === "idle" || n.state === "muted" ? "#56655d" : "transparent"} strokeWidth={picked === n.id ? 4 : 2} />
            <text textAnchor="middle" dominantBaseline="central" fontSize={n.label.length > 3 ? 12 : 16} fontWeight="600" fill={TEXT[n.state]} className="pointer-events-none">{n.label}</text>
            {n.badge !== undefined && (
              <g transform={`translate(${R * 0.95} ${-R * 0.95})`} className="pointer-events-none">
                <rect x={-5 - n.badge.length * 4.5} y="-11" width={10 + n.badge.length * 9} height="22" rx="11" fill="#eaf0ec" />
                <text textAnchor="middle" dominantBaseline="central" fontSize="13" fontWeight="600" fill="#111614" className="font-mono">{n.badge}</text>
              </g>
            )}
          </motion.g>
        );
      })}
    </svg>
  );
}

function ArrayView({ a, onPick, picked }: { a: NonNullable<Frame["array"]>; onPick?: (id: string) => void; picked?: string | null }) {
  if (!a.cells.length) return <p className="py-8 text-dim">Empty</p>;
  return (
    <div className="max-w-full overflow-x-auto px-1 pb-2">
      <div className="flex gap-1.5">
        {a.cells.map((c, i) => {
          const tags = a.pointers.filter((p) => p.index === i).map((p) => p.label);
          const cls = `grid h-14 min-w-12 place-items-center rounded-ctl px-2 font-mono text-lg font-medium transition-colors duration-300 sm:min-w-14 ${picked === String(i) ? "outline-3 outline-ink" : ""}`;
          const style = { background: FILL[c.state], color: TEXT[c.state] };
          return (
            <div key={i} className="flex flex-col items-center gap-1">
              {onPick ? <button type="button" className={`${cls} hover:outline-2 hover:outline-leaf`} style={style} onClick={() => onPick(String(i))} aria-label={`Index ${i}, value ${c.label}`} aria-pressed={picked === String(i)}>{c.label}</button> : <div className={cls} style={style}>{c.label}</div>}
              <span className="font-mono text-xs text-dim">{i}</span>
              <span className="h-5 whitespace-nowrap text-sm text-warn">{tags.join(", ")}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function GridView({ g }: { g: NonNullable<Frame["grid"]> }) {
  return (
    <div className="max-w-full overflow-x-auto">
      <table className="border-separate border-spacing-1 font-mono text-[15px]">
        <thead><tr><td />{g.cols.map((c, i) => <th key={i} scope="col" className="h-7 px-1 text-sm font-medium text-dim">{c}</th>)}</tr></thead>
        <tbody>
          {g.rows.map((r, i) => (
            <tr key={i}>
              <th scope="row" className="pr-2 text-right text-sm font-medium text-dim">{r.label}</th>
              {r.cells.map((c, j) => <td key={j} className="h-9 min-w-9 rounded-md px-1.5 text-center transition-colors duration-300" style={{ background: FILL[c.state], color: TEXT[c.state] }}>{c.label}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function StepView({ code, step, prev, onPick, picked }: { code: string; step: TraceStep; prev?: TraceStep; onPick?: (l: number) => void; picked?: number | null }) {
  const vars = Object.entries(step.vars);
  return (
    <div className="grid w-full gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <Code code={code} active={step.line} onPick={onPick} picked={picked} />
      <div className="min-w-0">
        <p className="mb-2 text-sm text-dim">{step.fn ? `Inside ${step.fn}` : "Top level"}</p>
        <dl className="space-y-1.5 font-mono text-[13.5px]">
          {vars.length ? vars.map(([k, v]) => {
            const changed = prev && prev.depth === step.depth && prev.vars[k] !== v;
            return (
              <div key={k} className={`rounded-md px-2.5 py-1.5 transition-colors duration-300 ${changed ? "bg-warn/20" : "bg-stone"}`}>
                <dt className="inline text-dim">{k} = </dt><dd className="inline break-words">{v}</dd>
              </div>
            );
          }) : <p className="font-sans text-[15px] text-dim">No variables yet.</p>}
        </dl>
        {step.out && <pre className="mt-3 overflow-x-auto rounded-md border border-line px-2.5 py-2 font-mono text-[13.5px]">{step.out}</pre>}
      </div>
    </div>
  );
}
