/** CodeMirror extensions for Diagrammar: autocomplete, diagnostics, the synced-selection line, color chips. */
import { autocompletion, type Completion, type CompletionResult, type CompletionSource } from '@codemirror/autocomplete';
import { setDiagnostics, type Diagnostic as CMDiagnostic } from '@codemirror/lint';
import { RangeSet, RangeSetBuilder, StateEffect, StateField, type EditorState, type StateEffectType, type Text } from '@codemirror/state';
import { Decoration, EditorView, GutterMarker, ViewPlugin, WidgetType, gutterLineClass, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { DIAGRAM_KINDS, GROUP_KINDS, GROUP_KIND_INFO, PALETTE, PALETTE_NAMES, SHAPES, THEMES, cssColor, isColor, type Diagnostic } from '@diagrammar/core';
import { completionContext } from './context';
import { parseCached } from '../engine';

const NODE_KEYS: Array<[string, string]> = [
  ['shape', 'rounded, rect, cylinder, person, diamond…'],
  ['icon', 'icon name, e.g. aws:lambda, azure:functions, logos:postgresql'],
  ['sublabel', 'second line, e.g. a version or a count'],
  ['color', 'named color or #hex'],
  ['fill', 'fill color'],
  ['stroke', 'border color'],
  ['text', 'label color'],
  ['width', 'pixels'],
  ['height', 'pixels'],
  ['note', 'tooltip text'],
  ['link', 'URL'],
];
const EDGE_KEYS: Array<[string, string]> = [
  ['style', 'solid, dashed, dotted'],
  ['color', 'named color or #hex'],
  ['thickness', 'pixels'],
  ['arrow', 'end head'],
  ['start', 'start head'],
];
const GROUP_KEYS: Array<[string, string]> = [
  ['kind', 'aws-cloud, region, vpc, private-subnet, k8s-cluster, namespace…'],
  ['icon', 'header icon, e.g. aws:group-vpc'],
  ['color', 'named color or #hex'],
  ['fill', 'fill color'],
  ['stroke', 'border color'],
];
const HEADS = ['arrow', 'open', 'diamond', 'circle', 'none'];

function isInLayout(doc: Text, lineNo: number): boolean {
  for (let l = lineNo - 1; l >= 1; l--) {
    const t = doc.line(l).text.trim();
    if (/^layout\s*\{\s*$/.test(t)) return true;
    if (t === '}' || /^layout\s*\{\s*\}$/.test(t)) return false;
    if (t && !/^[\w.-]+\s*:\s*-?[\d.]+\s*[, ]\s*-?[\d.]+$/.test(t) && !t.startsWith('#')) return false;
  }
  return false;
}

const colorSwatch = (c: string) => {
  const el = document.createElement('span');
  el.className = 'cm-fd-swatch';
  el.style.background = cssColor(c, 'transparent');
  return el;
};

export interface CompletionDeps {
  searchIcons: (q: string) => Promise<string[]>;
  iconPreview?: (name: string) => string | undefined;
}

export function diagrammarCompletion(deps: CompletionDeps): CompletionSource {
  return async (ctx): Promise<CompletionResult | null> => {
    const line = ctx.state.doc.lineAt(ctx.pos);
    const before = line.text.slice(0, ctx.pos - line.from);
    const c = completionContext(before, isInLayout(ctx.state.doc, line.number));
    if (!c) return null;
    const from = line.from + c.from;
    const ids = () => {
      const d = parseCached(ctx.state.doc.toString()).diagram;
      return [
        ...d.nodes.map((n): Completion => ({ label: n.id, type: 'variable', detail: n.label !== n.id ? n.label : undefined, boost: 1 })),
        ...d.groups.map((g): Completion => ({ label: g.id, type: 'namespace', detail: `group · ${g.label}` })),
      ];
    };
    switch (c.kind) {
      case 'attrKey': {
        const keys = c.target === 'edge' ? EDGE_KEYS : c.target === 'group' ? GROUP_KEYS : NODE_KEYS;
        return {
          from,
          options: keys.filter(([k]) => !c.used.includes(k)).map(([k, info]) => ({ label: k, type: 'property', detail: info, apply: `${k}: ` })),
          validFor: /^[\w-]*$/,
        };
      }
      case 'attrValue': {
        let values: Completion[] = [];
        if (c.key === 'shape') values = SHAPES.map((s) => ({ label: s, type: 'enum' }));
        else if (c.key === 'kind') values = GROUP_KINDS.map((k) => ({ label: k, type: 'enum', detail: GROUP_KIND_INFO[k] }));
        else if (['color', 'fill', 'stroke', 'text'].includes(c.key))
          values = PALETTE_NAMES.map((n) => ({ label: n, type: 'constant', detail: PALETTE[n].accent, info: () => colorSwatch(n) }));
        else if (c.key === 'style') values = ['solid', 'dashed', 'dotted'].map((s) => ({ label: s, type: 'enum' }));
        else if (c.key === 'arrow' || c.key === 'start') values = HEADS.map((s) => ({ label: s, type: 'enum' }));
        else if (c.key === 'icon') {
          const q = c.prefix.trim();
          if (q.length < 2) return null;
          const names = await deps.searchIcons(q.includes(':') && q.endsWith(':') ? q.slice(0, -1) : q).catch(() => [] as string[]);
          if (ctx.aborted) return null;
          return {
            from,
            options: names.map((n, i) => ({ label: n, type: 'icon', boost: -i / 100 })),
            filter: false,
          };
        } else return null;
        return { from, options: values, validFor: /^[\w#-]*$/ };
      }
      case 'directiveValue':
        return {
          from,
          options: (c.directive === 'theme' ? THEMES : c.directive === 'kind' ? DIAGRAM_KINDS : ['right', 'down', 'left', 'up']).map((v) => ({ label: v, type: 'enum' })),
          validFor: /^\w*$/,
        };
      case 'ref':
        if (!ctx.explicit && !c.prefix) return { from, options: ids(), validFor: /^[\w.-]*$/ };
        return { from, options: ids(), validFor: /^[\w.-]*$/ };
      case 'layoutEntry':
        return { from, options: ids().filter((o) => o.type === 'variable'), validFor: /^[\w.-]*$/ };
      case 'lineStart': {
        if (!c.prefix && !ctx.explicit) return null;
        const kw: Completion[] = [
          { label: 'group', type: 'keyword', apply: 'group ', detail: 'id "Label" {' },
          ...(c.indented ? [] : ['kind', 'title', 'direction', 'theme', 'spacing'].map((k) => ({ label: k, type: 'keyword', apply: `${k} ` }))),
        ];
        return { from, options: [...kw, ...ids()], validFor: /^[\w.-]*$/ };
      }
    }
  };
}

export function completion(deps: CompletionDeps) {
  return autocompletion({
    override: [diagrammarCompletion(deps)],
    icons: true,
    activateOnTyping: true,
    addToOptions: [
      {
        position: 20,
        render(c) {
          if (c.type === 'constant' && isColor(c.label)) return colorSwatch(c.label);
          if (c.type === 'icon' && deps.iconPreview) {
            const el = document.createElement('span');
            el.className = 'cm-fd-icon';
            const svg = deps.iconPreview(c.label);
            if (svg) el.innerHTML = svg;
            return el;
          }
          return null;
        },
      },
    ],
  });
}

/** Turn Diagrammar diagnostics into CodeMirror lint diagnostics. */
export function toCmDiagnostics(doc: Text, diags: Diagnostic[]): CMDiagnostic[] {
  return diags.map((d) => {
    const line = doc.line(Math.min(Math.max(1, d.line), doc.lines));
    const from = Math.min(line.to, line.from + Math.max(0, d.col - 1));
    let to = d.endCol ? Math.min(line.to, line.from + d.endCol - 1) : line.to;
    if (to <= from) to = Math.min(line.to, from + 1);
    if (from === line.from && !d.endCol) to = line.to;
    return { from, to: Math.max(to, from), severity: d.severity, message: d.message + (d.hint ? `\n${d.hint}` : ''), source: 'diagrammar' };
  });
}

export function pushDiagnostics(view: EditorView, diags: Diagnostic[]) {
  view.dispatch(setDiagnostics(view.state, toCmDiagnostics(view.state.doc, diags)));
}

// --- Line marks: the synced selection (canvas → code) and lines an agent changed ----------------

class LineNumberClass extends GutterMarker {
  constructor(readonly elementClass: string) {
    super();
  }
}
const syncedNum = new LineNumberClass('cm-fd-synced-num');
const agentNum = new LineNumberClass('cm-fd-agent-num');

/** A set of whole lines, drawn on the line and its gutter number; kept on their lines through edits. */
function lineMarks(lineClass: string, marker: GutterMarker, set: StateEffectType<number[]>, add?: StateEffectType<number[]>) {
  const build = (state: EditorState, lines: Iterable<number>) => {
    const b = new RangeSetBuilder<Decoration>();
    for (const ln of [...new Set(lines)].sort((a, c) => a - c)) {
      if (ln < 1 || ln > state.doc.lines) continue;
      const l = state.doc.line(ln);
      b.add(l.from, l.from, Decoration.line({ class: lineClass }));
    }
    return b.finish();
  };
  const linesOf = (deco: DecorationSet, state: EditorState) => {
    const out: number[] = [];
    deco.between(0, state.doc.length, (from) => {
      out.push(state.doc.lineAt(from).number);
    });
    return out;
  };
  const field = StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(deco, tr) {
      deco = deco.map(tr.changes);
      for (const e of tr.effects) {
        if (e.is(set)) deco = build(tr.state, e.value);
        else if (add && e.is(add)) deco = build(tr.state, [...linesOf(deco, tr.state), ...e.value]);
      }
      return deco;
    },
    provide: (f) => [
      EditorView.decorations.from(f),
      gutterLineClass.from(f, (deco) => {
        const b = new RangeSetBuilder<GutterMarker>();
        for (let it = deco.iter(); it.value; it.next()) b.add(it.from, it.from, marker);
        return b.finish() as RangeSet<GutterMarker>;
      }),
    ],
  });
  return field;
}

export const setSyncedLines = StateEffect.define<number[]>();
export const syncedLines = lineMarks('cm-fd-synced', syncedNum, setSyncedLines);

/** Lines an agent added or changed: pink until the person reviews them (setAgentLines([]) clears). */
export const setAgentLines = StateEffect.define<number[]>();
export const addAgentLines = StateEffect.define<number[]>();
export const agentLines = lineMarks('cm-fd-agent', agentNum, setAgentLines, addAgentLines);

// --- Flash of lines changed by someone else ------------------------------------------------------

export const flashLines = StateEffect.define<number[]>();
export const flashedLines = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects)
      if (e.is(flashLines)) {
        const b = new RangeSetBuilder<Decoration>();
        for (const ln of [...new Set(e.value)].sort((a, c) => a - c)) {
          if (ln < 1 || ln > tr.state.doc.lines) continue;
          const l = tr.state.doc.line(ln);
          b.add(l.from, l.from, Decoration.line({ class: 'cm-fd-flash' }));
        }
        deco = b.finish();
      }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// --- Color chips next to color values ------------------------------------------------------------

class SwatchWidget extends WidgetType {
  constructor(readonly color: string) {
    super();
  }
  eq(o: SwatchWidget) {
    return o.color === this.color;
  }
  toDOM() {
    return colorSwatch(this.color);
  }
  ignoreEvent() {
    return false;
  }
}

function swatches(state: EditorState, view: EditorView): DecorationSet {
  const b = new RangeSetBuilder<Decoration>();
  const re = /\b(color|fill|stroke|text)\s*[:=]\s*(#[0-9a-fA-F]{3,8}\b|[a-z]+)/g;
  for (const { from, to } of view.visibleRanges) {
    const text = state.doc.sliceString(from, to);
    for (let m = re.exec(text); m; m = re.exec(text)) {
      if (!isColor(m[2])) continue;
      const pos = from + m.index + m[0].length - m[2].length;
      b.add(pos, pos, Decoration.widget({ widget: new SwatchWidget(m[2]), side: -1 }));
    }
  }
  return b.finish();
}

export const colorChips = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = swatches(view.state, view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged) this.decorations = swatches(u.state, u.view);
    }
  },
  { decorations: (v) => v.decorations },
);
