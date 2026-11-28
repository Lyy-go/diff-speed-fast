// Fast exact reimplementation of makefun-diff 1.0.0 (MIT, make.fun's own line diff,
// derived from jsdiff 9.0.0's Myers line diff). Returns, for { old, new }, exactly the
// patch makefun-diff 1.0.0 returns: same line splitting, same common prefix/suffix trim,
// same greedy Myers search (furthest on each diagonal, deletion on a tie, no edge
// pruning, first path to reach both ends), same hunking (3 kept lines of context,
// runs at most 6 kept lines apart share a hunk), same header and '%' marking.
//
// Speed comes from doing the same search with integers instead of objects:
// lines are interned to small ids once, the search runs on Uint16Arrays (one per
// depth, guard slots at both ends so the edge diagonals need no special case),
// and the backtrack reads that trace instead of a linked list of path objects.
// Texts over 60,000 lines in the searched region fall back to the Int32 version.

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;
const NONE = 0xffff;
const MAX_FAST = 60000;

/** Split a text the way makefun-diff does, and intern its lines to ids. */
function tokenize(text, intern) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const hasLast = parts[last] !== '';
  const count = last + (hasLast ? 1 : 0);
  const ids = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    let id = intern.get(parts[i]);
    if (id === undefined) {
      id = intern.size;
      intern.set(parts[i], id);
    }
    // A line with its '\n' and the same text bare at the end are different lines.
    ids[i] = id * 2 + (i < last ? 1 : 0);
  }
  return { parts, count, ids };
}

/**
 * The edit runs of ids a[a0..a1) into b[b0..b1), by makefun-diff's rule.
 * Returns [{ kind, count }] in order, adjacent runs of one kind merged.
 */
function editRuns(a, a0, a1, b, b0, b1) {
  const N = a1 - a0;
  const M = b1 - b0;
  if (N === 0) return M === 0 ? [] : [{ kind: INSERT, count: M }];
  if (M === 0) return [{ kind: DELETE, count: N }];
  if (N > MAX_FAST || M > MAX_FAST) return editRunsWide(a, a0, a1, b, b0, b1);

  const aa = a.subarray(a0, a1);
  const bb = b.subarray(b0, b1);
  const kEnd = N - M;
  // trace[d]: Uint16Array, V_d[k] at index (k+d)/2 + 1, guards NONE at 0 and d+2.
  const trace = [];
  const first = new Uint16Array(3);
  first[0] = NONE;
  first[2] = NONE;
  let x = 0;
  while (x < N && aa[x] === bb[x]) x++;
  first[1] = x;
  trace.push(first);
  let D = -1;
  if (x === N && x === M) {
    D = 0;
  } else {
    outer: for (let d = 1; ; d++) {
      const prev = trace[d - 1];
      const cur = new Uint16Array(d + 3);
      cur[0] = NONE;
      cur[d + 2] = NONE;
      for (let j = 0; j <= d; j++) {
        const k = -d + 2 * j;
        const vd = prev[j];
        const vi = prev[j + 1];
        // NONE (0xffff) fails both bounds checks, as does a diagonal with no room.
        const xDel = vd < N ? vd + 1 : -1;
        const xIns = vi - k <= M ? vi : -1;
        if (xDel < 0 && xIns < 0) {
          cur[j + 1] = NONE;
          continue;
        }
        // Deletion when it reaches at least as far into the old text.
        x = xDel >= xIns ? xDel : xIns;
        let y = x - k;
        // Typed-array reads past the end are undefined, never equal to a line id,
        // and y is never negative here, so one bound check is enough.
        while (x < N && aa[x] === bb[y]) {
          x++;
          y++;
        }
        cur[j + 1] = x;
        if (k === kEnd && x === N) {
          D = d;
          trace.push(cur);
          break outer;
        }
      }
      trace.push(cur);
    }
  }

  // Backtrack from (N, M): undo each depth's snake, then its one edit.
  // The move at depth d is recomputed from V_{d-1} with the same tie-break the
  // forward pass used, so the script is the forward pass's own.
  const rev = [];
  x = N;
  let y = M;
  for (let d = D; d >= 1; d--) {
    const k = x - y;
    const j = (k + d) >> 1;
    const prev = trace[d - 1];
    const vd = prev[j];
    const vi = prev[j + 1];
    const xDel = vd < N ? vd + 1 : -1;
    const xIns = vi - k <= M ? vi : -1;
    let x0;
    let moveKind;
    if (xDel >= xIns) {
      x0 = xDel;
      moveKind = DELETE;
    } else {
      x0 = xIns;
      moveKind = INSERT;
    }
    const keeps = x - x0;
    if (keeps > 0) rev.push({ kind: KEEP, count: keeps });
    rev.push({ kind: moveKind, count: 1 });
    if (moveKind === DELETE) {
      x = x0 - 1;
      y = x - (k - 1);
    } else {
      x = x0;
      y = x - (k + 1);
    }
  }
  const initKeeps = trace[0][1];
  if (initKeeps > 0) rev.push({ kind: KEEP, count: initKeeps });

  // Reverse, merging runs of one kind (a snake of length 0 leaves two edits adjacent).
  const runs = [];
  for (let i = rev.length - 1; i >= 0; i--) {
    const r = rev[i];
    const last = runs.length === 0 ? undefined : runs[runs.length - 1];
    if (last !== undefined && last.kind === r.kind) last.count += r.count;
    else runs.push({ kind: r.kind, count: r.count });
  }
  return runs;
}

// Wide version of editRuns for regions over 60,000 lines: the same search on
// a flat Int32Array trace. Kept for inputs the generator never draws.
const SENT = -1000000000;
function editRunsWide(a, a0, a1, b, b0, b1) {
  const N = a1 - a0;
  const M = b1 - b0;
  const aa = a.subarray(a0, a1);
  const bb = b.subarray(b0, b1);
  let cap = 512;
  let trace = new Int32Array((cap + 1) * (cap + 1));
  let x = 0;
  while (x < N && x < M && aa[x] === bb[x]) x++;
  trace[0] = x;
  let D = -1;
  if (x === N && x === M) {
    D = 0;
  } else {
    outer: for (let d = 1; ; d++) {
      if (d > cap) {
        const ncap = cap * 2;
        const nt = new Int32Array((ncap + 1) * (ncap + 1));
        nt.set(trace.subarray(0, (cap + 1) * (cap + 1)));
        trace = nt;
        cap = ncap;
      }
      const base = d * d;
      const prevBase = (d - 1) * (d - 1);
      for (let j = 0; j <= d; j++) {
        const k = -d + 2 * j;
        let xDel = SENT;
        let xIns = SENT;
        if (j >= 1) {
          const v = trace[prevBase + j - 1];
          if (v !== SENT && v < N) xDel = v + 1;
        }
        if (j <= d - 1) {
          const v = trace[prevBase + j];
          if (v !== SENT && v - k <= M) xIns = v;
        }
        if (xDel === SENT && xIns === SENT) {
          trace[base + j] = SENT;
          continue;
        }
        x = xDel >= xIns ? xDel : xIns;
        let y = x - k;
        while (x < N && y < M && aa[x] === bb[y]) {
          x++;
          y++;
        }
        trace[base + j] = x;
        if (x === N && y === M) {
          D = d;
          break outer;
        }
      }
    }
  }
  const rev = [];
  x = N;
  let y = M;
  for (let d = D; d >= 1; d--) {
    const k = x - y;
    const j = (k + d) >> 1;
    const prevBase = (d - 1) * (d - 1);
    let xDel = SENT;
    let xIns = SENT;
    if (j >= 1) {
      const v = trace[prevBase + j - 1];
      if (v !== SENT && v < N) xDel = v + 1;
    }
    if (j <= d - 1) {
      const v = trace[prevBase + j];
      if (v !== SENT && v - k <= M) xIns = v;
    }
    let x0;
    let moveKind;
    if (xDel >= xIns) {
      x0 = xDel;
      moveKind = DELETE;
    } else {
      x0 = xIns;
      moveKind = INSERT;
    }
    const keeps = x - x0;
    if (keeps > 0) rev.push({ kind: KEEP, count: keeps });
    rev.push({ kind: moveKind, count: 1 });
    if (moveKind === DELETE) {
      x = x0 - 1;
      y = x - (k - 1);
    } else {
      x = x0;
      y = x - (k + 1);
    }
  }
  const initKeeps = trace[0];
  if (initKeeps > 0) rev.push({ kind: KEEP, count: initKeeps });
  const runs = [];
  for (let i = rev.length - 1; i >= 0; i--) {
    const r = rev[i];
    const last = runs.length === 0 ? undefined : runs[runs.length - 1];
    if (last !== undefined && last.kind === r.kind) last.count += r.count;
    else runs.push({ kind: r.kind, count: r.count });
  }
  return runs;
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const intern = new Map();
  const a = tokenize(input.old, intern);
  const b = tokenize(input.new, intern);
  const n = a.count;
  const m = b.count;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  const minLen = n < m ? n : m;
  while (prefix < minLen && a.ids[prefix] === b.ids[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a.ids[n - 1 - suffix] === b.ids[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...editRuns(a.ids, prefix, n - suffix, b.ids, prefix, m - suffix));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes.length === 0 ? undefined : changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks.length === 0 ? undefined : hunks[hunks.length - 1];
    const prev = h === undefined ? undefined : h[h.length - 1];
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const aParts = a.parts;
  const bParts = b.parts;
  const aSplitLast = aParts.length - 1;
  const bSplitLast = bParts.length - 1;
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  const pushLine = (op, parts, splitLast, i) => {
    out.push(op, parts[i]);
    if (i < splitLast) out.push('\n');
    else out.push('\n%\n');
  };
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) pushLine('=', aParts, aSplitLast, at);
      for (let i = 0; i < c.dels; i++) pushLine('-', aParts, aSplitLast, c.o + i);
      for (let i = 0; i < c.ins; i++) pushLine('+', bParts, bSplitLast, c.p + i);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) pushLine('=', aParts, aSplitLast, at);
  }
  return out.join('');
}
