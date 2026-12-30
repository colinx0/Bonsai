/**
 * Bonsai never shows em dashes. Every string from the AI and every imported
 * source goes through here, so the rule holds even if a model ignores the prompt.
 */
export function humanize(s: string): string {
  return s
    .replace(/&(mdash|ndash|#8212|#8211);/gi, "\u2014")
    .replace(/(\d)\s*[\u2012\u2013\u2014]\s*(?=\d)/g, "$1-")
    .replace(/(^|\n)([ \t]*)[\u2012-\u2015]+[ \t]*/g, "$1$2- ")
    .replace(/([,;:.!?])[ \t]*[\u2012-\u2015]+[ \t]*/g, "$1 ")
    .replace(/[ \t]*[\u2014\u2015]+[ \t]*(?=\n|$)/g, ".")
    .replace(/[ \t]*[\u2014\u2015]+[ \t]*/g, ", ")
    .replace(/[ \t]+[\u2012\u2013][ \t]+/g, ", ")
    .replace(/[\u2012\u2013]/g, "-");
}

/** Code keeps its layout: long dashes just become hyphens. */
export const plainDashes = (s: string) => s.replace(/[\u2012-\u2015]/g, "-");

const CODE_KEYS = new Set(["code", "buggyCode", "fixedCode", "starter"]);

export function humanizeDeep<T>(value: T, key = ""): T {
  if (typeof value === "string") return (CODE_KEYS.has(key) ? plainDashes(value) : humanize(value)) as T;
  if (Array.isArray(value)) return value.map((v) => humanizeDeep(v, key)) as T;
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, humanizeDeep(v, k)])) as T;
  return value;
}

export function cleanSource(s: string): string {
  return humanize(s.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ""))
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();
}

/** Splits on paragraph edges so a search hit reads as a complete thought. */
export function chunk(text: string, size = 1400): string[] {
  const out: string[] = [];
  let cur = "";
  for (let p of text.split(/\n{2,}/)) {
    while (p.length > size) {
      if (cur) (out.push(cur), (cur = ""));
      const cut = p.lastIndexOf(" ", size);
      const at = cut > size / 2 ? cut : size;
      out.push(p.slice(0, at));
      p = p.slice(at).trimStart();
    }
    if (cur && cur.length + p.length > size) (out.push(cur), (cur = ""));
    cur = cur ? `${cur}\n\n${p}` : p;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

const norm = (s: string) =>
  s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, "").replace(/^[`'"(]+|[`'").,;]+$/g, "");

function distance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  let before = prev;
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      // Two swapped letters are one slip, not two.
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j]!, before[j - 2]! + 1);
    }
    before = prev;
    prev = row;
  }
  return prev[b.length]!;
}

/** Forgives case, spacing, and one typo in longer words. Never in short or numeric ones. */
export function answersMatch(given: string, accepted: string[]): boolean {
  const g = norm(given);
  if (!g) return false;
  return accepted.some((x) => {
    const a = norm(x);
    if (g === a) return true;
    if (!/^[a-z-]+$/.test(a) || a.length < 6) return false;
    return distance(g, a) <= (a.length >= 11 ? 2 : 1);
  });
}
