/** CodeMirror extensions for Diagrammar: autocomplete, diagnostics, the synced-selection line, color chips. */
import { autocompletion, type Completion, type CompletionResult, type CompletionSource } from '@codemirror/autocomplete';
import { setDiagnostics, type Diagnostic as CMDiagnostic } from '@codemirror/lint';
import { RangeSet, RangeSetBuilder, StateEffect, StateField, type EditorState, type StateEffectType, type Text } from '@codemirror/state';
import { Decoration, EditorView, GutterMarker, ViewPlugin, WidgetType, gutterLineClass, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import { ARROW_HEADS, C4_TYPES, C4_TYPE_INFO, DIAGRAM_KINDS, DIAGRAM_KIND_INFO, GROUP_KINDS, GROUP_KIND_INFO, PALETTE, PALETTE_NAMES, SHAPES, THEMES, cssColor, isColor, type Diagnostic, type Diagram } from '@diagrammar/core';
import { completionContext, tableAt } from './context';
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
  ['card', 'cardinality, e.g. "0..n:1" (many-to-one)'],
  ['rel', 'UML relationship: extends, implements, composes…'],
  ['from', 'text by the start: a multiplicity ("1") or role'],
  ['to', 'text by the end: a multiplicity ("0..*") or role'],
];
/** UML relationships (`[rel: …]`), each written child → parent / whole → part. */
export const RELS: Array<[string, string]> = [
  ['extends', 'inheritance: child -> parent (hollow triangle)'],
  ['implements', 'realization: class -> interface (dashed, hollow triangle)'],
  ['composes', 'composition: whole -> part (filled diamond)'],
  ['aggregates', 'aggregation: whole -> part (hollow diamond)'],
  ['depends', 'dependency: user -> used (dashed, open arrow)'],
  ['associates', 'association (open arrow; the default in a class diagram)'],
];
/** Attribute words a node of a kind takes alone (`Shape [abstract]`, `check [choice]`), and keys only that kind has. */
export const KIND_NODE_FLAGS: Record<string, Array<[string, string]>> = {
  class: [
    ['interface', '«interface»'],
    ['abstract', 'abstract class (name in italics)'],
    ['enum', '«enumeration»'],
  ],
  state: [
    ['choice', 'a choice pseudo-state (small diamond)'],
    ['fork', 'a fork bar'],
    ['join', 'a join bar'],
    ['history', 'shallow history (H)'],
    ['deep-history', 'deep history (H*)'],
  ],
};
/** Types offered after `name:` in a class body. */
export const MEMBER_TYPES = ['string', 'number', 'int', 'boolean', 'void', 'Date', 'List<>', 'Map<>', 'Promise<void>'];
/** Member flags offered after `[` in a class body. */
export const MEMBER_FLAG_OPTIONS: Array<[string, string]> = [
  ['static', 'drawn underlined'],
  ['abstract', 'drawn in italics'],
  ['note', 'a comment drawn under the member'],
];
const GROUP_KEYS: Array<[string, string]> = [
  ['kind', 'aws-cloud, region, vpc, private-subnet, k8s-cluster, namespace…'],
  ['icon', 'header icon, e.g. aws:group-vpc'],
  ['color', 'named color or #hex'],
  ['fill', 'fill color'],
  ['stroke', 'border color'],
];
const HEAD_INFO: Record<string, string> = {
  one: "crow's foot: exactly one",
  'zero-or-one': "crow's foot: zero or one",
  many: "crow's foot: many",
  'one-or-many': "crow's foot: one or more",
  'zero-or-many': "crow's foot: zero or more",
  triangle: 'UML: hollow triangle (inheritance)',
  'hollow-diamond': 'UML: hollow diamond (aggregation)',
  diamond: 'filled diamond (UML composition)',
};
/** Arrow heads, the plain ones first, then the crow's feet (core's list). */
const HEADS = ['arrow', ...ARROW_HEADS.filter((h) => h !== 'arrow')];

/** `card` values: "from:to" (each side 1, 0..1, 1..n, 0..n) and the word forms. */
export const CARDINALITIES: Array<[string, string]> = [
  ['"0..n:1"', 'many to one (FK -> PK)'],
  ['"1..n:1"', 'one or more to one'],
  ['"0..1:1"', 'zero or one to one'],
  ['"1:1"', 'one to one'],
  ['"1:0..n"', 'one to many'],
  ['"0..n:0..n"', 'many to many'],
  ['many-to-one', '0..n:1'],
  ['one-to-many', '1:0..n'],
  ['one-to-one', '1:1'],
  ['many-to-many', '0..n:0..n'],
];

/** Column types offered after `name:` in a table body. */
export const SQL_TYPES = ['uuid', 'text', 'int', 'bigint', 'boolean', 'timestamptz', 'date', 'numeric', 'jsonb', 'varchar(255)', 'serial', 'smallint', 'real', 'timestamp', 'time', 'bytea', 'json', 'text[]'];

/** Row flags offered after `[` in a table body. */
export const ROW_FLAG_OPTIONS: Array<[string, string]> = [
  ['pk', 'primary key'],
  ['fk', 'foreign key (then an edge: table.col -> other.id)'],
  ['unique', 'unique'],
  ['null', 'nullable'],
  ['note', 'a comment drawn under the row'],
];

/** Rows of table `table` as completions (for `users.` in an edge), or null when it isn't a table. */
export function rowCompletions(d: Diagram, table: string): Completion[] | null {
  const n = d.nodes.find((x) => x.id === table);
  if (!n?.rows) return null;
  return n.rows.map((r) => ({
    label: r.name,
    type: 'property',
    detail: [r.type, r.pk && 'pk', r.fk && 'fk', r.unique && 'unique', r.nullable && 'null'].filter(Boolean).join(' '),
    boost: r.pk ? 1 : 0,
  }));
}

/** Insert a completion, swallowing the `"` closeBrackets put after the cursor when the value is quoted. */
const quotedApply = (text: string) => (view: EditorView, _c: Completion, from: number, to: number) => {
  const end = text.endsWith('"') && view.state.sliceDoc(to, to + 1) === '"' ? to + 1 : to;
  view.dispatch({ changes: { from, to: end, insert: text }, selection: { anchor: from + text.length } });
};
/** Sequence diagrams: message flags, written alone (`[activate]`). */
const FLAG_KEYS: Array<[string, string]> = [
  ['activate', 'start a bar on the receiver'],
  ['deactivate', "end the sender's bar"],
  ['async', 'open arrow'],
  ['create', 'receiver appears here'],
  ['destroy', "receiver's lifeline ends"],
];
/** Sequence diagrams: statements a line can start with. */
const SEQUENCE_STARTS: Array<[string, string, string]> = [
  ['alt', 'alt "condition" {', 'alt "'],
  ['opt', 'opt "condition" {', 'opt "'],
  ['loop', 'loop "every 5s" {', 'loop "'],
  ['par', 'par "first" {', 'par "'],
  ['break', 'break "condition" {', 'break "'],
  ['critical', 'critical "condition" {', 'critical "'],
  ['note', 'note over a, b: text', 'note '],
  ['activate', 'activate id', 'activate '],
  ['deactivate', 'deactivate id', 'deactivate '],
];
/** What `kind c4` adds to nodes and edges. */
const C4_NODE_KEYS: Array<[string, string]> = [
  ['c4', 'person, system, container, container-db, component…'],
  ['tech', 'technology, e.g. "Java, Spring"'],
  ['description', 'what it does, in one line'],
  ['external', 'true: outside the system (grey)'],
];
const C4_EDGE_KEYS: Array<[string, string]> = [['tech', 'protocol, e.g. JSON/HTTPS']];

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
    const doc = ctx.state.doc;
    const inTable = tableAt((n) => doc.line(n).text, line.number) !== null;
    const c = completionContext(before, isInLayout(doc, line.number), inTable);
    if (!c) return null;
    const from = line.from + c.from;
    const kindNow = () => parseCached(ctx.state.doc.toString()).diagram.kind;
    const sequence = () => kindNow() === 'sequence';
    const ids = () => {
      const d = parseCached(ctx.state.doc.toString()).diagram;
      return [
        // A state machine's start and final states are written [*], never by their ids.
        ...d.nodes.filter((n) => n.explicit || (n.shape !== 'start' && n.shape !== 'final')).map((n): Completion => ({ label: n.id, type: 'variable', detail: n.label !== n.id ? n.label : undefined, boost: 1 })),
        ...d.groups.map((g): Completion => ({ label: g.id, type: 'namespace', detail: `${g.lane ? 'lane' : 'group'} · ${g.label}` })),
      ];
    };
    /** `users.em` in an edge: the rows of table users, replacing what follows the dot. */
    const rowRef = (prefix: string): CompletionResult | null => {
      const dot = prefix.lastIndexOf('.');
      if (dot <= 0) return null;
      const rows = rowCompletions(parseCached(doc.toString()).diagram, prefix.slice(0, dot));
      return rows ? { from: from + dot + 1, options: rows, validFor: /^[\w$-]*$/ } : null;
    };
    switch (c.kind) {
      case 'rowType':
        if (!c.prefix && !ctx.explicit && !before.trimEnd().endsWith(':')) return null;
        // A state's activity lines are free text; a class's members take the language's types.
        if (kindNow() === 'state') return null;
        if (kindNow() === 'class') return { from, options: MEMBER_TYPES.map((t, i) => ({ label: t, type: 'type', boost: -i })), validFor: /^[\w<>[\]]*$/ };
        // In the order given (the most used first), not alphabetically.
        return { from, options: SQL_TYPES.map((t, i) => ({ label: t, type: 'type', boost: -i })), validFor: /^[\w()[\]]*$/ };
      case 'rowFlag':
        if (kindNow() === 'state') return null;
        if (kindNow() === 'class')
          return {
            from,
            options: MEMBER_FLAG_OPTIONS.filter(([k]) => !c.used.includes(k)).map(([k, info], i) => ({ label: k, type: k === 'note' ? 'property' : 'keyword', detail: info, boost: -i, ...(k === 'note' ? { apply: 'note: "' } : {}) })),
            validFor: /^[\w-]*$/,
          };
        return {
          from,
          options: ROW_FLAG_OPTIONS.filter(([k]) => !c.used.includes(k)).map(([k, info], i) => ({ label: k, type: k === 'note' ? 'property' : 'keyword', detail: info, boost: -i, ...(k === 'note' ? { apply: 'note: "' } : {}) })),
          validFor: /^[\w-]*$/,
        };
      case 'attrKey': {
        const kind = kindNow();
        const c4 = kind === 'c4';
        const keys = c.target === 'edge' ? [...(c4 ? C4_EDGE_KEYS : []), ...EDGE_KEYS] : c.target === 'group' ? GROUP_KEYS : [...(c4 ? C4_NODE_KEYS : []), ...NODE_KEYS];
        const flags = c.target === 'edge' && kind === 'sequence' ? FLAG_KEYS : c.target === 'node' ? (KIND_NODE_FLAGS[kind] ?? []) : [];
        const own: Array<[string, string]> = c.target === 'node' && kind === 'class' ? [['stereotype', 'any other stereotype, e.g. entity']] : [];
        return {
          from,
          options: [
            ...[...keys, ...own].filter(([k]) => !c.used.includes(k)).map(([k, info]) => ({ label: k, type: 'property', detail: info, apply: `${k}: ` })),
            ...flags.filter(([k]) => !c.used.includes(k)).map(([k, info]) => ({ label: k, type: 'property', detail: info, apply: k })),
          ],
          validFor: /^[\w-]*$/,
        };
      }
      case 'attrValue': {
        let values: Completion[] = [];
        if (c.key === 'shape') {
          // Pseudo-states and signals are their kinds' shapes, a class box a class diagram's (core rejects them elsewhere);
          // an activity diagram's own shapes come first.
          const k = kindNow();
          const only: Record<string, string[]> = { start: ['state', 'activity'], final: ['state', 'activity'], bar: ['state', 'activity'], choice: ['state'], history: ['state'], 'deep-history': ['state'], send: ['activity'], receive: ['activity'], class: ['class'] };
          const mine = ['start', 'final', 'diamond', 'bar', 'note', 'send', 'receive'];
          values = SHAPES.filter((s) => !only[s] || only[s].includes(k)).map((s) => ({ label: s, type: 'enum', ...(k === 'activity' && mine.includes(s) ? { boost: 10 - mine.indexOf(s) } : {}) }));
        }
        else if (c.key === 'kind') values = GROUP_KINDS.map((k) => ({ label: k, type: 'enum', detail: GROUP_KIND_INFO[k] }));
        else if (['color', 'fill', 'stroke', 'text'].includes(c.key))
          values = PALETTE_NAMES.map((n) => ({ label: n, type: 'constant', detail: PALETTE[n].accent, info: () => colorSwatch(n) }));
        else if (c.key === 'style') values = ['solid', 'dashed', 'dotted'].map((s) => ({ label: s, type: 'enum' }));
        else if (c.key === 'rel' && c.target === 'edge') values = RELS.map(([r, info]) => ({ label: r, type: 'enum', detail: info }));
        else if (c.key === 'arrow' || c.key === 'start') values = HEADS.map((s) => ({ label: s, type: 'enum', detail: HEAD_INFO[s] }));
        else if (c.key === 'card')
          return { from, options: CARDINALITIES.map(([v, info], i) => ({ label: v, type: 'enum', detail: info, boost: -i, apply: quotedApply(v) })), validFor: /^"?[\w.:*-]*"?$/ };
        else if (c.key === 'c4') values = C4_TYPES.map((t, i) => ({ label: t, type: 'enum', detail: C4_TYPE_INFO[t], boost: -i }));
        else if (c.key === 'external') values = ['true', 'false'].map((v) => ({ label: v, type: 'enum' }));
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
          options: (c.directive === 'theme' ? THEMES : c.directive === 'kind' ? DIAGRAM_KINDS : c.directive === 'mirror' ? ['on', 'off', 'auto'] : ['right', 'down', 'left', 'up']).map((v) => ({
            label: v,
            type: 'enum',
            detail: c.directive === 'kind' ? DIAGRAM_KIND_INFO.find((k) => k.name === v)?.title : undefined,
          })),
          validFor: /^\w*$/,
        };
      case 'ref':
        // Notes and activations name participants only, never boxes.
        if (/^\s*(note|activate|deactivate)\s/.test(before)) return { from, options: ids().filter((o) => o.type === 'variable'), validFor: /^[\w.-]*$/ };
        // A state machine's edge ends include [*] (start as a source, final state as a target); its own start/end
        // nodes are written [*], never by id.
        if (kindNow() === 'state')
          return {
            from,
            options: [{ label: '[*]', type: 'keyword', detail: 'start / final state', boost: 2 }, ...ids()],
            validFor: /^[\w.*[\]-]*$/,
          };
        return rowRef(c.prefix) ?? { from, options: ids(), validFor: /^[\w.-]*$/ };
      case 'notePosition':
        if (!sequence()) return null;
        return { from, options: ['over', 'left of', 'right of'].map((v) => ({ label: v, type: 'keyword', apply: `${v} ` })), validFor: /^[\w ]*$/ };
      case 'layoutEntry':
        return { from, options: ids().filter((o) => o.type === 'variable'), validFor: /^[\w.-]*$/ };
      case 'lineStart': {
        if (!c.prefix && !ctx.explicit) return null;
        // A mind map's lines are free text (topics), so only the directives above the central topic complete.
        if (parseCached(ctx.state.doc.toString()).diagram.kind === 'mindmap')
          return c.indented ? null : { from, options: ['title', 'theme', 'spacing'].map((k) => ({ label: k, type: 'keyword', apply: `${k} ` })), validFor: /^\w*$/ };
        const rows = rowRef(c.prefix);
        if (rows) return rows;
        const activity = parseCached(ctx.state.doc.toString()).diagram.kind === 'activity';
        const kw: Completion[] = [
          // An activity diagram's blocks are swimlanes, at the top level.
          activity
            ? { label: 'lane', type: 'keyword', apply: 'lane ', detail: 'id "Role" {' }
            : { label: 'group', type: 'keyword', apply: 'group ', detail: 'id "Label" {' },
          ...(c.indented ? [] : ['kind', 'title', 'direction', 'theme', 'spacing'].map((k) => ({ label: k, type: 'keyword', apply: `${k} ` }))),
        ];
        if (kindNow() === 'class')
          kw.push(
            { label: 'interface', type: 'keyword', apply: 'interface ', detail: 'Name { +method(): void }' },
            { label: 'enum', type: 'keyword', apply: 'enum ', detail: 'Name { A; B }' },
            { label: 'abstract class', type: 'keyword', apply: 'abstract class ', detail: 'Name { … }' },
          );
        if (sequence()) {
          kw.push(...SEQUENCE_STARTS.map(([label, detail, apply]): Completion => ({ label, type: 'keyword', detail, apply })));
          if (!c.indented) kw.push({ label: 'autonumber', type: 'keyword', detail: 'number the messages' }, { label: 'mirror', type: 'keyword', apply: 'mirror ', detail: 'on | off | auto' });
        }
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
