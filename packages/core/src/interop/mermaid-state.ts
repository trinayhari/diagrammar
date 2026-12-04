/**
 * Mermaid `stateDiagram` / `stateDiagram-v2` interop: import state diagrams as `kind state` source (`[*]` start and
 * end states per composite, composite states as groups, `--` regions as region groups, choice/fork/join as flags,
 * notes as note nodes), and export `kind state` diagrams back.
 *
 * Mermaid's grammar: packages/mermaid/src/diagrams/state/parser/stateDiagram.jison.
 */
import type { Attrs, Diagram, DiagramGroup, DiagramNode } from '../types.js';
import type { MermaidExportOptions } from './mermaid.js';
import { SourceBuilder, safely, type ImportResult } from './common.js';
import { MERMAID_DIR, MERMAID_DIRECTIONS, mermaidPreamble } from './mermaid-class.js';
import { isPseudoId } from '../state.js';

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

/**
 * Import a Mermaid `stateDiagram` (or `stateDiagram-v2`) as `kind state` Diagrammar source. Called by importMermaid
 * with front matter and `%%` comments already removed; also accepts raw text. Never throws.
 */
export function importMermaidState(text: string, ctx: { title?: string } = {}): ImportResult {
  return safely('Mermaid', () => importUnsafe(text, ctx));
}

const ID = '[\\p{L}\\p{N}_$][\\p{L}\\p{N}_$.-]*|\\[\\*\\]';

interface Scope {
  /** The group statements go into (a composite, or one of its regions), or null for the top level. */
  group: string | null;
  /** The composite this scope belongs to. */
  composite: string | null;
  /** Region groups made so far, when the composite has `--` separators. */
  regions?: string[];
  /** What was written before the first `--`: moved into region 1 when one comes. */
  first?: { nodes: string[]; edges: number[]; groups: string[] };
}

function importUnsafe(text: string, ctx: { title?: string }): ImportResult {
  const warnings: string[] = [];
  const once = new Set<string>();
  const warn = (w: string) => {
    if (!once.has(w)) {
      once.add(w);
      warnings.push(w);
    }
  };
  const pre = mermaidPreamble(text, ctx.title);
  const lines = pre.src.split('\n');
  let li = 0;
  while (li < lines.length && !lines[li].trim()) li++;
  if (!/^\s*stateDiagram(-v2)?\b/.test(lines[li] ?? '')) return { source: '', warnings: ['Not a Mermaid state diagram: the text should start with "stateDiagram-v2" (or "stateDiagram").'] };
  lines[li] = (lines[li] ?? '').replace(/^\s*stateDiagram(-v2)?/, '').trim();

  const b = new SourceBuilder();
  b.kind = 'state';
  if (pre.title) b.title = pre.title;
  /** Mermaid state name → Diagrammar node or group id. */
  const ids = new Map<string, string>();
  const groupIds = new Set<string>();
  const labelled = new Set<string>();
  const stack: Scope[] = [{ group: null, composite: null }];
  const scope = () => stack[stack.length - 1];

  /** A state by its Mermaid name, declared (in the current scope) on first mention. */
  const stateOf = (name: string): string => {
    let id = ids.get(name);
    if (id) return id;
    id = b.uniqueId(name, 'state');
    ids.set(name, id);
    b.node(id, id === name ? undefined : name, {}, scope().group);
    scope().first?.nodes.push(id);
    return id;
  };
  const end = (name: string) => (name === '[*]' ? '[*]' : stateOf(name));
  const describe = (id: string, text: string) => {
    const n = b.nodes.get(id);
    if (!n) return;
    const t = text.trim();
    if (!t) return;
    if (!labelled.has(id)) {
      n.label = t;
      labelled.add(id);
    } else (n.rows ??= []).push({ name: t });
  };
  /** Open a composite state `name` (a group), making it from an existing plain state if it was one. */
  const openComposite = (name: string, label?: string) => {
    let id = ids.get(name);
    if (id && b.nodes.has(id)) {
      // Mentioned before as a plain state: it becomes the group, keeping its place.
      const n = b.nodes.get(id)!;
      b.nodes.delete(id);
      b.group(id, label ?? n.label ?? undefined, {}, n.parent);
    } else if (!id) {
      id = b.uniqueId(name, 'state');
      ids.set(name, id);
      // An id changed to stay unique (`second` beside `Second`) keeps its Mermaid name as the label.
      b.group(id, label ?? (id === name ? undefined : name), {}, scope().group);
      scope().first?.groups.push(id);
    } else if (label) b.groups.get(id)!.label = label;
    groupIds.add(id);
    stack.push({ group: id, composite: id, first: { nodes: [], edges: [], groups: [] } });
  };

  const edges: { from: string; to: string; label?: string; scope: string | null; op?: '..' }[] = [];
  let note: { target: string; side: string; lines: string[] } | null = null;
  const addNote = (target: string, textLines: string[]) => {
    const tid = stateOf(target);
    const parent = b.nodes.get(tid)?.parent ?? b.groups.get(tid)?.parent ?? null;
    const id = b.uniqueId(`${tid}_note`, 'note');
    b.node(id, textLines.join('\n').trim() || 'note', { shape: 'note' }, parent);
    edges.push({ from: id, to: tid, scope: parent, op: '..' });
  };

  for (let i = li; i < lines.length; i++) {
    const line = lines[i].trim();
    if (note) {
      if (/^end\s+note$/i.test(line)) {
        addNote(note.target, note.lines);
        note = null;
      } else note.lines.push(line);
      continue;
    }
    if (!line) continue;
    let m: RegExpExecArray | null;
    if (line === '}') {
      if (stack.length > 1) stack.pop();
      else warn('Skipped a "}" that closes nothing.');
      continue;
    }
    if (line === '--') {
      const s = scope();
      if (!s.composite) {
        warn('Skipped "--" outside a composite state (it separates concurrent regions).');
        continue;
      }
      if (!s.regions) {
        // Everything so far becomes region 1.
        const r1 = b.uniqueId(`${s.composite}_r1`, 'region');
        b.group(r1, '', {}, s.composite);
        for (const n of s.first!.nodes) {
          const node = b.nodes.get(n) ?? b.groups.get(n);
          if (node && node.parent === s.composite) node.parent = r1;
        }
        for (const g of s.first!.groups) {
          const grp = b.groups.get(g);
          if (grp && grp.parent === s.composite) grp.parent = r1;
        }
        for (const k of s.first!.edges) edges[k].scope = r1;
        s.regions = [r1];
      }
      const r = b.uniqueId(`${s.composite}_r${s.regions.length + 1}`, 'region');
      b.group(r, '', {}, s.composite);
      s.regions.push(r);
      s.group = r;
      s.first = undefined;
      continue;
    }
    if ((m = /^direction\s+(TB|TD|BT|LR|RL)\s*$/i.exec(line))) {
      if (stack.length === 1) b.direction = MERMAID_DIRECTIONS[m[1].toUpperCase()];
      else warn('Used the diagram\'s direction for composite states that set their own.');
      continue;
    }
    // `title Text` (not a state named title: `title --> a`, `title : text`).
    if ((m = /^title\s+(.+)$/.exec(line)) && !/^\s*:|-->/.test(m[1])) {
      b.title ??= m[1].trim();
      continue;
    }
    if ((m = /^(?:classDef|class|style|click)\s/.exec(line)) || /:::/.test(line)) {
      warn('Skipped Mermaid styling lines (classDef, class, style, :::).');
      if (!/:::/.test(line)) continue;
    }
    if ((m = /^note\s+(left|right)\s+of\s+(\S+)\s*:\s*(.*)$/i.exec(line))) {
      addNote(m[2], [m[3]]);
      continue;
    }
    if ((m = /^note\s+(left|right)\s+of\s+(\S+)\s*$/i.exec(line))) {
      note = { target: m[2], side: m[1], lines: [] };
      continue;
    }
    // state "Long name" as id [{]
    if ((m = new RegExp(`^state\\s+"([^"]*)"\\s+as\\s+(${ID})\\s*(\\{)?\\s*$`, 'u').exec(line))) {
      if (m[3]) openComposite(m[2], m[1]);
      else {
        const id = stateOf(m[2]);
        const n = b.nodes.get(id);
        if (n) n.label = m[1];
        labelled.add(id);
      }
      continue;
    }
    // state id as "Long name"
    if ((m = new RegExp(`^state\\s+(${ID})\\s+as\\s+"([^"]*)"\\s*(\\{)?\\s*$`, 'u').exec(line))) {
      if (m[3]) openComposite(m[1], m[2]);
      else {
        const id = stateOf(m[1]);
        const n = b.nodes.get(id);
        if (n) n.label = m[2];
        labelled.add(id);
      }
      continue;
    }
    if ((m = new RegExp(`^state\\s+(${ID})\\s*<<\\s*(choice|fork|join)\\s*>>\\s*$`, 'iu').exec(line))) {
      const id = stateOf(m[1]);
      const n = b.nodes.get(id);
      // A composite (a group here) can't also be a choice, fork or join.
      if (n) n.attrs[m[2].toLowerCase()] = 'true';
      else warn(`Skipped <<${m[2].toLowerCase()}>> on "${m[1]}": it's a composite state.`);
      continue;
    }
    if ((m = new RegExp(`^state\\s+(${ID})\\s*(?::::\\s*[\\w-]+)?\\s*\\{\\s*$`, 'u').exec(line))) {
      openComposite(m[1]);
      continue;
    }
    if ((m = new RegExp(`^state\\s+(${ID})\\s*(?::::\\s*[\\w-]+)?\\s*(?::\\s*(.*))?$`, 'u').exec(line))) {
      const id = stateOf(m[1]);
      if (m[2]) describe(id, m[2]);
      continue;
    }
    // a --> b : label
    if ((m = new RegExp(`^(${ID})(?::::[\\w-]+)?\\s*-->\\s*(${ID})(?::::[\\w-]+)?\\s*(?::\\s*(.*))?$`, 'u').exec(line))) {
      if (m[1] === '[*]' && m[2] === '[*]') {
        warnings.push(`Line ${i + 1}: "[*] --> [*]" (start straight to end) was left out; Diagrammar draws a start and a final state only with a state between them.`);
        continue;
      }
      if (m[1] === '[*]' && m[2] === '[*]') {
        warn('Skipped "[*] --> [*]": a transition from the start straight to the end draws nothing.');
        continue;
      }
      const from = end(m[1]);
      const to = end(m[2]);
      edges.push({ from, to, label: m[3]?.trim() || undefined, scope: scope().group });
      scope().first?.edges.push(edges.length - 1);
      continue;
    }
    // id : description
    if ((m = new RegExp(`^(${ID})(?::::[\\w-]+)?\\s*:\\s*(.*)$`, 'u').exec(line)) && m[1] !== '[*]') {
      describe(stateOf(m[1]), m[2]);
      continue;
    }
    if ((m = new RegExp(`^(${ID})(?::::[\\w-]+)?$`, 'u').exec(line)) && m[1] !== '[*]') {
      stateOf(m[1]);
      continue;
    }
    warn(`Skipped a line Diagrammar couldn't read: "${line.length > 80 ? line.slice(0, 77) + '…' : line}".`);
  }
  if (note) {
    addNote(note.target, note.lines);
    warn('A note was never closed with "end note".');
  }
  if (stack.length > 1) warn('A composite state was never closed with "}".');

  for (const e of edges) {
    const attrs: Attrs = {};
    b.edge(e.from, e.to, { op: e.op ?? '->', label: e.label, attrs, ...(e.scope ? { scope: e.scope } : {}) });
  }
  void groupIds;
  b.omitBareNodes = false;
  return { source: b.toString(), warnings };
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

const RESERVED = new Set(['state', 'note', 'end', 'direction', 'class', 'classdef', 'style', 'click', 'as', 'statediagram', 'title']);

/**
 * Export a state machine as a Mermaid `stateDiagram-v2`: `[*]` for the start and final pseudo-states, groups as
 * composite states (one whose only children are groups as concurrent regions, joined with `--`), choice, fork and
 * join pseudo-states as `<<choice>>`, `<<fork>>`, `<<join>>`, note nodes on a dotted line as notes, activity lines
 * as descriptions.
 */
export function exportMermaidState(diagram: Diagram, opts: MermaidExportOptions = {}): string {
  void opts;
  const out: string[] = [];
  if (diagram.title) out.push('---', `title: ${JSON.stringify(diagram.title)}`, '---');
  out.push('stateDiagram-v2');
  if (diagram.direction !== 'down') out.push(`  direction ${MERMAID_DIR[diagram.direction]}`);
  const ids = new Map<string, string>();
  const used = new Set<string>();
  const mid = (id: string) => {
    let m = ids.get(id);
    if (m) return m;
    let base = id.replace(/[^\w$]/g, '_');
    if (RESERVED.has(base.toLowerCase())) base += '_';
    m = base;
    for (let i = 2; used.has(m.toLowerCase()); i++) m = `${base}_${i}`;
    used.add(m.toLowerCase());
    ids.set(id, m);
    return m;
  };
  const pseudo = (n: DiagramNode | undefined) => !!n && (n.shape === 'start' || n.shape === 'final' || (isPseudoId(n.id) && !n.explicit));
  for (const g of diagram.groups) mid(g.id);
  for (const n of diagram.nodes) if (!pseudo(n)) mid(n.id);
  const nodeById = new Map(diagram.nodes.map((n) => [n.id, n]));
  const flat = (s: string) => s.replace(/\s*\n\s*/g, ' ').trim();

  // Notes: note nodes joined to one other node by an edge.
  const noteOf = new Map<string, { target: string; edge: string }>();
  for (const n of diagram.nodes) {
    if (n.shape !== 'note') continue;
    const es = diagram.edges.filter((e) => e.from === n.id || e.to === n.id);
    if (es.length !== 1) continue;
    const other = es[0].from === n.id ? es[0].to : es[0].from;
    if (other === n.id || nodeById.get(other)?.shape === 'note') continue;
    noteOf.set(n.id, { target: other, edge: es[0].id });
  }
  const noteEdges = new Set([...noteOf.values()].map((x) => x.edge));

  const isRegions = (g: DiagramGroup) => {
    const kids = diagram.groups.filter((x) => x.parent === g.id);
    return kids.length >= 2 && !diagram.nodes.some((n) => n.parent === g.id && !pseudo(n) && !noteOf.has(n.id));
  };
  /** The group a node or group is in, as Mermaid sees scopes (a region's composite owns `[*]` per region too). */
  const parentOf = (id: string): string | null => (nodeById.get(id) ?? diagram.groups.find((g) => g.id === id))?.parent ?? null;
  const chain = (id: string | null): (string | null)[] => {
    const c: (string | null)[] = [];
    for (let g = id; g; g = parentOf(g)) c.push(g);
    c.push(null);
    return c;
  };
  /** Where an edge is written: its pseudo-state's scope, or the innermost group holding both ends. */
  const edgeScope = (e: { from: string; to: string }): string | null => {
    for (const end of [e.from, e.to]) if (pseudo(nodeById.get(end))) return nodeById.get(end)!.parent;
    const inTo = new Set(chain(parentOf(e.to)));
    for (const g of chain(parentOf(e.from))) if (inTo.has(g)) return g;
    return null;
  };
  const edgesIn = new Map<string | null, string[]>();
  for (const e of diagram.edges) {
    if (noteEdges.has(e.id)) continue;
    const ref = (id: string) => (pseudo(nodeById.get(id)) ? '[*]' : mid(id));
    let s = `${ref(e.from)} --> ${ref(e.to)}`;
    if (e.label) s += ` : ${flat(e.label)}`;
    const sc = edgeScope(e);
    edgesIn.set(sc, [...(edgesIn.get(sc) ?? []), s]);
  }

  const stateLines = (n: DiagramNode, ind: string): string[] => {
    const id = mid(n.id);
    const lines: string[] = [];
    if (n.shape === 'choice') {
      // Mermaid draws a choice as a bare diamond (a description would turn it into a box): its label isn't exported.
      lines.push(`${ind}state ${id} <<choice>>`);
    }
    else if (n.shape === 'bar') {
      const ins = diagram.edges.filter((e) => e.to === n.id).length;
      const outs = diagram.edges.filter((e) => e.from === n.id).length;
      const join = n.attrs.join === 'true' || (n.attrs.fork !== 'true' && ins > outs);
      lines.push(`${ind}state ${id} <<${join ? 'join' : 'fork'}>>`);
    } else if (n.label && n.label !== n.id) lines.push(`${ind}state "${flat(n.label).replace(/"/g, "'")}" as ${id}`);
    else if (n.rows?.length) lines.push(`${ind}state "${flat(n.label || n.id).replace(/"/g, "'")}" as ${id}`);
    else lines.push(`${ind}${id}`);
    for (const r of n.rows ?? []) lines.push(`${ind}${id} : ${flat(r.name)}`);
    return lines;
  };
  const noteLines = (n: DiagramNode, ind: string): string[] => {
    const t = noteOf.get(n.id)!;
    const target = pseudo(nodeById.get(t.target)) ? undefined : mid(t.target);
    if (!target) return [];
    const text = n.label.split('\n');
    if (text.length === 1) return [`${ind}note right of ${target} : ${text[0]}`];
    return [`${ind}note right of ${target}`, ...text.map((l) => `${ind}  ${l}`), `${ind}end note`];
  };
  const body = (g: string | null, ind: string): string[] => {
    const lines: string[] = [];
    for (const n of diagram.nodes) if (n.parent === g && !pseudo(n) && !noteOf.has(n.id)) lines.push(...stateLines(n, ind));
    for (const x of diagram.groups) if (x.parent === g) lines.push(...composite(x, ind));
    lines.push(...(edgesIn.get(g) ?? []).map((s) => ind + s));
    for (const n of diagram.nodes) if (n.parent === g && noteOf.has(n.id)) lines.push(...noteLines(n, ind));
    return lines;
  };
  const composite = (g: DiagramGroup, ind: string): string[] => {
    const id = mid(g.id);
    const head = g.label && g.label !== g.id ? `${ind}state "${flat(g.label).replace(/"/g, "'")}" as ${id} {` : `${ind}state ${id} {`;
    const lines = [head];
    if (isRegions(g)) {
      const kids = diagram.groups.filter((x) => x.parent === g.id);
      kids.forEach((k, i) => {
        if (i) lines.push(`${ind}  --`);
        lines.push(...body(k.id, ind + '  '));
      });
      lines.push(...(edgesIn.get(g.id) ?? []).map((s) => ind + '  ' + s));
    } else lines.push(...body(g.id, ind + '  '));
    lines.push(`${ind}}`);
    return lines;
  };
  out.push(...body(null, '  '));
  return out.join('\n') + '\n';
}
