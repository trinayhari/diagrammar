/**
 * Kind sequence: lays out participants as columns (left to right in `sequence.participants` order) and every step
 * as a row (top to bottom in line order). No ELK: column gaps grow to fit the message labels and notes between
 * neighbours, frames wrap the rows of their messages, activation bars sit on the lifelines.
 *
 * The result is an ordinary Layout (participants are nodes, messages are edges with a label box above the arrow,
 * boxes are groups) plus `extras`: lifelines, bars, frames, notes, bottom copies of the heads and number badges.
 */
import type { Box, Diagram, DiagramNode, EdgeRoute, Layout, LayoutExtras, Point, SequenceModel } from '../types.js';
import { figureNode, nodeGeometry } from '../layout.js';
import { textWidth, wrapText } from '../measure.js';
import { flag } from './model.js';

/** Message text: 12/400, 16 px lines, wrapped at 240 px. */
export const MSG_SIZE = 12;
export const MSG_LINE = 16;
const MSG_WRAP = 240;
/** Note text: 12/400, 16 px lines, padded 10 × 7. */
export const NOTE_SIZE = 12;
export const NOTE_LINE = 16;
const NOTE_PAD_X = 10;
const NOTE_PAD_Y = 7;
const NOTE_WRAP = 200;
/** Frame tab text: 11/600; guard text 11/500. */
export const FRAME_OP_SIZE = 11;
export const FRAME_LABEL_SIZE = 11;
const FRAME_TAB_H = 20;
const FRAME_PAD = 14;
/** Gap between neighbouring heads, and the room a message label wants on each side. */
const HEAD_GAP = 44;
const LABEL_SIDE = 14;
/** An activation bar is 10 wide; nested bars step 5 to the right. */
export const BAR_W = 10;
const BAR_STEP = 5;
/** A self message's loop: 28 out, 20 down. */
const LOOP_W = 28;
const LOOP_H = 20;
/** Room around participant boxes (groups) and the header band their title sits in. */
const BOX_PAD = 12;
const BOX_HEAD = 36;
/** Lifelines longer than this get the heads drawn again at the bottom (unless `mirror on|off` says otherwise). */
const MIRROR_AFTER = 440;
export const BADGE_R = 8;

/** A message label's lines: wrapped at 240 px, or at `width` (the room between its lifelines) when that's wider. */
export function messageLines(label: string | undefined, width = MSG_WRAP): string[] {
  return label ? wrapText(label, MSG_SIZE, Math.max(MSG_WRAP, width)) : [];
}

const widthOf = (lines: string[], size: number) => Math.max(0, ...lines.map((l) => textWidth(l, size)));

export function noteLines(text: string, maxW = NOTE_WRAP): string[] {
  return wrapText(text, NOTE_SIZE, maxW);
}

interface Bar {
  start: number;
  depth: number;
}

export function layoutSequence(d: Diagram): Layout {
  const seq: SequenceModel = d.sequence ?? { participants: d.nodes.map((n) => n.id), steps: [], frames: [], notes: [] };
  const sp = d.spacing;
  const order = seq.participants;
  const idx = new Map(order.map((id, i) => [id, i]));
  const byId = new Map(d.nodes.map((n) => [n.id, n]));
  const nodes = order.map((id) => byId.get(id)!) as DiagramNode[];
  const geo = nodes.map((n) => ({ ...nodeGeometry(n) }));
  // Heads drawn as boxes (rect, cylinder, queue…) share one height, so their tops and bottoms line up, as in UML
  // tools; people and icon tiles keep theirs (their label sits under the figure), aligned by the bottom.
  const boxed = nodes.map((n) => !figureNode(n) && n.shape !== 'text' && !n.height);
  const boxH = Math.max(0, ...geo.filter((_, i) => boxed[i]).map((g) => g.h));
  geo.forEach((g, i) => {
    if (boxed[i]) g.h = boxH;
  });
  const edges = new Map(d.edges.map((e) => [e.id, e]));
  const notes = new Map(seq.notes.map((n) => [n.id, n]));
  const N = nodes.length;

  // ---- Columns: x of each lifeline, the least that keeps every label and note clear of its neighbours.
  const need: Array<[number, number, number]> = [];
  const groupOf = (i: number) => nodes[i]?.parent ?? null;
  for (let i = 1; i < N; i++) {
    let gap = (geo[i - 1].w + geo[i].w) / 2 + HEAD_GAP * sp;
    if (groupOf(i - 1) !== groupOf(i)) gap += (groupOf(i - 1) ? BOX_PAD : 0) + (groupOf(i) ? BOX_PAD : 0);
    need.push([i - 1, i, gap]);
  }
  const autonumber = seq.autonumber !== undefined;
  for (const st of seq.steps) {
    if (st.type === 'message') {
      const e = edges.get(st.edge);
      if (!e) continue;
      const a = idx.get(e.from);
      const b = idx.get(e.to);
      if (a === undefined || b === undefined) continue;
      const w = widthOf(messageLines(e.label), MSG_SIZE) + (autonumber ? 2 * BADGE_R + 4 : 0);
      if (a === b) {
        if (a + 1 < N) need.push([a, a + 1, Math.max(LOOP_W + BAR_W + 16, w + BAR_W + 22)]);
      } else {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        need.push([lo, hi, w + 2 * LABEL_SIDE + BAR_W]);
        // A created participant's head sits on the arrow: keep it clear of the label.
        if (flag(e.attrs, 'create')) need.push([lo, hi, w + 2 * LABEL_SIDE + geo[b].w / 2]);
      }
    } else if (st.type === 'note') {
      const n = notes.get(st.note);
      if (!n) continue;
      const ids = n.participants.map((p) => idx.get(p)).filter((x): x is number => x !== undefined);
      if (!ids.length) continue;
      const w = widthOf(noteLines(n.text), NOTE_SIZE) + 2 * NOTE_PAD_X;
      const lo = Math.min(...ids);
      const hi = Math.max(...ids);
      if (n.position === 'right of') {
        if (lo + 1 < N) need.push([lo, lo + 1, w + 2 * LABEL_SIDE]);
      } else if (n.position === 'left of') {
        if (lo > 0) need.push([lo - 1, lo, w + 2 * LABEL_SIDE]);
      } else if (lo === hi) {
        if (lo > 0) need.push([lo - 1, lo, w / 2 + LABEL_SIDE]);
        if (lo + 1 < N) need.push([lo, lo + 1, w / 2 + LABEL_SIDE]);
      } else if (w > 2 * 20) need.push([lo, hi, w - 2 * 20]);
    }
  }
  // Boxes as wide as their titles.
  for (const g of d.groups) {
    const members = order.map((id, i) => (byId.get(id)?.parent === g.id ? i : -1)).filter((i) => i >= 0);
    if (!members.length) continue;
    const lo = members[0];
    const hi = members[members.length - 1];
    const tw = textWidth(g.label, 12, true) + 2 * BOX_PAD + 16;
    if (lo === hi) {
      const half = tw / 2 - geo[lo].w / 2 - BOX_PAD;
      if (half > 0) {
        if (lo > 0) need.push([lo - 1, lo, (geo[lo - 1].w + geo[lo].w) / 2 + HEAD_GAP * sp + 2 * BOX_PAD + half]);
        if (lo + 1 < N) need.push([lo, lo + 1, (geo[lo + 1].w + geo[lo].w) / 2 + HEAD_GAP * sp + 2 * BOX_PAD + half]);
      }
    } else {
      const span = tw - geo[lo].w / 2 - geo[hi].w / 2 - 2 * BOX_PAD;
      if (span > 0) need.push([lo, hi, span]);
    }
  }
  const xs: number[] = [];
  const left0 = (groupOf(0) ? BOX_PAD : 0) + (geo[0]?.w ?? 0) / 2;
  for (let j = 0; j < N; j++) {
    let x = j === 0 ? left0 : -Infinity;
    for (const [a, b, dist] of need) if (b === j) x = Math.max(x, xs[a] + dist);
    xs.push(Math.round(x));
  }
  const cx = (id: string) => xs[idx.get(id)!];

  // ---- Heads at the top, bottoms aligned (created participants wait for their message).
  const createdAt = new Set<string>();
  for (const st of seq.steps)
    if (st.type === 'message') {
      const e = edges.get(st.edge);
      if (e && flag(e.attrs, 'create') && e.from !== e.to) createdAt.add(e.to);
    }
  const headTop = d.groups.length ? BOX_HEAD : 0;
  const headH = Math.max(0, ...nodes.map((n, i) => (createdAt.has(n.id) ? 0 : geo[i].h)));
  const headBottom = headTop + headH;
  const nodeBoxes: Record<string, Box> = {};
  const lifeStart: Record<string, number> = {};
  nodes.forEach((n, i) => {
    if (createdAt.has(n.id)) return;
    nodeBoxes[n.id] = { x: xs[i] - geo[i].w / 2, y: headBottom - geo[i].h, w: geo[i].w, h: geo[i].h };
    lifeStart[n.id] = headBottom;
  });

  // ---- Rows.
  const extras: Required<Pick<LayoutExtras, 'lines' | 'bars' | 'frames' | 'notes' | 'copies' | 'badges'>> = {
    lines: [],
    bars: [],
    frames: [],
    notes: [],
    copies: [],
    badges: [],
  };
  const routes: Record<string, EdgeRoute> = {};
  const open = new Map<string, Bar[]>();
  const lifeEnd: Record<string, number> = {};
  let barSeq = 0;
  const bars = (id: string) => open.get(id) ?? [];
  const startBar = (id: string, y: number) => {
    const list = bars(id);
    list.push({ start: y, depth: list.length });
    open.set(id, list);
  };
  const endBar = (id: string, y: number) => {
    const b = bars(id).pop();
    if (!b || !idx.has(id)) return;
    const x = cx(id) - BAR_W / 2 + b.depth * BAR_STEP;
    extras.bars.push({ id: `bar${++barSeq}`, owner: id, box: { x, y: b.start, w: BAR_W, h: Math.max(8, y - b.start) } });
  };
  /** Where a message leaves or reaches a lifeline, given its active bars and the side the other end is on. */
  const port = (id: string, towardsRight: boolean) => {
    const list = bars(id);
    const x = cx(id);
    if (!list.length) return x;
    const top = list[list.length - 1];
    const left = x - BAR_W / 2 + top.depth * BAR_STEP;
    return towardsRight ? left + BAR_W : left;
  };

  interface OpenFrame {
    id: string;
    top: number;
    x0: number;
    x1: number;
    dividers: { y: number; label?: string }[];
    /** How many bars each participant had when the frame started; every section starts from that. */
    depth: Map<string, number>;
  }
  const frames = new Map(seq.frames.map((f) => [f.id, f]));
  const frameStack: OpenFrame[] = [];
  /**
   * The message just drawn (activate/deactivate lines right after it don't reset it): an `activate x` line after a
   * message to x starts x's bar at that arrow, as [activate] on the message does, and `deactivate x` after a message
   * from x ends it there.
   */
  let lastMsg: { id: string; from: string; to: string; y: number; towardsRight: boolean } | null = null;
  const extend = (x0: number, x1: number) => {
    for (const f of frameStack) {
      f.x0 = Math.min(f.x0, x0);
      f.x1 = Math.max(f.x1, x1);
    }
  };

  let y = headBottom + 18 * sp;
  let number = seq.autonumber ?? 1;
  const rowGap = 14 * sp;
  for (const st of seq.steps) {
    if (st.type === 'message') {
      const e = edges.get(st.edge);
      if (!e || !idx.has(e.from) || !idx.has(e.to)) continue;
      const xa = cx(e.from);
      const xb = cx(e.to);
      const lines = messageLines(e.label, Math.abs(xb - xa) - 2 * LABEL_SIDE - BAR_W - (autonumber ? 2 * BADGE_R + 4 : 0));
      const lw = widthOf(lines, MSG_SIZE);
      const lh = lines.length * MSG_LINE;
      if (e.from === e.to) {
        const y0 = y + lh + (lh ? 4 : 2);
        const sx = port(e.from, true);
        const loopX = sx + LOOP_W;
        if (flag(e.attrs, 'deactivate')) endBar(e.from, y0 + LOOP_H);
        if (flag(e.attrs, 'activate')) startBar(e.to, y0 + LOOP_H);
        const ex = port(e.to, true);
        const badge = autonumber ? 2 * BADGE_R + 4 : 0;
        const label: Box = { x: sx + 6 + badge, y, w: lw, h: lh };
        routes[e.id] = {
          points: [
            { x: sx, y: y0 },
            { x: loopX, y: y0 },
            { x: loopX, y: y0 + LOOP_H },
            { x: ex, y: y0 + LOOP_H },
          ],
          ...(lh ? { label } : {}),
        };
        if (autonumber) extras.badges.push({ owner: e.id, at: { x: sx + 6 + BADGE_R, y: y + Math.max(lh, MSG_LINE) / 2 }, text: String(number++) });
        extend(xa, Math.max(loopX, label.x + lw) + 4);
        y = y0 + LOOP_H + rowGap;
        lastMsg = { id: e.id, from: e.from, to: e.to, y: y0 + LOOP_H, towardsRight: true };
        continue;
      }
      const right = xb > xa;
      const arrowY = y + lh + (lh ? 5 : 2);
      const sx = port(e.from, right);
      if (flag(e.attrs, 'deactivate')) endBar(e.from, arrowY);
      let ex: number;
      let after = arrowY + rowGap;
      if (flag(e.attrs, 'create') && !nodeBoxes[e.to]) {
        const g = geo[idx.get(e.to)!];
        const box = { x: xb - g.w / 2, y: arrowY - g.h / 2, w: g.w, h: g.h };
        nodeBoxes[e.to] = box;
        lifeStart[e.to] = box.y + box.h;
        ex = right ? box.x : box.x + box.w;
        after = Math.max(after, box.y + box.h + rowGap);
        if (flag(e.attrs, 'activate')) startBar(e.to, box.y + box.h);
      } else {
        if (flag(e.attrs, 'activate')) startBar(e.to, arrowY);
        ex = port(e.to, !right);
      }
      if (flag(e.attrs, 'destroy') && lifeEnd[e.to] === undefined) {
        while (bars(e.to).length) endBar(e.to, arrowY);
        lifeEnd[e.to] = arrowY;
      }
      const mid = (sx + ex) / 2;
      const badge = autonumber ? 2 * BADGE_R + 4 : 0;
      const label: Box = { x: mid - lw / 2 + (right ? badge / 2 : -badge / 2), y, w: lw, h: lh };
      routes[e.id] = { points: [{ x: sx, y: arrowY }, { x: ex, y: arrowY }], ...(lh ? { label } : {}) };
      if (autonumber) extras.badges.push({ owner: e.id, at: { x: sx + (right ? BADGE_R + 2 : -BADGE_R - 2), y: arrowY }, text: String(number++) });
      extend(Math.min(xa, xb), Math.max(xa, xb));
      if (lh) extend(label.x, label.x + label.w);
      y = after;
      lastMsg = flag(e.attrs, 'create') ? null : { id: e.id, from: e.from, to: e.to, y: arrowY, towardsRight: !right };
    } else if (st.type === 'note') {
      lastMsg = null;
      const n = notes.get(st.note);
      if (!n) continue;
      const ids = n.participants.filter((p) => idx.has(p));
      if (!ids.length) continue;
      const centers = ids.map(cx);
      const lo = Math.min(...centers);
      const hi = Math.max(...centers);
      const span = n.position === 'over' && ids.length > 1 ? hi - lo + 40 : 0;
      const lines = noteLines(n.text, Math.max(NOTE_WRAP, span - 2 * NOTE_PAD_X));
      const w = Math.max(widthOf(lines, NOTE_SIZE) + 2 * NOTE_PAD_X, span, 48);
      const h = lines.length * NOTE_LINE + 2 * NOTE_PAD_Y;
      const top = y + 2;
      let x: number;
      if (n.position === 'right of') x = port(ids[0], true) + 8;
      else if (n.position === 'left of') x = port(ids[0], false) - 8 - w;
      else x = (lo + hi) / 2 - w / 2;
      const box = { x, y: top, w, h };
      extras.notes.push({ id: n.id, box, lines, ...(n.color ? { color: n.color } : {}) });
      extend(box.x, box.x + box.w);
      y = top + h + rowGap;
    } else if (st.type === 'activate') {
      if (!idx.has(st.participant)) continue;
      if (lastMsg && lastMsg.to === st.participant && lifeEnd[st.participant] === undefined) {
        startBar(st.participant, lastMsg.y);
        // The arrow now ends at the new bar's edge.
        const pts = routes[lastMsg.id]?.points;
        if (pts) pts[pts.length - 1] = { x: port(st.participant, lastMsg.towardsRight), y: lastMsg.y };
      } else startBar(st.participant, y);
    } else if (st.type === 'deactivate') {
      if (!idx.has(st.participant)) continue;
      endBar(st.participant, lastMsg && lastMsg.from === st.participant ? lastMsg.y : y - rowGap + 6);
    } else if (st.type === 'frame') {
      lastMsg = null;
      frameStack.push({ id: st.frame, top: y, x0: Infinity, x1: -Infinity, dividers: [], depth: new Map(order.map((id) => [id, bars(id).length])) });
      y += FRAME_TAB_H + 12 * sp;
    } else if (st.type === 'branch') {
      lastMsg = null;
      const f = frameStack[frameStack.length - 1];
      const branch = frames.get(st.frame)?.branches[st.index - 1];
      if (f) {
        const dy = y - 4;
        f.dividers.push({ y: dy, ...(branch?.label ? { label: branch.label } : {}) });
        // A new section starts from the activations the frame started with: bars opened in the last section end at
        // the divider, and bars it ended go on again below it.
        for (const id of order) {
          const want = f.depth.get(id) ?? 0;
          while (bars(id).length > want) endBar(id, dy);
          while (bars(id).length < want && lifeEnd[id] === undefined) startBar(id, dy);
        }
      }
      y += 22 + 4 * sp;
    } else if (st.type === 'end') {
      lastMsg = null;
      const f = frameStack.pop();
      const meta = frames.get(st.frame);
      if (!f || !meta) continue;
      if (f.x0 === Infinity) {
        f.x0 = xs[0] ?? 0;
        f.x1 = xs[N - 1] ?? 160;
      }
      const opW = textWidth(meta.op, FRAME_OP_SIZE, true) + 16;
      const guard = meta.label ? textWidth(`[${meta.label}]`, FRAME_LABEL_SIZE) + 12 : 0;
      const dividerW = Math.max(0, ...f.dividers.map((dv) => (dv.label ? textWidth(`[${dv.label}]`, FRAME_LABEL_SIZE) + 20 : 0)));
      const x0 = f.x0 - FRAME_PAD;
      let x1 = f.x1 + FRAME_PAD;
      x1 = Math.max(x1, x0 + opW + guard + 12, x0 + dividerW);
      // Room below the tab or the last divider's guard, even for an empty (last) section.
      const floor = (f.dividers.length ? f.dividers[f.dividers.length - 1].y + 22 : f.top + FRAME_TAB_H) + 8;
      const bottom = Math.max(y - rowGap + 10, floor);
      const box = { x: x0, y: f.top, w: x1 - x0, h: bottom - f.top };
      extras.frames.push({
        id: meta.id,
        op: meta.op,
        ...(meta.label ? { label: meta.label } : {}),
        box,
        tab: { x: x0, y: f.top, w: opW, h: FRAME_TAB_H },
        dividers: f.dividers,
        ...(meta.color ? { color: meta.color } : {}),
      });
      extend(box.x, box.x + box.w);
      y = bottom + rowGap;
    }
  }
  // Activations still open run to the end.
  const foot = y + 6;
  for (const id of order) while (bars(id).length) endBar(id, Math.min(foot - 6, lifeEnd[id] ?? Infinity));

  // ---- Lifelines and the heads again at the bottom.
  const mirror = seq.mirror ?? foot - headBottom > MIRROR_AFTER;
  for (const n of nodes) {
    const box = nodeBoxes[n.id];
    if (!box) {
      // A [create] message that never came (removed, or on a self message): draw the head at the top after all.
      const i = idx.get(n.id)!;
      nodeBoxes[n.id] = { x: xs[i] - geo[i].w / 2, y: headBottom - geo[i].h, w: geo[i].w, h: geo[i].h };
      lifeStart[n.id] = headBottom;
    }
    const end = lifeEnd[n.id];
    const x = cx(n.id);
    extras.lines.push({
      id: `life-${n.id}`,
      owner: n.id,
      points: [
        { x, y: lifeStart[n.id] },
        { x, y: end ?? foot },
      ],
      dashed: true,
      ...(end !== undefined ? { end: 'cross' as const } : {}),
    });
    if (mirror && end === undefined) {
      const b = nodeBoxes[n.id];
      extras.copies.push({ id: `${n.id}~foot`, owner: n.id, box: { x: b.x, y: foot, w: b.w, h: b.h } });
    }
  }
  // Bars are drawn outermost first.
  extras.bars.sort((a, b) => a.box.x - b.box.x || a.box.y - b.box.y);

  // ---- Boxes around their members.
  const groups: Record<string, Box> = {};
  const bottom = Math.max(foot, ...extras.copies.map((c) => c.box.y + c.box.h));
  for (const g of d.groups) {
    const members = nodes.filter((n) => n.parent === g.id).map((n) => nodeBoxes[n.id]);
    if (!members.length) continue;
    const x0 = Math.min(...members.map((b) => b.x)) - BOX_PAD;
    const x1 = Math.max(...members.map((b) => b.x + b.w)) + BOX_PAD;
    const tw = textWidth(g.label, 12, true) + 2 * BOX_PAD + 16;
    const w = Math.max(x1 - x0, tw);
    const cxm = (x0 + x1) / 2;
    groups[g.id] = { x: Math.round(cxm - w / 2), y: 0, w: Math.round(w), h: Math.round(bottom + BOX_PAD) };
  }

  const layout: Layout = { width: 0, height: 0, nodes: nodeBoxes, groups, edges: routes, extras };
  return layout;
}

/** Points of every extra, for bounds. */
export function extrasBoxes(x: LayoutExtras): Box[] {
  const out: Box[] = [];
  const pt = (p: Point): Box => ({ x: p.x, y: p.y, w: 0, h: 0 });
  for (const l of x.lines ?? []) out.push(...l.points.map(pt));
  for (const b of x.bars ?? []) out.push(b.box);
  for (const f of x.frames ?? []) out.push(f.box);
  for (const n of x.notes ?? []) out.push(n.box);
  for (const c of x.copies ?? []) out.push(c.box);
  for (const b of x.badges ?? []) out.push({ x: b.at.x - BADGE_R, y: b.at.y - BADGE_R, w: 2 * BADGE_R, h: 2 * BADGE_R });
  return out;
}
