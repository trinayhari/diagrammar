import { PALETTE, PALETTE_NAMES, SHAPES, type Diagram, type EditOp } from '@diagrammar/core';
import { ArrowRight, Boxes, Circle, Group, Pin, PinOff, Spline, Trash2, Ungroup, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { addGroupOps, attrOps, edgeLookOp, groupMembershipOp } from '../lib/canvasOps';
import type { IconCache } from '../lib/engine';
import { parseRefKey, type Selection } from '../lib/model';
import { IconPicker } from './IconPicker';
import { IconPreview, ShapeGlyph, iconMarkup } from './glyphs';
import { IconButton, cx } from './ui';

export interface InspectorProps {
  diagram: Diagram;
  selection: Selection;
  icons: IconCache;
  searchIcons: (q: string) => Promise<string[]>;
  onApply: (ops: EditOp[], opts?: { select?: Selection; coalesce?: string }) => void;
  onDelete: () => void;
  onClose: () => void;
  onRenameId: (id: string, newId: string) => void;
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="field">
      <div className="field-label">{label}</div>
      <div className="field-body">{children}</div>
    </div>
  );
}

/** Text input that applies as you type (one coalesced undo step) and on Enter. */
function LiveInput(props: { value: string; onChange: (v: string) => void; placeholder?: string; mono?: boolean; commitOnly?: boolean; ariaLabel: string }) {
  const [v, setV] = useState(props.value);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setV(props.value);
  }, [props.value, focused]);
  return (
    <input
      className={cx('input', props.mono && 'mono')}
      value={v}
      aria-label={props.ariaLabel}
      placeholder={props.placeholder}
      spellCheck={false}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        if (v !== props.value) props.onChange(v);
      }}
      onChange={(e) => {
        setV(e.target.value);
        if (!props.commitOnly) props.onChange(e.target.value);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          if (v !== props.value) props.onChange(v);
          (e.target as HTMLInputElement).blur();
        } else if (e.key === 'Escape') {
          setV(props.value);
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}

function Swatches(props: { value?: string; onChange: (c: string | null) => void }) {
  return (
    <div className="swatches">
      <button type="button" className={cx('swatch none', !props.value && 'on')} title="Default" aria-label="Default color" onClick={() => props.onChange(null)}>
        <X size={12} />
      </button>
      {PALETTE_NAMES.map((n) => (
        <button
          type="button"
          key={n}
          className={cx('swatch', props.value === n && 'on')}
          style={{ ['--sw' as string]: PALETTE[n].accent, ['--sw-fill' as string]: PALETTE[n].light.fill }}
          title={n}
          aria-label={n}
          onClick={() => props.onChange(n)}
        />
      ))}
    </div>
  );
}

function GroupSelect(props: { diagram: Diagram; value: string | null; exclude?: string; onChange: (g: string | null) => void }) {
  const groups = props.diagram.groups.filter((g) => g.id !== props.exclude);
  return (
    <select className="input" value={props.value ?? ''} aria-label="Group" onChange={(e) => props.onChange(e.target.value || null)}>
      <option value="">— None (top level) —</option>
      {groups.map((g) => (
        <option key={g.id} value={g.id}>
          {g.label} ({g.id})
        </option>
      ))}
    </select>
  );
}

const HEADS = ['none', 'arrow', 'open', 'diamond', 'circle'];

/** The attribute to write for a shape: the default (rounded, or icon for nodes with an icon) is left out. */
function shapeValue(shape: string, hasIcon: boolean): string | null {
  if (hasIcon) return shape === 'icon' ? null : shape;
  return shape === 'rounded' ? null : shape;
}

export function Inspector(props: InspectorProps) {
  const { diagram: d, selection } = props;
  const [picking, setPicking] = useState(false);
  useEffect(() => setPicking(false), [selection.join('|')]);
  const refs = selection.map(parseRefKey);
  if (!refs.length) return null;
  const apply = props.onApply;

  const header = (icon: ReactNode, title: ReactNode, extra?: ReactNode) => (
    <div className="insp-head">
      <span className="insp-kind">{icon}</span>
      <div className="insp-title">{title}</div>
      {extra}
      <IconButton label="Delete" shortcut="⌫" size="sm" onClick={props.onDelete}>
        <Trash2 size={14} />
      </IconButton>
      <IconButton label="Close" shortcut="Esc" size="sm" onClick={props.onClose}>
        <X size={14} />
      </IconButton>
    </div>
  );

  if (refs.length > 1) {
    const nodes = refs.filter((r) => r.kind === 'node');
    const edges = refs.filter((r) => r.kind === 'edge');
    return (
      <div className="inspector canvas-ui" data-testid="inspector">
        {header(<Boxes size={14} />, `${refs.length} selected`)}
        <Field label="Color">
          <Swatches onChange={(c) => apply(attrOps(selection, { node: { color: c }, edge: { color: c }, group: { color: c } }))} />
        </Field>
        {nodes.length > 0 && (
          <Field label="Shape">
            <div className="shape-grid">
              {SHAPES.filter((s) => s !== 'icon').map((s) => (
                <button type="button" key={s} className="shape-cell" title={s} onClick={() => apply(attrOps(selection, { node: { shape: s === 'rounded' ? null : s } }))}>
                  <ShapeGlyph shape={s} />
                </button>
              ))}
            </div>
          </Field>
        )}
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
    );
  }

  const r = refs[0];
  if (r.kind === 'node') {
    const n = d.nodes.find((x) => x.id === r.id);
    if (!n) return null;
    const pinned = !!d.positions[n.id];
    const upd = (attrs: Record<string, string | null>, coalesce?: string) => apply([{ op: 'update_node', id: n.id, attrs }], { coalesce });
    return (
      <div className="inspector canvas-ui" data-testid="inspector">
        {header(<ShapeGlyph shape={n.shape} size={14} />, <LiveInput mono value={n.id} ariaLabel="Node id" commitOnly onChange={(v) => v && v !== n.id && props.onRenameId(n.id, v)} />)}
        <Field label="Label">
          <LiveInput value={n.label} ariaLabel="Label" onChange={(v) => apply([{ op: 'update_node', id: n.id, label: v || n.id }], { coalesce: `label:${n.id}` })} />
        </Field>
        <Field label="Shape">
          <div className="shape-grid">
            {SHAPES.map((s) => (
              <button
                type="button"
                key={s}
                className={cx('shape-cell', n.shape === s && 'on')}
                title={s}
                aria-label={`Shape ${s}`}
                onClick={() => upd({ shape: shapeValue(s, !!n.icon) })}
              >
                <ShapeGlyph shape={s} />
              </button>
            ))}
          </div>
        </Field>
        <Field label="Color">
          <Swatches value={n.color} onChange={(c) => upd({ color: c })} />
        </Field>
        <Field label="Icon">
          <div className="icon-row">
            <button type="button" className="btn icon-choose" onClick={() => setPicking((p) => !p)}>
              <IconPreview svg={iconMarkup(n.icon ? props.icons.resolver(n.icon) : undefined)} size={18} />
              <span className="mono ellipsis">{n.icon ?? 'Choose icon…'}</span>
            </button>
            {n.icon && (
              <IconButton label="Remove icon" size="sm" onClick={() => upd({ icon: null })}>
                <X size={14} />
              </IconButton>
            )}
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
        <Field label="Group">
          <GroupSelect diagram={d} value={n.parent} onChange={(g) => apply([groupMembershipOp('node', n.id, g)])} />
        </Field>
        {pinned && (
          <div className="insp-foot">
            <Pin size={13} /> Position pinned
            <button type="button" className="link-btn" onClick={() => apply([{ op: 'unpin', ids: [n.id] }])}>
              <PinOff size={13} /> Auto-place
            </button>
          </div>
        )}
      </div>
    );
  }

  if (r.kind === 'edge') {
    const e = d.edges.find((x) => x.id === r.id);
    if (!e) return null;
    const look = (p: Parameters<typeof edgeLookOp>[1]) => apply([edgeLookOp(e, p)]);
    const label = (id: string) => d.nodes.find((n) => n.id === id)?.label ?? d.groups.find((g) => g.id === id)?.label ?? id;
    return (
      <div className="inspector canvas-ui" data-testid="inspector">
        {header(
          <Spline size={14} />,
          <span className="edge-title">
            <span className="ellipsis">{label(e.from)}</span>
            <ArrowRight size={12} />
            <span className="ellipsis">{label(e.to)}</span>
          </span>,
        )}
        <Field label="Label">
          <LiveInput value={e.label ?? ''} placeholder="Add a label" ariaLabel="Edge label" onChange={(v) => apply([{ op: 'update_edge', id: e.id, label: v || null }], { coalesce: `label:${e.id}` })} />
        </Field>
        <Field label="Line">
          <div className="seg-row">
            {(['solid', 'dashed', 'dotted'] as const).map((s) => (
              <button type="button" key={s} className={cx('seg', e.style === s && 'on')} onClick={() => look({ style: s })} title={s} aria-label={`Line ${s}`}>
                <svg width="28" height="10" viewBox="0 0 28 10">
                  <line x1="2" y1="5" x2="26" y2="5" stroke="currentColor" strokeWidth="2" strokeDasharray={s === 'dashed' ? '5 3' : s === 'dotted' ? '1.5 3' : undefined} strokeLinecap="round" />
                </svg>
              </button>
            ))}
            <span className="seg-gap" />
            {[1.5, 2.5, 4].map((t) => (
              <button type="button" key={t} className={cx('seg', e.thickness === t && 'on')} onClick={() => look({ thickness: t })} title={`${t}px`} aria-label={`Thickness ${t}`}>
                <svg width="20" height="10" viewBox="0 0 20 10">
                  <line x1="2" y1="5" x2="18" y2="5" stroke="currentColor" strokeWidth={t} strokeLinecap="round" />
                </svg>
              </button>
            ))}
          </div>
        </Field>
        <Field label="Arrows">
          <div className="arrow-row">
            <select className="input" aria-label="Start head" value={e.arrowStart} onChange={(ev) => look({ arrowStart: ev.target.value })}>
              {HEADS.map((h) => (
                <option key={h}>{h}</option>
              ))}
            </select>
            <ArrowRight size={14} className="muted" />
            <select className="input" aria-label="End head" value={e.arrowEnd} onChange={(ev) => look({ arrowEnd: ev.target.value })}>
              {HEADS.map((h) => (
                <option key={h}>{h}</option>
              ))}
            </select>
          </div>
        </Field>
        <Field label="Color">
          <Swatches value={e.color} onChange={(c) => apply([{ op: 'update_edge', id: e.id, attrs: { color: c } }])} />
        </Field>
      </div>
    );
  }

  const g = d.groups.find((x) => x.id === r.id);
  if (!g) return null;
  return (
    <div className="inspector canvas-ui" data-testid="inspector">
      {header(<Circle size={14} />, <span className="mono">{g.id}</span>)}
      <Field label="Label">
        <LiveInput value={g.label} ariaLabel="Group label" onChange={(v) => apply([{ op: 'update_group', id: g.id, label: v || g.id }], { coalesce: `label:${g.id}` })} />
      </Field>
      <Field label="Color">
        <Swatches value={g.color} onChange={(c) => apply([{ op: 'update_group', id: g.id, attrs: { color: c } }])} />
      </Field>
      <Field label="Inside">
        <GroupSelect diagram={d} value={g.parent} exclude={g.id} onChange={(p) => apply([groupMembershipOp('group', g.id, p)])} />
      </Field>
      <button type="button" className="btn block" onClick={() => apply([{ op: 'remove_group', id: g.id, keepMembers: true }], { select: [] })}>
        <Ungroup size={14} /> Ungroup (keep members)
      </button>
    </div>
  );
}
