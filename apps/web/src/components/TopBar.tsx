import { THEME_DEFS, THEMES } from '@diagrammar/core';
import {
  Check,
  ChevronDown,
  Clipboard,
  CodeXml,
  Columns2,
  Download,
  FileCode,
  FileImage,
  FileInput,
  Image as ImageIcon,
  Moon,
  PanelLeft,
  Palette,
  PenTool,
  Plug,
  Shapes,
  Sun,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AgentStatus } from '../lib/agents';
import type { SaveState } from '../lib/session';
import { kbd } from '../lib/util';
import { authorLabel } from './HistoryPanel';
import { Avatar, Button, IconButton, Menu, MenuItem, MenuLabel, MenuSeparator, Segmented, cx } from './ui';

export type LayoutMode = 'code' | 'split' | 'diagram';
export type Appearance = 'light' | 'dark' | 'system';

/**
 * The mark ("Elbow": a rounded node, an orthogonal connector with the renderer's 8 px corner, a circle node), inline
 * so it follows light and dark: ink parts in currentColor, the circle in the accent.
 */
export function LogoMark(props: { size?: number; className?: string }) {
  const size = props.size ?? 22;
  return (
    <svg className={cx('logo-mark', props.className)} viewBox="0 0 64 64" width={size} height={size} aria-hidden="true" focusable="false">
      <rect x="6" y="6" width="24" height="24" rx="6" fill="currentColor" />
      <path d="M30 18H38A8 8 0 0 1 46 26V34" fill="none" stroke="currentColor" strokeWidth="5" />
      <circle className="logo-node" cx="46" cy="46" r="12" />
    </svg>
  );
}

export function Logo() {
  return (
    <div className="logo" role="img" aria-label="Diagrammar">
      <LogoMark />
      <span className="wordmark" aria-hidden="true">
        diagrammar
      </span>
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
  const folder = i >= 0 ? props.name.slice(0, i) : '';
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
    <button type="button" className="doc-name" onClick={() => setEditing(true)} data-tip="Rename" aria-label={`Diagram ${props.name}. Rename`}>
      {folder && <span className="doc-folder">{folder} /</span>}
      <span className="ellipsis">{base}.dg</span>
    </button>
  );
}

/** "● Saved": the save state, and the way into version history. */
function SaveBadge(props: { state: SaveState; error?: string; lastRemote?: { author: string; at: number }; agentName?: string; onSave: () => void; historyOpen: boolean; onHistory: () => void }) {
  const [, tick] = useState(0);
  const recent = props.lastRemote && Date.now() - props.lastRemote.at < 8000;
  useEffect(() => {
    if (!recent) return;
    const t = setTimeout(() => tick((n) => n + 1), 8100 - (Date.now() - props.lastRemote!.at));
    return () => clearTimeout(t);
  }, [recent, props.lastRemote]);
  let text;
  let cls: string = props.state;
  if (recent && (props.state === 'saved' || props.state === 'dirty')) {
    const a = props.lastRemote!.author;
    const who = a === 'agent' ? (props.agentName ?? 'an agent') : authorLabel(a);
    text = who === 'You' ? 'Changed in another tab' : a === 'external' ? 'Changed on disk' : `Changed by ${who}`;
    cls = 'remote';
  } else if (props.state === 'saving') text = 'Saving…';
  else if (props.state === 'dirty') text = 'Unsaved';
  else if (props.state === 'offline') text = 'Offline — retrying';
  else if (props.state === 'error') text = 'Save failed';
  else text = 'Saved';
  // A failed save retries on click; otherwise the badge opens the version history (⌘S saves).
  const retry = props.state === 'error' || props.state === 'offline';
  return (
    <button
      type="button"
      className={cx('save-badge', cls, props.historyOpen && 'pressed')}
      onClick={retry ? props.onSave : props.onHistory}
      data-tip={props.error ?? (retry ? 'Retry saving' : `Version history · ${kbd('S')} saves`)}
      aria-pressed={retry ? undefined : props.historyOpen}
      aria-label={text}
      data-testid="save-state"
    >
      <span className="save-dot" aria-hidden="true" />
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
  appDark: boolean;
  onToggleAppearance: () => void;
  sidebarOpen: boolean;
  onSidebar: () => void;
  /** The agent working with this server (presence avatar), when one was seen. */
  agent: AgentStatus | null;
  /** The person's initials (from the server's OS account). */
  userInitials: string;
  userName?: string;
  readOnly?: boolean;
}

export const THEME_LABELS: Record<string, string> = { auto: 'Default', default: 'Light', dark: 'Dark', mono: 'Mono', sketch: 'Sketch' };

export function TopBar(p: TopBarProps) {
  return (
    <header className="topbar">
      <div className="topbar-left">
        <IconButton label={p.sidebarOpen ? 'Hide sidebar' : 'Show sidebar'} shortcut={kbd(`\\`)} onClick={p.onSidebar}>
          <PanelLeft />
        </IconButton>
        <Logo />
        <span className="vsep" />
        <DiagramName name={p.name} onRename={p.onRename} />
        <SaveBadge
          state={p.saveState}
          error={p.saveError}
          lastRemote={p.lastRemote}
          agentName={p.agent?.label}
          onSave={p.onSave}
          historyOpen={p.historyOpen}
          onHistory={p.onHistory}
        />
      </div>
      <div className="topbar-center">
        <Segmented
          label="View"
          value={p.mode}
          onChange={p.onMode}
          options={[
            { value: 'code', label: 'Code', icon: <CodeXml size={14} /> },
            { value: 'split', label: 'Split', icon: <Columns2 size={14} /> },
            { value: 'diagram', label: 'Canvas', icon: <Shapes size={14} /> },
          ]}
        />
      </div>
      <div className="topbar-right">
        <div className="presence" aria-label="Who's here">
          {p.agent?.connected && <Avatar agent title={`${p.agent.label}${p.agent.editing ? ' is editing' : ' is connected'}`} />}
          <Avatar initials={p.userInitials} title={p.userName ? `You (${p.userName})` : 'You'} />
        </div>
        <Menu
          align="right"
          trigger={(open, t) => (
            <button type="button" className={cx('btn ghost outline', open && 'pressed')} onClick={t} data-tip="Diagram theme" aria-label={`Diagram theme: ${THEME_LABELS[p.theme] ?? p.theme}`} disabled={p.readOnly}>
              <Palette size={15} className="muted" />
              <span className="hide-sm">{THEME_LABELS[p.theme] ?? p.theme}</span>
              <ChevronDown size={13} className="chev" />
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
                    <span style={{ background: THEME_DEFS.default.nodeFill, borderColor: THEME_DEFS.default.nodeStroke }}>A</span>
                  </span>
                }
                hint={p.theme === 'auto' ? <Check size={14} /> : undefined}
                onClick={() => {
                  close();
                  p.onTheme('auto');
                }}
              >
                Default (follows light or dark)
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
        <button type="button" className="btn ghost" onClick={p.onImport} data-tip="Import Mermaid, draw.io, DOT, Kubernetes, Compose or Terraform" aria-label="Import" data-testid="import-button">
          <FileInput size={15} className="muted" />
          <span className="hide-sm">Import</span>
        </button>
        <Menu
          align="right"
          trigger={(open, t) => (
            <button type="button" className={cx('btn ghost', open && 'pressed')} onClick={t} data-testid="export-menu" aria-label="Export" aria-haspopup="menu" aria-expanded={open}>
              <Download size={15} className="muted" />
              <span className="hide-sm">Export</span>
              <ChevronDown size={13} className="chev" />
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
                <MenuItem icon={<FileCode size={15} />} onClick={run('mermaid')} hint=".mmd">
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
        <IconButton label={p.appDark ? 'Switch to light mode' : 'Switch to dark mode'} onClick={p.onToggleAppearance}>
          {p.appDark ? <Moon /> : <Sun />}
        </IconButton>
        <span className="vsep" />
        <Button variant="primary" onClick={p.onConnect} className="connect-btn" aria-label="Connect an agent">
          <Plug size={15} />
          <span className="hide-sm">Connect an agent</span>
        </Button>
      </div>
    </header>
  );
}
