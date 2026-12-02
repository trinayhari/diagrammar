import { PALETTE, SHAPES, type Diagram, type DiagramGroup, type EditOp } from '@diagrammar/core';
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
  Sparkle,
  Spline,
  SquareDashed,
  TextCursor,
  Trash2,
  Ungroup,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { addGroupOps, attrOps, edgeLookOp, groupMembershipOp } from '../lib/canvasOps';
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
  /** Put the code cursor on a source line. */
  onReveal: (line: number) => void;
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
function LiveInput(props: { value: string; onChange: (v: string) => void; placeholder?: string; mono?: boolean; commitOnly?: boolean; ariaLabel: string; bare?: boolean }) {
  const [v, setV] = useState(props.value);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setV(props.value);
  }, [props.value, focused]);
  return (
    <input
      className={props.bare ? undefined : cx('input', props.mono && 'mono')}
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

/** The inspector's colours: Auto (no colour attribute) first, then the palette's most used hues. */
const SWATCHES = ['blue', 'sky', 'teal', 'green', 'amber', 'orange', 'red', 'pink', 'purple'];

function Swatches(props: { value?: string; onChange: (c: string | null) => void }) {
  const extra = props.value && !SWATCHES.includes(props.value) ? [props.value] : [];
  return (
    <div className="swatches" role="radiogroup" aria-label="Color">
      <button type="button" role="radio" aria-checked={!props.value} className={cx('swatch auto', !props.value && 'on')} data-tip="Auto" aria-label="Auto color" onClick={() => props.onChange(null)}>
        <Sparkle size={10} />
      </button>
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

const HEADS = ['none', 'arrow', 'open', 'diamond', 'circle'];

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

function Header(props: { tile: ReactNode; tileIsIcon?: boolean; title: ReactNode; sub: ReactNode; menu?: (close: () => void) => ReactNode; onClose: () => void }) {
  return (
    <div className="insp-head">
      <span className={cx('insp-tile', props.tileIsIcon && 'has-icon')}>{props.tile}</span>
      <div className="insp-title">
        <div className="insp-name">{props.title}</div>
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
    return (
      <div className="inspector canvas-ui" data-testid="inspector" role="region" aria-label="Inspector">
        <Header
          tile={iconSvg ? <IconPreview svg={iconSvg} size={28} /> : <ShapeIcon shape={n.shape} size={15} />}
          tileIsIcon={!!iconSvg}
          title={n.label || n.id}
          sub={
            <>
              <span ref={idInput} style={{ display: 'contents' }}>
                <LiveInput bare value={n.id} ariaLabel="Node id" commitOnly onChange={(v) => v && v !== n.id && props.onRenameId(n.id, v)} />
              </span>
              <span className="insp-id-kind">&nbsp;·&nbsp;node</span>
            </>
          }
          menu={(close) => (
            <>
              <MenuItem
                icon={<Pencil size={14} />}
                onClick={() => {
                  close();
                  idInput.current?.querySelector('input')?.focus();
                }}
              >
                Rename id
              </MenuItem>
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
          <Field label="Label">
            <LiveInput value={n.label} ariaLabel="Label" onChange={(v) => apply([{ op: 'update_node', id: n.id, label: v || n.id }], { coalesce: `label:${n.id}` })} />
          </Field>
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
          <ShapePicker value={n.shape} onPick={(s) => upd({ shape: shapeValue(s, !!n.icon) })} />
          <Field label="Color" hint={n.color ?? 'auto'}>
            <Swatches value={n.color} onChange={(c) => upd({ color: c })} />
          </Field>
          <Field label="Group">
            <GroupSelect diagram={d} value={n.parent} label="Group" onChange={(g) => apply([groupMembershipOp('node', n.id, g)])} />
          </Field>
          <Field label="Connections" hint={conns.length}>
            {conns.length ? (
              <div className="conn-list">
                {conns.map((e) => {
                  const out = e.from === n.id;
                  const peer = out ? e.to : e.from;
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
    const look = (p: Parameters<typeof edgeLookOp>[1]) => apply([edgeLookOp(e, p)]);
    const label = (id: string) => d.nodes.find((n) => n.id === id)?.label ?? d.groups.find((g) => g.id === id)?.label ?? id;
    return (
      <div className="inspector canvas-ui" data-testid="inspector" role="region" aria-label="Inspector">
        <Header
          tile={<Spline size={15} />}
          title={
            <span className="edge-title">
              <span className="ellipsis">{label(e.from)}</span>
              <ArrowRight size={12} />
              <span className="ellipsis">{label(e.to)}</span>
            </span>
          }
          sub={<span className="ellipsis">{e.id} · edge</span>}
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
                  {HEADS.map((h) => (
                    <option key={h}>{h}</option>
                  ))}
                </select>
                <ChevronsUpDown size={14} className="select-chev" />
              </div>
              <ArrowRight size={14} />
              <div className="select-box no-icon" style={{ flex: 1 }}>
                <select aria-label="End head" value={e.arrowEnd} onChange={(ev) => look({ arrowEnd: ev.target.value })}>
                  {HEADS.map((h) => (
                    <option key={h}>{h}</option>
                  ))}
                </select>
                <ChevronsUpDown size={14} className="select-chev" />
              </div>
            </div>
          </Field>
          <Field label="Color" hint={e.color ?? 'auto'}>
            <Swatches value={e.color} onChange={(c) => apply([{ op: 'update_edge', id: e.id, attrs: { color: c } }])} />
          </Field>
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
        sub={<span className="ellipsis">{g.id} · group</span>}
        menu={(close) => (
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
        <Field label="Inside">
          <GroupSelect diagram={d} value={g.parent} exclude={g.id} label="Inside group" onChange={(p) => apply([groupMembershipOp('group', g.id, p)])} />
        </Field>
        <Field label="Members" hint={members}>
          <button type="button" className="btn block" onClick={() => apply([{ op: 'remove_group', id: g.id, keepMembers: true }], { select: [] })}>
            <Ungroup size={14} /> Ungroup (keep members)
          </button>
        </Field>
      </div>
      <Footer line={g.line} onReveal={props.onReveal} />
    </div>
  );
}
