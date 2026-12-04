import { SHAPES, type Shape } from '@diagrammar/core';
import { ArrowDown, ArrowRight, Blocks, Group, LayoutGrid, Minus, MousePointer2, Plus, Redo2, Scan, Shapes, Spline, Type, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { IconCache } from '../lib/engine';
import { kbd } from '../lib/util';
import { IconPicker } from './IconPicker';
import { SHAPE_LABELS, ShapeIcon } from './shapes';
import { IconButton, Menu, MenuItem, MenuLabel, MenuSeparator, cx } from './ui';

export type Tool = 'select' | 'connect';

const QUICK: Shape[] = ['rounded', 'cylinder', 'person', 'diamond'];
const MORE: Shape[] = SHAPES.filter((s) => !QUICK.includes(s) && s !== 'icon' && s !== 'text');
/**
 * Kinds whose diagrams have shapes of their own offer only those (and notes): a class diagram's boxes are classes,
 * a state machine's are states and pseudo-states, a mind map's are topics. Start and final states come from `[*]` transitions, so neither
 * is offered anywhere; the other graph kinds offer every generic shape.
 */
const KIND_SHAPES: Record<string, { quick: Shape[]; more: Shape[] }> = {
  class: { quick: ['rounded'], more: ['class', 'note'] },
  state: { quick: ['rounded'], more: ['choice', 'bar', 'history', 'deep-history', 'note'] },
  // A mind map's topics: a plain topic, or one of the shapes Mermaid mind maps draw.
  mindmap: { quick: ['rounded'], more: ['rect', 'circle', 'hexagon', 'cloud'] },
};
const OWN_SHAPES = new Set<Shape>(['class', 'start', 'final', 'choice', 'bar', 'history', 'deep-history']);
/** The toolbar's own buttons for a diagram kind ("Add node" first). */
export const quickShapes = (kind = 'graph'): Shape[] => KIND_SHAPES[kind]?.quick ?? QUICK;
/** The More shapes menu for a diagram kind (after the quick shapes that moved into it). */
export const moreShapes = (kind = 'graph'): Shape[] => KIND_SHAPES[kind]?.more ?? MORE.filter((s) => !OWN_SHAPES.has(s));

function ToolButton(props: { label: string; shortcut?: string; on?: boolean; pressed?: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode; testId?: string; className?: string }) {
  return (
    <button
      type="button"
      className={cx('tool', props.on && 'on', props.pressed && 'pressed', props.className)}
      aria-label={props.label}
      aria-pressed={props.on}
      data-tip={props.shortcut ? `${props.label} (${props.shortcut})` : props.label}
      disabled={props.disabled}
      onClick={props.onClick}
      data-testid={props.testId}
    >
      {props.children}
    </button>
  );
}

/** The floating toolbar, bottom centre: select · shapes · connector, text, icon · undo. */
export function Toolbar(props: {
  tool: Tool;
  onTool: (t: Tool) => void;
  onAddNode: (shape: Shape) => void;
  onAddIcon: (icon: string) => void;
  onAddGroup: () => void;
  onAutoLayout: () => void;
  hasPins: boolean;
  direction: string;
  /** The diagram's kind: the More shapes menu offers its own (pseudo-states in a state machine). */
  kind?: string;
  onDirection: (d: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  icons: IconCache;
  searchIcons: (q: string) => Promise<string[]>;
  readOnly?: boolean;
}) {
  const [picking, setPicking] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!picking) return;
    const down = (e: PointerEvent) => !wrap.current?.contains(e.target as Node) && setPicking(false);
    window.addEventListener('pointerdown', down, true);
    return () => window.removeEventListener('pointerdown', down, true);
  }, [picking]);
  const ro = props.readOnly;
  return (
    <div className="toolbar canvas-ui" role="toolbar" aria-label="Canvas tools" data-testid="toolbar" ref={wrap}>
      <ToolButton label="Select" shortcut="V" on={props.tool === 'select'} onClick={() => props.onTool('select')} testId="tool-select">
        <MousePointer2 />
      </ToolButton>
      <span className="tb-sep" />
      {quickShapes(props.kind).map((s) => (
        // On a narrow canvas only "Add node" stays in the bar; the other quick shapes move into More shapes.
        <ToolButton key={s} label={s === 'rounded' ? 'Add node' : `Add ${SHAPE_LABELS[s].toLowerCase()}`} onClick={() => props.onAddNode(s)} disabled={ro} className={s === 'rounded' ? undefined : 'tb-wide'}>
          <ShapeIcon shape={s} size={17} />
        </ToolButton>
      ))}
      <Menu
        className="up"
        trigger={(open, t) => (
          <ToolButton label="More shapes" pressed={open} onClick={t} disabled={ro}>
            <Shapes />
          </ToolButton>
        )}
      >
        {(close) => (
          <div className="tool-menu">
            <MenuLabel>Shapes</MenuLabel>
            <div className="tool-menu-grid">
              {[...quickShapes(props.kind).slice(1), ...moreShapes(props.kind)].map((s) => (
                <button
                  type="button"
                  role="menuitem"
                  key={s}
                  className={cx('tool', QUICK.includes(s) && 'tb-narrow')}
                  aria-label={`Add ${SHAPE_LABELS[s].toLowerCase()}`}
                  data-tip={SHAPE_LABELS[s]}
                  onClick={() => {
                    close();
                    props.onAddNode(s);
                  }}
                >
                  <ShapeIcon shape={s} />
                </button>
              ))}
            </div>
            <MenuSeparator />
            <MenuItem
              icon={<Group size={15} />}
              hint={kbd('G')}
              onClick={() => {
                close();
                props.onAddGroup();
              }}
            >
              Group selection
            </MenuItem>
            <MenuItem
              icon={props.direction === 'down' ? <ArrowRight size={15} /> : <ArrowDown size={15} />}
              onClick={() => {
                close();
                props.onDirection(props.direction === 'down' ? 'right' : 'down');
              }}
            >
              {props.direction === 'down' ? 'Lay out left to right' : 'Lay out top to bottom'}
            </MenuItem>
            {props.hasPins && (
              <MenuItem
                icon={<LayoutGrid size={15} />}
                onClick={() => {
                  close();
                  props.onAutoLayout();
                }}
              >
                Auto layout (unpin all)
              </MenuItem>
            )}
            <div className="tb-narrow-block">
              <MenuItem
                icon={<Undo2 size={15} />}
                hint={kbd('Z')}
                onClick={() => {
                  close();
                  props.onUndo();
                }}
              >
                Undo
              </MenuItem>
            </div>
            {props.canRedo && (
              <MenuItem
                icon={<Redo2 size={15} />}
                hint={kbd('⇧Z')}
                onClick={() => {
                  close();
                  props.onRedo();
                }}
              >
                Redo
              </MenuItem>
            )}
          </div>
        )}
      </Menu>
      <span className="tb-sep" />
      <ToolButton label="Connect" shortcut="C" on={props.tool === 'connect'} onClick={() => props.onTool(props.tool === 'connect' ? 'select' : 'connect')} disabled={ro} testId="tool-connect">
        <Spline />
      </ToolButton>
      <ToolButton label="Add text" onClick={() => props.onAddNode('text')} disabled={ro}>
        <Type />
      </ToolButton>
      <ToolButton label="Add icon" pressed={picking} onClick={() => setPicking((p) => !p)} disabled={ro}>
        <Blocks />
      </ToolButton>
      <span className="tb-sep tb-wide" />
      <ToolButton label="Undo" shortcut={kbd('Z')} onClick={props.onUndo} disabled={!props.canUndo} className="tb-wide">
        <Undo2 />
      </ToolButton>
      {picking && (
        <div className="toolbar-popover" role="dialog" aria-label="Add an icon node">
          <IconPicker
            icons={props.icons}
            search={props.searchIcons}
            onClose={() => setPicking(false)}
            onPick={(name) => {
              setPicking(false);
              props.onAddIcon(name);
            }}
          />
        </div>
      )}
    </div>
  );
}

export function ZoomControls(props: { zoom: number; onZoomIn: () => void; onZoomOut: () => void; onFit: () => void; onReset: () => void }) {
  return (
    <div className="zoom canvas-ui" data-testid="zoom">
      <IconButton label="Zoom out" shortcut="−" onClick={props.onZoomOut} className="zoom-step">
        <Minus />
      </IconButton>
      <button type="button" className="zoom-pct" onClick={props.onReset} data-tip="Zoom to 100% (⇧0)" aria-label={`${Math.round(props.zoom * 100)}%`}>
        {Math.round(props.zoom * 100)}%
      </button>
      <IconButton label="Zoom in" shortcut="+" onClick={props.onZoomIn} className="zoom-step">
        <Plus />
      </IconButton>
      <span className="tb-sep zoom-step" />
      <IconButton label="Zoom to fit" shortcut="⇧1" onClick={props.onFit}>
        <Scan />
      </IconButton>
    </div>
  );
}
