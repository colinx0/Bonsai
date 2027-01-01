import assert from "node:assert/strict";
import { test } from "node:test";
import { ALGORITHMS, runAlgorithm, type Algorithm } from "../server/visuals/algorithms.ts";
import type { Frame } from "../shared/types.ts";

const base = { values: null, target: null, edges: null, start: null, directed: null, a: null, b: null };
const go = (algorithm: Algorithm, input: object) => runAlgorithm({ ...base, algorithm, ...input });
const last = (f: Frame[]) => f.at(-1)!;
const cells = (f: Frame) => f.array!.cells.map((c) => Number(c.label));
const rand = (() => { let s = 42; return (n: number) => (s = (s * 1103515245 + 12345) & 0x7fffffff) % n; })();
const edges = (s: string) => s.split(" ").map((e) => ({ from: e[0]!, to: e[1]!, weight: e[2] ? Number(e.slice(2)) : null }));

test("every sort ends sorted on random input", () => {
  for (const a of ["bubble_sort", "insertion_sort", "selection_sort", "merge_sort", "quick_sort"] as const)
    for (let i = 0; i < 40; i++) {
      const v = Array.from({ length: 2 + rand(6) }, () => rand(20) - 5);
      assert.deepEqual(cells(last(go(a, { values: v }))), v.toSorted((x, y) => x - y), `${a} ${v}`);
    }
});

test("searches agree with includes", () => {
  for (let i = 0; i < 60; i++) {
    const v = Array.from({ length: 2 + rand(9) }, () => rand(15)).sort((x, y) => x - y), t = rand(15);
    for (const a of ["binary_search", "linear_search"] as const) {
      const f = last(go(a, { values: v, target: t }));
      assert.equal(f.array!.cells.some((c) => c.state === "path"), v.includes(t));
    }
  }
});

test("two pointers finds a pair exactly when one exists", () => {
  for (let i = 0; i < 60; i++) {
    const v = Array.from({ length: 2 + rand(7) }, () => rand(12)).sort((x, y) => x - y), t = rand(24);
    const real = v.some((x, a) => v.some((y, b) => a < b && x + y === t));
    assert.equal(last(go("two_pointer_sum", { values: v, target: t })).focus.length === 2, real);
  }
});

test("tree walks", () => {
  const v = [8, 3, 10, 1, 6, 14, 4, 7];
  const out = (a: Algorithm) => last(go(a, { values: v })).aux!.find((x) => x.label === "Output")!.items.join(" ");
  assert.equal(out("tree_inorder"), "1 3 4 6 7 8 10 14");
  assert.equal(out("tree_preorder"), "8 3 1 6 4 7 10 14");
  assert.equal(out("tree_postorder"), "1 4 7 6 3 14 10 8");
  assert.equal(out("tree_level_order"), "8 3 10 1 6 14 4 7");
  assert.equal(last(go("bst_search", { values: v, target: 7 })).focus[0], "7");
  assert.match(last(go("bst_search", { values: v, target: 5 })).note, /not in the tree/);
});

test("heap keeps its order after every settled step", () => {
  const ok = (h: number[]) => h.every((x, i) => !i || h[(i - 1) >> 1]! <= x);
  for (let i = 0; i < 30; i++) {
    const v = Array.from({ length: 1 + rand(9) }, () => rand(30));
    for (const a of ["heap_insert", "heap_extract"] as const)
      for (const f of go(a, { values: v })) if (/rests at|valid again|Here is/.test(f.note)) assert.ok(ok(f.graph!.nodes.map((n) => Number(n.label))));
  }
});

test("graph algorithms", () => {
  const e = edges("AB4 AC1 CB2 BD5 CD8 DE3");
  const f = last(go("dijkstra", { edges: e, start: "A" }));
  assert.deepEqual(Object.fromEntries(f.graph!.nodes.map((n) => [n.id, n.badge])), { A: "0", B: "3", C: "1", D: "8", E: "11" });
  assert.match(last(go("kruskal", { edges: e })).note, /weighs 11\./);
  assert.match(last(go("bfs", { edges: edges("AB AC BD CD DE"), start: "A" })).note, /A, B, C, D, E/);
  assert.match(last(go("dfs", { edges: edges("AB AC BD CD DE"), start: "A" })).note, /A, B, D, C, E/);
  assert.match(last(go("topological_sort", { edges: edges("AB AC BD CD") })).note, /A, B, C, D/);
  assert.match(last(go("topological_sort", { edges: edges("AB BC CA") })).note, /cycle/);
});

test("tables, lists and hashing", () => {
  assert.match(last(go("lcs_table", { a: "ABCBDAB", b: "BDCABA" })).note, /length is 4/);
  assert.match(last(go("coin_change", { values: [1, 3, 4], target: 6 })).note, /is 2\./);
  assert.match(last(go("coin_change", { values: [5], target: 7 })).note, /cannot be made/);
  assert.match(last(go("linked_list_reverse", { values: [1, 2, 3] })).note, /3, 2, 1/);
  assert.equal(last(go("stack", { values: [1, 2, null, 3] })).array!.cells.map((c) => c.label).join(), "1,3");
  assert.equal(last(go("queue", { values: [1, 2, null, 3] })).array!.cells.map((c) => c.label).join(), "2,3");
  assert.equal(last(go("hash_table", { values: [5, 12, 19], target: 7 })).grid!.rows[5]!.cells.map((c) => c.label).join(), "5,12,19");
});

test("bad input is refused, and focus always points at something real", () => {
  assert.throws(() => go("bfs", {}));
  assert.throws(() => go("bst_insert", { values: [1, 1] }));
  assert.throws(() => go("lcs_table", { a: "TOOLONGTEXT", b: "A" }));
  const samples: object = { values: [5, 2, 9, 1], target: 5, edges: edges("AB1 BC2 AC4"), a: "ABC", b: "AC" };
  for (const a of Object.keys(ALGORITHMS) as Algorithm[])
    for (const f of go(a, samples)) {
      const ids = new Set([...(f.graph?.nodes.map((n) => n.id) ?? []), ...(f.array?.cells.map((_, i) => String(i)) ?? []), ...(f.grid?.rows.flatMap((r, i) => r.cells.map((_, j) => `${i},${j}`)) ?? [])]);
      for (const x of f.focus) assert.ok(ids.has(x), `${a}: ${x}`);
      if (f.ask) assert.equal(f.focus.length, 1);
      assert.doesNotMatch(f.note, /undefined|NaN|\u2014/);
    }
});

test("every algorithm offered for tracing has steps to predict", async () => {
  const { TRACEABLE } = await import("../server/ai/prompts.ts");
  for (const name of TRACEABLE) {
    assert.ok(name in ALGORITHMS, name);
    const values = name === "stack" || name === "queue" ? [1, 2, 3, null, null, null] : [5, 2, 8, 1, 9, 4, 7];
    const frames = go(name as Algorithm, { values, target: 1, edges: edges("ab1 ac2 bd3 cd4 de5"), start: "a" });
    assert.ok(frames.filter((f) => f.ask).length >= 2, name);
  }
});
