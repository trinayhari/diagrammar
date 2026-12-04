import { EXAMPLES, SYNTAX_GUIDE } from '@diagrammar/core';
import { Check, CircleCheck, Copy, FileText, Globe, Server, Sparkles } from 'lucide-react';
import claudeLogo from '../assets/clients/claude.svg?raw';
import cursorLogo from '../assets/clients/cursor.svg?raw';
import openaiLogo from '../assets/clients/openai.svg?raw';
import vscodeLogo from '../assets/clients/vscode.svg?raw';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { agentLabel, agentStatus } from '../lib/agents';
import type { AgentPresence, BackendInfo } from '../lib/backend/types';
import { diffLines } from '../lib/diff';
import { isMac, normalizeDiagramName, timeAgo } from '../lib/util';
import { WELCOME_SOURCE } from '../lib/welcome';
import { Button, Dialog, IconButton, cx, radioGroupKeys, useCopy } from './ui';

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
  sequence: 'OAuth login (sequence)',
  'sequence-checkout': 'Checkout (sequence)',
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

/** How agents start this Diagrammar: what the server says (a source checkout runs `node …/cli.js`), else npx. */
export function connectLaunch(info: BackendInfo | null): { command: string; args: string[] } {
  const l = info?.launch;
  return l && typeof l.command === 'string' && Array.isArray(l.args) ? l : { command: 'npx', args: ['-y', 'diagrammar'] };
}

/** Words joined into a shell command line, single-quoting those that need it. */
export function shellLine(words: string[]): string {
  return words.map((w) => (/^[\w@%+=:,./-]+$/.test(w) ? w : `'${w.replace(/'/g, `'\\''`)}'`)).join(' ');
}

export type ClientId = 'claude-code' | 'codex' | 'cursor' | 'claude-desktop' | 'vscode' | 'http';

interface ClientSetup {
  /** Step 2's title. */
  step: string;
  /** A terminal command (shown after a `$`), or a config file's JSON. */
  code: string;
  kind: 'shell' | 'json' | 'url';
  note?: ReactNode;
}

/** The six clients the dialog knows, with their own logos (Iconify's logos and simple-icons; a globe for HTTP). */
export const CLIENTS: Array<{ id: ClientId; name: string; logo: string | null }> = [
  { id: 'claude-code', name: 'Claude Code', logo: claudeLogo },
  { id: 'codex', name: 'Codex', logo: openaiLogo },
  { id: 'cursor', name: 'Cursor', logo: cursorLogo },
  { id: 'claude-desktop', name: 'Claude Desktop', logo: claudeLogo },
  { id: 'vscode', name: 'VS Code', logo: vscodeLogo },
  { id: 'http', name: 'Any client (HTTP)', logo: null },
];

function ClientLogo({ logo }: { logo: string | null }) {
  if (!logo)
    return (
      <span className="client-logo" aria-hidden="true">
        <Globe size={22} strokeWidth={1.75} />
      </span>
    );
  return <span className="client-logo" aria-hidden="true" dangerouslySetInnerHTML={{ __html: logo }} />;
}

/** What to run or paste for each client, for this server (its launch command, folder and MCP URL). */
export function clientSetup(id: ClientId, info: BackendInfo | null, origin = typeof location !== 'undefined' ? location.origin : 'http://127.0.0.1:5178'): ClientSetup {
  const launch = connectLaunch(info);
  const dir = info?.dir;
  const args = [...launch.args, 'mcp', ...(dir ? ['--dir', dir] : ['--dir', './diagrams'])];
  const line = shellLine([launch.command, ...args]);
  const url = info?.mcpUrl ?? `${origin}/mcp`;
  const server = { command: launch.command, args };
  switch (id) {
    case 'claude-code':
      return { step: "Add the server, in your project's folder", kind: 'shell', code: `claude mcp add diagrammar -- ${line}` };
    case 'codex':
      return { step: "Add the server, in your project's folder", kind: 'shell', code: `codex mcp add diagrammar -- ${line}` };
    case 'vscode':
      return { step: 'Add the server to VS Code', kind: 'shell', code: `code --add-mcp ${shellLine([JSON.stringify({ name: 'diagrammar', ...server })])}` };
    case 'cursor':
      return { step: 'Add it to .cursor/mcp.json in your project', kind: 'json', code: JSON.stringify({ mcpServers: { diagrammar: server } }, null, 2), note: 'Or Cursor Settings › MCP › Add new server.' };
    case 'claude-desktop':
      return {
        step: 'Add it to claude_desktop_config.json',
        kind: 'json',
        code: JSON.stringify({ mcpServers: { diagrammar: server } }, null, 2),
        note: 'Claude Desktop: Settings › Developer › Edit config, then restart the app.',
      };
    case 'http':
      return { step: 'Point your client at the MCP endpoint (Streamable HTTP)', kind: 'url', code: url, note: <>Claude Code over HTTP: <code>claude mcp add --transport http diagrammar {url}</code></> };
  }
}

function CopyButton(props: { text: string; what: string }) {
  const copy = useCopy();
  const [done, setDone] = useState(false);
  return (
    <IconButton
      label={`Copy ${props.what}`}
      onClick={() => {
        void copy(props.text, `${props.what[0].toUpperCase()}${props.what.slice(1)} copied`);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? <Check /> : <Copy />}
    </IconButton>
  );
}

/** A one-line command that may be wider than its box: it scrolls (focusable, for keys) and fades at the edge. */
function ScrollPre(props: { text: string; label: string }) {
  const ref = useRef<HTMLPreElement>(null);
  const [over, setOver] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setOver(el.scrollWidth - el.clientWidth > 1 && el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
    check();
    el.addEventListener('scroll', check, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(check) : null;
    ro?.observe(el);
    return () => {
      el.removeEventListener('scroll', check);
      ro?.disconnect();
    };
  }, [props.text]);
  return (
    <pre ref={ref} className={cx(over && 'overflows')} tabIndex={over ? 0 : undefined} aria-label={props.label} title={over ? props.text : undefined}>
      {props.text}
    </pre>
  );
}

/** "2 min ago" / "12s ago" for the status box. */
function since(at: string | number, now: number): string {
  const s = Math.max(0, Math.round((now - new Date(at).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return timeAgo(at);
}

const PROMPT = 'Draw our checkout flow as a Diagrammar diagram';

export function ConnectDialog(props: { info: BackendInfo | null; agents?: AgentPresence[]; onSyntax: () => void; onClose: () => void }) {
  const api = props.info?.kind === 'api';
  const latest = props.agents?.[0];
  const detected = CLIENTS.find((c) => latest && agentLabel(latest.client) === c.name)?.id;
  const [client, setClient] = useState<ClientId>(() => {
    const saved = localStorage.getItem('diagrammar:client') as ClientId | null;
    return detected ?? (saved && CLIENTS.some((c) => c.id === saved) ? saved : 'claude-code');
  });
  const pick = (id: ClientId) => {
    setClient(id);
    try {
      localStorage.setItem('diagrammar:client', id);
    } catch {
      /* private mode */
    }
  };
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const setup = clientSetup(client, props.info);
  const status = agentStatus(props.agents, now);
  const url = props.info?.mcpUrl ?? `${location.origin}/mcp`;
  return (
    <Dialog
      title="Connect an agent"
      description="Agents read and edit your diagrams through Diagrammar's MCP server. Their changes show up here live, marked with the agent's name, and you can undo any of them."
      onClose={props.onClose}
      width={640}
      className="connect-dialog"
      footer={
        <>
          <span className="foot-url" title={api ? `Workspace folder: ${props.info?.dir ?? ''}` : undefined}>
            <Server size={14} />
            <span className="ellipsis">{api ? url : 'Browser-only mode: no MCP server'}</span>
          </span>
          <Button onClick={props.onSyntax}>Syntax reference</Button>
          <Button variant="primary" onClick={props.onClose}>
            Done
          </Button>
        </>
      }
    >
      <div className="step">
        <div className="step-title">
          <span className="step-num">1</span>
          <span>Pick your agent</span>
        </div>
        <div className="client-grid" role="radiogroup" aria-label="Agent" onKeyDown={(e) => radioGroupKeys(e, CLIENTS.map((c) => c.id), client, pick)}>
          {CLIENTS.map((c) => (
            <button type="button" key={c.id} role="radio" aria-checked={client === c.id} tabIndex={client === c.id ? 0 : -1} className={cx('client-card', client === c.id && 'on')} onClick={() => pick(c.id)}>
              <ClientLogo logo={c.logo} />
              <span className="ellipsis">{c.name}</span>
              {client === c.id && <CircleCheck size={16} className="check" aria-hidden="true" />}
            </button>
          ))}
        </div>
      </div>
      <div className="step">
        <div className="step-title">
          <span className="step-num">2</span>
          <span>{setup.step}</span>
        </div>
        <div className="cmd-block" data-testid="connect-command">
          {setup.kind === 'shell' && <span className="cmd-prompt" aria-hidden="true">$</span>}
          <ScrollPre text={setup.code} label={setup.kind === 'json' ? 'Config' : setup.kind === 'url' ? 'MCP URL' : 'Command'} />
          <CopyButton text={setup.code} what={setup.kind === 'json' ? 'config' : setup.kind === 'url' ? 'URL' : 'command'} />
        </div>
        {setup.note && <div className="cmd-note">{setup.note}</div>}
      </div>
      <div className="step">
        <div className="step-title">
          <span className="step-num">3</span>
          <span>Ask for a diagram</span>
        </div>
        <div className="cmd-block prose">
          <pre>{PROMPT}</pre>
          <CopyButton text={PROMPT} what="prompt" />
        </div>
      </div>
      <div className="status-box" data-testid="connect-status" aria-live="polite">
        {!api ? (
          <>
            <div className="status-line">
              <span className="pulse-dot off" />
              <span>Browser-only mode</span>
            </div>
            <div className="status-sub">
              Diagrams here live in this browser, where agents can't reach them. Run <code>npx diagrammar serve</code> in your project to work with agents.
            </div>
          </>
        ) : status?.connected ? (
          <>
            <div className="status-line">
              <span className="pulse-dot" />
              <span>{status.label} connected</span>
              <span className="status-meta">
                · {since(status.agent.connectedAt, now)} · {status.agent.toolCalls} tool call{status.agent.toolCalls === 1 ? '' : 's'}
              </span>
            </div>
            {status.agent.lastTool && (
              <div className="status-sub">
                Last: <code>{status.agent.lastTool.name}</code>
                {status.agent.lastTool.diagram && (
                  <>
                    <span> on </span>
                    <code>{status.agent.lastTool.diagram}.dg</code>
                  </>
                )}
                <span> · {since(status.agent.lastTool.at, now)}</span>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="status-line">
              <span className="pulse-dot waiting" />
              <span>Waiting for an agent…</span>
            </div>
            <div className="status-sub">{status ? `${status.label} was last here ${since(status.agent.lastSeenAt, now)}.` : 'This updates as soon as an agent calls the server.'}</div>
          </>
        )}
      </div>
    </Dialog>
  );
}

/** The language reference (core's SYNTAX_GUIDE, what agents read too). */
export function SyntaxDialog(props: { onClose: () => void }) {
  return (
    <Dialog title="Syntax reference" description="The Diagrammar language, as agents read it from the MCP server's diagram_syntax tool." onClose={props.onClose} width={720}>
      <pre className="guide">{SYNTAX_GUIDE}</pre>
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
