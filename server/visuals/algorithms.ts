/**
 * The algorithm tool. The AI picks an algorithm and an input, this file does the
 * work, and the AI may only narrate the frames that come out. It never gets to
 * guess what a data structure looks like.
 */
import { z } from "zod";
import type { Frame, Mark } from "../../shared/types.ts";

export const ALGORITHMS = {
  binary_search: "sorted array search. values, target",
  linear_search: "array scan. values, target",
  bubble_sort: "values",
  insertion_sort: "values",
  selection_sort: "values",
  merge_sort: "values",
  quick_sort: "values (last item is the pivot)",
  two_pointer_sum: "pair with a given sum in a sorted array. values, target",
  bst_insert: "insert values one by one into a binary search tree. values",
  bst_search: "build a BST from values, then search it. values, target",
  tree_inorder: "in-order walk of a BST built from values. values",
  tree_preorder: "pre-order walk of a BST built from values. values",
  tree_postorder: "post-order walk of a BST built from values. values",
  tree_level_order: "level-order walk of a BST built from values. values",
  heap_insert: "insert values one by one into a min-heap. values",
  heap_extract: "build a min-heap from values, then remove the minimum repeatedly. values",
  bfs: "breadth-first search. edges, start, directed",
  dfs: "depth-first search. edges, start, directed",
  dijkstra: "shortest paths, weights must be zero or more. edges with weights, start, directed",
  topological_sort: "Kahn's algorithm on a directed graph. edges",
  kruskal: "minimum spanning tree with union-find. edges with weights",
  stack: "push each number, use null to pop. values",
  queue: "enqueue each number, use null to dequeue. values",
  linked_list_reverse: "reverse a singly linked list. values",
  hash_table: "insert values into a table with chaining, hash is value mod size. values, target is the table size",
  lcs_table: "longest common subsequence dynamic programming table. a, b (up to 7 letters each)",
  coin_change: "fewest coins to make an amount, dynamic programming. values are coins, target is the amount (up to 14)",
} as const;
export type Algorithm = keyof typeof ALGORITHMS;

export const algorithmInput = z.object({
  algorithm: z.enum(Object.keys(ALGORITHMS) as [Algorithm, ...Algorithm[]]),
  values: z.array(z.number().int().min(-999).max(999).nullable()).max(12).nullable(),
  target: z.number().int().min(-999).max(999).nullable(),
  edges: z
    .array(z.object({ from: z.string().max(6), to: z.string().max(6), weight: z.number().min(0).max(99).nullable() }))
    .max(16)
    .nullable(),
  start: z.string().max(6).nullable(),
  directed: z.boolean().nullable(),
  a: z.string().max(7).nullable(),
  b: z.string().max(7).nullable(),
});
export type AlgorithmInput = z.infer<typeof algorithmInput>;

const MAX_FRAMES = 160;
const list = (xs: (string | number)[]) => (xs.length ? xs.join(", ") : "nothing");

export function runAlgorithm(raw: unknown): Frame[] {
  const x = algorithmInput.parse(raw);
  const nums = (min = 1) => {
    const v = (x.values ?? []).filter((n): n is number => n !== null);
    if (v.length < min) throw new Error(`${x.algorithm} needs at least ${min} values`);
    return v;
  };
  const target = () => {
    if (x.target === null) throw new Error(`${x.algorithm} needs a target`);
    return x.target;
  };
  const graph = (opts: { directed: boolean }) => {
    if (!x.edges?.length) throw new Error(`${x.algorithm} needs edges`);
    const nodes = [...new Set(x.edges.flatMap((e) => [e.from, e.to]))];
    if (nodes.length > 9) throw new Error("Use at most 9 nodes");
    if (x.edges.some((e) => e.from === e.to)) throw new Error("No self loops");
    const seen = new Set<string>();
    for (const e of x.edges) {
      const k = opts.directed ? `${e.from}>${e.to}` : [e.from, e.to].sort().join(">");
      if (seen.has(k)) throw new Error("No repeated edges");
      seen.add(k);
    }
    return new G(nodes, x.edges.map((e) => ({ from: e.from, to: e.to, w: e.weight })), opts.directed);
  };
  const start = (g: G) => {
    const s = x.start ?? g.nodes[0]!;
    if (!g.nodes.includes(s)) throw new Error("The start node is not in the graph");
    return s;
  };
  const sorted = (min: number) => {
    const v = nums(min);
    return v.every((n, i) => !i || v[i - 1]! <= n) ? v : [...v].sort((p, q) => p - q);
  };
  const distinct = () => {
    const v = nums();
    if (new Set(v).size !== v.length) throw new Error("Use distinct values");
    return v;
  };

  const frames = ((): Frame[] => {
    switch (x.algorithm) {
      case "binary_search": return binarySearch(sorted(2), target());
      case "linear_search": return linearSearch(nums(2), target());
      case "bubble_sort": return bubble(nums(2));
      case "insertion_sort": return insertion(nums(2));
      case "selection_sort": return selection(nums(2));
      case "merge_sort": return merge(nums(2));
      case "quick_sort": return quick(nums(2));
      case "two_pointer_sum": return twoPointer(sorted(2), target());
      case "bst_insert": return bstInsert(distinct());
      case "bst_search": return bstSearch(distinct(), target());
      case "tree_inorder": return walk(distinct(), "in-order");
      case "tree_preorder": return walk(distinct(), "pre-order");
      case "tree_postorder": return walk(distinct(), "post-order");
      case "tree_level_order": return levelOrder(distinct());
      case "heap_insert": return heapInsert(nums());
      case "heap_extract": return heapExtract(nums());
      case "bfs": { const g = graph({ directed: x.directed ?? false }); return bfs(g, start(g)); }
      case "dfs": { const g = graph({ directed: x.directed ?? false }); return dfs(g, start(g)); }
      case "dijkstra": { const g = graph({ directed: x.directed ?? false }); return dijkstra(g, start(g)); }
      case "topological_sort": return topo(graph({ directed: true }));
      case "kruskal": return kruskal(graph({ directed: false }));
      case "stack": return stackOrQueue(x.values ?? [], "stack");
      case "queue": return stackOrQueue(x.values ?? [], "queue");
      case "linked_list_reverse": return reverseList(nums(2));
      case "hash_table": return hashTable(nums(), Math.min(11, Math.max(2, target())));
      case "lcs_table": {
        if (!x.a || !x.b) throw new Error("lcs_table needs a and b");
        return lcs(x.a, x.b);
      }
      case "coin_change": {
        const coins = [...new Set(nums())].filter((c) => c > 0).sort((p, q) => p - q);
        if (!coins.length || target() < 1 || target() > 14) throw new Error("Use positive coins and an amount from 1 to 14");
        return coinChange(coins, target());
      }
    }
  })();
  if (frames.length > MAX_FRAMES) throw new Error("That input makes too many steps. Use a smaller one.");
  return frames;
}

/* ---------- arrays ---------- */

function arr(vals: (string | number)[], marks: Record<number, Mark> = {}, pointers: Record<string, number> = {}, rest: Mark = "idle"): Pick<Frame, "array"> {
  return {
    array: {
      cells: vals.map((v, i) => ({ label: String(v), state: marks[i] ?? rest })),
      pointers: Object.entries(pointers).filter(([, i]) => i >= 0 && i < vals.length).map(([label, index]) => ({ label, index })),
    },
  };
}
const span = (from: number, to: number, m: Mark) => {
  const r: Record<number, Mark> = {};
  for (let i = from; i <= to; i++) r[i] = m;
  return r;
};

function binarySearch(v: number[], t: number): Frame[] {
  const f: Frame[] = [{ note: `Look for ${t} in a sorted array of ${v.length} items. The whole array is in play.`, focus: [], ...arr(v, span(0, v.length - 1, "queued")) }];
  let lo = 0, hi = v.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    f.push({
      note: `low is ${lo} and high is ${hi}, so mid is ${mid}. The value there is ${v[mid]}.`,
      focus: [String(mid)], ask: "Which cell does binary search check next?",
      ...arr(v, { ...span(0, v.length - 1, "muted"), ...span(lo, hi, "queued"), [mid]: "active" }, { low: lo, mid, high: hi }),
    });
    if (v[mid] === t) {
      f.push({ note: `${v[mid]} is the target. Found it at index ${mid}.`, focus: [String(mid)], ...arr(v, { ...span(0, v.length - 1, "muted"), [mid]: "path" }, { found: mid }) });
      return f;
    }
    const right = v[mid]! < t;
    if (right) lo = mid + 1;
    else hi = mid - 1;
    f.push({
      note: `${v[mid]} is ${right ? "less" : "greater"} than ${t}, so the ${right ? "left" : "right"} part and mid are out.`,
      focus: [], ...arr(v, { ...span(0, v.length - 1, "muted"), ...span(lo, hi, "queued") }, lo <= hi ? { low: lo, high: hi } : {}),
    });
  }
  f.push({ note: `low has passed high, so ${t} is not in the array.`, focus: [], ...arr(v, span(0, v.length - 1, "muted")) });
  return f;
}

function linearSearch(v: number[], t: number): Frame[] {
  const f: Frame[] = [{ note: `Look for ${t}, one item at a time from the left.`, focus: [], ...arr(v) }];
  for (let i = 0; i < v.length; i++) {
    const hit = v[i] === t;
    f.push({
      note: hit ? `Index ${i} holds ${t}. Found it after ${i + 1} checks.` : `Index ${i} holds ${v[i]}, not ${t}. Move on.`,
      focus: [String(i)], ask: "Which cell is checked next?", ...arr(v, { ...span(0, i - 1, "muted"), [i]: hit ? "path" : "active" }, { i }),
    });
    if (hit) return f;
  }
  f.push({ note: `The end is reached and ${t} never turned up.`, focus: [], ...arr(v, span(0, v.length - 1, "muted")) });
  return f;
}

function bubble(input: number[]): Frame[] {
  const v = [...input], n = v.length;
  const f: Frame[] = [{ note: "Compare neighbors and swap them when they are out of order.", focus: [], ...arr(v) }];
  for (let end = n - 1; end > 0; end--) {
    let swapped = false;
    for (let i = 0; i < end; i++) {
      const done = span(end + 1, n - 1, "done");
      f.push({ note: `Compare ${v[i]} and ${v[i + 1]}.`, focus: [String(i), String(i + 1)], ...arr(v, { ...done, [i]: "active", [i + 1]: "active" }) });
      if (v[i]! > v[i + 1]!) {
        [v[i], v[i + 1]] = [v[i + 1]!, v[i]!];
        swapped = true;
        f.push({ note: `${v[i + 1]} is bigger, so they swap.`, focus: [String(i), String(i + 1)], ...arr(v, { ...done, [i]: "swap", [i + 1]: "swap" }) });
      }
    }
    f.push({ note: `${v[end]} has reached its final spot.`, focus: [String(end)], ...arr(v, span(end, n - 1, "done")) });
    if (!swapped) {
      f.push({ note: "A full pass with no swaps means the array is sorted.", focus: [], ...arr(v, span(0, n - 1, "done")) });
      return f;
    }
  }
  f.push({ note: "Sorted.", focus: [], ...arr(v, span(0, n - 1, "done")) });
  return f;
}

function insertion(input: number[]): Frame[] {
  const v = [...input], n = v.length;
  const f: Frame[] = [{ note: `Treat the first item, ${v[0]}, as a sorted hand of one card.`, focus: ["0"], ...arr(v, { 0: "done" }) }];
  for (let i = 1; i < n; i++) {
    f.push({ note: `Pick up ${v[i]}. Everything to its left is already in order.`, focus: [String(i)], ask: "Which item gets picked up next?", ...arr(v, { ...span(0, i - 1, "done"), [i]: "active" }) });
    let j = i;
    while (j > 0 && v[j - 1]! > v[j]!) {
      [v[j - 1], v[j]] = [v[j]!, v[j - 1]!];
      j--;
      f.push({ note: `${v[j + 1]} is bigger than ${v[j]}, so ${v[j]} slides left to index ${j}.`, focus: [String(j)], ...arr(v, { ...span(0, i, "done"), [j]: "active", [j + 1]: "swap" }) });
    }
    f.push({ note: `${v[j]} settles at index ${j}. The first ${i + 1} items are sorted.`, focus: [String(j)], ...arr(v, span(0, i, "done")) });
  }
  return f;
}

function selection(input: number[]): Frame[] {
  const v = [...input], n = v.length;
  const f: Frame[] = [{ note: "Find the smallest item that is left, then put it in the next open spot.", focus: [], ...arr(v) }];
  for (let i = 0; i < n - 1; i++) {
    let m = i;
    for (let j = i + 1; j < n; j++) if (v[j]! < v[m]!) m = j;
    f.push({ note: `The smallest item from index ${i} onward is ${v[m]}, at index ${m}.`, focus: [String(m)], ask: "Which item does selection sort choose next?", ...arr(v, { ...span(0, i - 1, "done"), [m]: "active" }, { slot: i }) });
    [v[i], v[m]] = [v[m]!, v[i]!];
    f.push({ note: m === i ? `${v[i]} is already in place.` : `Swap it with ${v[m]}. Now ${v[i]} is in its final spot.`, focus: [String(i)], ...arr(v, { ...span(0, i, "done"), ...(m !== i ? { [m]: "swap" as Mark } : {}) }) });
  }
  f.push({ note: "One item left, and it must be the largest. Sorted.", focus: [], ...arr(v, span(0, n - 1, "done")) });
  return f;
}

function merge(input: number[]): Frame[] {
  const v = [...input];
  const f: Frame[] = [{ note: "Split until every piece has one item, then merge the pieces back in order.", focus: [], ...arr(v) }];
  const go = (lo: number, hi: number) => {
    if (lo >= hi) return;
    const mid = (lo + hi) >> 1;
    f.push({ note: `Split indexes ${lo} to ${hi} into ${lo} to ${mid} and ${mid + 1} to ${hi}.`, focus: [], ...arr(v, { ...span(lo, mid, "queued"), ...span(mid + 1, hi, "active") }, {}, "muted") });
    go(lo, mid);
    go(mid + 1, hi);
    const L = v.slice(lo, mid + 1), R = v.slice(mid + 1, hi + 1), out: number[] = [];
    while (L.length || R.length) out.push(!R.length || (L.length && L[0]! <= R[0]!) ? L.shift()! : R.shift()!);
    const left = v.slice(lo, mid + 1), right = v.slice(mid + 1, hi + 1);
    out.forEach((o, i) => (v[lo + i] = o));
    f.push({ note: `Merge ${list(left)} with ${list(right)} to get ${list(out)}.`, focus: out.map((_, i) => String(lo + i)), ...arr(v, span(lo, hi, lo === 0 && hi === v.length - 1 ? "done" : "path"), {}, "muted") });
  };
  go(0, v.length - 1);
  return f;
}

function quick(input: number[]): Frame[] {
  const v = [...input], done = new Set<number>();
  const f: Frame[] = [{ note: "Pick a pivot, move smaller items to its left, then repeat on both sides.", focus: [], ...arr(v) }];
  const marks = (m: Record<number, Mark>) => ({ ...Object.fromEntries([...done].map((i) => [i, "done" as Mark])), ...m });
  const go = (lo: number, hi: number) => {
    if (lo > hi) return;
    if (lo === hi) {
      done.add(lo);
      f.push({ note: `${v[lo]} is alone, so it is in place.`, focus: [String(lo)], ...arr(v, marks({})) });
      return;
    }
    const p = v[hi]!;
    f.push({ note: `The pivot is ${p}, the last item of indexes ${lo} to ${hi}.`, focus: [String(hi)], ask: "Which item is the next pivot? (It is the last item of its range, and the left side goes first.)", ...arr(v, marks({ ...span(lo, hi - 1, "queued"), [hi]: "active" }), { pivot: hi }) });
    let i = lo;
    for (let j = lo; j < hi; j++)
      if (v[j]! < p) {
        if (i !== j) {
          [v[i], v[j]] = [v[j]!, v[i]!];
          f.push({ note: `${v[i]} is less than ${p}, so it moves to index ${i}.`, focus: [String(i)], ...arr(v, marks({ ...span(lo, hi - 1, "queued"), [hi]: "active", [i]: "swap", [j]: "swap" }), { pivot: hi }) });
        }
        i++;
      }
    [v[i], v[hi]] = [v[hi]!, v[i]!];
    done.add(i);
    f.push({ note: `The pivot ${p} lands at index ${i}. Smaller items are on its left.`, focus: [String(i)], ...arr(v, marks({})) });
    go(lo, i - 1);
    go(i + 1, hi);
  };
  go(0, v.length - 1);
  return f;
}

function twoPointer(v: number[], t: number): Frame[] {
  const f: Frame[] = [{ note: `Find two numbers that add to ${t}. Start with one pointer at each end.`, focus: [], ...arr(v, {}, { left: 0, right: v.length - 1 }) }];
  let l = 0, r = v.length - 1;
  while (l < r) {
    const s = v[l]! + v[r]!;
    const m = { ...span(0, l - 1, "muted"), ...span(r + 1, v.length - 1, "muted"), [l]: "active", [r]: "active" } as Record<number, Mark>;
    if (s === t) {
      f.push({ note: `${v[l]} plus ${v[r]} is ${t}. That is the pair.`, focus: [String(l), String(r)], ...arr(v, { ...m, [l]: "path", [r]: "path" }, { left: l, right: r }) });
      return f;
    }
    f.push({ note: `${v[l]} plus ${v[r]} is ${s}, which is too ${s < t ? "small. Move left forward" : "big. Move right back"}.`, focus: [String(l), String(r)], ...arr(v, m, { left: l, right: r }) });
    if (s < t) l++;
    else r--;
  }
  f.push({ note: `The pointers met. No pair adds to ${t}.`, focus: [], ...arr(v, span(0, v.length - 1, "muted")) });
  return f;
}

/* ---------- trees ---------- */

type T = { key: number; left?: T; right?: T };

function drawTree(root: T | undefined, marks: Record<string, Mark> = {}, rest: Mark = "idle"): Pick<Frame, "graph"> {
  const nodes: NonNullable<Frame["graph"]>["nodes"] = [], edges: NonNullable<Frame["graph"]>["edges"] = [];
  const total = (t?: T): number => (t ? 1 + total(t.left) + total(t.right) : 0);
  const deep = (t?: T): number => (t ? 1 + Math.max(deep(t.left), deep(t.right)) : 0);
  const n = total(root), d = deep(root);
  let i = 0;
  const go = (t: T, level: number) => {
    if (t.left) go(t.left, level + 1);
    const x = n === 1 ? 50 : 8 + (84 * i++) / (n - 1);
    const y = d === 1 ? 50 : 14 + (72 * level) / (d - 1);
    nodes.push({ id: String(t.key), label: String(t.key), x, y, state: marks[t.key] ?? rest });
    if (t.right) go(t.right, level + 1);
    for (const c of [t.left, t.right])
      if (c) edges.push({ from: String(t.key), to: String(c.key), state: marks[c.key] === "path" || marks[c.key] === "active" ? "path" : "idle", directed: false });
  };
  if (root) go(root, 0);
  return { graph: { nodes, edges } };
}

function insertKey(root: T | undefined, k: number, visit?: (t: T) => void): T {
  const node = { key: k };
  if (!root) return node;
  let t = root;
  for (;;) {
    visit?.(t);
    if (k < t.key) {
      if (!t.left) { t.left = node; break; }
      t = t.left;
    } else {
      if (!t.right) { t.right = node; break; }
      t = t.right;
    }
  }
  return root;
}
const buildBst = (v: number[]) => v.reduce<T | undefined>((r, k) => insertKey(r, k), undefined);

function bstInsert(v: number[]): Frame[] {
  let root: T | undefined;
  const f: Frame[] = [];
  for (const k of v) {
    const path: number[] = [];
    if (root) insertKey(structuredClone(root), k, (t) => path.push(t.key));
    path.forEach((p, i) =>
      f.push({
        note: `Insert ${k}. It is ${k < p ? "less" : "greater"} than ${p}, so go ${k < p ? "left" : "right"}.`,
        focus: [String(p)], ...drawTree(root, { ...Object.fromEntries(path.slice(0, i).map((q) => [q, "path" as Mark])), [p]: "active" }),
      }),
    );
    root = insertKey(root, k);
    const parent = path.at(-1);
    f.push({ note: parent === undefined ? `${k} becomes the root.` : `That spot is empty, so ${k} becomes the ${k < parent ? "left" : "right"} child of ${parent}.`, focus: [String(k)], ...drawTree(root, { [k]: "done" }) });
  }
  return f;
}

function bstSearch(v: number[], t: number): Frame[] {
  const root = buildBst(v);
  const f: Frame[] = [{ note: `Search this tree for ${t}. Start at the root.`, focus: [], ...drawTree(root) }];
  const path: Record<string, Mark> = {};
  for (let c = root; c; ) {
    if (c.key === t) {
      f.push({ note: `${t} is here. Found it.`, focus: [String(t)], ask: `Searching for ${t}: which node is visited next?`, ...drawTree(root, { ...path, [t]: "done" }) });
      return f;
    }
    const left: boolean = t < c.key;
    f.push({ note: `${t} is ${left ? "less" : "greater"} than ${c.key}, so only the ${left ? "left" : "right"} side can hold it.`, focus: [String(c.key)], ask: `Searching for ${t}: which node is visited next?`, ...drawTree(root, { ...path, [c.key]: "active" }) });
    path[c.key] = "path";
    c = left ? c.left : c.right;
  }
  f.push({ note: `That side is empty, so ${t} is not in the tree.`, focus: [], ...drawTree(root, path) });
  return f;
}

function walk(v: number[], order: "in-order" | "pre-order" | "post-order"): Frame[] {
  const root = buildBst(v)!;
  const rule = { "in-order": "left side, then the node, then right side", "pre-order": "the node, then left side, then right side", "post-order": "left side, then right side, then the node" }[order];
  const f: Frame[] = [{ note: `An ${order} walk visits: ${rule}.`.replace("An pre", "A pre").replace("An post", "A post"), focus: [], ...drawTree(root) }];
  const out: number[] = [];
  const visit = (t: T) => {
    const marks = Object.fromEntries(out.map((k) => [k, "done" as Mark]));
    out.push(t.key);
    f.push({ note: `Visit ${t.key}. Output so far: ${list(out)}.`, focus: [String(t.key)], ask: `Which node does the ${order} walk visit next?`, ...drawTree(root, { ...marks, [t.key]: "active" }), aux: [{ label: "Output", items: out.map(String) }] });
  };
  const go = (t?: T) => {
    if (!t) return;
    if (order === "pre-order") visit(t);
    go(t.left);
    if (order === "in-order") visit(t);
    go(t.right);
    if (order === "post-order") visit(t);
  };
  go(root);
  return f;
}

function levelOrder(v: number[]): Frame[] {
  const root = buildBst(v)!;
  const q = [root], out: number[] = [];
  const f: Frame[] = [{ note: `Put the root, ${root.key}, in the queue.`, focus: [String(root.key)], ...drawTree(root, { [root.key]: "queued" }), aux: [{ label: "Queue", items: [String(root.key)] }] }];
  while (q.length) {
    const t = q.shift()!;
    const kids = [t.left, t.right].filter((c): c is T => !!c);
    q.push(...kids);
    f.push({
      note: `Take ${t.key} from the front. ${kids.length ? `Add its children ${kids.map((k) => k.key).join(" and ")} to the back.` : "It has no children."}`,
      focus: [String(t.key)], ask: "Which node leaves the queue next?",
      ...drawTree(root, { ...Object.fromEntries(out.map((k) => [k, "done" as Mark])), ...Object.fromEntries(q.map((k) => [k.key, "queued" as Mark])), [t.key]: "active" }),
      aux: [{ label: "Queue", items: q.map((k) => String(k.key)) }, { label: "Output", items: [...out, t.key].map(String) }],
    });
    out.push(t.key);
  }
  return f;
}

/** Heap nodes are named by index, because values may repeat. */
function drawHeap(h: number[], marks: Record<number, Mark> = {}): Pick<Frame, "graph" | "aux"> {
  const depth = Math.floor(Math.log2(Math.max(1, h.length))) + 1;
  return {
    graph: {
      nodes: h.map((v, i) => {
        const lvl = Math.floor(Math.log2(i + 1)), pos = i + 1 - 2 ** lvl;
        return { id: String(i), label: String(v), x: (100 * (pos + 0.5)) / 2 ** lvl, y: depth === 1 ? 50 : 14 + (72 * lvl) / (depth - 1), state: marks[i] ?? "idle" };
      }),
      edges: h.slice(1).map((_, k) => ({ from: String(k >> 1), to: String(k + 1), state: "idle" as Mark, directed: false })),
    },
    aux: [{ label: "As an array", items: h.map(String) }],
  };
}
function siftDown(h: number[], f: Frame[]) {
  let i = 0;
  for (;;) {
    const l = 2 * i + 1, r = l + 1;
    let m = i;
    if (l < h.length && h[l]! < h[m]!) m = l;
    if (r < h.length && h[r]! < h[m]!) m = r;
    if (m === i) break;
    [h[i], h[m]] = [h[m]!, h[i]!];
    f.push({ note: `${h[i]} is the smaller child and beats ${h[m]}, so they swap.`, focus: [String(m)], ...drawHeap(h, { [i]: "swap", [m]: "active" }) });
    i = m;
  }
}
function siftUp(h: number[], f?: Frame[]) {
  let i = h.length - 1;
  while (i > 0 && h[(i - 1) >> 1]! > h[i]!) {
    const p = (i - 1) >> 1;
    [h[i], h[p]] = [h[p]!, h[i]!];
    f?.push({ note: `${h[p]} is smaller than its parent ${h[i]}, so they swap.`, focus: [String(p)], ...drawHeap(h, { [p]: "active", [i]: "swap" }) });
    i = p;
  }
  return i;
}
function heapInsert(v: number[]): Frame[] {
  const h: number[] = [], f: Frame[] = [];
  for (const k of v) {
    h.push(k);
    f.push({ note: `Add ${k} at the first open spot, index ${h.length - 1}.`, focus: [String(h.length - 1)], ...drawHeap(h, { [h.length - 1]: "active" }) });
    const at = siftUp(h, f);
    f.push({ note: `${k} rests at index ${at}. Every parent is no bigger than its children.`, focus: [String(at)], ...drawHeap(h, { [at]: "done" }) });
  }
  return f;
}
function heapExtract(v: number[]): Frame[] {
  const h: number[] = [], out: number[] = [];
  for (const k of v) { h.push(k); siftUp(h); }
  const f: Frame[] = [{ note: `Here is the min-heap. The smallest value, ${h[0]}, sits on top.`, focus: ["0"], ...drawHeap(h, { 0: "done" }) }];
  while (h.length > 1) {
    const top = h[0]!, last = h.pop()!;
    out.push(top);
    h[0] = last;
    f.push({ note: `Remove ${top}. Move the last item, ${last}, to the top.`, focus: ["0"], ...drawHeap(h, { 0: "active" }) });
    siftDown(h, f);
    f.push({ note: `The heap is valid again and the new minimum is ${h[0]}. Removed so far: ${list(out)}.`, focus: ["0"], ...drawHeap(h, { 0: "done" }) });
  }
  return f;
}

/* ---------- graphs ---------- */

class G {
  nodes: string[];
  edges: { from: string; to: string; w: number | null }[];
  directed: boolean;
  constructor(nodes: string[], edges: G["edges"], directed: boolean) {
    this.nodes = nodes.toSorted();
    this.edges = edges;
    this.directed = directed;
  }
  /** Neighbors in alphabetical order, so every run is repeatable. */
  next(n: string): { to: string; w: number; key: number }[] {
    const out: { to: string; w: number; key: number }[] = [];
    this.edges.forEach((e, key) => {
      if (e.from === n) out.push({ to: e.to, w: e.w ?? 1, key });
      else if (!this.directed && e.to === n) out.push({ to: e.from, w: e.w ?? 1, key });
    });
    return out.sort((p, q) => (p.to < q.to ? -1 : 1));
  }
  draw(marks: Record<string, Mark>, lines: Record<number, Mark> = {}, badges: Record<string, string> = {}): Pick<Frame, "graph"> {
    const n = this.nodes.length;
    return {
      graph: {
        nodes: this.nodes.map((id, i) => {
          const t = (2 * Math.PI * i) / n - Math.PI / 2;
          return { id, label: id, x: 50 + 40 * Math.cos(t), y: 50 + 38 * Math.sin(t), state: marks[id] ?? "idle", ...(badges[id] !== undefined ? { badge: badges[id] } : {}) };
        }),
        edges: this.edges.map((e, i) => ({ from: e.from, to: e.to, ...(e.w !== null ? { label: String(e.w) } : {}), state: lines[i] ?? "idle", directed: this.directed })),
      },
    };
  }
}
const mark = (xs: Iterable<string>, m: Mark) => Object.fromEntries([...xs].map((x) => [x, m]));

function bfs(g: G, s: string): Frame[] {
  const q = [s], seen = new Set([s]), done: string[] = [], lines: Record<number, Mark> = {}, dist: Record<string, string> = { [s]: "0" };
  const aux = () => [{ label: "Queue", items: [...q] }, { label: "Visited", items: [...done] }];
  const f: Frame[] = [{ note: `Start at ${s}. Mark it as seen and put it in the queue.`, focus: [s], ...g.draw({ [s]: "queued" }, {}, dist), aux: aux() }];
  while (q.length) {
    const u = q.shift()!;
    const fresh: string[] = [], old: string[] = [];
    for (const { to, key } of g.next(u))
      if (!seen.has(to)) {
        seen.add(to); q.push(to); fresh.push(to);
        lines[key] = "path"; dist[to] = String(Number(dist[u]) + 1);
      } else old.push(to);
    const prev = [...done];
    done.push(u);
    f.push({
      note: `Take ${u} from the front of the queue. ${fresh.length ? `New neighbors: ${list(fresh)}. They join the back.` : "It has no new neighbors."}${old.length ? ` Already seen: ${list(old)}.` : ""}`,
      focus: [u], ask: "Which node leaves the queue next?", ...g.draw({ ...mark(prev, "done"), ...mark(q, "queued"), [u]: "active" }, lines, dist), aux: aux(),
    });
  }
  f.push({ note: `The queue is empty. Visit order: ${list(done)}. The small numbers are distances from ${s}.`, focus: [], ...g.draw(mark(done, "done"), lines, dist), aux: aux() });
  return f;
}

function dfs(g: G, s: string): Frame[] {
  const seen = new Set<string>(), order: string[] = [], stack: string[] = [], lines: Record<number, Mark> = {};
  const f: Frame[] = [{ note: `Start at ${s}. Go as deep as possible before turning back. Neighbors are tried in alphabetical order.`, focus: [s], ...g.draw({ [s]: "queued" }) }];
  const marks = () => ({ ...mark(order, "done"), ...mark(stack, "queued") });
  const aux = () => [{ label: "Call stack", items: [...stack] }, { label: "Visited", items: [...order] }];
  const go = (u: string) => {
    seen.add(u); order.push(u); stack.push(u);
    f.push({ note: `Visit ${u} and mark it as seen.`, focus: [u], ask: "Which node does DFS visit next?", ...g.draw({ ...marks(), [u]: "active" }, lines), aux: aux() });
    for (const { to, key } of g.next(u))
      if (!seen.has(to)) { lines[key] = "path"; go(to); }
    stack.pop();
    if (stack.length) f.push({ note: `${u} has nothing new to offer, so step back to ${stack.at(-1)}.`, focus: [stack.at(-1)!], ...g.draw({ ...marks(), [stack.at(-1)!]: "active" }, lines), aux: aux() });
  };
  go(s);
  f.push({ note: `Done. Visit order: ${list(order)}.`, focus: [], ...g.draw(mark(order, "done"), lines), aux: aux() });
  return f;
}

function dijkstra(g: G, s: string): Frame[] {
  const d: Record<string, number> = Object.fromEntries(g.nodes.map((n) => [n, Infinity]));
  d[s] = 0;
  const done = new Set<string>(), via: Record<string, number> = {};
  const badges = () => Object.fromEntries(g.nodes.map((n) => [n, d[n] === Infinity ? "\u221e" : String(d[n])]));
  const lines = () => Object.fromEntries(Object.values(via).map((k) => [k, "path" as Mark]));
  const open = () => g.nodes.filter((n) => !done.has(n) && d[n]! < Infinity);
  const f: Frame[] = [{ note: `${s} is 0 away from itself. Every other distance starts at infinity.`, focus: [s], ...g.draw({ [s]: "queued" }, {}, badges()) }];
  for (;;) {
    const c = open().sort((p, q) => d[p]! - d[q]! || (p < q ? -1 : 1));
    const u = c[0];
    if (!u) break;
    done.add(u);
    f.push({ note: `${u} has the smallest open distance, ${d[u]}. That distance is now final.`, focus: [u], ask: "Which node gets its final distance next?", ...g.draw({ ...mark(done, "done"), ...mark(open(), "queued"), [u]: "active" }, lines(), badges()) });
    const said: string[] = [];
    for (const { to, w, key } of g.next(u)) {
      if (done.has(to)) continue;
      const alt = d[u]! + w;
      if (alt < d[to]!) {
        said.push(`${to} improves from ${d[to] === Infinity ? "infinity" : d[to]} to ${alt}`);
        d[to] = alt; via[to] = key;
      } else said.push(`${to} stays at ${d[to]} because going through ${u} costs ${alt}`);
    }
    if (said.length) f.push({ note: `Look past ${u}: ${said.join("; ")}.`, focus: [u], ...g.draw({ ...mark(done, "done"), ...mark(open(), "queued"), [u]: "active" }, lines(), badges()) });
  }
  const lost = g.nodes.filter((n) => d[n] === Infinity);
  f.push({ note: `Finished. The highlighted edges are the shortest paths from ${s}.${lost.length ? ` ${list(lost)} cannot be reached.` : ""}`, focus: [], ...g.draw(mark(done, "done"), lines(), badges()) });
  return f;
}

function topo(g: G): Frame[] {
  const deg: Record<string, number> = Object.fromEntries(g.nodes.map((n) => [n, 0]));
  for (const e of g.edges) deg[e.to]!++;
  const badges = () => Object.fromEntries(g.nodes.map((n) => [n, String(deg[n])]));
  const q = g.nodes.filter((n) => !deg[n]), out: string[] = [], lines: Record<number, Mark> = {};
  const aux = () => [{ label: "Ready", items: [...q] }, { label: "Order", items: [...out] }];
  const f: Frame[] = [{ note: `Count incoming edges. ${q.length ? `${list(q)} ${q.length > 1 ? "have" : "has"} none, so ${q.length > 1 ? "they are" : "it is"} ready.` : "Nothing is ready."}`, focus: [...q], ...g.draw(mark(q, "queued"), {}, badges()), aux: aux() }];
  while (q.length) {
    const u = q.shift()!, freed: string[] = [];
    const before = [...out];
    out.push(u);
    for (const { to, key } of g.next(u)) {
      lines[key] = "muted";
      if (--deg[to]! === 0) { q.push(to); freed.push(to); }
    }
    f.push({ note: `Take ${u} and drop its outgoing edges. ${freed.length ? `Now ready: ${list(freed)}.` : "Nothing new is ready."}`, focus: [u], ask: "Which node is taken from the ready queue next?", ...g.draw({ ...mark(before, "done"), ...mark(q, "queued"), [u]: "active" }, lines, badges()), aux: aux() });
  }
  f.push({ note: out.length === g.nodes.length ? `A valid order is ${list(out)}.` : `Only ${out.length} of ${g.nodes.length} nodes came out, so the graph has a cycle and no valid order exists.`, focus: [], ...g.draw(mark(out, "done"), lines, badges()), aux: aux() });
  return f;
}

function kruskal(g: G): Frame[] {
  const parent = Object.fromEntries(g.nodes.map((n) => [n, n]));
  const find = (n: string): string => (parent[n] === n ? n : (parent[n] = find(parent[n]!)));
  const order = g.edges.map((e, i) => ({ ...e, w: e.w ?? 1, i })).sort((p, q) => p.w - q.w || p.i - q.i);
  const lines: Record<number, Mark> = {};
  let sum = 0;
  const groups = () => {
    const m = new Map<string, string[]>();
    for (const n of g.nodes) m.set(find(n), [...(m.get(find(n)) ?? []), n]);
    return [{ label: "Groups", items: [...m.values()].map((v) => v.join("")) }];
  };
  const f: Frame[] = [{ note: "Sort the edges from lightest to heaviest. Every node starts in its own group.", focus: [], ...g.draw({}), aux: groups() }];
  for (const e of order) {
    const a = find(e.from), b = find(e.to), take = a !== b;
    if (take) { parent[a] = b; sum += e.w; }
    f.push({ note: take ? `Edge ${e.from} to ${e.to} weighs ${e.w} and joins two groups. Keep it. Total: ${sum}.` : `Edge ${e.from} to ${e.to} weighs ${e.w} but both ends are already connected. Skip it.`, focus: [e.from, e.to], ...g.draw({ [e.from]: "active", [e.to]: "active" }, { ...lines, [e.i]: "active" }), aux: groups() });
    lines[e.i] = take ? "path" : "muted";
  }
  const whole = groups()[0]!.items.length === 1;
  f.push({ note: whole ? `Every node is connected. The minimum spanning tree weighs ${sum}.` : `The graph is not connected, so this is a forest with total weight ${sum}.`, focus: [], ...g.draw(mark(g.nodes, "done"), lines), aux: groups() });
  return f;
}

/* ---------- linear structures and tables ---------- */

function stackOrQueue(ops: (number | null)[], kind: "stack" | "queue"): Frame[] {
  if (!ops.length) throw new Error(`${kind} needs values`);
  const v: number[] = [];
  const isStack = kind === "stack";
  const ptr = (): Record<string, number> => (!v.length ? {} : isStack ? { top: v.length - 1 } : v.length === 1 ? { "front, back": 0 } : { front: 0, back: v.length - 1 });
  const f: Frame[] = [{ note: `An empty ${kind}. ${isStack ? "Items enter and leave at the top." : "Items enter at the back and leave from the front."}`, focus: [], ...arr([]) }];
  for (const o of ops) {
    if (o === null) {
      const at = isStack ? v.length - 1 : 0;
      if (!v.length) { f.push({ note: `The ${kind} is empty, so there is nothing to remove. This is called underflow.`, focus: [], ...arr([]) }); continue; }
      f.push({ note: `${isStack ? "Pop" : "Dequeue"} takes ${v[at]}, the ${isStack ? "newest" : "oldest"} item.`, focus: [String(at)], ask: `Which item does ${isStack ? "pop" : "dequeue"} remove?`, ...arr(v, { [at]: "swap" }, ptr()) });
      v.splice(at, 1);
      f.push({ note: v.length ? `${v.length} left.` : `The ${kind} is empty.`, focus: [], ...arr(v, {}, ptr()) });
    } else {
      v.push(o);
      f.push({ note: `${isStack ? "Push" : "Enqueue"} ${o}. It goes ${isStack ? "on top" : "to the back"}.`, focus: [String(v.length - 1)], ...arr(v, { [v.length - 1]: "active" }, ptr()) });
    }
  }
  return f;
}

function reverseList(v: number[]): Frame[] {
  const n = v.length, next: (number | null)[] = v.map((_, i) => (i + 1 < n ? i + 1 : null));
  const draw = (marks: Record<number, Mark>, tags: Record<number, string>): Pick<Frame, "graph"> => ({
    graph: {
      nodes: v.map((x, i) => ({ id: String(i), label: String(x), x: n === 1 ? 50 : 8 + (84 * i) / (n - 1), y: 50, state: marks[i] ?? "idle", ...(tags[i] ? { badge: tags[i] } : {}) })),
      edges: next.flatMap((t, i) => (t === null ? [] : [{ from: String(i), to: String(t), state: (t < i ? "path" : "idle") as Mark, directed: true }])),
    },
  });
  const f: Frame[] = [{ note: "Each node points to the next one. prev starts as nothing and cur starts at the head.", focus: ["0"], ...draw({ 0: "active" }, { 0: "cur" }) }];
  for (let i = 0; i < n; i++) {
    next[i] = i ? i - 1 : null;
    f.push({
      note: i ? `Point ${v[i]} back at ${v[i - 1]}.` : `${v[0]} will be the new tail, so it points to nothing.`,
      focus: [String(i)], ask: "Which node has its pointer changed next?",
      ...draw({ ...Object.fromEntries(v.slice(0, i).map((_, k) => [k, "done" as Mark])), [i]: "active" }, { [i]: "cur", ...(i ? { [i - 1]: "prev" } : {}) }),
    });
  }
  f.push({ note: `cur ran off the end, so prev is the new head: ${v[n - 1]}. The list now reads ${list([...v].reverse())}.`, focus: [String(n - 1)], ...draw(Object.fromEntries(v.map((_, k) => [k, "done" as Mark])), { [n - 1]: "head" }) });
  return f;
}

function hashTable(v: number[], size: number): Frame[] {
  const t: number[][] = Array.from({ length: size }, () => []);
  const draw = (row: number, active?: number): Pick<Frame, "grid"> => {
    const width = Math.max(1, ...t.map((b) => b.length));
    return { grid: { cols: Array.from({ length: width }, (_, i) => (i ? `chain ${i}` : "first")), rows: t.map((b, r) => ({ label: String(r), cells: Array.from({ length: width }, (_, c) => ({ label: b[c] === undefined ? "" : String(b[c]), state: (r === row ? (c === active ? "active" : "queued") : "idle") as Mark })) })) } };
  };
  const f: Frame[] = [{ note: `${size} empty buckets. The hash of a value is value mod ${size}.`, focus: [], ...draw(-1) }];
  for (const x of v) {
    const h = ((x % size) + size) % size;
    if (t[h]!.includes(x)) { f.push({ note: `${x} mod ${size} is ${h}, and ${x} is already there. Nothing changes.`, focus: [`${h},${t[h]!.indexOf(x)}`], ...draw(h, t[h]!.indexOf(x)) }); continue; }
    const clash = t[h]!.length > 0;
    t[h]!.push(x);
    f.push({ note: `${x} mod ${size} is ${h}. ${clash ? `Bucket ${h} is taken, so this is a collision and ${x} joins the chain.` : `Bucket ${h} is free.`}`, focus: [`${h},${t[h]!.length - 1}`], ...draw(h, t[h]!.length - 1) });
  }
  return f;
}

function lcs(a: string, b: string): Frame[] {
  const A = [...a], B = [...b];
  const d: (number | null)[][] = Array.from({ length: A.length + 1 }, (_, i) => Array.from({ length: B.length + 1 }, (_, j) => (i && j ? null : 0)));
  const draw = (hot: Record<string, Mark>): Pick<Frame, "grid"> => ({
    grid: { cols: ["", ...B], rows: d.map((r, i) => ({ label: i ? A[i - 1]! : "", cells: r.map((v, j) => ({ label: v === null ? "" : String(v), state: hot[`${i},${j}`] ?? "idle" })) })) },
  });
  const f: Frame[] = [{ note: `Each square holds the longest common subsequence of a prefix of ${a} and a prefix of ${b}. An empty prefix gives 0.`, focus: [], ...draw({}) }];
  for (let i = 1; i <= A.length; i++)
    for (let j = 1; j <= B.length; j++) {
      const same = A[i - 1] === B[j - 1];
      d[i]![j] = same ? d[i - 1]![j - 1]! + 1 : Math.max(d[i - 1]![j]!, d[i]![j - 1]!);
      f.push({
        note: same ? `${A[i - 1]} matches ${B[j - 1]}, so take the diagonal and add 1. That gives ${d[i]![j]}.` : `${A[i - 1]} and ${B[j - 1]} differ, so keep the larger of up (${d[i - 1]![j]}) and left (${d[i]![j - 1]}). That gives ${d[i]![j]}.`,
        focus: [`${i},${j}`], ...draw({ [`${i},${j}`]: "active", ...(same ? { [`${i - 1},${j - 1}`]: "queued" as Mark } : { [`${i - 1},${j}`]: "queued" as Mark, [`${i},${j - 1}`]: "queued" as Mark }) }),
      });
    }
  let i = A.length, j = B.length, s = "";
  const path: Record<string, Mark> = {};
  while (i && j)
    if (A[i - 1] === B[j - 1]) { path[`${i},${j}`] = "path"; s = A[i - 1] + s; i--; j--; }
    else if (d[i - 1]![j]! >= d[i]![j - 1]!) i--;
    else j--;
  f.push({ note: `Walk back from the corner. The length is ${d[A.length]![B.length]}${s ? ` and one answer is ${s}` : ""}.`, focus: Object.keys(path), ...draw(path) });
  return f;
}

function coinChange(coins: number[], amount: number): Frame[] {
  const best: number[] = [0, ...Array(amount).fill(Infinity)];
  const show = (x: number) => (x === Infinity ? "\u221e" : String(x));
  const draw = (hot: Record<number, Mark>, upto: number): Pick<Frame, "grid"> => ({
    grid: { cols: best.map((_, i) => String(i)), rows: [{ label: "coins", cells: best.map((v, i) => ({ label: i <= upto ? show(v) : "", state: hot[i] ?? "idle" })) }] },
  });
  const f: Frame[] = [{ note: `Coins: ${list(coins)}. Making 0 takes 0 coins.`, focus: ["0,0"], ...draw({ 0: "done" }, 0) }];
  for (let s = 1; s <= amount; s++) {
    const from = coins.filter((c) => c <= s);
    best[s] = Math.min(Infinity, ...from.map((c) => best[s - c]! + 1));
    f.push({
      note: `For ${s}, look back by each coin: ${from.length ? from.map((c) => `${s} minus ${c} costs ${best[s - c] === Infinity ? "infinity" : best[s - c]}`).join(", ") : "none fit"}. ${best[s] === Infinity ? "It cannot be made." : `Add one coin to the best, which gives ${best[s]}.`}`,
      focus: [`0,${s}`], ...draw({ ...Object.fromEntries(from.map((c) => [s - c, "queued" as Mark])), [s]: "active" }, s),
    });
  }
  f.push({ note: best[amount] === Infinity ? `${amount} cannot be made with these coins.` : `The fewest coins for ${amount} is ${best[amount]}.`, focus: [`0,${amount}`], ...draw({ [amount]: "path" }, amount) });
  return f;
}
