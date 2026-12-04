/**
 * Mermaid C4 interop: import C4Context / C4Container / C4Component / C4Dynamic / C4Deployment diagrams as
 * `kind c4` source, and export a C4 diagram as a Mermaid C4Context, C4Container or C4Component diagram.
 */
import type { C4Type, Diagram, DiagramGroup, DiagramNode } from '../types.js';
import type { ImportResult } from './common.js';
import { isValidId, printAttrs, printEdge, printLabel } from '../edits.js';
import type { ArrowOp } from '../parser.js';

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

interface ElementMacro {
  type: C4Type;
  external: boolean;
  /** Whether the third argument is the technology (containers and components) or the description. */
  techn: boolean;
}

const ELEMENTS: Record<string, ElementMacro> = {};
for (const [base, type, techn] of [
  ['Person', 'person', false],
  ['System', 'system', false],
  ['SystemDb', 'system-db', false],
  ['SystemQueue', 'system-queue', false],
  ['Container', 'container', true],
  ['ContainerDb', 'container-db', true],
  ['ContainerQueue', 'container-queue', true],
  ['Component', 'component', true],
  ['ComponentDb', 'component-db', true],
  ['ComponentQueue', 'component-queue', true],
] as Array<[string, C4Type, boolean]>) {
  ELEMENTS[base] = { type, external: false, techn };
  ELEMENTS[`${base}_Ext`] = { type, external: true, techn };
}

const BOUNDARIES: Record<string, string | undefined> = {
  Boundary: undefined,
  Enterprise_Boundary: 'enterprise-boundary',
  System_Boundary: 'system-boundary',
  Container_Boundary: 'container-boundary',
  Deployment_Node: undefined,
  Node: undefined,
  Node_L: undefined,
  Node_R: undefined,
};

const RELS: Record<string, 'fwd' | 'both' | 'back'> = {
  Rel: 'fwd',
  Rel_U: 'fwd',
  Rel_Up: 'fwd',
  Rel_D: 'fwd',
  Rel_Down: 'fwd',
  Rel_L: 'fwd',
  Rel_Left: 'fwd',
  Rel_R: 'fwd',
  Rel_Right: 'fwd',
  Rel_Neighbor: 'fwd',
  BiRel: 'both',
  BiRel_U: 'both',
  BiRel_D: 'both',
  BiRel_L: 'both',
  BiRel_R: 'both',
  Rel_Back: 'back',
  RelIndex: 'fwd',
};

/** Split a macro's arguments on commas outside quotes; `$name=value` arguments come back in `named`. */
function splitArgs(s: string): { pos: string[]; named: Record<string, string> } {
  const parts: string[] = [];
  let cur = '';
  let q = false;
  for (const ch of s) {
    if (ch === '"') q = !q;
    if (ch === ',' && !q) {
      parts.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur.trim() || parts.length) parts.push(cur);
  const pos: string[] = [];
  const named: Record<string, string> = {};
  for (const p of parts) {
    const t = p.trim();
    const m = /^\$(\w+)\s*=\s*(.*)$/.exec(t);
    const unq = (v: string) => v.trim().replace(/^"([\s\S]*)"$/, '$1').trim();
    if (m) named[m[1].toLowerCase()] = unq(m[2]);
    else pos.push(unq(t));
  }
  return { pos, named };
}

export function importMermaidC4(text: string, ctx: { title?: string }): ImportResult {
  const warnings: string[] = [];
  const skipped = new Map<string, number>();
  const lines = text.split('\n');
  const header = lines.shift()!.trim();
  let title = ctx.title;
  const ids = new Map<string, string>();
  const taken = new Set<string>();
  const idFor = (alias: string): string => {
    const known = ids.get(alias);
    if (known) return known;
    let base = alias.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'element';
    if (!/^[A-Za-z_]/.test(base)) base = `e_${base}`;
    if (!isValidId(base)) base = `${base}_`;
    let id = base;
    for (let i = 2; taken.has(id); i++) id = `${base}_${i}`;
    taken.add(id);
    ids.set(alias, id);
    return id;
  };
  const body: string[] = [];
  const rels: string[] = [];
  const declared = new Set<string>();
  const used: string[] = [];
  let depth = 0;
  for (const raw of lines) {
    const line = raw.trim().replace(/;$/, '');
    if (!line) continue;
    if (line === '}') {
      if (depth > 0) {
        depth--;
        body.push('  '.repeat(depth) + '}');
      }
      continue;
    }
    const t = /^title\s+(.+)$/.exec(line);
    if (t) {
      title ??= t[1].trim();
      continue;
    }
    const m = /^([A-Za-z_]+)\s*\(([\s\S]*)\)\s*(\{)?\s*$/.exec(line);
    if (!m) {
      if (line === '{') {
        // A boundary's brace on the line after it: open the group written on the line before.
        const last = body.length - 1;
        if (last >= 0 && body[last].endsWith(' {}')) {
          body[last] = body[last].slice(0, -1);
          depth++;
        }
        continue;
      }
      skipped.set('unreadable line', (skipped.get('unreadable line') ?? 0) + 1);
      continue;
    }
    const [, macro, argText, brace] = m;
    const { pos, named } = splitArgs(argText);
    const ind = '  '.repeat(depth);
    const el = ELEMENTS[macro];
    if (el) {
      const [alias, label = alias, third, fourth] = pos;
      if (!alias) continue;
      const tech = el.techn ? third || named.techn : named.techn;
      const description = (el.techn ? fourth : third) || named.descr;
      const attrs: Record<string, string> = { c4: el.type };
      if (tech) attrs.tech = tech;
      if (description) attrs.description = description.replace(/\s*<br\s*\/?>\s*/gi, ' ');
      if (el.external) attrs.external = 'true';
      if (named.link) attrs.link = named.link;
      const id = idFor(alias);
      declared.add(alias);
      body.push(`${ind}${id}: ${printLabel(label)} ${printAttrs(attrs)}`);
      continue;
    }
    if (macro in BOUNDARIES) {
      const [alias, label = alias, type, descr] = pos;
      const kind = BOUNDARIES[macro] ?? (/^(software\s*)?system$/i.test(type ?? '') ? 'system-boundary' : /^container$/i.test(type ?? '') ? 'container-boundary' : /^enterprise$/i.test(type ?? '') ? 'enterprise-boundary' : undefined);
      const shown = macro.startsWith('Node') || macro === 'Deployment_Node' ? [label, type].filter(Boolean).join(' · ') : label;
      const attrs = kind ? printAttrs({ kind }) : '';
      if (descr && (macro.startsWith('Node') || macro === 'Deployment_Node')) skipped.set('deployment node description', (skipped.get('deployment node description') ?? 0) + 1);
      if (alias) declared.add(alias);
      const head = `${ind}group ${idFor(alias ?? 'boundary')} ${JSON.stringify(shown ?? '')}${attrs ? ' ' + attrs : ''} {`;
      if (brace) {
        body.push(head);
        depth++;
      } else body.push(head + '}');
      continue;
    }
    const rel = RELS[macro];
    if (rel) {
      const args = macro === 'RelIndex' ? pos.slice(1) : pos;
      const [from, to, label, techn] = args;
      if (!from || !to) continue;
      const op: ArrowOp = rel === 'both' ? '<->' : '->';
      const [a, b] = rel === 'back' ? [to, from] : [from, to];
      const tech = techn || named.techn;
      used.push(a, b);
      rels.push(printEdge([[idFor(a)], [idFor(b)]], [op], label || undefined, tech ? { tech } : {}));
      continue;
    }
    skipped.set(macro, (skipped.get(macro) ?? 0) + 1);
  }
  for (const x of new Set(used)) if (!declared.has(x)) warnings.push(`"${x}" is used in a relationship but never declared; it is drawn as a plain box.`);
  if (!body.length && !rels.length) return { source: '', warnings: [`The Mermaid ${header} diagram has no elements.`] };
  for (const [what, n] of skipped)
    warnings.push(
      /^Update|^Add|^Show|^Hide/.test(what)
        ? `Skipped ${n} ${what}() line${n > 1 ? 's' : ''} (styling and layout hints; Diagrammar lays C4 diagrams out itself).`
        : `Skipped ${n} ${what}${n > 1 ? ' lines' : ''}.`,
    );
  const out = ['kind c4'];
  if (title) out.push(`title ${JSON.stringify(title)}`);
  out.push('', ...body);
  if (rels.length) out.push('', ...rels);
  return { source: out.join('\n') + '\n', warnings: [...new Set(warnings)] };
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

const MACRO: Record<C4Type, string> = {
  person: 'Person',
  system: 'System',
  'system-db': 'SystemDb',
  'system-queue': 'SystemQueue',
  container: 'Container',
  'container-db': 'ContainerDb',
  'container-queue': 'ContainerQueue',
  component: 'Component',
  'component-db': 'ComponentDb',
  'component-queue': 'ComponentQueue',
};

const BOUNDARY_MACRO: Record<string, string> = {
  'system-boundary': 'System_Boundary',
  'container-boundary': 'Container_Boundary',
  'enterprise-boundary': 'Enterprise_Boundary',
};

/** A Mermaid C4 string: no double quotes or line breaks inside. */
const str = (s: string | undefined) => `"${(s ?? '').replace(/"/g, "'").replace(/\s*\n\s*/g, ' ')}"`;

/** A C4 diagram as Mermaid C4 text: C4Component when it has components, C4Container with containers, else C4Context. */
export function exportMermaidC4(d: Diagram): string {
  const levels = d.nodes.map((n) => n.c4?.type.split('-')[0]);
  const header = levels.includes('component') ? 'C4Component' : levels.includes('container') ? 'C4Container' : 'C4Context';
  const out = [header];
  if (d.title) out.push(`  title ${d.title.replace(/\n/g, ' ')}`);
  const groupIds = new Set(d.groups.map((g) => g.id));
  const element = (n: DiagramNode, ind: string) => {
    const el = n.c4 ?? { type: n.shape === 'person' ? 'person' : n.shape === 'cylinder' ? 'system-db' : n.shape === 'queue' ? 'system-queue' : 'system', external: false };
    const macro = MACRO[el.type as C4Type] + (el.external ? '_Ext' : '');
    const level = el.type.split('-')[0];
    const desc = 'description' in el ? el.description : undefined;
    const tech = 'tech' in el ? el.tech : undefined;
    const args = level === 'container' || level === 'component' ? [n.id, str(n.label), str(tech), str(desc)] : [n.id, str(n.label), str(desc)];
    while (args.length > 2 && args[args.length - 1] === '""') args.pop();
    out.push(`${ind}${macro}(${args.join(', ')})`);
  };
  const group = (g: DiagramGroup, ind: string) => {
    const macro = BOUNDARY_MACRO[g.kind ?? ''] ?? 'Boundary';
    out.push(`${ind}${macro}(${g.id}, ${str(g.label)}) {`);
    for (const n of d.nodes.filter((x) => x.parent === g.id)) element(n, ind + '  ');
    for (const c of d.groups.filter((x) => x.parent === g.id)) group(c, ind + '  ');
    out.push(`${ind}}`);
  };
  for (const n of d.nodes.filter((x) => !x.parent)) element(n, '  ');
  for (const g of d.groups.filter((x) => !x.parent)) group(g, '  ');
  let skipped = 0;
  for (const e of d.edges) {
    if (groupIds.has(e.from) || groupIds.has(e.to)) {
      skipped++;
      continue;
    }
    const both = e.arrowStart !== 'none' && e.arrowEnd !== 'none';
    const args = [e.from, e.to, str(e.label), str(e.tech)];
    while (args.length > 3 && args[args.length - 1] === '""') args.pop();
    out.push(`  ${both ? 'BiRel' : 'Rel'}(${args.join(', ')})`);
  }
  if (skipped) out.push(`  %% ${skipped} relationship${skipped > 1 ? 's' : ''} to a boundary left out (Mermaid C4 connects elements only)`);
  return out.join('\n') + '\n';
}
