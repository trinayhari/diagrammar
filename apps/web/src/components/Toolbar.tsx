import { SHAPES, type Shape } from '@diagrammar/core';
import { ArrowDown, ArrowRight, ChevronDown, Group, LayoutGrid, Maximize, Minus, Plus, Redo2, Undo2 } from 'lucide-react';
import { kbd } from '../lib/util';
import { ShapeGlyph } from './glyphs';
import { IconButton, Menu, MenuItem } from './ui';

const QUICK: Shape[] = ['rounded', 'rect', 'cylinder', 'person', 'diamond'];

export function Toolbar(props: {
  onAddNode: (shape: Shape) => void;
  onAddGroup: () => void;
  onAutoLayout: () => void;
  hasPins: boolean;
  direction: string;
  onDirection: (d: string) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  readOnly?: boolean;
}) {
  return (
    <div className="toolbar canvas-ui" role="toolbar" aria-label="Canvas tools" data-testid="toolbar">
      {QUICK.map((s) => (
        <IconButton key={s} label={`Add ${s === 'rounded' ? 'node' : s}`} onClick={() => props.onAddNode(s)} disabled={props.readOnly}>
          <ShapeGlyph shape={s} />
        </IconButton>
      ))}
      <Menu
        trigger={(open, t) => (
          <IconButton label="More shapes" active={open} onClick={t} size="sm" className="more-shapes" disabled={props.readOnly}>
            <ChevronDown size={14} style={{ transform: 'rotate(-90deg)' }} />
          </IconButton>
        )}
        className="up"
      >
        {(close) => (
          <div className="shape-menu">
            {SHAPES.filter((s) => !QUICK.includes(s)).map((s) => (
              <MenuItem
                key={s}
                icon={<ShapeGlyph shape={s} size={16} />}
                onClick={() => {
                  close();
                  props.onAddNode(s);
                }}
              >
                {s}
              </MenuItem>
            ))}
          </div>
        )}
      </Menu>
      <span className="tb-sep" />
      <IconButton label="Add group (groups the selected nodes)" shortcut={kbd(`G`)} onClick={props.onAddGroup} disabled={props.readOnly}>
        <Group size={17} />
      </IconButton>
      <IconButton label={props.direction === 'down' ? 'Direction: top to bottom' : 'Direction: left to right'} onClick={() => props.onDirection(props.direction === 'down' ? 'right' : 'down')} disabled={props.readOnly}>
        {props.direction === 'down' ? <ArrowDown size={17} /> : <ArrowRight size={17} />}
      </IconButton>
      <IconButton label={props.hasPins ? 'Auto layout (unpin all nodes)' : 'Auto layout (nothing pinned)'} onClick={props.onAutoLayout} disabled={props.readOnly || !props.hasPins}>
        <LayoutGrid size={17} />
      </IconButton>
      <span className="tb-sep" />
      <IconButton label="Undo" shortcut={kbd(`Z`)} onClick={props.onUndo} disabled={!props.canUndo}>
        <Undo2 size={17} />
      </IconButton>
      <IconButton label="Redo" shortcut={kbd(`⇧Z`)} onClick={props.onRedo} disabled={!props.canRedo}>
        <Redo2 size={17} />
      </IconButton>
    </div>
  );
}

export function ZoomControls(props: { zoom: number; onZoomIn: () => void; onZoomOut: () => void; onFit: () => void; onReset: () => void }) {
  return (
    <div className="zoom canvas-ui" data-testid="zoom">
      <IconButton label="Zoom out" shortcut="−" size="sm" onClick={props.onZoomOut}>
        <Minus size={14} />
      </IconButton>
      <button type="button" className="zoom-pct" onClick={props.onReset} data-tip="Zoom to 100% (⇧0)">
        {Math.round(props.zoom * 100)}%
      </button>
      <IconButton label="Zoom in" shortcut="+" size="sm" onClick={props.onZoomIn}>
        <Plus size={14} />
      </IconButton>
      <IconButton label="Zoom to fit" shortcut="⇧1" size="sm" onClick={props.onFit}>
        <Maximize size={14} />
      </IconButton>
    </div>
  );
}
