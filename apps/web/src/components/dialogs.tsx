import { EXAMPLES } from '@diagrammar/core';
import { Check, Copy, FileText, Sparkles } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { BackendInfo } from '../lib/backend/types';
import { diffLines } from '../lib/diff';
import { isMac, normalizeDiagramName } from '../lib/util';
import { WELCOME_SOURCE } from '../lib/welcome';
import { Button, Dialog, cx, useCopy } from './ui';

export function ConfirmDialog(props: { title: string; message: React.ReactNode; confirm: string; danger?: boolean; onConfirm: () => void; onClose: () => void }) {
  return (
    <Dialog
      title={props.title}
      onClose={props.onClose}
      width={420}
      footer={
        <>
          <Button variant="ghost" onClick={props.onClose}>
            Cancel
          </Button>
          <Button
            variant={props.danger ? 'danger' : 'primary'}
            autoFocus
            onClick={() => {
              props.onConfirm();
              props.onClose();
            }}
          >
            {props.confirm}
          </Button>
        </>
      }
    >
      <p className="dialog-text">{props.message}</p>
    </Dialog>
  );
}

const BLANK = `title "Untitled"
direction right

`;

const TEMPLATE_NAMES: Record<string, string> = {
  'web-app': 'Web app',
  'aws-serverless': 'AWS serverless',
  flowchart: 'Flowchart',
  kubernetes: 'Kubernetes',
  'event-driven': 'Event-driven',
  sequence: 'Request flow',
};

export const TEMPLATES: Array<{ id: string; name: string; description: string; source: string }> = [
  { id: 'blank', name: 'Blank', description: 'Start from an empty diagram', source: BLANK },
  ...Object.entries(EXAMPLES).map(([id, ex]) => ({ id, name: TEMPLATE_NAMES[id] ?? id.replace(/-/g, ' ').replace(/^\w/, (c) => c.toUpperCase()), description: ex.description, source: ex.source })),
  { id: 'welcome', name: 'Syntax tour', description: 'The welcome diagram: a tour of the language', source: WELCOME_SOURCE },
];

export function NewDiagramDialog(props: {
  existing: string[];
  folder?: string;
  renderPreview: (source: string) => Promise<string>;
  onCreate: (name: string, source: string) => Promise<void>;
  onImport?: () => void;
  onClose: () => void;
}) {
  const [template, setTemplate] = useState('blank');
  const [name, setName] = useState(props.folder ? props.folder + '/' : '');
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      for (const t of TEMPLATES) {
        if (t.id === 'blank') continue;
        const svg = await props.renderPreview(t.source).catch(() => '');
        if (!alive) return;
        setPreviews((p) => ({ ...p, [t.id]: svg }));
      }
    })();
    return () => {
      alive = false;
    };
  }, []);
  const suggested = useMemo(() => {
    const base = template === 'blank' ? 'untitled' : template;
    let n = base;
    for (let i = 2; props.existing.includes(n); i++) n = `${base}-${i}`;
    return n;
  }, [template, props.existing]);
  const finalName = normalizeDiagramName(name.endsWith('/') ? name + suggested : name) || suggested;
  const taken = props.existing.includes(finalName);
  const submit = async () => {
    if (taken || busy) return;
    setBusy(true);
    setError(null);
    try {
      await props.onCreate(finalName, TEMPLATES.find((t) => t.id === template)!.source);
      props.onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Dialog
      title="New diagram"
      onClose={props.onClose}
      width={760}
      className="new-dialog"
      footer={
        <>
          <span className="foot-note">
            Saved as <code>{finalName}.dg</code>
            {props.onImport && (
              <>
                {' · '}
                <button type="button" className="link-btn inline" onClick={props.onImport}>
                  Import Mermaid, draw.io, Terraform…
                </button>
              </>
            )}
          </span>
          <Button variant="ghost" onClick={props.onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={submit} disabled={taken || busy}>
            Create
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className="field-stack">
          <span>Name</span>
          <input className={cx('input', taken && 'invalid')} value={name} onChange={(e) => setName(e.target.value)} placeholder={suggested} autoFocus spellCheck={false} aria-label="Diagram name" />
          <span className={cx('field-help', (taken || error) && 'error')}>{error ?? (taken ? `"${finalName}" already exists` : 'Use "/" for folders, e.g. payments/checkout')}</span>
        </label>
      </form>
      <div className="template-grid" role="listbox" aria-label="Templates">
        {TEMPLATES.map((t) => (
          <button
            type="button"
            key={t.id}
            role="option"
            aria-selected={template === t.id}
            className={cx('template', template === t.id && 'on')}
            onClick={() => setTemplate(t.id)}
            onDoubleClick={() => {
              setTemplate(t.id);
              setTimeout(submit, 0);
            }}
          >
            <div className="template-thumb">
              {t.id === 'blank' ? <FileText size={28} strokeWidth={1.25} /> : previews[t.id] ? <div className="thumb-svg" dangerouslySetInnerHTML={{ __html: previews[t.id] }} /> : <div className="thumb-loading" />}
            </div>
            <div className="template-name">
              {t.id === 'welcome' && <Sparkles size={12} />} {t.name}
            </div>
            <div className="template-desc">{t.description}</div>
          </button>
        ))}
      </div>
    </Dialog>
  );
}

function Snippet({ label, code, note }: { label: string; code: string; note?: React.ReactNode }) {
  const copy = useCopy();
  const [done, setDone] = useState(false);
  return (
    <div className="snippet">
      <div className="snippet-head">
        <span>{label}</span>
        <button
          type="button"
          className="link-btn"
          onClick={() => {
            void copy(code, `${label} copied`);
            setDone(true);
            setTimeout(() => setDone(false), 1500);
          }}
        >
          {done ? <Check size={13} /> : <Copy size={13} />} {done ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre>
        <code>{code}</code>
      </pre>
      {note && <div className="snippet-note">{note}</div>}
    </div>
  );
}

/** How agents start this Diagrammar: what the server says (a source checkout runs `node …/cli.js`), else npx. */
export function connectLaunch(info: BackendInfo | null): { command: string; args: string[] } {
  const l = info?.launch;
  return l && typeof l.command === 'string' && Array.isArray(l.args) ? l : { command: 'npx', args: ['-y', 'diagrammar'] };
}

/** Words joined into a shell command line, single-quoting those that need it. */
export function shellLine(words: string[]): string {
  return words.map((w) => (/^[\w@%+=:,./-]+$/.test(w) ? w : `'${w.replace(/'/g, `'\\''`)}'`)).join(' ');
}

export function ConnectDialog(props: { info: BackendInfo | null; onClose: () => void }) {
  const api = props.info?.kind === 'api';
  const dir = props.info?.dir;
  const httpUrl = props.info?.mcpUrl ?? `${location.origin}/mcp`;
  const launch = connectLaunch(props.info);
  const args = [...launch.args, 'mcp', ...(dir ? ['--dir', dir] : [])];
  const json = JSON.stringify({ mcpServers: { diagrammar: { command: launch.command, args } } }, null, 2);
  const [tab, setTab] = useState<'claude-code' | 'desktop' | 'http'>('claude-code');
  return (
    <Dialog
      title="Connect an agent"
      description="Agents edit the same diagrams through Diagrammar's MCP server: they read and change the source with structured edits, and you see their changes here live."
      onClose={props.onClose}
      width={620}
    >
      <div className="tabs" role="tablist">
        {(
          [
            ['claude-code', 'Claude Code'],
            ['desktop', 'Claude Desktop / Cursor'],
            ['http', 'HTTP (any client)'],
          ] as const
        ).map(([id, label]) => (
          <button type="button" key={id} role="tab" aria-selected={tab === id} className={cx('tab', tab === id && 'on')} onClick={() => setTab(id)}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'claude-code' && (
        <Snippet
          label="Terminal"
          code={`claude mcp add diagrammar -- ${shellLine([launch.command, ...args])}`}
          note={
            <>
              Then ask: <em>“Draw our checkout flow as a Diagrammar diagram.”</em> Run it in the folder that holds your diagrams (or keep <code>--dir</code>).
            </>
          }
        />
      )}
      {tab === 'desktop' && (
        <Snippet
          label="claude_desktop_config.json · .cursor/mcp.json"
          code={json}
          note="Claude Desktop: Settings → Developer → Edit config. Cursor: Settings → MCP → Add new server. Restart the app afterwards."
        />
      )}
      {tab === 'http' && (
        <>
          <Snippet label="MCP endpoint (Streamable HTTP)" code={httpUrl} note={api ? 'Served by this diagrammar serve process; changes appear here instantly.' : 'Available while `npx diagrammar serve` is running.'} />
          <Snippet label="Claude Code over HTTP" code={`claude mcp add --transport http diagrammar ${httpUrl}`} />
        </>
      )}
      {!api && (
        <div className="callout">
          <strong>You're in browser-only mode.</strong> Diagrams here live in this browser, where agents can't reach them. Run <code>npx diagrammar serve</code> in a project to edit
          its <code>diagrams/</code> folder together with agents.
        </div>
      )}
    </Dialog>
  );
}

export function DiffDialog(props: { mine: string; theirs: string; theirsLabel: string; onClose: () => void; actions?: React.ReactNode }) {
  const ops = useMemo(() => diffLines(props.mine, props.theirs), [props.mine, props.theirs]);
  const changed = ops.filter((o) => o.type !== 'eq').length;
  // Show changes with 3 lines of context.
  const keep = new Set<number>();
  ops.forEach((o, i) => {
    if (o.type !== 'eq') for (let k = Math.max(0, i - 3); k <= Math.min(ops.length - 1, i + 3); k++) keep.add(k);
  });
  const rows: Array<{ gap: true } | { gap?: false; op: (typeof ops)[number] }> = [];
  let last = -1;
  ops.forEach((o, i) => {
    if (!keep.has(i)) return;
    if (last >= 0 && i > last + 1) rows.push({ gap: true });
    rows.push({ op: o });
    last = i;
  });
  return (
    <Dialog title="Your version vs. theirs" description={`${changed} changed line${changed === 1 ? '' : 's'} · red is only in yours, green only in ${props.theirsLabel}`} onClose={props.onClose} width={760} footer={props.actions}>
      <div className="diff">
        {rows.map((r, i) =>
          r.gap ? (
            <div key={i} className="diff-gap">
              ⋯
            </div>
          ) : (
            <div key={i} className={cx('diff-line', r.op.type)}>
              <span className="diff-no">{r.op.a ?? ''}</span>
              <span className="diff-no">{r.op.b ?? ''}</span>
              <span className="diff-sign">{r.op.type === 'add' ? '+' : r.op.type === 'del' ? '−' : ' '}</span>
              <span className="diff-text">{r.op.text || ' '}</span>
            </div>
          ),
        )}
        {!changed && <div className="diff-empty">No differences</div>}
      </div>
    </Dialog>
  );
}

export function ShortcutsDialog(props: { onClose: () => void; mod: string }) {
  const m = props.mod;
  const rows: Array<[string, string]> = [
    [`${m} S`, 'Save now'],
    [`${m} Z  /  ${m} ⇧ Z`, 'Undo / redo (code and canvas share one history)'],
    ['Click, ⇧ click, drag on empty', 'Select, add to selection, box select'],
    ['Drag', 'Move nodes (pins their position)'],
    ['Drag onto / out of a group', 'Move nodes and groups into or out of it'],
    ['Double-click', 'Edit a label · on empty canvas: new node'],
    ['Drag a node handle', 'Connect · drop on empty canvas: new connected node'],
    ['⌫  /  Delete', 'Delete selection'],
    ['Tab  /  ⇧ Tab (canvas focused)', 'Select the next / previous node'],
    [`${isMac ? '⌥' : 'Alt'} Arrow keys`, 'Select the nearest node in that direction'],
    ['Enter', 'Rename the selected element'],
    ['Arrow keys (⇧ = 10px)', 'Nudge selected nodes'],
    [`${m} D`, 'Duplicate selected nodes'],
    [`${m} G`, 'Group selected nodes'],
    [`${m} A`, 'Select everything (in the canvas)'],
    ['Space + drag, scroll', 'Pan'],
    [`${m} scroll, pinch, + / −`, 'Zoom'],
    ['⇧ 1  /  ⇧ 0', 'Zoom to fit / 100%'],
    [`${m} \\`, 'Toggle sidebar'],
    ['Esc', 'Clear selection'],
  ];
  return (
    <Dialog title="Keyboard shortcuts" onClose={props.onClose} width={520}>
      <table className="shortcuts">
        <tbody>
          {rows.map(([k, v]) => (
            <tr key={k}>
              <td>
                <kbd className="kbd">{k}</kbd>
              </td>
              <td>{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Dialog>
  );
}
