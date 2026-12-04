/**
 * Kind sequence: the model built from a parsed file (participants are the diagram's nodes, in order; messages are
 * its edges, in line order), plus the checks that only make sense for sequence diagrams.
 */
import type { DirectiveStmt, Statement } from '../parser.js';
import type { Diagram, FrameOp, SequenceFrame, SequenceModel, SequenceNote, SequenceStep } from '../types.js';
import { closest, editDistance } from '../suggest.js';

export const FRAME_OPS: FrameOp[] = ['alt', 'opt', 'loop', 'par', 'break', 'critical'];

/** Message attributes that stand alone (`api -> db: insert [activate]`). */
export const SEQ_EDGE_FLAGS = ['activate', 'deactivate', 'async', 'create', 'destroy'] as const;

/** Whether a flag attribute is on: `[activate]` or `[activate: true]`. */
export function flag(attrs: Record<string, string>, name: string): boolean {
  const v = attrs[name];
  return v !== undefined && !/^(false|no|off|0)$/i.test(v.trim());
}

/** Participants left to right: the nodes' order, with each group's members together where its first member is. */
export function participantOrder(d: Diagram): string[] {
  const out: string[] = [];
  const done = new Set<string | null>();
  for (const n of d.nodes) {
    if (!n.parent) out.push(n.id);
    else if (!done.has(n.parent)) {
      done.add(n.parent);
      for (const m of d.nodes) if (m.parent === n.parent) out.push(m.id);
    }
  }
  return out;
}

type Report = (line: number, message: string, hint?: string, col?: number) => void;

function* walkAll(statements: Statement[]): Generator<Statement> {
  for (const s of statements) {
    yield s;
    if (s.kind === 'group' || s.kind === 'frame') yield* walkAll(s.body);
  }
}

const meant = (id: string, known: string[], fallback: string) => {
  const c = closest(id, known);
  return c ? `Did you mean "${c}"?` : fallback;
};

export function buildSequence(statements: Statement[], d: Diagram, directives: DirectiveStmt[], r: { err: Report; warn: Report }): SequenceModel {
  const model: SequenceModel = { participants: participantOrder(d), steps: [], frames: [], notes: [] };
  const participants = new Set(d.nodes.map((n) => n.id));
  const groupIds = new Set(d.groups.map((g) => g.id));
  const known = () => [...participants];

  for (const s of directives) {
    const v = s.value.trim().toLowerCase();
    if (s.name === 'autonumber') {
      if (v === '' || v === 'on') model.autonumber = 1;
      else if (v === 'off') delete model.autonumber;
      else if (/^\d+$/.test(v)) model.autonumber = Number(v);
      else r.err(s.line, `Invalid autonumber "${s.value}"`, 'Write "autonumber" to number messages from 1, or "autonumber 10" to start at 10.');
    } else if (s.name === 'mirror') {
      if (v === 'on') model.mirror = true;
      else if (v === 'off') model.mirror = false;
      else if (v !== 'auto') r.err(s.line, `Invalid mirror "${s.value}"`, 'Use "mirror on" (participants drawn again at the bottom), "mirror off", or leave it out (only tall diagrams).');
    }
  }
  for (const s of statements)
    if (s.kind === 'directive' && s.name === 'direction')
      r.warn(s.line, "A sequence diagram's direction is ignored", 'Participants always go left to right and time runs down; remove the direction line.');

  for (const g of d.groups)
    if (g.parent) r.err(g.line, `Group "${g.id}" is inside group "${g.parent}"`, 'Participant boxes in a sequence diagram don\'t nest: close the outer group first.');

  // Messages: replies (dashed) and async calls get an open arrow head; messages connect participants only.
  for (const e of d.edges) {
    if (!e.attrs.arrow && (e.style === 'dashed' || flag(e.attrs, 'async')) && e.arrowEnd === 'arrow') e.arrowEnd = 'open';
    for (const id of [e.from, e.to])
      if (groupIds.has(id)) r.err(e.line, `"${id}" is a group, not a participant`, 'Messages go between participants; groups only draw a box around some of them.');
  }

  // A participant only mentioned in a message, named almost like a declared one, is likely a typo.
  const declared = d.nodes.filter((n) => n.explicit).map((n) => n.id);
  for (const n of d.nodes) {
    if (n.explicit) continue;
    // Close spellings only (one or two edits), and not for short ids (a, b, db), which are often distinct on purpose.
    const near = n.id.length >= 3 ? declared.find((x) => x.length >= 3 && editDistance(x.toLowerCase(), n.id.toLowerCase()) <= (n.id.length >= 6 ? 2 : 1)) : undefined;
    if (near)
      r.warn(n.line, `"${n.id}" isn't declared, so it's a new participant`, `Did you mean "${near}"? If it's meant to be new, declare it (${n.id}: Label) to say so.`);
  }

  // Frames, notes and the order of everything.
  const opCount = new Map<string, number>();
  const usedFrameIds = new Set<string>();
  const frameStack: SequenceFrame[] = [];
  /** Activations when each open frame started: every section starts from them (alternatives, or parallel). */
  const snapshots: Map<string, number>[] = [];
  let edgeAt = 0;
  let noteCount = 0;
  const active = new Map<string, number>();
  const created = new Set<string>();
  const destroyed = new Map<string, number>();
  const seen = new Set<string>();
  const activate = (id: string) => active.set(id, (active.get(id) ?? 0) + 1);
  const deactivate = (id: string, line: number, how: string) => {
    const n = active.get(id) ?? 0;
    if (!n) r.warn(line, `"${id}" isn't active here`, `${how} ends an activation started earlier with [activate] on a message to ${id} or "activate ${id}"; remove it or add the activation.`);
    else active.set(id, n - 1);
  };
  const checkParticipant = (id: string, line: number, what: string): boolean => {
    if (participants.has(id)) return true;
    r.warn(line, `${what} names "${id}", which isn't a participant`, meant(id, known(), groupIds.has(id) ? `"${id}" is a group; name a participant inside it.` : `Declare it first (${id}: Label), or use one of: ${known().slice(0, 20).join(', ')}.`));
    return false;
  };

  const visit = (list: Statement[]) => {
    for (const s of list) {
      if (s.kind === 'edge') {
        while (edgeAt < d.edges.length && d.edges[edgeAt].line === s.line) {
          const e = d.edges[edgeAt++];
          model.steps.push({ type: 'message', edge: e.id, line: e.line });
          for (const id of [e.from, e.to]) {
            const gone = destroyed.get(id);
            if (gone !== undefined)
              r.warn(e.line, `"${id}" was destroyed on line ${gone}`, 'Move this message above the one marked [destroy], or remove [destroy].');
          }
          if (flag(e.attrs, 'create')) {
            if (seen.has(e.to)) r.warn(e.line, `"${e.to}" is already in the diagram before it is created here`, `[create] draws ${e.to} where this message reaches it; take it off, or make this the first message that involves ${e.to}.`);
            created.add(e.to);
          }
          seen.add(e.from);
          seen.add(e.to);
          if (flag(e.attrs, 'deactivate')) deactivate(e.from, e.line, '[deactivate] on a message');
          if (flag(e.attrs, 'activate')) activate(e.to);
          if (flag(e.attrs, 'destroy')) destroyed.set(e.to, e.line);
        }
      } else if (s.kind === 'frame') {
        const n = (opCount.get(s.op) ?? 0) + 1;
        opCount.set(s.op, n);
        let id = s.id ?? `${s.op}${n}`;
        if (s.id && (usedFrameIds.has(s.id) || participants.has(s.id) || groupIds.has(s.id))) {
          r.err(s.line, `Duplicate id "${s.id}"`, 'Frames, participants and groups each need a unique id.');
          id = `${s.op}${n}`;
        }
        while (usedFrameIds.has(id)) id += '_';
        usedFrameIds.add(id);
        const frame: SequenceFrame = {
          id,
          op: s.op,
          ...(s.label ? { label: s.label } : {}),
          parent: frameStack.length ? frameStack[frameStack.length - 1].id : null,
          line: s.line,
          endLine: s.endLine,
          branches: [],
          ...(s.attrs.color ? { color: s.attrs.color } : {}),
        };
        for (const k of Object.keys(s.attrs))
          if (k !== 'color') r.warn(s.line, `Unknown frame attribute "${k}"`, 'Frames take only color: alt "ok" [color: blue] {');
        model.frames.push(frame);
        model.steps.push({ type: 'frame', frame: id, line: s.line });
        frameStack.push(frame);
        snapshots.push(new Map(active));
        const before = model.steps.length;
        visit(s.body);
        frameStack.pop();
        snapshots.pop();
        if (model.steps.length === before + frame.branches.length)
          r.warn(s.line, `The ${s.op} frame is empty`, 'Put the messages it covers inside it, or remove it.');
        model.steps.push({ type: 'end', frame: id, line: s.endLine });
      } else if (s.kind === 'branch') {
        const frame = frameStack[frameStack.length - 1];
        if (!frame) continue;
        frame.branches.push({ ...(s.label ? { label: s.label } : {}), line: s.line });
        active.clear();
        for (const [k, v] of snapshots[snapshots.length - 1] ?? []) active.set(k, v);
        model.steps.push({ type: 'branch', frame: frame.id, index: frame.branches.length, line: s.line });
      } else if (s.kind === 'note') {
        // Ids count every note line, so they match the lines an edit finds (sequence/edits.ts).
        const id = `note${++noteCount}`;
        const ok = s.targets.filter((t) => checkParticipant(t, s.line, 'The note'));
        if (!ok.length) continue;
        for (const k of Object.keys(s.attrs)) if (k !== 'color') r.warn(s.line, `Unknown note attribute "${k}"`, 'Notes take only color: note over api: text [color: amber]');
        const note: SequenceNote = {
          id,
          position: s.position,
          participants: ok,
          text: s.text,
          line: s.line,
          ...(s.attrs.color ? { color: s.attrs.color } : {}),
        };
        model.notes.push(note);
        model.steps.push({ type: 'note', note: note.id, line: s.line });
      } else if (s.kind === 'activation') {
        if (!checkParticipant(s.target, s.line, `"${s.on ? 'activate' : 'deactivate'}"`)) continue;
        if (s.on) activate(s.target);
        else deactivate(s.target, s.line, `"deactivate ${s.target}"`);
        model.steps.push({ type: s.on ? 'activate' : 'deactivate', participant: s.target, line: s.line } as SequenceStep);
      } else if (s.kind === 'group') visit(s.body);
    }
  };
  visit(statements);
  return model;
}

/**
 * A nudge for graphs that are really sequence diagrams: three or more edges labelled as numbered steps ("1. GET
 * /login", "2) redirect") between a handful of nodes. Undefined otherwise. MCP adds it to create/edit reports.
 */
export function sequenceNudge(d: Diagram): string | undefined {
  if (d.kind !== 'graph' || d.nodes.length > 15) return undefined;
  // "1. GET /login", "2) redirect", "(3) code", "Step 4: cookie": a number, then words. Not "1:N" or "10.0.1.0/24".
  const step = (label: string) => {
    const m = /^\s*(?:\((\d{1,2})\)|(\d{1,2})[.)]|step\s+(\d{1,2})\b[.:)]?)\s+[A-Za-z]/i.exec(label);
    return m ? Number(m[1] ?? m[2] ?? m[3]) : undefined;
  };
  const numbered = d.edges.filter((e) => e.label && step(e.label) !== undefined);
  if (numbered.length < 3 || numbered.length < d.edges.length / 2) return undefined;
  // Steps count up in line order.
  const nums = numbered.map((e) => step(e.label!)!);
  if (nums.some((n, i) => i > 0 && n < nums[i - 1]) || new Set(nums).size < 3) return undefined;
  return `Hint: ${numbered.length} of the edges are numbered steps ("${numbered[0].label!.split('\n')[0]}"), an ordered interaction. It reads better as a sequence diagram: put "kind sequence" on the first line, write one message per line in order (\`a -> b: GET /login\`, replies as \`b ..> a: 200\`), and use "autonumber" instead of numbers in the labels. diagram_syntax {kind: "sequence"} has the syntax.`;
}
