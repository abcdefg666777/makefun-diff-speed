// A faster drop-in for makefun-diff 1.0.0: same answers, byte for byte, by the same rule —
// common prefix, common suffix, then Myers's greedy search with the deletion winning ties,
// no edge diagonal pruned, every snake followed to its end, the first path to reach both
// ends. The speed comes from working on interned line ids (integers) instead of strings,
// and from a typed-array frontier whose trace is walked back, instead of a linked list of
// path objects built for every diagonal of every step.

const FORMAT = 'makefun-diff/1';
const CONTEXT = 3;
const KEEP = '=';
const DELETE = '-';
const INSERT = '+';

/**
 * One text's lines as interned ids, plus the line strings themselves for the patch.
 * A line is its text cut after every "\n"; the last line, when the text does not end
 * in one, has no "\n" and is a different line from the same text with one.
 */
function tokenize(text, intern, nextId) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const count = last + (parts[last] !== '' ? 1 : 0);
  const ids = new Int32Array(count);
  const lines = new Array(count);
  for (let i = 0; i < count; i++) {
    const line = i < last ? parts[i] + '\n' : parts[i];
    lines[i] = line;
    let id = intern.get(line);
    if (id === undefined) {
      id = nextId.value++;
      intern.set(line, id);
    }
    ids[i] = id;
  }
  return { ids, lines };
}

/**
 * The edit runs of oldIds into newIds by the search in the header: [{ kind, count }].
 * The forward pass keeps, for every step d, the furthest old position each diagonal
 * reaches (after its snake), -1 where no path reaches it; the winning path is then
 * read back off that trace, each step's predecessor chosen by the same rule that
 * built it (the candidate further into the old text, the deletion on a tie).
 */
function editRuns(A, B) {
  const n = A.length;
  const m = B.length;
  if (n === 0 && m === 0) return [];
  const trace = [];
  // Step 0: the snake from the first lines.
  let x0 = 0;
  while (x0 < n && x0 < m && A[x0] === B[x0]) x0++;
  const v0 = new Int32Array(1);
  v0[0] = x0;
  trace.push(v0);
  if (x0 >= n && x0 >= m) return x0 > 0 ? [{ kind: KEEP, count: x0 }] : [];
  let foundD = -1;
  let foundK = 0;
  outer: for (let d = 1; d <= n + m; d++) {
    const prev = trace[d - 1];
    const prevLen = prev.length;
    const V = new Int32Array(2 * d + 1).fill(-1);
    trace.push(V);
    let k = Math.max(-d, -m);
    const kMax = Math.min(d, n);
    if (((k + d) & 1) !== 0) k++;
    for (; k <= kMax; k += 2) {
      // Deletion: from diagonal k - 1 of step d - 1 (its slot k + d - 2 in prev).
      // Insertion: from diagonal k + 1 of step d - 1 (its slot k + d in prev).
      const delSlot = k + d - 2;
      const insSlot = k + d;
      const delPrev = delSlot >= 0 && delSlot < prevLen ? prev[delSlot] : -1;
      const insPrev = insSlot >= 0 && insSlot < prevLen ? prev[insSlot] : -1;
      const canDel = delPrev >= 0 && delPrev < n;
      const canIns = insPrev >= 0 && insPrev - k <= m;
      if (!canDel && !canIns) continue;
      let x;
      if (canDel && (!canIns || delPrev + 1 >= insPrev)) x = delPrev + 1;
      else x = insPrev;
      let y = x - k;
      while (x < n && y < m && A[x] === B[y]) {
        x++;
        y++;
      }
      V[k + d] = x;
      if (x >= n && y >= m) {
        foundD = d;
        foundK = k;
        break outer;
      }
    }
  }
  if (foundD < 0) throw new Error('makefun-diff: the search ended without reaching both ends');
  // Walk the trace back from (n, m): at each step, the snake that followed its edit,
  // then the edit itself, choosing the predecessor by the forward rule.
  const segs = [];
  let cx = n;
  let ck = foundK;
  for (let d = foundD; d >= 1; d--) {
    const prev = trace[d - 1];
    const prevLen = prev.length;
    const delSlot = ck + d - 2;
    const insSlot = ck + d;
    const delPrev = delSlot >= 0 && delSlot < prevLen ? prev[delSlot] : -1;
    const insPrev = insSlot >= 0 && insSlot < prevLen ? prev[insSlot] : -1;
    const canDel = delPrev >= 0 && delPrev < n;
    const canIns = insPrev >= 0 && insPrev - ck <= m;
    const isDel = canDel && (!canIns || delPrev + 1 >= insPrev);
    const xPre = isDel ? delPrev + 1 : insPrev;
    const snake = cx - xPre;
    if (snake > 0) segs.push(KEEP, snake);
    if (isDel) {
      segs.push(DELETE, 1);
      cx = delPrev;
      ck = ck - 1;
    } else {
      segs.push(INSERT, 1);
      cx = insPrev;
      ck = ck + 1;
    }
  }
  if (cx > 0) segs.push(KEEP, cx);
  // segs is a flat [kind, count, kind, count, ...] list in reverse order; flip and merge.
  const runs = [];
  for (let i = segs.length - 2; i >= 0; i -= 2) {
    const kind = segs[i];
    const count = segs[i + 1];
    const lastRun = runs[runs.length - 1];
    if (lastRun !== undefined && lastRun.kind === kind) lastRun.count += count;
    else runs.push({ kind, count });
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, and "%" on its own line when it had no newline. */
function written(op, line) {
  return line.endsWith('\n') ? `${op}${line}` : `${op}${line}\n%\n`;
}

/** makefun-diff 1.0.0's answer for one case's input { old, new }. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const intern = new Map();
  const nextId = { value: 0 };
  const a = tokenize(input.old, intern, nextId);
  const b = tokenize(input.new, intern, nextId);
  const A = a.ids;
  const B = b.ids;
  const aLines = a.lines;
  const bLines = b.lines;
  const n = A.length;
  const m = B.length;
  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && A[prefix] === B[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && A[n - 1 - suffix] === B[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  const mid = editRuns(A.subarray(prefix, n - suffix), B.subarray(prefix, m - suffix));
  for (let i = 0; i < mid.length; i++) runs.push(mid[i]);
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let i = 0; i < runs.length; i++) {
    const r = runs[i];
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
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
  for (let i = 0; i < changes.length; i++) {
    const c = changes[i];
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (let hi = 0; hi < hunks.length; hi++) {
    const h = hunks[hi];
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (let ci = 0; ci < h.length; ci++) {
      const c = h[ci];
      for (; at < c.o; at++) out.push(written(KEEP, aLines[at]));
      for (let i = 0; i < c.dels; i++) out.push(written(DELETE, aLines[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(written(INSERT, bLines[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written(KEEP, aLines[at]));
  }
  return out.join('');
}
