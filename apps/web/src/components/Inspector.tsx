import { ARROW_HEADS, C4_TYPES, PALETTE, SHAPES, sequenceFlag, type Diagram, type DiagramEdge, type DiagramGroup, type DiagramNode, type EditOp } from '@diagrammar/core';
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Boxes,
  ChevronDown,
  ChevronsUpDown,
  Cloud,
  CloudCog,
  Ellipsis,
  Flag,
  Group,
  Lock,
  LockOpen,
  Package,
  Pencil,
  Pin,
  PinOff,
  Shield,
  ShipWheel,
  Spline,
  SquareDashed,
  TextCursor,
  Trash2,
  Ungroup,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CARD_PRESETS, CROWS_FOOT, addGroupOps, attrOps, edgeLookOp, groupMembershipOp, isPseudoState } from '../lib/canvasOps';
import type { IconCache } from '../lib/engine';
import { parseRefKey, type Selection } from '../lib/model';
import { IconPicker } from './IconPicker';
import { IconPreview, SHAPE_LABELS, ShapeIcon, iconMarkup } from './shapes';
import { IconButton, Menu, MenuItem, MenuSeparator, cx } from './ui';

export interface InspectorProps {
  diagram: Diagram;
  selection: Selection;
  icons: IconCache;
  searchIcons: (q: string) => Promise<string[]>;
  onApply: (ops: EditOp[], opts?: { select?: Selection; coalesce?: string }) => void;
  onDelete: () => void;
  onClose: () => void;
  onRenameId: (id: string, newId: string) => void;
  /** Select something else (a connection's edge). */
  onSelect: (sel: Selection) => void;
  /** Put the code cursor on a source line (opening the code pane if it's hidden). */
  onReveal: (line: number) => void;
  /** Show a source line in the code pane if it's open, changing nothing else (a table's row in the Rows list). */
  onPeek: (line: number) => void;
  /** The row clicked on the canvas (a column, a member, an activity): marked and scrolled to in its list. */
  activeRow?: { table: string; row: string } | null;
}

function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="field">
      <div className="field-label">
        <span>{label}</span>
        {hint !== undefined && (typeof hint === 'string' || typeof hint === 'number' ? <span className="field-hint">{hint}</span> : hint)}
      </div>
      {children}
    </div>
  );
}

/** Text input that applies as you type (one coalesced undo step) and on Enter. */
function LiveInput(props: { value: string; onChange: (v: string) => void; placeholder?: string; mono?: boolean; commitOnly?: boolean; ariaLabel: string; bare?: boolean; title?: string }) {
  const [v, setV] = useState(props.value);
  const [focused, setFocused] = useState(false);
  /** The value Enter just applied: the blur that follows mustn't apply it again (a rename would run twice and fail). */
  const committed = useRef<string | null>(null);
  useEffect(() => {
    if (!focused) setV(props.value);
  }, [props.value, focused]);
  return (
    <input
      className={props.bare ? undefined : cx('input', props.mono && 'mono')}
      value={v}
      aria-label={props.ariaLabel}
      title={props.title}
      placeholder={props.placeholder}
      spellCheck={false}
      onFocus={() => {
        committed.current = null;
        setFocused(true);
      }}
      onBlur={() => {
        setFocused(false);
        if (v !== props.value && v !== committed.current) props.onChange(v);
        committed.current = null;
      }}
      onChange={(e) => {
        setV(e.target.value);
        if (!props.commitOnly) props.onChange(e.target.value);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          if (v !== props.value) {
            props.onChange(v);
            committed.current = v;
          }
          (e.target as HTMLInputElement).blur();
        } else if (e.key === 'Escape') {
          setV(props.value);
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

/** The inspector's colours: Auto (no colour attribute) first, then the palette's most used hues. */
const SWATCHES = ['blue', 'sky', 'teal', 'green', 'yellow', 'orange', 'red', 'pink', 'purple'];

function Swatches(props: { value?: string; onChange: (c: string | null) => void }) {
  const extra = props.value && !SWATCHES.includes(props.value) ? [props.value] : [];
  return (
    <div className="swatches" role="radiogroup" aria-label="Color">
      <button type="button" role="radio" aria-checked={!props.value} className={cx('swatch auto', !props.value && 'on')} data-tip="Auto" aria-label="Auto color" onClick={() => props.onChange(null)} />
      {[...SWATCHES, ...extra].map((n) => (
        <button
          type="button"
          role="radio"
          aria-checked={props.value === n}
          key={n}
          className={cx('swatch', props.value === n && 'on')}
          style={{ ['--sw' as string]: PALETTE[n]?.accent ?? n }}
          data-tip={n}
          aria-label={n}
          onClick={() => props.onChange(n)}
        />
      ))}
    </div>
  );
}

/** A group's kind (`[kind: vpc]`, …) as an icon and colour; plain groups get the group icon. */
const KIND_ICONS: Record<string, [LucideIcon, string]> = {
  'aws-cloud': [Cloud, '#232F3E'],
  region: [Flag, '#00A4A6'],
  az: [SquareDashed, '#00A4A6'],
  vpc: [CloudCog, '#8C4FFF'],
  'public-subnet': [LockOpen, '#7AA116'],
  'private-subnet': [Lock, '#00A4A6'],
  'security-group': [Shield, '#DD344C'],
  'k8s-cluster': [ShipWheel, '#326CE5'],
  namespace: [Package, '#326CE5'],
  'azure-rg': [Package, '#0078D4'],
};
function GroupKindIcon({ group, size = 14 }: { group?: DiagramGroup; size?: number }) {
  const k = group ? KIND_ICONS[String(group.attrs?.kind ?? '')] : undefined;
  if (!group) return <SquareDashed size={size} />;
  if (!k) return <Group size={size} />;
  const [Icon, color] = k;
  return <Icon size={size} style={{ color }} />;
}

function groupPath(d: Diagram, id: string | null): DiagramGroup[] {
  const out: DiagramGroup[] = [];
  for (let g = d.groups.find((x) => x.id === id); g; g = d.groups.find((x) => x.id === g!.parent)) {
    out.unshift(g);
    if (out.length > 20) break;
  }
  return out;
}

function GroupSelect(props: { diagram: Diagram; value: string | null; exclude?: string; label: string; onChange: (g: string | null) => void }) {
  const groups = props.diagram.groups.filter((g) => g.id !== props.exclude);
  const current = props.diagram.groups.find((g) => g.id === props.value);
  const path = groupPath(props.diagram, props.value).slice(0, -1);
  return (
    <>
      <div className="select-box">
        <GroupKindIcon group={current} />
        <select value={props.value ?? ''} aria-label={props.label} onChange={(e) => props.onChange(e.target.value || null)}>
          <option value="">None (top level)</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.label}
            </option>
          ))}
        </select>
        <ChevronsUpDown size={14} className="select-chev" />
      </div>
      {path.length > 0 && <div className="breadcrumb">{path.map((g) => g.label).join(' › ')}</div>}
    </>
  );
}

/** Arrow heads: the plain ones, then the crow's feet (ER relationships), from core's list. */
const HEADS = ARROW_HEADS.filter((h) => !CROWS_FOOT.includes(h));
const CROW_HEADS = ARROW_HEADS.filter((h) => CROWS_FOOT.includes(h));

function HeadOptions() {
  return (
    <>
      {HEADS.map((h) => (
        <option key={h}>{h}</option>
      ))}
      <optgroup label="Crow's foot">
        {CROW_HEADS.map((h) => (
          <option key={h}>{h}</option>
        ))}
      </optgroup>
    </>
  );
}

/** A class's stereotype choices; picking one clears the others (they're written as bare flags or `stereotype:`). */
const STEREOTYPES = ['interface', 'abstract', 'enum'] as const;
const stereotypePatch = (value: string): Record<string, string | null> => {
  const patch: Record<string, string | null> = { interface: null, abstract: null, enum: null, stereotype: null };
  if ((STEREOTYPES as readonly string[]).includes(value)) patch[value] = 'true';
  else if (value) patch.stereotype = value;
  return patch;
};
/** UML relationships an edge of a class diagram can be. */
const RELS = ['associates', 'extends', 'implements', 'composes', 'aggregates', 'depends'];
/** A class member as drawn: `+ area(r: number): number`. */
const memberLine = (r: { name: string; visibility?: string; params?: string; type?: string }) =>
  `${r.visibility ? r.visibility + ' ' : ''}${r.name}${r.params !== undefined ? `(${r.params})` : ''}`;

/** An edge end as written: `orders.user_id` for a row, else the table or node id. */
const endName = (id: string, row?: string) => (row !== undefined ? `${id}.${row}` : id);
/** Sequence diagrams: a message's flags, as toggles. */
const SEQUENCE_FLAGS: Array<[string, string, string]> = [
  ['activate', 'Activate', 'Start an activation bar on the receiver'],
  ['deactivate', 'Deactivate', "End the sender's activation bar"],
  ['async', 'Async', 'Asynchronous: open arrow head'],
];

/** A plain native select in the inspector's select box. */
function SimpleSelect(props: { value: string; options: Array<[string, string]>; label: string; onChange: (v: string) => void }) {
  return (
    <div className="select-box">
      <select value={props.value} aria-label={props.label} onChange={(e) => props.onChange(e.target.value)}>
        {props.options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
      <ChevronsUpDown size={14} className="select-chev" />
    </div>
  );
}

/** Topics a mind map topic can move under: every topic outside its own branch, indented by depth. */
function topicChoices(d: Diagram, n: DiagramNode): Array<[string, string]> {
  const byId = new Map(d.nodes.map((x) => [x.id, x]));
  const inBranch = (id: string) => {
    for (let p: string | null | undefined = id, i = 0; p && i < 10000; p = byId.get(p)?.topic?.parent, i++) if (p === n.id) return true;
    return false;
  };
  return d.nodes.filter((x) => x.topic && !inBranch(x.id)).map((x) => [x.id, `${'\u2003'.repeat(x.topic!.depth)}${x.label.replace(/\n/g, ' ')}`]);
}

/** The shape grid, 6 × 2, in the design's order; the others are in the hint's menu. */
const GRID: string[] = ['icon', 'rounded', 'rect', 'circle', 'cylinder', 'person', 'diamond', 'hexagon', 'cloud', 'document', 'note', 'text'];

/** The attribute to write for a shape: the default (rounded, or icon for nodes with an icon) is left out. */
function shapeValue(shape: string, hasIcon: boolean): string | null {
  if (hasIcon) return shape === 'icon' ? null : shape;
  return shape === 'rounded' ? null : shape;
}

function ShapePicker(props: { value?: string; onPick: (s: string) => void }) {
  return (
    <Field
      label="Shape"
      hint={
        <Menu
          align="right"
          trigger={(open, t) => (
            <button type="button" className="field-hint" onClick={t} aria-label="All shapes" aria-expanded={open}>
              {props.value ? SHAPE_LABELS[props.value]?.toLowerCase() ?? props.value : 'mixed'}
              <ChevronDown size={11} />
            </button>
          )}
        >
          {(close) => (
            <div className="shape-menu">
              {SHAPES.map((s) => (
                <MenuItem
                  key={s}
                  checked={props.value === s}
                  icon={<ShapeIcon shape={s} />}
                  onClick={() => {
                    close();
                    props.onPick(s);
                  }}
                >
                  {SHAPE_LABELS[s] ?? s}
                </MenuItem>
              ))}
            </div>
          )}
        </Menu>
      }
    >
      <div className="shape-grid">
        {GRID.map((s) => (
          <button type="button" key={s} className={cx('shape-cell', props.value === s && 'on')} data-tip={SHAPE_LABELS[s]} aria-label={`Shape ${s}`} aria-pressed={props.value === s} onClick={() => props.onPick(s)}>
            <ShapeIcon shape={s} />
          </button>
        ))}
      </div>
    </Field>
  );
}

/** An ER relationship's cardinality (its crow's-foot heads), as presets: many to one, one to one, … */
function CardinalityField(props: { edge: DiagramEdge; onPick: (start: string, end: string) => void }) {
  const e = props.edge;
  const preset = CARD_PRESETS.find((p) => p.start === e.arrowStart && p.end === e.arrowEnd);
  return (
    <Field label="Cardinality" hint={preset?.card}>
      <div className="select-box no-icon">
        <select
          aria-label="Cardinality"
          value={preset?.card ?? ''}
          onChange={(ev) => {
            const p = CARD_PRESETS.find((x) => x.card === ev.target.value);
            if (p) props.onPick(p.start, p.end);
          }}
        >
          {!preset && <option value="">Custom ({e.arrowStart} → {e.arrowEnd})</option>}
          {CARD_PRESETS.map((p) => (
            <option key={p.card} value={p.card}>
              {p.label} ({p.card})
            </option>
          ))}
        </select>
        <ChevronsUpDown size={14} className="select-chev" />
      </div>
    </Field>
  );
}

function Header(props: { tile: ReactNode; tileIsIcon?: boolean; title: ReactNode; sub: ReactNode; menu?: (close: () => void) => ReactNode; onClose: () => void }) {
  return (
    <div className="insp-head">
      <span className={cx('insp-tile', props.tileIsIcon && 'has-icon')}>{props.tile}</span>
      <div className="insp-title">
        {/* Long names wrap (payment_methods, not "payment_met…"); the full text is in the tooltip too. */}
        <div className="insp-name" title={typeof props.title === 'string' ? props.title : undefined}>
          {props.title}
        </div>
        <div className="insp-id">{props.sub}</div>
      </div>
      {props.menu && (
        <Menu
          align="right"
          trigger={(open, t) => (
            <IconButton label="More" active={open} onClick={t}>
              <Ellipsis size={16} />
            </IconButton>
          )}
        >
          {props.menu}
        </Menu>
      )}
      <IconButton label="Close" shortcut="Esc" onClick={props.onClose}>
        <X size={16} />
      </IconButton>
    </div>
  );
}

function Footer(props: { line?: number; onReveal: (l: number) => void; children?: ReactNode }) {
  if (!props.line) return null;
  return (
    <div className="insp-foot">
      <TextCursor size={13} />
      <span>Line {props.line} in source</span>
      {props.children}
      <button type="button" className="link-btn" onClick={() => props.onReveal(props.line!)}>
        Reveal
      </button>
    </div>
  );
}

export function Inspector(props: InspectorProps) {
  const { diagram: d, selection } = props;
  const [picking, setPicking] = useState(false);
  const idInput = useRef<HTMLDivElement>(null);
  useEffect(() => setPicking(false), [selection.join('|')]);
  const refs = selection.map(parseRefKey);
  if (!refs.length) return null;
  const apply = props.onApply;
  const deleteItem = (close: () => void) => (
    <MenuItem
      icon={<Trash2 size={14} />}
      danger
      hint="⌫"
      onClick={() => {
        close();
        props.onDelete();
      }}
    >
      Delete
    </MenuItem>
  );

  if (refs.length > 1) {
    const nodes = refs.filter((r) => r.kind === 'node');
    const edges = refs.filter((r) => r.kind === 'edge');
    return (
      <div className="inspector canvas-ui" data-testid="inspector" role="region" aria-label="Inspector">
        <Header tile={<Boxes size={15} />} title={`${refs.length} selected`} sub={[nodes.length && `${nodes.length} node${nodes.length === 1 ? '' : 's'}`, edges.length && `${edges.length} edge${edges.length === 1 ? '' : 's'}`].filter(Boolean).join(' · ') || 'groups'} menu={deleteItem} onClose={props.onClose} />
        <div className="insp-body">
          <Field label="Color">
            <Swatches onChange={(c) => apply(attrOps(selection, { node: { color: c }, edge: { color: c }, group: { color: c } }))} />
          </Field>
          {nodes.length > 0 && <ShapePicker onPick={(s) => apply(attrOps(selection, { node: { shape: s === 'rounded' ? null : s } }))} />}
          {nodes.length > 1 && edges.length === 0 && (
            <button
              type="button"
              className="btn block"
              onClick={() => {
                const { ops, id } = addGroupOps(d, selection);
                apply(ops, { select: [`group:${id}`] });
              }}
            >
              <Group size={14} /> Group selection
            </button>
          )}
        </div>
      </div>
    );
  }

  const r = refs[0];
  if (r.kind === 'node') {
    const n = d.nodes.find((x) => x.id === r.id);
    if (!n) return null;
    const pinned = !!d.positions[n.id];
    const upd = (attrs: Record<string, string | null>, coalesce?: string) => apply([{ op: 'update_node', id: n.id, attrs }], { coalesce });
    const iconSvg = iconMarkup(n.icon ? props.icons.resolver(n.icon) : undefined);
    const conns = d.edges.filter((e) => e.from === n.id || e.to === n.id);
    const isTable = n.shape === 'table';
    const isClass = n.shape === 'class';
    // A state machine's `[*]` start or end: made by its edges, with no label, id or shape of its own to edit.
    const pseudo = isPseudoState(n);
    const rows = n.rows ?? [];
    // The row clicked on the canvas is marked in its list and scrolled into view.
    const rowMark = (name: string) => {
      const active = props.activeRow?.table === n.id && props.activeRow.row === name;
      return {
        className: cx('conn-row', active && 'active'),
        'aria-current': active ? ('true' as const) : undefined,
        ref: active ? (el: HTMLButtonElement | null) => el?.scrollIntoView?.({ block: 'nearest' }) : undefined,
      };
    };
    return (
      <div className="inspector canvas-ui" data-testid="inspector" role="region" aria-label="Inspector">
        <Header
          tile={iconSvg ? <IconPreview svg={iconSvg} size={28} /> : <ShapeIcon shape={n.shape} size={15} />}
          tileIsIcon={!!iconSvg}
          title={n.label || n.id}
          sub={
            <>
              {pseudo ? (
                <span className="mono ellipsis" title="Written [*] in edges">
                  [*]
                </span>
              ) : (
                <span ref={idInput} style={{ display: 'contents' }}>
                  <LiveInput bare value={n.id} title={n.id} ariaLabel="Node id" commitOnly onChange={(v) => v && v !== n.id && props.onRenameId(n.id, v)} />
                </span>
              )}
              <span className="insp-id-kind">
                &nbsp;·&nbsp;{isTable ? 'table' : isClass ? 'class' : pseudo ? (n.shape === 'start' ? 'start' : 'final state') : n.topic ? 'topic' : n.c4 ? `c4 ${n.c4.type}` : d.kind === 'state' ? 'state' : 'node'}
              </span>
            </>
          }
          menu={(close) => (
            <>
              {!pseudo && (
                <MenuItem
                  icon={<Pencil size={14} />}
                  onClick={() => {
                    close();
                    idInput.current?.querySelector('input')?.focus();
                  }}
                >
                  Rename id
                </MenuItem>
              )}
              {n.icon && (
                <MenuItem
                  icon={<X size={14} />}
                  onClick={() => {
                    close();
                    upd({ icon: null });
                  }}
                >
                  Remove icon
                </MenuItem>
              )}
              {pinned && (
                <MenuItem
                  icon={<PinOff size={14} />}
                  onClick={() => {
                    close();
                    apply([{ op: 'unpin', ids: [n.id] }]);
                  }}
                >
                  Auto-place (unpin)
                </MenuItem>
              )}
              <MenuSeparator />
              {deleteItem(close)}
            </>
          )}
          onClose={props.onClose}
        />
        <div className="insp-body">
          {pseudo ? (
            <Field label={n.shape === 'start' ? 'Start' : 'Final state'}>
              <div className="conn-empty">
                {n.shape === 'start' ? 'Where the machine starts' : 'Where it ends'}
                {n.parent ? ` inside ${d.groups.find((g) => g.id === n.parent)?.label ?? n.parent}` : ''}: written [*] in its transitions. Deleting it removes them.
              </div>
            </Field>
          ) : (
            <>
          <Field label="Label">
            <LiveInput value={n.label} ariaLabel="Label" onChange={(v) => apply([{ op: 'update_node', id: n.id, label: v || n.id }], { coalesce: `label:${n.id}` })} />
          </Field>
          {isClass && (
            <Field label="Stereotype" hint={n.stereotype ?? 'none'}>
              <div className="seg-row" data-testid="class-stereotype">
                {(['', ...STEREOTYPES] as string[]).map((st) => {
                  const on = (n.stereotype ?? '') === st;
                  return (
                    <button type="button" key={st || 'none'} className={cx('seg seg-text', on && 'on')} aria-pressed={on} aria-label={`Stereotype ${st || 'none'}`} onClick={() => !on && upd(stereotypePatch(st))}>
                      {st || 'class'}
                    </button>
                  );
                })}
              </div>
            </Field>
          )}
          {!n.c4 && (
          <Field label="Icon">
            <div className="field-box icon-field">
              {n.icon ? <IconPreview svg={iconSvg} size={18} /> : null}
              {n.icon ? <span className="mono ellipsis">{n.icon}</span> : <span className="placeholder">No icon</span>}
              <button type="button" className="link-btn" onClick={() => setPicking((p) => !p)} aria-expanded={picking}>
                {n.icon ? 'Replace' : 'Choose'}
              </button>
            </div>
            {picking && (
              <IconPicker
                icons={props.icons}
                search={props.searchIcons}
                value={n.icon}
                onClose={() => setPicking(false)}
                onPick={(name) => {
                  upd({ icon: name });
                  setPicking(false);
                }}
              />
            )}
          </Field>
          )}
          {d.kind === 'c4' && (
            <>
              <Field label="C4 type">
                <SimpleSelect
                  label="C4 type"
                  value={n.c4?.type ?? ''}
                  options={[['', 'None (plain node)'], ...C4_TYPES.map((t): [string, string] => [t, t])]}
                  onChange={(v) => upd(v ? { c4: v } : { c4: null, tech: null, description: null, external: null })}
                />
              </Field>
              {n.c4 && (
                <>
                  <Field label="Technology">
                    <LiveInput value={n.c4.tech ?? ''} placeholder="e.g. Java, Spring" ariaLabel="Technology" onChange={(v) => upd({ tech: v || null }, `tech:${n.id}`)} />
                  </Field>
                  <Field label="Description">
                    <LiveInput value={n.c4.description ?? ''} placeholder="What it does, in one line" ariaLabel="Description" onChange={(v) => upd({ description: v || null }, `description:${n.id}`)} />
                  </Field>
                  <Field label="External">
                    <SimpleSelect label="External" value={n.c4.external ? 'true' : ''} options={[['', 'No: part of the system'], ['true', 'Yes: outside it (grey)']]} onChange={(v) => upd({ external: v || null })} />
                  </Field>
                </>
              )}
            </>
          )}
          {/* A class's members (fields, then methods); a state's activity lines. */}
          {isClass ? (
            <Field label="Members" hint={rows.length}>
              {rows.length ? (
                <div className="conn-list" data-testid="class-members">
                  {rows.map((row, i) => (
                    <button type="button" key={`${row.name}-${i}`} {...rowMark(row.name)} onClick={() => props.onPeek(row.line)} title={row.note ?? `Line ${row.line}`} aria-label={`Member ${memberLine(row)}${row.type ? `: ${row.type}` : ''}`}>
                      <span className="conn-peer mono" style={{ fontStyle: row.abstract ? 'italic' : undefined, textDecoration: row.static ? 'underline' : undefined }}>
                        {memberLine(row)}
                      </span>
                      {row.type && <span className="conn-label mono">{row.type}</span>}
                    </button>
                  ))}
                </div>
              ) : (
                <div className="conn-empty">No members yet: write them in the class's {'{ … }'} body.</div>
              )}
            </Field>
          ) : !isTable && rows.length > 0 ? (
            <>
              <Field label="Activities" hint={rows.length}>
                <div className="conn-list" data-testid="state-activities">
                  {rows.map((row, i) => (
                    <button type="button" key={`${row.name}-${i}`} {...rowMark(row.name)} onClick={() => props.onPeek(row.line)} title={`Line ${row.line}`} aria-label={`Activity ${row.name}`}>
                      <span className="conn-peer">{row.name}</span>
                    </button>
                  ))}
                </div>
              </Field>
              <ShapePicker value={n.shape} onPick={(s) => upd({ shape: shapeValue(s, !!n.icon) })} />
            </>
          ) : isTable && rows.length > 0 ? (
            <Field label="Rows" hint={rows.length}>
              <div className="conn-list" data-testid="table-rows">
                {rows.map((row) => {
                  const flags = [row.pk && 'pk', row.fk && 'fk', row.unique && 'unique', row.nullable && 'null'].filter(Boolean).join(' ');
                  const detail = [row.type, flags].filter(Boolean).join(' · ');
                  return (
                    <button type="button" key={row.name} {...rowMark(row.name)} onClick={() => props.onPeek(row.line)} title={row.note ?? `Line ${row.line}`} aria-label={`Row ${row.name}${row.type ? `, ${row.type}` : ''}${flags ? `, ${flags}` : ''}`}>
                      <span className="conn-peer" style={row.pk ? { fontWeight: 600 } : undefined}>
                        {row.name}
                      </span>
                      {detail && <span className="conn-label mono">{detail}</span>}
                    </button>
                  );
                })}
              </div>
            </Field>
          ) : !n.c4 ? (
            // A topic without a shape is drawn in the mind map's own look: no shape is selected.
            <ShapePicker value={n.topic && !n.attrs.shape ? undefined : n.shape} onPick={(s) => upd({ shape: n.topic && s === 'rounded' ? 'rounded' : shapeValue(s, !!n.icon) })} />
          ) : null}
          <Field label="Color" hint={n.color ?? 'auto'}>
            <Swatches value={n.color} onChange={(c) => upd({ color: c })} />
          </Field>
          {n.topic && n.topic.parent !== null && (
            <Field label="Under">
              <SimpleSelect label="Under topic" value={n.topic.parent} options={topicChoices(d, n)} onChange={(v) => v && apply([{ op: 'update_node', id: n.id, parent: v }])} />
            </Field>
          )}
          {!n.topic && (
          <>
          <Field label={d.kind === 'activity' ? 'Lane' : 'Group'}>
            <GroupSelect diagram={d} value={n.parent} label={d.kind === 'activity' ? 'Lane' : 'Group'} onChange={(g) => apply([groupMembershipOp('node', n.id, g)])} />
          </Field>
            </>
          )}
          <Field label="Connections" hint={conns.length}>
            {conns.length ? (
              <div className="conn-list">
                {conns.map((e) => {
                  const out = e.from === n.id;
                  const peer = out ? endName(e.to, e.toRow) : endName(e.from, e.fromRow);
                  const look = [e.label, e.style !== 'solid' ? e.style : ''].filter(Boolean).join(' · ');
                  return (
                    <button type="button" key={e.id} className="conn-row" onClick={() => props.onSelect([`edge:${e.id}`])} title={`${e.from} → ${e.to}`} aria-label={`${out ? 'To' : 'From'} ${peer}${look ? `, ${look}` : ''}`}>
                      {out ? <ArrowUpRight size={13} /> : <ArrowDownLeft size={13} />}
                      <span className="conn-peer">{peer}</span>
                      {look && <span className="conn-label">{look}</span>}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="conn-empty">None yet: drag from a port to connect.</div>
            )}
          </Field>
          </>
          )}
        </div>
        <Footer line={n.line} onReveal={props.onReveal}>
          {pinned && (
            <span className="pinned" title="Position pinned (placed by hand)">
              <Pin size={12} /> pinned
            </span>
          )}
        </Footer>
      </div>
    );
  }

  if (r.kind === 'edge') {
    const e = d.edges.find((x) => x.id === r.id);
    if (!e) return null;
    const look = (p: Parameters<typeof edgeLookOp>[1]) => apply([edgeLookOp(e, p, { er: d.kind === 'er' })]);
    const label = (id: string, row?: string) => {
      const name = d.nodes.find((n) => n.id === id)?.label ?? d.groups.find((g) => g.id === id)?.label ?? id;
      return row !== undefined ? `${name}.${row}` : name;
    };
    const tables = d.kind === 'er' || [e.from, e.to].some((id) => d.nodes.find((n) => n.id === id)?.shape === 'table');
    return (
      <div className="inspector canvas-ui" data-testid="inspector" role="region" aria-label="Inspector">
        <Header
          tile={<Spline size={15} />}
          title={
            <span className="edge-title">
              <span className="ellipsis" title={label(e.from, e.fromRow)}>
                {label(e.from, e.fromRow)}
              </span>
              <ArrowRight size={12} />
              <span className="ellipsis" title={label(e.to, e.toRow)}>
                {label(e.to, e.toRow)}
              </span>
            </span>
          }
          sub={<span className="ellipsis">{e.id} · {d.kind === 'sequence' ? 'message' : 'edge'}</span>}
          menu={deleteItem}
          onClose={props.onClose}
        />
        <div className="insp-body">
          <Field label="Label">
            <LiveInput value={e.label ?? ''} placeholder="Add a label" ariaLabel="Edge label" onChange={(v) => apply([{ op: 'update_edge', id: e.id, label: v || null }], { coalesce: `label:${e.id}` })} />
          </Field>
          <Field label="Line" hint={`${e.style} · ${e.thickness}px`}>
            <div className="seg-row">
              {(['solid', 'dashed', 'dotted'] as const).map((st) => (
                <button type="button" key={st} className={cx('seg', e.style === st && 'on')} onClick={() => look({ style: st })} data-tip={st} aria-label={`Line ${st}`} aria-pressed={e.style === st}>
                  <svg width="26" height="10" viewBox="0 0 26 10">
                    <line x1="2" y1="5" x2="24" y2="5" stroke="currentColor" strokeWidth="1.75" strokeDasharray={st === 'dashed' ? '5 3' : st === 'dotted' ? '0 3.5' : undefined} strokeLinecap="round" />
                  </svg>
                </button>
              ))}
              <span className="seg-gap" />
              {[1.5, 2.5, 4].map((t) => (
                <button type="button" key={t} className={cx('seg', e.thickness === t && 'on')} onClick={() => look({ thickness: t })} data-tip={`${t}px`} aria-label={`Thickness ${t}`} aria-pressed={e.thickness === t}>
                  <svg width="18" height="10" viewBox="0 0 18 10">
                    <line x1="2" y1="5" x2="16" y2="5" stroke="currentColor" strokeWidth={t} strokeLinecap="round" />
                  </svg>
                </button>
              ))}
            </div>
          </Field>
          <Field label="Arrows">
            <div className="arrow-row">
              <div className="select-box no-icon" style={{ flex: 1 }}>
                <select aria-label="Start head" value={e.arrowStart} onChange={(ev) => look({ arrowStart: ev.target.value })}>
                  <HeadOptions />
                </select>
                <ChevronsUpDown size={14} className="select-chev" />
              </div>
              <ArrowRight size={14} />
              <div className="select-box no-icon" style={{ flex: 1 }}>
                <select aria-label="End head" value={e.arrowEnd} onChange={(ev) => look({ arrowEnd: ev.target.value })}>
                  <HeadOptions />
                </select>
                <ChevronsUpDown size={14} className="select-chev" />
              </div>
            </div>
          </Field>
          {tables && <CardinalityField edge={e} onPick={(start, end) => look({ arrowStart: start, arrowEnd: end })} />}
          {(d.kind === 'class' || e.rel || e.fromLabel || e.toLabel) && (
            <>
              <Field label="Relationship" hint={e.rel ?? (d.kind === 'class' ? 'associates' : 'none')}>
                <div className="select-box no-icon">
                  <select
                    aria-label="Relationship"
                    value={e.rel ?? (d.kind === 'class' ? 'associates' : '')}
                    onChange={(ev) => apply([{ op: 'update_edge', id: e.id, attrs: { rel: ev.target.value || null, arrow: null, start: null, style: null } }])}
                  >
                    {d.kind !== 'class' && <option value="">none</option>}
                    {RELS.map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  </select>
                  <ChevronsUpDown size={14} className="select-chev" />
                </div>
              </Field>
              <Field label="Ends" hint="multiplicity or role">
                <div className="arrow-row">
                  <LiveInput value={e.fromLabel ?? ''} placeholder="from, e.g. 1" ariaLabel="From end label" onChange={(v) => apply([{ op: 'update_edge', id: e.id, attrs: { from: v || null } }], { coalesce: `from:${e.id}` })} />
                  <ArrowRight size={14} />
                  <LiveInput value={e.toLabel ?? ''} placeholder="to, e.g. 0..*" ariaLabel="To end label" onChange={(v) => apply([{ op: 'update_edge', id: e.id, attrs: { to: v || null } }], { coalesce: `to:${e.id}` })} />
                </div>
              </Field>
            </>
          )}
          <Field label="Color" hint={e.color ?? 'auto'}>
            <Swatches value={e.color} onChange={(c) => apply([{ op: 'update_edge', id: e.id, attrs: { color: c } }])} />
          </Field>
          {d.kind === 'sequence' && (
            <Field label="Message">
              <div className="seg-row">
                {SEQUENCE_FLAGS.map(([flag, text, tip]) => {
                  const on = sequenceFlag(e.attrs, flag);
                  return (
                    <button
                      type="button"
                      key={flag}
                      className={cx('seg seg-text', on && 'on')}
                      onClick={() => apply([{ op: 'update_edge', id: e.id, attrs: { [flag]: on ? null : 'true' } }])}
                      data-tip={tip}
                      aria-label={tip}
                      aria-pressed={on}
                    >
                      {text}
                    </button>
                  );
                })}
              </div>
            </Field>
          )}
        </div>
        <Footer line={e.line} onReveal={props.onReveal} />
      </div>
    );
  }

  const g = d.groups.find((x) => x.id === r.id);
  if (!g) return null;
  const members = d.nodes.filter((n) => n.parent === g.id).length + d.groups.filter((x) => x.parent === g.id).length;
  return (
    <div className="inspector canvas-ui" data-testid="inspector" role="region" aria-label="Inspector">
      <Header
        tile={<GroupKindIcon group={g} size={15} />}
        title={g.label || g.id}
        sub={<span className="ellipsis" title={g.id}>{g.id} · {g.lane ? 'lane' : 'group'}</span>}
        menu={(close) => (
          <>
            {/* A lane's steps can't be left outside every lane: lanes are deleted, not ungrouped. */}
            {!g.lane && (
              <>
                <MenuItem
                  icon={<Ungroup size={14} />}
                  onClick={() => {
                    close();
                    apply([{ op: 'remove_group', id: g.id, keepMembers: true }], { select: [] });
                  }}
                >
                  Ungroup (keep members)
                </MenuItem>
                <MenuSeparator />
              </>
            )}
            {deleteItem(close)}
          </>
        )}
        onClose={props.onClose}
      />
      <div className="insp-body">
        <Field label="Label">
          <LiveInput value={g.label} ariaLabel="Group label" onChange={(v) => apply([{ op: 'update_group', id: g.id, label: v || g.id }], { coalesce: `label:${g.id}` })} />
        </Field>
        <Field label="Color" hint={g.color ?? 'auto'}>
          <Swatches value={g.color} onChange={(c) => apply([{ op: 'update_group', id: g.id, attrs: { color: c } }])} />
        </Field>
        {!g.lane && (
          <Field label="Inside">
            <GroupSelect diagram={d} value={g.parent} exclude={g.id} label="Inside group" onChange={(p) => apply([groupMembershipOp('group', g.id, p)])} />
          </Field>
        )}
        {g.lane ? (
          <Field label="Steps" hint={members}>
            <span className="muted">Drag steps onto the lane to move them here</span>
          </Field>
        ) : (
          <Field label="Members" hint={members}>
            <button type="button" className="btn block" onClick={() => apply([{ op: 'remove_group', id: g.id, keepMembers: true }], { select: [] })}>
              <Ungroup size={14} /> Ungroup (keep members)
            </button>
          </Field>
        )}
      </div>
      <Footer line={g.line} onReveal={props.onReveal} />
    </div>
  );
}
