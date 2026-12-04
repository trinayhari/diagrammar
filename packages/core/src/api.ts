import { parse } from './parser.js';
import { describeSequence } from './sequence/describe.js';
import { layoutDiagram } from './layout.js';
import { renderSvg, type RenderOptions } from './render.js';
import type { Diagnostic, Diagram, Layout } from './types.js';
import { printBodyRow, printCardinality } from './table.js';

export interface RenderResult {
  svg: string;
  diagram: Diagram;
  layout: Layout;
  diagnostics: Diagnostic[];
  missingIcons: string[];
}

/** Parse, lay out and render Diagrammar source to SVG. Never throws on bad source: errors are in diagnostics. */
export async function render(source: string, opts: RenderOptions = {}): Promise<RenderResult> {
  const { diagram } = parse(source);
  const layout = await layoutDiagram(diagram);
  const missing = new Set<string>();
  const svg = renderSvg(diagram, layout, {
    ...opts,
    onMissingIcon: (name, nodeId) => {
      missing.add(name);
      opts.onMissingIcon?.(name, nodeId);
    },
  });
  const diagnostics = [...diagram.diagnostics];
  for (const name of missing) {
    const node = diagram.nodes.find((n) => n.icon === name) ?? diagram.groups.find((g) => g.icon === name);
    diagnostics.push({
      severity: 'warning',
      line: node?.line ?? 1,
      col: 1,
      message: name ? `Unknown icon "${name}"` : 'Icon node without an icon name',
      hint: 'Find icon names with the search_icons tool, e.g. aws:lambda, azure:functions or lucide:database.',
    });
  }
  return { svg, diagram, layout, diagnostics, missingIcons: [...missing] };
}

export function formatDiagnostics(diags: Diagnostic[]): string {
  return diags
    .map((d) => `${d.severity === 'error' ? 'Error' : 'Warning'} on line ${d.line}${d.col > 1 ? `:${d.col}` : ''}: ${d.message}${d.hint ? ` (${d.hint})` : ''}`)
    .join('\n');
}

/** Compact, agent-friendly summary of a diagram's structure. */
export function describe(d: Diagram): string {
  if (d.kind === 'sequence') return describeSequence(d);
  const lines: string[] = [];
  // One line per item: multi-line labels are shown with \n, as they're written in the source.
  const q = (s: string) => s.replace(/\n/g, '\\n');
  if (d.title) lines.push(`Title: ${d.title}`);
  if (d.kind === 'mindmap') lines.push(`Kind: mindmap, theme: ${d.theme}`);
  else lines.push(`${d.kind !== 'graph' ? `Kind: ${d.kind}, direction` : 'Direction'}: ${d.direction}, theme: ${d.theme}`);
  const inGroup = (parent: string | null, depth: number) => {
    for (const g of d.groups.filter((x) => x.parent === parent)) {
      lines.push(`${'  '.repeat(depth)}${g.lane ? 'lane' : 'group'} ${g.id} "${q(g.label)}"${g.kind && d.kind === 'c4' ? ` (${g.kind})` : ''}`);
      inGroup(g.id, depth + 1);
    }
    for (const n of d.nodes.filter((x) => x.parent === parent)) {
      if (n.shape === 'class') {
        // A class: its stereotype and members as they're written.
        const extra = [n.stereotype ?? '', n.icon ? `icon ${n.icon}` : '', d.positions[n.id] ? 'pinned' : ''].filter(Boolean).join(', ');
        const rows = n.rows ?? [];
        lines.push(`${'  '.repeat(depth)}class ${n.id} "${q(n.label)}"${extra ? ` (${extra})` : ''}${rows.length ? ':' : ' (no members)'}`);
        for (const r of rows) lines.push(`${'  '.repeat(depth + 1)}${q(printBodyRow(r, d.kind))}`);
        continue;
      }
      if (n.rows && n.shape !== 'table') {
        // A state with activity lines (entry / exit / do).
        const extra = [n.shape !== 'rounded' ? n.shape : '', n.icon ? `icon ${n.icon}` : '', d.positions[n.id] ? 'pinned' : ''].filter(Boolean).join(', ');
        lines.push(`${'  '.repeat(depth)}node ${n.id} "${q(n.label)}"${extra ? ` (${extra})` : ''}:`);
        for (const r of n.rows) lines.push(`${'  '.repeat(depth + 1)}${q(printBodyRow(r, d.kind))}`);
        continue;
      }
      if (d.kind === 'state' && (n.shape === 'start' || n.shape === 'final')) {
        // `[*]`: written as [*] in edges, listed so edge ends resolve.
        lines.push(`${'  '.repeat(depth)}${n.shape} ${n.id} ([*]${n.parent ? ` in ${n.parent}` : ''})`);
        continue;
      }
      if (n.rows) {
        // A table: its rows as they're written, one per line.
        const extra = [n.icon ? `icon ${n.icon}` : '', d.positions[n.id] ? 'pinned' : ''].filter(Boolean).join(', ');
        lines.push(`${'  '.repeat(depth)}table ${n.id} "${q(n.label)}"${extra ? ` (${extra})` : ''}${n.rows.length ? ':' : ' (no rows)'}`);
        for (const r of n.rows) lines.push(`${'  '.repeat(depth + 1)}${q(printBodyRow(r, d.kind))}`);
        continue;
      }
      const c4 = n.c4 ? [`c4 ${n.c4.type}${n.c4.external ? ' (external)' : ''}`, n.c4.tech ? `tech "${q(n.c4.tech)}"` : '', n.c4.description ? `description "${q(n.c4.description)}"` : ''] : [];
      const extra = [...c4, !n.c4 && n.shape !== 'rounded' ? n.shape : '', n.icon ? `icon ${n.icon}` : '', d.positions[n.id] ? 'pinned' : ''].filter(Boolean).join(', ');
      lines.push(`${'  '.repeat(depth)}node ${n.id} "${q(n.label)}"${extra ? ` (${extra})` : ''}`);
    }
  };
  if (d.kind === 'mindmap') {
    // A mind map is its outline: one topic per line, indented under its parent, with its id.
    const kids = new Map<string | null, typeof d.nodes>();
    for (const n of d.nodes) if (n.topic) kids.set(n.topic.parent, [...(kids.get(n.topic.parent) ?? []), n]);
    lines.push(`Topics (${d.nodes.length}), as the outline (id "text"):`);
    const visit = (parent: string | null, depth: number) => {
      for (const n of kids.get(parent) ?? []) {
        const extra = [n.attrs.shape ? n.shape : '', n.color ? `color ${n.color}` : '', n.icon ? `icon ${n.icon}` : ''].filter(Boolean).join(', ');
        lines.push(`${'  '.repeat(depth + 1)}${n.id} "${q(n.label)}"${extra ? ` (${extra})` : ''}`);
        if (depth < 64) visit(n.id, depth + 1);
      }
    };
    visit(null, 0);
    return lines.join('\n');
  }
  if (d.kind === 'activity') lines.push(`Steps (${d.nodes.length}) by lane (${d.groups.filter((g) => g.lane).length}):`);
  else lines.push(`Nodes (${d.nodes.length}) and groups (${d.groups.length}):`);
  inGroup(null, 1);
  lines.push(`Edges (${d.edges.length}):`);
  for (const e of d.edges) {
    const card = printCardinality(e.arrowStart, e.arrowEnd);
    const ends = [e.fromLabel ? `from "${q(e.fromLabel)}"` : '', e.toLabel ? `to "${q(e.toLabel)}"` : ''];
    const notes = [e.rel ?? '', e.style !== 'solid' && !e.rel ? e.style : '', card ? `card ${card}` : '', ...ends].filter(Boolean).join(', ');
    lines.push(`  ${e.id}${e.label ? ` "${q(e.label)}"` : ''}${e.tech ? ` [${q(e.tech)}]` : ''}${notes ? ` (${notes})` : ''}`);
  }
  return lines.join('\n');
}
