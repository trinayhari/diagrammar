/**
 * Turn an imported flowchart (Diagrammar source from the Mermaid, draw.io or DOT importer) into an activity
 * diagram: its top-level groups (subgraphs, swimlanes, clusters) become lanes. Only on request (`kind: "activity"`
 * when importing): a flowchart's groups are often tiers or regions, not roles.
 */
import { parse, stripTrailingComment, walk, type GroupStmt, type Statement } from '../parser.js';
import { printNode } from '../edits.js';
import type { ImportResult } from './common.js';

const START_WORDS = /^(start|begin|initial|entry)$/i;
const END_WORDS = /^(end|stop|done|finish|final|exit)$/i;

export function toActivity(res: ImportResult): ImportResult {
  if (!res.source.trim()) return res;
  const { statements, diagram, lines } = parse(res.source);
  const out = lines.slice();
  const warnings = [...res.warnings];
  const drop = new Set<number>();
  const groups = statements.filter((s): s is GroupStmt => s.kind === 'group');
  if (!groups.length) warnings.push('The diagram has no subgraphs (groups) to turn into lanes; it was imported as an activity diagram without lanes.');

  // Top-level groups become lanes; groups inside them are unwrapped (lanes don't nest), keeping their members.
  let unwrapped = 0;
  for (const g of groups) {
    out[g.line - 1] = out[g.line - 1].replace(/^(\s*)group\b/, '$1lane');
    for (const s of walk(g.body)) {
      if (s.kind !== 'group') continue;
      unwrapped++;
      drop.add(s.line);
      if (s.endLine !== s.line) drop.add(s.endLine);
    }
  }
  if (unwrapped) warnings.push(`Lanes don't nest: ${unwrapped} subgraph${unwrapped > 1 ? 's' : ''} inside others were unwrapped, and their steps kept in the outer lane.`);

  // Start and end: circles at the ends of the flow (Mermaid's (( )) start/stop circles), and nodes named so.
  const ins = new Set(diagram.edges.map((e) => e.to));
  const outs = new Set(diagram.edges.map((e) => e.from));
  const marked: string[] = [];
  for (const s of walk(statements)) {
    if (s.kind !== 'node') continue;
    const n = diagram.nodes.find((x) => x.id === s.id);
    // Already a marker (read as a graph here, where markers aren't shapes, so look at what's written).
    if (!n || /^(start|initial|final|end|stop)$/i.test(s.attrs.shape ?? '')) continue;
    const round = n.shape === 'circle' || n.shape === 'ellipse' || n.shape === 'stadium';
    // The label says it ("Start", "End"), or a circle's id does: a marker draws no label, so none is lost.
    const word = (w: RegExp) => w.test(n.label.trim()) || (round && w.test(n.id) && (n.label === n.id || w.test(n.label.trim())));
    let shape: 'start' | 'final' | undefined;
    if (!ins.has(n.id) && outs.has(n.id) && word(START_WORDS)) shape = 'start';
    else if (ins.has(n.id) && !outs.has(n.id) && round && word(END_WORDS)) shape = 'final';
    if (!shape) continue;
    // Reprint the declaration with its other attributes, keeping a trailing comment after it.
    const line = out[s.line - 1];
    const code = stripTrailingComment(line.slice(s.indent.length)).replace(/[ \t]+$/, '');
    const comment = line.slice(s.indent.length + code.length).replace(/[ \t]+$/, '');
    out[s.line - 1] = s.indent + printNode(s.id, s.label, { ...s.attrs, shape }) + comment;
    marked.push(n.id);
  }
  if (marked.length) warnings.push(`Drew ${marked.join(', ')} as ${marked.length > 1 ? 'start/end markers' : 'a start/end marker'}.`);

  // Edges to a subgraph itself: lanes aren't steps, so they aren't drawn.
  const toGroups = diagram.edges.filter((e) => diagram.groups.some((g) => g.id === e.from || g.id === e.to));
  if (toGroups.length)
    warnings.push(`${toGroups.length} edge${toGroups.length > 1 ? 's' : ''} pointed at a subgraph rather than a step (${toGroups.slice(0, 3).map((e) => e.id).join(', ')}); lanes aren't steps, so point ${toGroups.length > 1 ? 'them' : 'it'} at a step in the lane with update_edge or remove_edge.`);

  // Pinned positions don't apply (activity layout is automatic).
  const layout = statements.find((s): s is Extract<Statement, { kind: 'layout' }> => s.kind === 'layout');
  if (layout) for (let l = layout.line; l <= layout.endLine; l++) drop.add(l);

  const body = out.filter((_, i) => !drop.has(i + 1));
  const text = body.join('\n').replace(/^(\s*)kind\s+\S+\s*\n/m, '');
  const source = `kind activity\n${text.replace(/^\n+/, '')}`;
  return { ...res, source: normalizeIndent(source), warnings };
}

/** Indent each line two spaces per open block, as the importers write (unwrapped groups' members move out a level). */
function normalizeIndent(src: string): string {
  let depth = 0;
  return src
    .split('\n')
    .map((l) => {
      const t = l.trim();
      if (!t) return '';
      if (t === '}') depth = Math.max(0, depth - 1);
      const line = '  '.repeat(depth) + t;
      if (/\{\s*$/.test(t) && !/^layout\b/.test(t)) depth++;
      return line;
    })
    .join('\n');
}
