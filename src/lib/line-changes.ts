// Which lines of the open file differ from HEAD, for the change gutter.

import { diffLines } from "diff";

export type ChangeKind = "added" | "changed" | "removed";
export interface LineChange { line: number; kind: ChangeKind }

/** Pairs of lines that occur once in each text and keep their order (patience diff's anchors). diffLines slows with
 *  the square of the number of changes, so a much-edited paper is compared piece by piece between these. */
function anchors(head: string[], now: string[]): [number, number][] {
  const once = (lines: string[]) => { const at = new Map<string, number>(); lines.forEach((l, i) => at.set(l, at.has(l) ? -1 : i)); return at; };
  const inHead = once(head), pairs: [number, number][] = [];
  for (const [l, j] of once(now)) { const i = inHead.get(l) ?? -1; if (i >= 0 && j >= 0) pairs.push([i, j]); }
  pairs.sort((a, b) => a[1] - b[1]);
  // The longest run of pairs that rises in both texts.
  const tails: number[] = [], before: number[] = [];
  pairs.forEach(([i], k) => {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (pairs[tails[mid]][0] < i) lo = mid + 1; else hi = mid; }
    before[k] = lo ? tails[lo - 1] : -1; tails[lo] = k;
  });
  const out: [number, number][] = [];
  for (let k = tails.length ? tails[tails.length - 1] : -1; k >= 0; k = before[k]) out.push(pairs[k]);
  return out.reverse();
}

/** Where `now` differs from `head`, per line of `now`. A removal is marked on the line that follows it. */
export function lineChanges(head: string, now: string): LineChange[] {
  const split = (t: string) => t.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const a = split(head), b = split(now);
  const out: LineChange[] = [];
  let i = 0, j = 0, removed = 0;
  const same = (n: number) => { if (removed) { out.push({ line: j + 1, kind: "removed" }); removed = 0; } i += n; j += n; };
  for (const [ai, bj] of [...anchors(a, b), [a.length, b.length] as const]) {
    if (ai > i || bj > j) {
      for (const part of diffLines(a.slice(i, ai).join(""), b.slice(j, bj).join(""))) {
        const n = part.count;
        if (part.removed) { removed += n; i += n; }
        else if (part.added) { for (let k = 0; k < n; k++) out.push({ line: ++j, kind: k < removed ? "changed" : "added" }); removed = 0; }
        else same(n);
      }
    }
    if (ai < a.length || bj < b.length) same(1);
  }
  if (removed) out.push({ line: Math.max(1, j), kind: "removed" });
  return out;
}
