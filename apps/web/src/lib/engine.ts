/**
 * The render pipeline: parse (sync) → ELK layout (async, in a Web Worker when available) → pins → SVG.
 * ELK runs without pinned positions and the result is cached by the diagram's layout-relevant structure,
 * so dragging, recoloring and re-pinning never re-run ELK — `applyPinned` re-routes the affected edges.
 */
import { applyPinned, groupHeader, layoutDiagram, parse, renderSvg, type Box, type Diagnostic, type Diagram, type IconData, type Layout, type ParseResult, type Point } from '@diagrammar/core';

/**
 * parse() with a small cache keyed by the source. One keystroke used to parse the same source up to three
 * times (the synchronous re-layout check, the debounced render, the cursor → selection sync): ~10 ms each
 * at 150 nodes. parse() is pure and its result is treated as immutable, so sharing it is safe.
 */
const parseCache = new Map<string, ParseResult>();
export function parseCached(source: string): ParseResult {
  let r = parseCache.get(source);
  if (r) {
    parseCache.delete(source);
    parseCache.set(source, r);
    return r;
  }
  r = parse(source);
  parseCache.set(source, r);
  if (parseCache.size > 8) parseCache.delete(parseCache.keys().next().value!);
  return r;
}

export interface View {
  source: string;
  parsed: ParseResult;
  diagram: Diagram;
  /** ELK layout before pins (cached). */
  base: Layout;
  /** Layout with pins applied. */
  layout: Layout;
}

/** Everything that affects ELK's result (not colors, styles, or pinned positions). */
export function layoutSignature(d: Diagram): string {
  // Declaration order (not the line numbers themselves, which shift with every edit above): which edges close a
  // cycle (backEdges) follows the order elements were written in.
  const order = [...d.nodes.map((n) => [n.line, n.id] as const), ...d.groups.map((g) => [g.line, g.id] as const)].sort((a, b) => a[0] - b[0]).map((x) => x[1]);
  return JSON.stringify([
    // The kind changes spacing (kind er lays tables out wider apart).
    d.kind,
    d.direction,
    d.spacing,
    order,
    // A table's rows set its size (and where its edges attach), so they're structure too; a sublabel sizes a node.
    // A C4 element's type, technology and description size it; a topic's place in the outline places it.
    d.nodes.map((n) => [n.id, n.label, n.sublabel, n.parent, n.shape, n.icon ? 1 : 0, n.width, n.height, n.rows?.map((r) => [r.name, r.type, r.pk, r.fk, r.unique, r.nullable, r.note]), n.c4 ?? 0, n.topic ?? 0]),
    // A group's kind sets its header (its title's room).
    d.groups.map((g) => [g.id, g.label, g.parent, g.kind, g.icon ? 1 : 0]),
    // Row-to-row edges attach at their rows.
    d.edges.map((e) => [e.id, e.from, e.to, e.fromRow, e.toRow, e.label, e.tech ?? 0]),
    // Sequence diagrams: the order of everything, frames, notes and the message flags shape the layout too.
    ...(d.kind === 'sequence' ? [d.kind, d.sequence, d.edges.map((e) => [e.attrs.activate, e.attrs.deactivate, e.attrs.create, e.attrs.destroy])] : []),
  ]);
}

export function cloneLayout(l: Layout): Layout {
  return {
    width: l.width,
    height: l.height,
    nodes: { ...l.nodes },
    groups: { ...l.groups },
    edges: { ...l.edges },
    ...(l.extras ? { extras: l.extras } : {}),
  };
}

type LayoutFn = (d: Diagram) => Promise<Layout>;

const WORKER_TIMEOUT_MS = 5000;

function workerLayout(): LayoutFn | null {
  if (typeof Worker === 'undefined' || typeof window === 'undefined') return null;
  let worker: Worker | null = null;
  let seq = 0;
  let failures = 0;
  const pending = new Map<number, { resolve: (l: Layout) => void; reject: (e: Error) => void }>();
  const start = () => {
    try {
      worker = new Worker(new URL('./layout.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      worker = null;
      return;
    }
    worker.addEventListener('message', (e: MessageEvent<{ __fd?: number; layout?: Layout; error?: string }>) => {
      const id = e.data?.__fd;
      if (typeof id !== 'number') return; // not ours
      const p = pending.get(id);
      if (!p) return;
      pending.delete(id);
      if (e.data.layout) p.resolve(e.data.layout);
      else p.reject(new Error(e.data.error ?? 'Layout failed'));
    });
    worker.addEventListener('error', () => restart());
  };
  const restart = () => {
    worker?.terminate();
    for (const p of pending.values()) p.reject(new Error('Layout worker restarted'));
    pending.clear();
    failures++;
    // A worker that keeps failing is given up on: layout then runs on the main thread.
    if (failures < 3) start();
    else worker = null;
  };
  start();
  if (!worker) return null;
  return (d) => {
    const w = worker;
    if (!w) return layoutDiagram(d);
    const id = ++seq;
    return new Promise<Layout>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (!pending.has(id)) return;
        restart();
      }, WORKER_TIMEOUT_MS);
      pending.set(id, {
        resolve: (l) => {
          clearTimeout(timer);
          failures = 0;
          resolve(l);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      w.postMessage({ __fd: id, diagram: d });
    }).catch(() => layoutDiagram(d));
  };
}

export class LayoutEngine {
  private cache = new Map<string, Layout>();
  private run: LayoutFn;

  constructor(useWorker = true) {
    this.run = (useWorker && workerLayout()) || layoutDiagram;
  }

  /** Lay out a source. Cached by structure, so position-only and style-only edits are instant. */
  async view(source: string): Promise<View> {
    const parsed = parseCached(source);
    const diagram = parsed.diagram;
    const sig = layoutSignature(diagram);
    let base = this.cache.get(sig);
    if (!base) {
      base = await this.run({ ...diagram, positions: {} });
      this.cache.set(sig, base);
      if (this.cache.size > 24) this.cache.delete(this.cache.keys().next().value!);
    }
    const layout = applyPinned(diagram, cloneLayout(base));
    return { source, parsed, diagram, base, layout };
  }

  /** Synchronous re-layout for a source whose structure is cached (or null): used right after canvas edits. */
  viewSync(source: string): View | null {
    const parsed = parseCached(source);
    const base = this.cache.get(layoutSignature(parsed.diagram));
    if (!base) return null;
    return { source, parsed, diagram: parsed.diagram, base, layout: applyPinned(parsed.diagram, cloneLayout(base)) };
  }
}

/**
 * Layout during a drag: pins plus the in-progress positions, with edges re-routed, no ELK. `diagram` overrides
 * the view's (a drag over another group previews the new membership: that group grows around the nodes).
 */
export function dragLayout(view: View, extra: Record<string, Point>, diagram: Diagram = view.diagram): Layout {
  return applyPinned(diagram, cloneLayout(view.base), extra);
}

export type LayoutPart = 'nodes' | 'groups' | 'edges';

const sameBox = (a: Box | undefined, b: Box | undefined) => !!a && !!b && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
function sameRoute(a: Layout['edges'][string] | undefined, b: Layout['edges'][string] | undefined) {
  if (!a || !b) return a === b;
  if (a.points.length !== b.points.length || !!a.label !== !!b.label) return false;
  if (a.label && b.label && !sameBox(a.label, b.label)) return false;
  return a.points.every((p, i) => p.x === b.points[i].x && p.y === b.points[i].y);
}

/** Ids whose geometry differs between two layouts (what a drag frame actually changes). */
export function changedIds(base: Layout, next: Layout): Record<LayoutPart, Set<string>> {
  const out: Record<LayoutPart, Set<string>> = { nodes: new Set(), groups: new Set(), edges: new Set() };
  for (const id in next.nodes) if (!sameBox(next.nodes[id], base.nodes[id])) out.nodes.add(id);
  for (const id in next.groups) if (!sameBox(next.groups[id], base.groups[id])) out.groups.add(id);
  for (const id in next.edges) if (!sameRoute(next.edges[id], base.edges[id])) out.edges.add(id);
  return out;
}

/** Icon cache shared by the preview and exports; the resolver handed to core is synchronous. */
export class IconCache {
  private data = new Map<string, IconData | null>();
  private loading = new Map<string, Promise<void>>();

  constructor(private loader: (names: string[]) => Promise<Record<string, IconData | null>>) {}

  resolver = (name: string): IconData | undefined => this.data.get(name) ?? undefined;

  has(name: string) {
    return this.data.has(name);
  }
  /** Known to be missing (the icon source answered "not found"). */
  isMissing(name: string) {
    return this.data.has(name) && this.data.get(name) === null;
  }
  /** Names in the diagram that still need fetching. */
  needed(d: Diagram): string[] {
    const out = new Set<string>();
    const ok = (name: string | undefined): name is string => !!name && !this.data.has(name) && /^[a-z0-9-]+:[a-z0-9-]+$/i.test(name);
    for (const n of [...d.nodes, ...d.groups]) if (ok(n.icon)) out.add(n.icon);
    // A group kind's corner icon (aws-cloud's logo, a VPC's tile, a subnet's lock) comes from its kind, not an attribute.
    for (const g of d.groups) {
      const name = groupHeader(g).icon?.name;
      if (ok(name)) out.add(name);
    }
    return [...out];
  }

  /** Fetch icons not cached yet. Resolves true when something new arrived. */
  async ensure(names: string[]): Promise<boolean> {
    const todo = names.filter((n) => !this.data.has(n) && !this.loading.has(n));
    const waits = names.map((n) => this.loading.get(n)).filter(Boolean) as Promise<void>[];
    if (todo.length) {
      const p = this.loader(todo).then((res) => {
        for (const [k, v] of Object.entries(res)) this.data.set(k, v);
        for (const n of todo) this.loading.delete(n);
      });
      for (const n of todo) this.loading.set(n, p);
      waits.push(p.catch(() => {}));
    }
    if (!waits.length) return false;
    await Promise.all(waits);
    return true;
  }
}

// (Its own import, apart from the one above, so it merges cleanly with changes to that line.)
import { placeholderNotice } from '@diagrammar/core';

/** Diagnostics for the editor: the parser's, icons the icon source says don't exist, and placeholder notes. */
export function viewDiagnostics(d: Diagram, icons: IconCache): Diagnostic[] {
  const out = [...d.diagnostics];
  for (const n of d.nodes) {
    if (n.shape === 'icon' && !n.icon && n.attrs.shape === 'icon')
      out.push({ severity: 'warning', line: n.line, col: 1, message: `Icon node "${n.id}" has no icon`, hint: 'Add [icon: prefix:name], e.g. [icon: aws:lambda].' });
    if (n.icon && (icons.isMissing(n.icon) || !/^[a-z0-9-]+:[a-z0-9-]+$/i.test(n.icon)))
      out.push({
        severity: 'warning',
        line: n.line,
        col: 1,
        message: `Unknown icon "${n.icon}"`,
        hint: /:/.test(n.icon) ? 'Search icons with the icon picker, e.g. aws:lambda, azure:functions or lucide:database.' : 'Icon names look like prefix:name, e.g. lucide:database.',
      });
  }
  // AWS and Google Cloud icons that aren't here (no server, or its download failed) draw as placeholders: say why once.
  const notes = new Set<string>();
  for (const n of [...d.nodes, ...d.groups]) {
    const note = n.icon ? placeholderNotice(icons.resolver(n.icon)) : undefined;
    if (!note || notes.has(note)) continue;
    notes.add(note);
    out.push({ severity: 'warning', line: n.line, col: 1, message: `${n.icon} is drawn as a placeholder`, hint: note });
  }
  return out.sort((a, b) => a.line - b.line || a.col - b.col);
}

/**
 * The theme the editor draws a diagram in: the one its `theme` directive names, else the app's appearance
 * (`dark` in dark mode, `default` in light). Exports don't use this: they keep the diagram's own theme.
 */
export function displayTheme(diagram: Pick<Diagram, 'theme' | 'themeSet'>, appDark: boolean): string {
  return diagram.themeSet ? diagram.theme : appDark ? 'dark' : 'default';
}

/** SVG for the preview (no background: the canvas paints the theme's background) and exports. */
export function svgFor(view: { diagram: Diagram; layout: Layout }, icons: IconCache, opts: { theme?: string; background?: boolean; padding?: number } = {}) {
  return renderSvg(view.diagram, view.layout, { icons: icons.resolver, theme: opts.theme, background: opts.background ?? true, padding: opts.padding });
}
