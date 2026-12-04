/** Kind sequence: describe()'s summary, the flow in order with every id an edit needs. */
import type { Diagram } from '../types.js';
import { flag, SEQ_EDGE_FLAGS } from './model.js';

export function describeSequence(d: Diagram): string {
  const seq = d.sequence;
  const q = (s: string) => s.replace(/\n/g, '\\n');
  const lines: string[] = [];
  if (d.title) lines.push(`Title: ${d.title}`);
  const extras = [seq?.autonumber !== undefined ? `autonumber${seq.autonumber !== 1 ? ` from ${seq.autonumber}` : ''}` : '', seq?.mirror !== undefined ? `mirror ${seq.mirror ? 'on' : 'off'}` : '']
    .filter(Boolean)
    .join(', ');
  lines.push(`Kind: sequence${extras ? ` (${extras})` : ''}, theme: ${d.theme}`);
  const order = seq?.participants ?? d.nodes.map((n) => n.id);
  lines.push(`Participants (${order.length}), left to right:`);
  for (const id of order) {
    const n = d.nodes.find((x) => x.id === id);
    if (!n) continue;
    const extra = [n.shape !== 'rounded' ? n.shape : '', n.icon ? `icon ${n.icon}` : '', n.parent ? `in ${n.parent}` : ''].filter(Boolean).join(', ');
    lines.push(`  ${n.id} "${q(n.label)}"${extra ? ` (${extra})` : ''}`);
  }
  if (d.groups.length) {
    lines.push(`Boxes (${d.groups.length}):`);
    for (const g of d.groups) lines.push(`  group ${g.id} "${q(g.label)}": ${d.nodes.filter((n) => n.parent === g.id).map((n) => n.id).join(', ')}`);
  }
  const edges = new Map(d.edges.map((e) => [e.id, e]));
  const frames = new Map((seq?.frames ?? []).map((f) => [f.id, f]));
  const notes = new Map((seq?.notes ?? []).map((n) => [n.id, n]));
  lines.push(`Flow (${d.edges.length} message${d.edges.length === 1 ? '' : 's'}, top to bottom; [n] is a message's index, from 0):`);
  let depth = 1;
  let k = 0;
  const pad = () => '  '.repeat(depth);
  for (const st of seq?.steps ?? []) {
    if (st.type === 'message') {
      const e = edges.get(st.edge);
      if (!e) continue;
      const kind = e.from === e.to ? 'self' : e.style === 'dashed' ? 'reply' : flag(e.attrs, 'async') ? 'async' : '';
      const flags = SEQ_EDGE_FLAGS.filter((f) => f !== 'async' && flag(e.attrs, f));
      lines.push(`${pad()}[${k++}] ${e.id}${e.label ? ` "${q(e.label)}"` : ''}${kind ? ` (${kind})` : ''}${flags.length ? ` [${flags.join(', ')}]` : ''}`);
    } else if (st.type === 'note') {
      const n = notes.get(st.note);
      if (n) lines.push(`${pad()}${n.id}: note ${n.position} ${n.participants.join(', ')} "${q(n.text)}"`);
    } else if (st.type === 'activate' || st.type === 'deactivate') lines.push(`${pad()}${st.type} ${st.participant}`);
    else if (st.type === 'frame') {
      const f = frames.get(st.frame);
      lines.push(`${pad()}${st.frame}: ${f?.op ?? 'frame'}${f?.label ? ` "${q(f.label)}"` : ''} {`);
      depth++;
    } else if (st.type === 'branch') {
      const f = frames.get(st.frame);
      const b = f?.branches[st.index - 1];
      lines.push(`${'  '.repeat(depth - 1)}} ${f?.op === 'par' ? 'and' : f?.op === 'critical' ? 'option' : 'else'}${b?.label ? ` "${q(b.label)}"` : ''} {`);
    } else if (st.type === 'end') {
      depth = Math.max(1, depth - 1);
      lines.push(`${pad()}}`);
    }
  }
  return lines.join('\n');
}
