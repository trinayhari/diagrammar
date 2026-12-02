import { BookOpen, Check, ChevronDown, ChevronRight, FileCodeCorner, FilePlusCorner, Folder, FolderOpen, FolderPlus, Keyboard, Monitor, Moon, MoreHorizontal, Pencil, Search, Settings, Sparkles, Sun, Trash2, Unplug } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { AgentStatus } from '../lib/agents';
import type { BackendInfo, DiagramMeta } from '../lib/backend/types';
import { isMac, timeAgo } from '../lib/util';
import type { Appearance } from './TopBar';
import { Avatar, IconButton, Menu, MenuItem, MenuLabel, MenuSeparator, cx } from './ui';

interface TreeNode {
  name: string; // full path
  label: string;
  children: TreeNode[];
  file?: DiagramMeta;
}

const COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function buildTree(list: DiagramMeta[]): TreeNode[] {
  const root: TreeNode = { name: '', label: '', children: [] };
  for (const d of list) {
    const parts = d.name.split('/');
    let cur = root;
    parts.forEach((p, i) => {
      const path = parts.slice(0, i + 1).join('/');
      const isFile = i === parts.length - 1;
      let child = cur.children.find((c) => c.label === p && !!c.file === isFile);
      if (!child) {
        child = { name: path, label: p, children: [], file: isFile ? d : undefined };
        cur.children.push(child);
      }
      cur = child;
    });
  }
  const sort = (n: TreeNode) => {
    // Folders first, then names in natural order (old-2 before old-10).
    n.children.sort((a, b) => Number(!!a.file) - Number(!!b.file) || COLLATOR.compare(a.label, b.label));
    n.children.forEach(sort);
  };
  sort(root);
  return root.children;
}

const countFiles = (n: TreeNode): number => (n.file ? 1 : n.children.reduce((s, c) => s + countFiles(c), 0));

export interface SidebarProps {
  diagrams: DiagramMeta[];
  current: string | null;
  info: BackendInfo | null;
  connected: boolean;
  /** The agent using this server, if one was seen. */
  agent: AgentStatus | null;
  /** A diagram an agent is changing right now (gets a violet mark). */
  agentFile?: string | null;
  onOpen: (name: string) => void;
  /** New diagram, optionally in a folder. */
  onNew: (folder?: string) => void;
  onRename: (name: string, newName: string) => void;
  onDelete: (name: string) => void;
  onConnect: () => void;
  onSyntax: () => void;
  onShortcuts: () => void;
  appearance: Appearance;
  onAppearance: (a: Appearance) => void;
}

const ROW_PAD = 8;
const INDENT = 19;

export function Sidebar(props: SidebarProps) {
  const [q, setQ] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem('diagrammar:collapsed') ?? '{}');
    } catch {
      return {};
    }
  });
  const [renaming, setRenaming] = useState<string | null>(null);
  const [newFolder, setNewFolder] = useState(false);
  const toggle = (name: string) => {
    const next = { ...collapsed, [name]: !collapsed[name] };
    setCollapsed(next);
    localStorage.setItem('diagrammar:collapsed', JSON.stringify(next));
  };
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return props.diagrams;
    return props.diagrams.filter((d) => d.name.toLowerCase().includes(s) || (d.title ?? '').toLowerCase().includes(s));
  }, [q, props.diagrams]);
  const tree = useMemo(() => buildTree(filtered), [filtered]);

  // Keep the open diagram in view in a long tree (on open, and once the list arrives).
  const navRef = useRef<HTMLElement>(null);
  const hasCurrent = props.diagrams.some((d) => d.name === props.current);
  useEffect(() => {
    const nav = navRef.current;
    const row = nav?.querySelector<HTMLElement>('.tree-row.active');
    if (!nav || !row) return;
    // Scroll the tree only (scrollIntoView would also scroll the app's overflow-hidden ancestors).
    const n = nav.getBoundingClientRect();
    const r = row.getBoundingClientRect();
    if (r.top < n.top) nav.scrollTop -= n.top - r.top + 8;
    else if (r.bottom > n.bottom) nav.scrollTop += r.bottom - n.bottom + 8;
  }, [props.current, hasCurrent]);

  // ⌘K / Ctrl+K: search diagrams.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        search.current?.focus();
        search.current?.select();
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, []);

  const row = (n: TreeNode, depth: number) => {
    const pad = ROW_PAD + depth * INDENT;
    if (!n.file) {
      const open = !collapsed[n.name] || !!q;
      return (
        <li key={'d:' + n.name}>
          <button type="button" className="tree-row folder" style={{ paddingLeft: pad }} onClick={() => toggle(n.name)} aria-expanded={open}>
            {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
            {open ? <FolderOpen size={15} /> : <Folder size={15} />}
            <span className="tree-label">{n.label}</span>
            {!open && <span className="tree-count">{countFiles(n)}</span>}
          </button>
          {open && <ul>{n.children.map((c) => row(c, depth + 1))}</ul>}
        </li>
      );
    }
    const f = n.file;
    const active = f.name === props.current;
    // Files sit under their folder's name (past its chevron); top-level files line up with folders.
    const filePad = depth ? pad : ROW_PAD;
    if (renaming === f.name)
      return (
        <li key={'f:' + n.name}>
          <form
            className="tree-rename"
            style={{ paddingLeft: filePad }}
            onSubmit={(e) => {
              e.preventDefault();
              const v = (new FormData(e.currentTarget).get('name') as string).trim();
              setRenaming(null);
              if (v && v !== f.name) props.onRename(f.name, v);
            }}
          >
            <FileCodeCorner size={15} />
            <input
              name="name"
              className="input sm"
              defaultValue={f.name}
              autoFocus
              aria-label="New name"
              onFocus={(e) => {
                const i = f.name.lastIndexOf('/') + 1;
                e.target.setSelectionRange(i, f.name.length);
              }}
              onBlur={(e) => e.currentTarget.form?.requestSubmit()}
              onKeyDown={(e) => e.key === 'Escape' && setRenaming(null)}
            />
          </form>
        </li>
      );
    const agentHere = props.agentFile === f.name;
    return (
      <li key={'f:' + n.name}>
        <div className={cx('tree-row file', active && 'active')} style={{ paddingLeft: filePad, paddingRight: 4 }}>
          <button
            type="button"
            className="tree-open"
            onClick={() => props.onOpen(f.name)}
            onDoubleClick={() => setRenaming(f.name)}
            title={`${f.name}.dg${f.title ? ` — ${f.title}` : ''}\nEdited ${timeAgo(f.updatedAt)}`}
            aria-current={active ? 'page' : undefined}
          >
            <FileCodeCorner size={15} />
            <span className="tree-label">{n.label}.dg</span>
          </button>
          {agentHere && (
            <span className="tree-agent" title={`${props.agent?.label ?? 'An agent'} is editing`} aria-label={`${props.agent?.label ?? 'An agent'} is editing`}>
              <Sparkles size={9} strokeWidth={2} />
            </span>
          )}
          <Menu
            align="right"
            className="tree-menu"
            trigger={(open, t) => (
              <IconButton label="More" size="xs" active={open} onClick={t} className="tree-more">
                <MoreHorizontal size={14} />
              </IconButton>
            )}
          >
            {(close) => (
              <>
                <MenuItem
                  icon={<Pencil size={14} />}
                  onClick={() => {
                    close();
                    setRenaming(f.name);
                  }}
                >
                  Rename
                </MenuItem>
                <MenuItem
                  icon={<Trash2 size={14} />}
                  danger
                  onClick={() => {
                    close();
                    props.onDelete(f.name);
                  }}
                >
                  Delete
                </MenuItem>
              </>
            )}
          </Menu>
        </div>
      </li>
    );
  };

  const api = props.info?.kind === 'api';
  const mcpUrl = (props.info?.mcpUrl ?? '').replace(/^https?:\/\//, '');
  const a = props.agent;
  return (
    <aside className="sidebar" data-testid="sidebar">
      <label className="search">
        <Search size={14} />
        <input ref={search} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search diagrams" aria-label="Search diagrams" spellCheck={false} onKeyDown={(e) => e.key === 'Escape' && (setQ(''), e.currentTarget.blur())} />
        <kbd className="kbd">{isMac ? '⌘K' : 'Ctrl K'}</kbd>
      </label>
      <div className="side-section tree-section">
        <div className="side-head">
          Workspace
          <div className="side-head-actions">
            <IconButton label="New diagram" shortcut="Alt+N" size="xs" onClick={() => props.onNew()}>
              <FilePlusCorner size={14} />
            </IconButton>
            <IconButton label="New folder" size="xs" onClick={() => setNewFolder(true)}>
              <FolderPlus size={14} />
            </IconButton>
          </div>
        </div>
        <nav className="tree" aria-label="Diagrams" ref={navRef}>
          {newFolder && (
            <form
              className="tree-rename"
              style={{ paddingLeft: ROW_PAD }}
              onSubmit={(e) => {
                e.preventDefault();
                const v = (new FormData(e.currentTarget).get('folder') as string).trim().replace(/^\/+|\/+$/g, '');
                setNewFolder(false);
                // A folder exists once a diagram is in it: start the first one.
                if (v) props.onNew(v);
              }}
            >
              <FolderPlus size={15} />
              <input name="folder" className="input sm" autoFocus placeholder="Folder name" aria-label="New folder name" onBlur={() => setNewFolder(false)} onKeyDown={(e) => e.key === 'Escape' && setNewFolder(false)} />
            </form>
          )}
          <ul>{tree.map((n) => row(n, 0))}</ul>
          {!tree.length && <div className="tree-empty">{q ? 'No matching diagrams' : 'No diagrams yet'}</div>}
        </nav>
      </div>
      <button
        type="button"
        className="mcp-card"
        onClick={props.onConnect}
        data-testid="mcp-card"
        title={api ? `Workspace folder: ${props.info?.dir ?? ''}` : 'Diagrams are stored in this browser. Run `npx diagrammar serve` to edit a folder of .dg files with agents.'}
      >
        <span className="mcp-head">
          {api ? 'MCP server' : 'Browser storage'}
          <span className={cx('status-pill', !(api && props.connected) && 'off')}>{api ? (props.connected ? 'Live' : 'Reconnecting') : 'Local'}</span>
        </span>
        <span className="mcp-agent">
          {api && a?.connected ? (
            <>
              <Avatar agent size="sm" />
              <span className="ellipsis">{a.editing ? `${a.label} is editing` : `${a.label} connected`}</span>
            </>
          ) : (
            <>
              <span className="placeholder">
                <Unplug size={11} />
              </span>
              <span className="ellipsis">{api ? 'No agent connected' : 'Agents need diagrammar serve'}</span>
            </>
          )}
        </span>
        {api && mcpUrl && <span className="mcp-url">{mcpUrl}</span>}
      </button>
      <div className="side-section side-links">
        <button type="button" className="tree-row" onClick={props.onSyntax}>
          <BookOpen size={15} />
          <span>Syntax reference</span>
        </button>
        <Menu
          className="up side-settings"
          trigger={(open, t) => (
            <button type="button" className={cx('tree-row', open && 'active')} onClick={t} aria-haspopup="menu" aria-expanded={open}>
              <Settings size={15} />
              <span>Settings</span>
            </button>
          )}
        >
          {(close) => (
            <>
              <MenuLabel>Appearance</MenuLabel>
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
                  checked={props.appearance === v}
                  hint={props.appearance === v ? <Check size={14} /> : undefined}
                  onClick={() => {
                    close();
                    props.onAppearance(v);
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
                  props.onShortcuts();
                }}
                hint="?"
              >
                Keyboard shortcuts
              </MenuItem>
            </>
          )}
        </Menu>
      </div>
    </aside>
  );
}
