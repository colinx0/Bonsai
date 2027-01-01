import { ArrowsIn, Minus, Plus } from "@phosphor-icons/react";
import { select } from "d3-selection";
import "d3-transition";
import { zoom, zoomIdentity, type ZoomBehavior, type ZoomTransform } from "d3-zoom";
import { useReducedMotion, motion } from "motion/react";
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import type { Topic } from "../../shared/types.ts";
import { pastel, pastelInk } from "../lib/color.ts";
import { play } from "../lib/sound.ts";

/** Sizes by level. Level 0 is the project, level 1 the pillars. */
const RADIUS = [104, 74, 33, 26, 21, 17, 14];
const RING = [0, 235, 385, 500, 600, 690, 770];
/** On a phone the main bubbles are larger, so their names stay readable. */
const radius = (level: number, tall: boolean) => RADIUS[Math.min(level, 6)]! * (tall && level < 2 ? (level ? 1.5 : 1.3) : 1);
const ring = (level: number, tall: boolean) => RING[Math.min(level, 6)]! + (tall ? (level === 1 ? 65 : 85) : 0);
const LINE = [0, 7, 5, 4, 3, 2.5, 2];
const OUTLINE = { center: 11, pillar: 4 };

type Spot = { t: Topic; level: number; x: number; y: number; r: number; parent: Spot | null; order: number };

function wrap(text: string, max: number, lines: number): string[] {
  const out: string[] = [];
  for (const w of text.split(/\s+/)) {
    const cur = out.at(-1);
    if (cur !== undefined && (cur + " " + w).length <= max) out[out.length - 1] = `${cur} ${w}`;
    else out.push(w);
  }
  if (out.length > lines) return [...out.slice(0, lines - 1), `${out.slice(lines - 1).join(" ").slice(0, max - 1)}\u2026`];
  return out;
}

/** A tree grown outward: every tip gets an equal slice of the circle, and each branch sits in the middle of its own tips. */
function layout(topics: Topic[], tall: boolean): Spot[] {
  const under = new Map<string | null, Topic[]>();
  for (const t of topics) under.set(t.parentId, [...(under.get(t.parentId) ?? []), t]);
  const spots: (Spot & { a: number })[] = [];
  let slot = 0;
  const place = (t: Topic, level: number, parent: Spot | null): number => {
    const s = { t, level, x: 0, y: 0, r: radius(level, tall), parent, order: spots.length, a: 0 };
    spots.push(s);
    const kids = under.get(t.id) ?? [];
    const at = kids.map((k) => place(k, level + 1, s));
    s.a = at.length ? (at[0]! + at.at(-1)!) / 2 : slot++;
    return s.a;
  };
  (under.get(null) ?? []).forEach((p) => { place(p, 1, null); slot += 0.7; });
  const turn = (2 * Math.PI) / Math.max(slot, 1), first = spots[0]?.a ?? 0;
  // Push the rings out until neighbors on every one of them have room.
  let k = 1;
  for (let level = 1; level <= 6; level++) {
    const row = spots.filter((s) => s.level === level).map((s) => s.a).sort((x, y) => x - y);
    if (row.length < 2) continue;
    const gap = Math.min(...row.map((a, i) => (i ? a - row[i - 1]! : a + slot - row.at(-1)!))) * turn;
    k = Math.max(k, (radius(level, tall) * 2 + 12) / (ring(level, tall) * 2 * Math.sin(Math.min(Math.PI, gap) / 2)));
  }
  k = Math.min(k, 1.9);
  for (const s of spots) {
    const a = (s.a - first) * turn - Math.PI / 2, d = ring(s.level, tall) * k;
    s.x = d * Math.cos(a) * (tall ? 0.95 : 1.45);
    s.y = d * Math.sin(a) * (tall ? 1.3 : 1);
  }
  return spots;
}

type Box = { x: number; y: number; w: number; h: number };
const hits = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
type Label = { lines: string[]; x: number; y: number; anchor: "middle" | "start" | "end" };
const TEXT = 13;

/** Works like a street map: the big names always show, and smaller ones appear as you move closer. */
function labels(spots: Spot[], k: number, edge: [number, number], mid: number): Map<string, Label> {
  const deepest = k < 0.3 ? 2 : k < 0.4 ? 4 : 6, small: Box[] = [];
  const size = TEXT / k, taken: Box[] = [{ x: -mid, y: -mid, w: mid * 2, h: mid * 2 }];
  for (const s of spots) {
    const r = s.r * 0.9;
    (s.level > 2 ? small : taken).push({ x: s.x - r, y: s.y - r, w: r * 2, h: r * 2 });
    if (s.level === 1) taken.push(s.x < -5 ? { x: s.x - s.r - 85, y: s.y - 20, w: 85, h: 40 } : { x: s.x + s.r, y: s.y - 20, w: 85, h: 40 });
  }
  const shown = new Map<string, Label>();
  for (const s of [...spots].filter((x) => x.level > 1 && x.level <= deepest).sort((a, b) => a.level - b.level || b.t.weight - a.t.weight)) {
    const lines = wrap(s.t.name, 14, 2), w = Math.max(...lines.map((l) => l.length)) * size * 0.56, h = lines.length * size * 1.15, gap = s.r + 4 / k;
    const tries: [Box, Label["anchor"]][] = [
      [{ x: s.x - w / 2, y: s.y + gap, w, h }, "middle"], [{ x: s.x - w / 2, y: s.y - gap - h, w, h }, "middle"],
      [{ x: s.x + gap, y: s.y - h / 2, w, h }, "start"], [{ x: s.x - gap - w, y: s.y - h / 2, w, h }, "end"],
    ];
    const free = tries.filter(([b]) => b.x >= edge[0] && b.x + b.w <= edge[1] && !taken.some((o) => hits(b, o)));
    // The names closest to the pillars matter most, so they may cover a small bubble if there is no other place.
    const fit = free.find(([b]) => !small.some((o) => hits(b, o))) ?? (s.level === 2 ? free[0] : undefined);
    if (!fit) continue;
    const [b, anchor] = fit;
    taken.push(b);
    shown.set(s.t.id, { lines, anchor, x: anchor === "middle" ? 0 : anchor === "start" ? gap : -gap, y: b.y - s.y + size * 0.6 });
  }
  return shown;
}

/** The largest text that still sits inside the circle. */
const fitText = (lines: string[], r: number) => Math.min(r * 0.36, (r * 1.72) / (Math.max(1, ...lines.map((l) => l.length)) * 0.56), (r * 1.35) / (lines.length * 1.1));

/** Fills from the inside out. The filled area, not the width, matches the score. */
const fillRadius = (r: number, value: number) => r * Math.sqrt(Math.max(0, Math.min(100, value)) / 100);

function Bubble({ r, value, hue, lines, outline, selected }: { r: number; value: number; hue: number; lines: string[]; outline: number; selected: boolean }) {
  const still = useReducedMotion(), size = fitText(lines, r - outline / 2);
  // Dark words once the color sits behind all of them. Until then, white words with a dark edge.
  const reach = Math.hypot(Math.max(0, ...lines.map((l) => l.length)) * size * 0.27, (lines.length * size) / 2);
  const covered = fillRadius(r, value) >= reach;
  return (
    <>
      {selected && <circle r={r + outline / 2 + 9} fill="none" stroke="var(--color-leaf)" strokeWidth="5" />}
      <circle r={r} fill="#4a5450" stroke={outline ? "#ffffff" : "none"} strokeWidth={outline} />
      <motion.circle initial={{ r: 0 }} animate={{ r: fillRadius(r - outline / 2, value) }} transition={{ duration: still ? 0 : 1.1, ease: [0.16, 1, 0.3, 1] }} fill={pastel(hue)} />
      <text textAnchor="middle" fontSize={size} fontWeight="600" fill={covered ? pastelInk(hue) : "#ffffff"} stroke={covered ? "none" : "#2a322f"} strokeWidth={size / 4} paintOrder="stroke" strokeLinejoin="round">
        {lines.map((l, i) => <tspan key={i} x="0" y={(i - (lines.length - 1) / 2) * size * 1.1} dominantBaseline="central">{l}</tspan>)}
      </text>
    </>
  );
}

const bend = (a: { x: number; y: number }, b: { x: number; y: number }) => {
  // Leave the parent heading outward, then curve to the child.
  const d = Math.hypot(a.x, a.y) || 1, reach = Math.hypot(b.x - a.x, b.y - a.y) * 0.45;
  const c = d < 2 ? { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } : { x: a.x + (a.x / d) * reach, y: a.y + (a.y / d) * reach };
  return `M${a.x} ${a.y} Q${c.x} ${c.y} ${b.x} ${b.y}`;
};

export function MindMap({ name, topics, overall, selected, onSelect, picture }: { name: string; topics: Topic[]; overall: number; selected: string | null; onSelect: (id: string | null) => void; picture?: boolean }) {
  const box = useRef<HTMLDivElement>(null), svg = useRef<SVGSVGElement>(null), scene = useRef<SVGGElement>(null);
  const still = useReducedMotion();
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [k, setK] = useState(0.5), [close, setClose] = useState(false), [near, setNear] = useState<string | null>(null);
  const zoomer = useRef<ZoomBehavior<SVGSVGElement, unknown> | null>(null), moved = useRef(false), closeNow = useRef(false), chosen = useRef(-1e4);
  useLayoutEffect(() => {
    const o = new ResizeObserver(([e]) => {
      const w = Math.round(e!.contentRect.width);
      setSize({ w, h: Math.round(w < 640 ? w * 1.45 : Math.min(w * 0.68, Math.max(480, window.innerHeight * 0.8))) });
    });
    o.observe(box.current!);
    return () => o.disconnect();
  }, []);
  const tall = size.w > 0 && size.w < 640;
  const mid = radius(0, tall);
  const spots = useMemo(() => layout(topics, tall), [topics, tall]);

  /** The view that shows these bubbles, with room for their labels. */
  const frame = (list: { x: number; y: number; r: number }[], most: number): ZoomTransform => {
    const pad = 46, foot = picture ? 0 : 44; // room for the zoom buttons
    const x0 = Math.min(...list.map((s) => s.x - s.r)), x1 = Math.max(...list.map((s) => s.x + s.r)), y0 = Math.min(...list.map((s) => s.y - s.r)), y1 = Math.max(...list.map((s) => s.y + s.r));
    const s = Math.min(most, (size.w - pad * 2) / (x1 - x0), (size.h - foot - pad * 1.6) / (y1 - y0));
    return zoomIdentity.translate(size.w / 2 - ((x0 + x1) / 2) * s, (size.h - foot) / 2 - ((y0 + y1) / 2) * s).scale(s);
  };
  const whole = () => frame([{ x: 0, y: 0, r: mid }, ...spots], 1.1);
  const fly = (t: ZoomTransform, ms = 650) => {
    if (!zoomer.current || !svg.current) return;
    const s = select(svg.current);
    if (still || !ms) s.interrupt().call(zoomer.current.transform, t);
    else s.transition().duration(ms).call(zoomer.current.transform, t);
  };

  // Before the browser paints. Any later, and one frame shows a stray branch where the map has not been placed yet.
  useLayoutEffect(() => {
    if (!size.w || !svg.current) return;
    const home = whole();
    const z = zoom<SVGSVGElement, unknown>()
      .extent([[0, 0], [size.w, size.h]])
      .scaleExtent([home.k * 0.85, Math.max(2.2, home.k * 4)])
      .translateExtent([[Math.min(...spots.map((s) => s.x)) - 500, Math.min(...spots.map((s) => s.y)) - 400], [Math.max(...spots.map((s) => s.x)) + 500, Math.max(...spots.map((s) => s.y)) + 400]])
      // A plain scroll or a one-finger swipe still moves the page, until you have zoomed in.
      .filter((e: MouseEvent & TouchEvent & WheelEvent) => e.type === "wheel" ? e.ctrlKey || e.metaKey : e.type.startsWith("touch") ? e.touches.length > 1 || closeNow.current : !e.button)
      .on("zoom", (e: { transform: ZoomTransform; sourceEvent: unknown }) => {
        scene.current?.setAttribute("transform", e.transform.toString());
        if (e.sourceEvent) moved.current = true;
        closeNow.current = e.transform.k > home.k * 1.08;
        setClose(closeNow.current);
        setK((old) => (Math.abs(e.transform.k / old - 1) > 0.05 ? e.transform.k : old));
      });
    zoomer.current = z;
    const s = select(svg.current);
    if (!picture) s.call(z).on("dblclick.zoom", null);
    const pick = spots.find((x) => x.t.id === selected);
    // Opening the details makes the map narrower, so let that glide along with the zoom.
    fly(pick && !moved.current ? viewOf(pick) : home, performance.now() - chosen.current < 300 ? 650 : 0);
    return () => { s.interrupt().on(".zoom", null); };
  }, [spots, size.w, size.h, picture]);

  const viewOf = (s: Spot) => {
    const family = spots.filter((x) => { for (let u: Spot | null = x; u; u = u.parent) if (u === s) return true; return false; });
    return frame(s.parent ? [...family, s.parent] : family, 1.15);
  };
  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) { first.current = false; return; }
    const s = spots.find((x) => x.t.id === selected);
    moved.current = false;
    chosen.current = performance.now();
    fly(s ? viewOf(s) : whole());
  }, [selected]);

  const shown = useMemo(() => {
    if (!size.w) return new Map<string, Label>();
    const home = whole();
    return labels(spots, k, [(4 - home.x) / home.k, (size.w - 4 - home.x) / home.k], mid);
  }, [spots, k, size.w, size.h]);
  const pickOne = (s: Spot) => { play("pop", 1.5 - s.level * 0.09 + s.t.mastery / 250); onSelect(selected === s.t.id ? null : s.t.id); };
  const button = (s: Spot) => ({
    role: "button", tabIndex: 0, "data-sound": "none", "aria-pressed": selected === s.t.id, "aria-label": `${s.t.name}, understanding ${s.t.mastery} out of 100`,
    onClick: (e: { stopPropagation: () => void }) => { e.stopPropagation(); pickOne(s); },
    onKeyDown: (e: KeyboardEvent) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pickOne(s); } },
    onPointerEnter: () => setNear(s.t.id), onPointerLeave: () => setNear(null),
    onFocus: () => setNear(s.t.id), onBlur: () => setNear(null),
    className: "cursor-pointer outline-none [&:focus-visible_circle:first-of-type]:stroke-leaf [&:focus-visible_circle:first-of-type]:stroke-[7px]",
  });
  const grow = (level: number, order: number) => ({ className: "bud", style: { "--wait": `${level * 90 + (order % 9) * 18}ms` } as CSSProperties });
  const size13 = TEXT / k;
  const words = (s: Spot, l: Label) => (
    <text textAnchor={l.anchor} fontSize={size13} fontWeight={s.level === 2 ? 600 : 450} fill="var(--color-ink)" stroke="var(--color-bed)" strokeWidth={size13 / 3} paintOrder="stroke" strokeLinejoin="round" className="pointer-events-none">
      {l.lines.map((t, i) => <tspan key={i} x={l.x} y={l.y + i * size13 * 1.15} dominantBaseline="central">{t}</tspan>)}
    </text>
  );
  const hover = spots.find((s) => s.t.id === near && s.level > 1 && !shown.has(s.t.id));
  return (
    <div ref={box} className="relative">
      <svg ref={svg} width={size.w} height={size.h} className={`block select-none ${picture ? "" : close ? "cursor-grab touch-none active:cursor-grabbing" : "touch-pan-y"}`} role="group" aria-label={`Map of ${name}`} onClick={() => selected && onSelect(null)}>
        <g ref={scene}>
          {spots.map((s) => <path key={s.t.id} d={bend(s.parent ?? { x: 0, y: 0 }, s)} fill="none" stroke={s.t.mastery ? pastel(s.t.hue) : "#4a5450"} strokeOpacity={s.t.mastery ? 0.55 : 1} strokeWidth={LINE[Math.min(s.level, 6)]} strokeLinecap="round" />)}
          <g {...grow(0, 0)}><Bubble r={mid} value={overall} hue={130} lines={wrap(name, 11, 4)} outline={OUTLINE.center} selected={false} /></g>
          {[...spots].reverse().map((s) => (
            <g key={s.t.id} transform={`translate(${s.x} ${s.y})`} {...button(s)}>
              <g {...grow(s.level, s.order)}>
                <g className="bubble">
                  <Bubble r={s.r} value={s.t.mastery} hue={s.t.hue} lines={s.level === 1 ? wrap(s.t.name.replaceAll("-", "- "), 9, 4) : []} outline={s.level === 1 ? OUTLINE.pillar : 0} selected={selected === s.t.id} />
                </g>
                {s.level === 1 && <text x={s.x < -5 ? -s.r - 18 : s.r + 18} textAnchor={s.x < -5 ? "end" : "start"} dominantBaseline="central" fontSize={tall ? 54 : 38} fontWeight="700" fill={s.t.mastery ? pastel(s.t.hue) : "var(--color-dim)"} stroke="var(--color-bed)" strokeWidth="9" paintOrder="stroke" strokeLinejoin="round" className="font-display">{s.t.mastery}</text>}
                {shown.has(s.t.id) && words(s, shown.get(s.t.id)!)}
              </g>
            </g>
          ))}
          {hover && <g transform={`translate(${hover.x} ${hover.y})`} className="pointer-events-none">{words(hover, { lines: wrap(hover.t.name, 18, 2), anchor: "middle", x: 0, y: hover.r + size13 })}</g>}
        </g>
      </svg>
      {!picture && (
        <div className="absolute bottom-3 right-3 flex overflow-hidden rounded-ctl bg-stone">
          {([["Zoom out", Minus, 1 / 1.5], ["Zoom in", Plus, 1.5]] as const).map(([l, Icon, by]) => <button key={l} type="button" className="icon-btn rounded-none" aria-label={l} title={l} onClick={() => { moved.current = true; const s = select(svg.current!); zoomer.current && (still ? s : s.transition().duration(260)).call(zoomer.current.scaleBy as never, by as never); }}><Icon size={18} /></button>)}
          <button type="button" className="icon-btn rounded-none" aria-label="Show the whole map" title="Show the whole map" onClick={() => { moved.current = false; selected ? onSelect(null) : fly(whole()); }}><ArrowsIn size={18} /></button>
        </div>
      )}
    </div>
  );
}
