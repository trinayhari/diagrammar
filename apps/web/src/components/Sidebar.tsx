import { ChevronRight, FilePlus2, FileText, Folder, FolderOpen, HardDrive, Import, MoreHorizontal, Pencil, Search, Server, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { BackendInfo, DiagramMeta } from '../lib/backend/types';
import { timeAgo } from '../lib/util';
import { IconButton, Menu, MenuItem, cx } from './ui';

interface TreeNode {
  name: string; // full path
  label: string;
  children: TreeNode[];
  file?: DiagramMeta;
}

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
    n.children.sort((a, b) => Number(!!a.file) - Number(!!b.file) || a.label.localeCompare(b.label));
    n.children.forEach(sort);
  };
  sort(root);
  return root.children;
}

export interface SidebarProps {
  diagrams: DiagramMeta[];
  current: string | null;
  info: BackendInfo | null;
  connected: boolean;
  onOpen: (name: string) => void;
  onNew: () => void;
  onImport: () => void;
  onRename: (name: string, newName: string) => void;
  onDelete: (name: string) => void;
}

export function Sidebar(props: SidebarProps) {
  const [q, setQ] = useState('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem('diagrammar:collapsed') ?? '{}');
    } catch {
      return {};
    }
  });
  const [renaming, setRenaming] = useState<string | null>(null);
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

  const row = (n: TreeNode, depth: number) => {
    if (!n.file) {
      const open = !collapsed[n.name] || !!q;
      return (
        <li key={'d:' + n.name}>
          <button type="button" className="tree-row folder" style={{ paddingLeft: 10 + depth * 14 }} onClick={() => toggle(n.name)}>
            <ChevronRight size={13} className={cx('chev', open && 'open')} />
            {open ? <FolderOpen size={14} /> : <Folder size={14} />}
            <span className="tree-label">{n.label}</span>
          </button>
          {open && <ul>{n.children.map((c) => row(c, depth + 1))}</ul>}
        </li>
      );
    }
    const f = n.file;
    const active = f.name === props.current;
    if (renaming === f.name)
      return (
        <li key={'f:' + n.name}>
          <form
            className="tree-rename"
            style={{ paddingLeft: 10 + depth * 14 }}
            onSubmit={(e) => {
              e.preventDefault();
              const v = (new FormData(e.currentTarget).get('name') as string).trim();
              setRenaming(null);
              if (v && v !== f.name) props.onRename(f.name, v);
            }}
          >
            <FileText size={14} />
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
    return (
      <li key={'f:' + n.name}>
        <div className={cx('tree-row file', active && 'active')} style={{ paddingLeft: 24 + depth * 14 }}>
          <button type="button" className="tree-open" onClick={() => props.onOpen(f.name)} onDoubleClick={() => setRenaming(f.name)} title={`${f.name}${f.title ? ` — ${f.title}` : ''}\nEdited ${timeAgo(f.updatedAt)}`}>
            <FileText size={14} />
            <span className="tree-label">{n.label}</span>
          </button>
          <Menu
            align="right"
            className="tree-menu"
            trigger={(open, t) => (
              <IconButton label="More" size="sm" active={open} onClick={t} className="tree-more">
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

  return (
    <aside className="sidebar" data-testid="sidebar">
      <div className="sidebar-head">
        <label className="search">
          <Search size={14} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search diagrams" aria-label="Search diagrams" spellCheck={false} />
        </label>
        <IconButton label="New diagram" shortcut="Alt+N" onClick={props.onNew}>
          <FilePlus2 size={16} />
        </IconButton>
        <IconButton label="Import…" onClick={props.onImport}>
          <Import size={16} />
        </IconButton>
      </div>
      <nav className="tree">
        <ul>{tree.map((n) => row(n, 0))}</ul>
        {!tree.length && <div className="tree-empty">{q ? 'No matching diagrams' : 'No diagrams yet'}</div>}
      </nav>
      <div className="sidebar-foot" title={props.info?.kind === 'api' ? `Workspace folder: ${props.info.dir ?? ''}` : 'Diagrams are stored in this browser (localStorage). Run `npx diagrammar serve` to edit a folder of .dg files with agents.'}>
        {props.info?.kind === 'api' ? <Server size={13} /> : <HardDrive size={13} />}
        <span className="ellipsis">{props.info?.kind === 'api' ? (props.info.dir ?? 'Workspace') : 'Browser storage'}</span>
        <span className={cx('conn-dot', props.connected ? 'on' : 'off')} title={props.connected ? 'Live updates connected' : 'Reconnecting…'} />
      </div>
    </aside>
  );
}
