/** Line diffs and a three-way merge, used for the "changed by agent" banner and its diff view. */

export type DiffOp = { type: 'eq' | 'del' | 'add'; text: string; a?: number; b?: number };

function splitLines(s: string): string[] {
  const lines = s.split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** Line diff of a → b (LCS on the part between common prefix and suffix). `a`/`b` are 1-based line numbers. */
export function diffLines(aText: string, bText: string): DiffOp[] {
  const a = splitLines(aText);
  const b = splitLines(bText);
  let pre = 0;
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++;
  let suf = 0;
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++;
  const am = a.slice(pre, a.length - suf);
  const bm = b.slice(pre, b.length - suf);
  const n = am.length;
  const m = bm.length;
  // dp[i][j] = LCS length of am[i..] and bm[j..]
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) dp[i][j] = am[i] === bm[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: DiffOp[] = [];
  for (let k = 0; k < pre; k++) out.push({ type: 'eq', text: a[k], a: k + 1, b: k + 1 });
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && am[i] === bm[j]) {
      out.push({ type: 'eq', text: am[i], a: pre + i + 1, b: pre + j + 1 });
      i++;
      j++;
    } else if (i < n && (j >= m || dp[i + 1][j] >= dp[i][j + 1])) {
      out.push({ type: 'del', text: am[i], a: pre + i + 1 });
      i++;
    } else {
      out.push({ type: 'add', text: bm[j], b: pre + j + 1 });
      j++;
    }
  }
  for (let k = 0; k < suf; k++) out.push({ type: 'eq', text: a[a.length - suf + k], a: a.length - suf + k + 1, b: b.length - suf + k + 1 });
  return out;
}

interface Hunk {
  /** Range of base lines replaced, [start, end) 0-based. */
  start: number;
  end: number;
  lines: string[];
}

function hunks(base: string[], ops: DiffOp[]): Hunk[] {
  const out: Hunk[] = [];
  let bi = 0; // index into base
  let cur: Hunk | null = null;
  for (const op of ops) {
    if (op.type === 'eq') {
      if (cur) out.push(cur);
      cur = null;
      bi++;
    } else {
      cur ??= { start: bi, end: bi, lines: [] };
      if (op.type === 'del') {
        cur.end = ++bi;
      } else cur.lines.push(op.text);
    }
  }
  if (cur) out.push(cur);
  void base;
  return out;
}

export type MergeResult = { ok: true; source: string } | { ok: false; conflicts: number };

/**
 * Three-way line merge: apply both "mine" and "theirs" changes to "base" when they touch different lines.
 * Overlapping, different changes are conflicts (the editor then asks which version to keep).
 */
export function merge3(baseText: string, mineText: string, theirsText: string): MergeResult {
  if (mineText === theirsText) return { ok: true, source: mineText };
  if (baseText === mineText) return { ok: true, source: theirsText };
  if (baseText === theirsText) return { ok: true, source: mineText };
  const base = splitLines(baseText);
  const hm = hunks(base, diffLines(baseText, mineText));
  const ht = hunks(base, diffLines(baseText, theirsText));
  const all = [...hm.map((h) => ({ ...h, who: 'm' as const })), ...ht.map((h) => ({ ...h, who: 't' as const }))].sort(
    (x, y) => x.start - y.start || x.end - y.end,
  );
  // Cluster hunks whose base ranges overlap (or start at the same line); a cluster with changes from both
  // sides is a conflict unless both sides made the identical change. One exception: a pure insertion
  // right where the other side's change starts (an agent adds lines just above the layout block a drag
  // rewrote) is not a conflict; the inserted lines go first.
  const out: string[] = [];
  let pos = 0;
  let conflicts = 0;
  let k = 0;
  const isInsert = (h: Hunk) => h.start === h.end;
  while (k < all.length) {
    const cluster = [all[k]];
    let end = all[k].end;
    k++;
    while (
      k < all.length &&
      (all[k].start < end || (all[k].start === cluster[cluster.length - 1].start && !(isInsert(cluster[cluster.length - 1]) && !isInsert(all[k]))))
    ) {
      cluster.push(all[k]);
      end = Math.max(end, all[k].end);
      k++;
    }
    const sides = new Set(cluster.map((h) => h.who));
    if (sides.size > 1) {
      const m = cluster.filter((h) => h.who === 'm');
      const t = cluster.filter((h) => h.who === 't');
      const key = (hs: Hunk[]) => hs.map((h) => `${h.start}:${h.end}:${h.lines.join('\n')}`).join('|');
      if (key(m) !== key(t)) {
        conflicts++;
        continue;
      }
      cluster.splice(0, cluster.length, ...m);
    }
    for (const h of cluster) {
      out.push(...base.slice(pos, h.start), ...h.lines);
      pos = Math.max(pos, h.end);
    }
  }
  if (conflicts) return { ok: false, conflicts };
  out.push(...base.slice(pos));
  const trailing = mineText.endsWith('\n') || theirsText.endsWith('\n');
  return { ok: true, source: out.join('\n') + (trailing ? '\n' : '') };
}

/** Minimal single replacement turning `a` into `b` (common prefix/suffix), for CodeMirror updates that keep the cursor. */
export function minimalChange(a: string, b: string): { from: number; to: number; insert: string } | null {
  if (a === b) return null;
  let start = 0;
  const max = Math.min(a.length, b.length);
  while (start < max && a.charCodeAt(start) === b.charCodeAt(start)) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a.charCodeAt(endA - 1) === b.charCodeAt(endB - 1)) {
    endA--;
    endB--;
  }
  return { from: start, to: endA, insert: b.slice(start, endB) };
}
