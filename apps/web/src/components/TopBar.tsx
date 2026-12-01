import { THEME_DEFS, THEMES } from '@diagrammar/core';
import {
  Bot,
  Check,
  ChevronDown,
  CircleAlert,
  Clipboard,
  Cloud,
  CloudOff,
  Code2,
  Columns2,
  Download,
  FileClock,
  FileCode2,
  FileImage,
  Import,
  Image as ImageIcon,
  Keyboard,
  Loader2,
  Monitor,
  Moon,
  PanelLeft,
  Palette,
  PenTool,
  Plug,
  Shapes,
  Sun,
  Workflow,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { SaveState } from '../lib/session';
import { kbd } from '../lib/util';
import { authorLabel } from './HistoryPanel';
import { Button, IconButton, Menu, MenuItem, MenuLabel, MenuSeparator, Segmented, cx } from './ui';

export type LayoutMode = 'code' | 'split' | 'diagram';
export type Appearance = 'light' | 'dark' | 'system';

export function Logo() {
  return (
    <div className="logo" aria-label="Diagrammar">
      <svg width="22" height="22" viewBox="0 0 32 32" aria-hidden="true">
        <rect width="32" height="32" rx="8" fill="var(--accent)" />
        <rect x="6" y="8" width="9" height="7" rx="2" fill="#fff" />
        <rect x="17" y="17" width="9" height="7" rx="2" fill="#fff" opacity=".7" />
        <path d="M10.5 15v5.5H17" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className="wordmark">Diagrammar</span>
    </div>
  );
}

function DiagramName(props: { name: string | null; onRename: (n: string) => void }) {
  const [editing, setEditing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);
  if (!props.name) return <div className="doc-name muted">—</div>;
  const i = props.name.lastIndexOf('/');
  const folder = i >= 0 ? props.name.slice(0, i + 1) : '';
  const base = props.name.slice(i + 1);
  if (editing)
    return (
      <input
        ref={input}
        className="doc-name-input"
        defaultValue={props.name}
        aria-label="Diagram name"
        spellCheck={false}
        onBlur={(e) => {
          setEditing(false);
          const v = e.target.value.trim();
          if (v && v !== props.name) props.onRename(v);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') {
            (e.target as HTMLInputElement).value = props.name!;
            setEditing(false);
          }
        }}
      />
    );
  return (
    <button type="button" className="doc-name" onClick={() => setEditing(true)} data-tip="Rename">
      {folder && <span className="doc-folder">{folder}</span>}
      <span>{base}</span>
    </button>
  );
}

function SaveBadge(props: { state: SaveState; error?: string; lastRemote?: { author: string; at: number }; onSave: () => void }) {
  const [, tick] = useState(0);
  const recent = props.lastRemote && Date.now() - props.lastRemote.at < 8000;
  useEffect(() => {
    if (!recent) return;
    const t = setTimeout(() => tick((n) => n + 1), 8100 - (Date.now() - props.lastRemote!.at));
    return () => clearTimeout(t);
  }, [recent, props.lastRemote]);
  let icon;
  let text;
  let cls: string = props.state;
  if (recent && (props.state === 'saved' || props.state === 'dirty')) {
    const who = authorLabel(props.lastRemote!.author);
    icon = props.lastRemote!.author === 'agent' ? <Bot size={13} /> : <Cloud size={13} />;
    text = who === 'You' ? 'Changed in another tab' : `Changed by ${who.toLowerCase() === 'agent' ? 'agent' : who.toLowerCase()}`;
    cls = 'remote';
  } else if (props.state === 'saving') {
    icon = <Loader2 size={13} className="spin" />;
    text = 'Saving…';
  } else if (props.state === 'dirty') {
    icon = <span className="dot" />;
    text = 'Unsaved';
  } else if (props.state === 'offline') {
    icon = <CloudOff size={13} />;
    text = 'Offline — retrying';
  } else if (props.state === 'error') {
    icon = <CircleAlert size={13} />;
    text = 'Save failed';
  } else {
    icon = <Check size={13} />;
    text = 'Saved';
  }
  return (
    <button type="button" className={cx('save-badge', cls)} onClick={props.onSave} data-tip={props.error ?? `Save now (${kbd(`S`)})`} data-testid="save-state">
      {icon}
      <span>{text}</span>
    </button>
  );
}

export interface TopBarProps {
  name: string | null;
  onRename: (n: string) => void;
  saveState: SaveState;
  saveError?: string;
  lastRemote?: { author: string; at: number };
  onSave: () => void;
  mode: LayoutMode;
  onMode: (m: LayoutMode) => void;
  /** The diagram's theme directive, or "auto" when it has none (drawn in the app's appearance). */
  theme: string;
  /** A theme name, or "auto" to drop the directive. */
  onTheme: (t: string) => void;
  onExport: (f: 'svg' | 'png' | 'drawio' | 'excalidraw' | 'mermaid' | 'copy-source' | 'copy-svg') => void;
  historyOpen: boolean;
  onHistory: () => void;
  onConnect: () => void;
  onImport: () => void;
  appearance: Appearance;
  onAppearance: (a: Appearance) => void;
  sidebarOpen: boolean;
  onSidebar: () => void;
  onShortcuts: () => void;
  readOnly?: boolean;
}

const THEME_LABELS: Record<string, string> = { auto: 'Auto', default: 'Light', dark: 'Dark', mono: 'Mono', sketch: 'Sketch' };

export function TopBar(p: TopBarProps) {
  return (
    <header className="topbar">
      <div className="topbar-left">
        <IconButton label={p.sidebarOpen ? 'Hide sidebar' : 'Show sidebar'} shortcut={kbd(`\\`)} onClick={p.onSidebar} active={p.sidebarOpen}>
          <PanelLeft size={17} />
        </IconButton>
        <Logo />
        <span className="topbar-sep">/</span>
        <DiagramName name={p.name} onRename={p.onRename} />
        <SaveBadge state={p.saveState} error={p.saveError} lastRemote={p.lastRemote} onSave={p.onSave} />
      </div>
      <div className="topbar-center">
        <Segmented
          label="Layout"
          value={p.mode}
          onChange={p.onMode}
          options={[
            { value: 'code', label: 'Code only', icon: <Code2 size={15} /> },
            { value: 'split', label: 'Split', icon: <Columns2 size={15} /> },
            { value: 'diagram', label: 'Diagram only', icon: <Workflow size={15} /> },
          ]}
        />
      </div>
      <div className="topbar-right">
        <Menu
          align="right"
          trigger={(open, t) => (
            <button type="button" className={cx('btn ghost', open && 'pressed')} onClick={t} data-tip="Diagram theme" aria-label={`Diagram theme: ${THEME_LABELS[p.theme] ?? p.theme}`} disabled={p.readOnly}>
              <Palette size={15} />
              <span className="hide-sm">{THEME_LABELS[p.theme] ?? p.theme}</span>
              <ChevronDown size={13} />
            </button>
          )}
        >
          {(close) => (
            <>
              <MenuLabel>Diagram theme</MenuLabel>
              <MenuItem
                checked={p.theme === 'auto'}
                icon={
                  <span className="theme-chip theme-chip-auto" aria-hidden="true" style={{ borderColor: THEME_DEFS.default.nodeStroke }}>
                    <span style={{ background: THEME_DEFS.default.nodeFill, borderColor: THEME_DEFS.default.nodeStroke, fontFamily: THEME_DEFS.default.font }}>A</span>
                  </span>
                }
                hint={p.theme === 'auto' ? <Check size={14} /> : undefined}
                onClick={() => {
                  close();
                  p.onTheme('auto');
                }}
              >
                Auto (light or dark)
              </MenuItem>
              {THEMES.map((t) => {
                const d = THEME_DEFS[t];
                return (
                  <MenuItem
                    key={t}
                    checked={p.theme === t}
                    icon={
                      <span className="theme-chip" aria-hidden="true" style={{ background: d.background, borderColor: d.nodeStroke }}>
                        <span style={{ background: d.nodeFill, borderColor: d.nodeStroke, fontFamily: d.font }}>A</span>
                      </span>
                    }
                    hint={p.theme === t ? <Check size={14} /> : undefined}
                    onClick={() => {
                      close();
                      p.onTheme(t);
                    }}
                  >
                    {THEME_LABELS[t] ?? t}
                  </MenuItem>
                );
              })}
            </>
          )}
        </Menu>
        <button type="button" className="btn ghost" onClick={p.onImport} data-tip="Import Mermaid, draw.io, DOT, Kubernetes, Compose or Terraform" data-testid="import-button">
          <Import size={15} />
          <span className="hide-sm">Import</span>
        </button>
        <Menu
          align="right"
          trigger={(open, t) => (
            <button type="button" className={cx('btn ghost', open && 'pressed')} onClick={t} data-testid="export-menu">
              <Download size={15} />
              <span className="hide-sm">Export</span>
              <ChevronDown size={13} />
            </button>
          )}
        >
          {(close) => {
            const run = (f: Parameters<TopBarProps['onExport']>[0]) => () => {
              close();
              p.onExport(f);
            };
            return (
              <>
                <MenuItem icon={<FileImage size={15} />} onClick={run('svg')} hint=".svg">
                  SVG image
                </MenuItem>
                <MenuItem icon={<ImageIcon size={15} />} onClick={run('png')} hint=".png 2×">
                  PNG image
                </MenuItem>
                <MenuSeparator />
                <MenuItem icon={<Shapes size={15} />} onClick={run('drawio')} hint=".drawio">
                  draw.io
                </MenuItem>
                <MenuItem icon={<PenTool size={15} />} onClick={run('excalidraw')} hint=".excalidraw">
                  Excalidraw
                </MenuItem>
                <MenuItem icon={<FileCode2 size={15} />} onClick={run('mermaid')} hint=".mmd">
                  Mermaid
                </MenuItem>
                <MenuSeparator />
                <MenuItem icon={<Clipboard size={15} />} onClick={run('copy-source')}>
                  Copy source
                </MenuItem>
                <MenuItem icon={<Clipboard size={15} />} onClick={run('copy-svg')}>
                  Copy SVG
                </MenuItem>
              </>
            );
          }}
        </Menu>
        <IconButton label="History" onClick={p.onHistory} active={p.historyOpen}>
          <FileClock size={17} />
        </IconButton>
        <Menu
          align="right"
          trigger={(_open, t) => (
            <IconButton label="Appearance" onClick={t}>
              {p.appearance === 'dark' ? <Moon size={17} /> : p.appearance === 'light' ? <Sun size={17} /> : <Monitor size={17} />}
            </IconButton>
          )}
        >
          {(close) => (
            <>
              <MenuLabel>App appearance</MenuLabel>
              {(
                [
                  ['light', 'Light', <Sun size={15} key="l" />],
                  ['dark', 'Dark', <Moon size={15} key="d" />],
                  ['system', 'System', <Monitor size={15} key="s" />],
                ] as const
              ).map(([v, label, icon]) => (
                <MenuItem
                  key={v}
                  icon={icon}
                  checked={p.appearance === v}
                  hint={p.appearance === v ? <Check size={14} /> : undefined}
                  onClick={() => {
                    close();
                    p.onAppearance(v);
                  }}
                >
                  {label}
                </MenuItem>
              ))}
              <MenuSeparator />
              <MenuItem
                icon={<Keyboard size={15} />}
                onClick={() => {
                  close();
                  p.onShortcuts();
                }}
                hint="?"
              >
                Keyboard shortcuts
              </MenuItem>
            </>
          )}
        </Menu>
        <Button variant="primary" onClick={p.onConnect} className="connect-btn">
          <Plug size={15} />
          <span className="hide-sm">Connect an agent</span>
        </Button>
      </div>
    </header>
  );
}
