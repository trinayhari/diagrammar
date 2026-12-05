import type { SourceFile } from '@diagrammar/core';
import { Check, ChevronDown, ChevronRight, ChevronsUpDown, ClipboardPaste, FilePlusCorner, FileText, FileUp, Folder, FolderUp, Info, TriangleAlert, Upload, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { parseCached } from '../lib/engine';
import { highlightSource } from '../lib/highlight';
import { ACCEPT, FORMATS, LANE_FORMATS, MULTI_FILE, detectFormat, dragHasFiles, drawioPages, filesFromDrop, formatLabel, importable, isInfoNote, readFiles, runImport, suggestImportName, type ImportFormat } from '../lib/importers';
import { hashString, normalizeDiagramName } from '../lib/util';
import { Button, Dialog, Menu, MenuItem, MenuLabel, MenuSeparator, Segmented, cx } from './ui';

interface Converted {
  key: string;
  source: string;
  warnings: string[];
  svg: string;
}

type SourceMode = 'paste' | 'files' | 'folder';

/** "Line 6: …" / "Lines 11–12 …" at the start of a note → its line reference and the rest. */
export function splitNote(note: string): { ref?: string; text: string } {
  const m = /^(Lines?\s+\d+(?:\s*[–-]\s*\d+)?)\s*[:·,.-]?\s+([\s\S]+)$/.exec(note);
  return m ? { ref: m[1].replace(/\s*-\s*/, '–'), text: m[2] } : { text: note };
}

/** Short lines: the textarea doesn't wrap, and the left column is narrow. */
const PASTE_PLACEHOLDER = [
  'Paste Mermaid, draw.io XML, Graphviz DOT,',
  'Kubernetes or Compose YAML, Terraform,',
  'SQL (CREATE TABLE, migrations)',
  'or Step Functions (ASL, SAM)…',
  '',
  'flowchart LR',
  '  A[Client] --> B(API)',
  '  B --> C[(Database)]',
  '',
  'CREATE TABLE users (id uuid PRIMARY KEY);',
].join('\n');

/** A textarea with line numbers and colours drawn under it (the colours are only a backdrop). */
function CodeInput(props: { value: string; onChange: (v: string) => void; placeholder: string }) {
  const lines = Math.max(1, props.value.split('\n').length);
  const html = useMemo(() => highlightSource(props.value), [props.value]);
  return (
    <div className="code-input">
      <div className="code-input-gutter" aria-hidden="true">
        {Array.from({ length: lines }, (_, i) => i + 1).join('\n')}
      </div>
      <div className="code-input-area">
        <pre aria-hidden="true" dangerouslySetInnerHTML={{ __html: html + '\n' }} />
        <textarea
          value={props.value}
          onChange={(e) => props.onChange(e.target.value)}
          placeholder={props.placeholder}
          spellCheck={false}
          autoFocus
          wrap="off"
          aria-label="Text to import"
          data-testid="import-text"
        />
      </div>
    </div>
  );
}

/** The importer's notes: warnings in amber, or (info) what it skipped on purpose, in a neutral box. */
function NotesBox(props: { notes: string[]; info?: boolean; testId: string }) {
  const n = props.notes.length;
  return (
    <div className={cx('notes-box', props.info && 'info')} data-testid={props.testId}>
      <div className="notes-title">
        {props.info ? <Info size={14} /> : <TriangleAlert size={14} />}
        <span>{props.info ? 'Left out on purpose' : `${n} note${n === 1 ? '' : 's'} on the conversion`}</span>
      </div>
      <ul>
        {props.notes.map((w, i) => {
          const s = splitNote(w);
          return (
            <li key={i}>
              {s.ref && <code>{s.ref}</code>}
              <span>{s.text}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Import Mermaid, draw.io, DOT, Kubernetes, Compose, Terraform, SQL or Step Functions: paste text or pick/drop files or a folder, the
 * format is detected (with an override), and the converted diagram is previewed live with the importer's notes.
 * Conversion runs in the browser with core, so it works with `diagrammar serve` and in browser-only mode.
 */
export function ImportDialog(props: {
  existing: string[];
  folder?: string;
  initialFiles?: SourceFile[];
  renderPreview: (source: string) => Promise<string>;
  onCreate: (name: string, source: string) => Promise<void>;
  onClose: () => void;
}) {
  const [files, setFiles] = useState<SourceFile[]>(props.initialFiles ?? []);
  const [mode, setMode] = useState<SourceMode>(props.initialFiles?.length ? 'files' : 'paste');
  const [text, setText] = useState('');
  const [override, setOverride] = useState<ImportFormat | ''>('');
  const [page, setPage] = useState(0);
  const [lanes, setLanes] = useState(false);
  const [name, setName] = useState<string | null>(null);
  const [folder, setFolder] = useState(props.folder ?? '');
  const [out, setOut] = useState<Converted | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const folderPicker = useRef<HTMLInputElement>(null);

  const input = useMemo<SourceFile[]>(() => (mode !== 'paste' ? files : text.trim() ? [{ path: 'pasted', content: text }] : []), [mode, files, text]);
  const detected = useMemo(() => detectFormat(input), [input]);
  const format = override || detected;
  const pages = useMemo(() => (format === 'drawio' && input[0] ? drawioPages(input[0].content) : []), [format, input]);
  // Our own Mermaid export of an activity diagram says so: its subgraphs are lanes whatever the box says.
  const marked = format === 'mermaid' && input.some((f) => /^[ \t]*%%[ \t]*diagrammar:[ \t]*kind activity[ \t]*$/m.test(f.content));
  const asLanes = (lanes || marked) && !!format && LANE_FORMATS.has(format);
  const key = JSON.stringify([format, page, asLanes, input.map((f) => [f.path, hashString(f.content)])]);

  // Convert + preview, debounced while typing.
  useEffect(() => {
    if (!input.length) return setOut(null);
    if (!format) return setOut({ key, source: '', warnings: ['Could not tell the format. Pick it with Change.'], svg: '' });
    let alive = true;
    const t = setTimeout(
      async () => {
        const res = await runImport(format, input, { page: pages.length > 1 ? page : undefined, ...(asLanes ? { kind: 'activity' as const } : {}) });
        const svg = res.source.trim() ? await props.renderPreview(res.source).catch(() => '') : '';
        if (alive) setOut({ key, source: res.source, warnings: res.warnings, svg });
      },
      mode !== 'paste' ? 0 : 250,
    );
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [key]);

  const diagram = out?.source ? parseCached(out.source).diagram : null;
  const errors = diagram?.diagnostics.filter((d) => d.severity === 'error') ?? [];
  const counts = diagram ? { nodes: diagram.nodes.length, groups: diagram.groups.length, edges: diagram.edges.length, mindmap: diagram.kind === 'mindmap' } : null;
  const folders = useMemo(() => {
    const set = new Set<string>();
    for (const n of props.existing) for (let i = n.indexOf('/'); i > 0; i = n.indexOf('/', i + 1)) set.add(n.slice(0, i));
    if (props.folder) set.add(props.folder);
    return [...set].sort();
  }, [props.existing, props.folder]);
  const prefix = folder ? folder + '/' : '';
  const existingHere = useMemo(() => props.existing.filter((n) => n.startsWith(prefix) && !n.slice(prefix.length).includes('/')).map((n) => n.slice(prefix.length)), [props.existing, prefix]);
  const suggested = useMemo(() => suggestImportName(input, out?.source ?? '', existingHere, format), [input, out?.source, existingHere, format]);
  const finalName = normalizeDiagramName(prefix + (name ?? suggested)) || prefix + suggested;
  const taken = props.existing.includes(finalName);
  const stale = !out || out.key !== key;
  const canCreate = !!out?.source.trim() && !!counts && counts.nodes + counts.groups > 0 && !taken && !busy && !stale;

  const addFiles = (more: SourceFile[], as: SourceMode = 'files') => {
    if (!more.length) return;
    setError(null);
    setPage(0);
    setOverride('');
    setMode(as);
    // Terraform modules, Kubernetes manifests and SQL migrations come in several files; other formats replace the selection.
    setFiles((cur) => {
      const next = [...cur.filter((c) => !more.some((m) => m.path === c.path)), ...more];
      const f = detectFormat(next);
      return f && MULTI_FILE.has(f) ? next : more;
    });
  };

  const submit = async () => {
    if (!canCreate || !out) return;
    setBusy(true);
    setError(null);
    try {
      await props.onCreate(finalName, out.source);
      props.onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const onDrop = async (e: React.DragEvent) => {
    if (!dragHasFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    setDropping(false);
    const got = await filesFromDrop(e.dataTransfer);
    addFiles(got, got.some((f) => f.path.includes('/')) ? 'folder' : 'files');
  };

  const notes = out ? [...out.warnings, ...errors.map((d) => `Line ${d.line}: ${d.message}`)] : [];
  // What the importer left out on purpose is information (neutral); the rest are warnings (amber).
  const infos = notes.filter(isInfoNote);
  const warnings = notes.filter((n) => !isInfoNote(n));
  const sourceLines = text ? text.split('\n').length : 0;
  const headText = mode === 'paste' ? (text ? `pasted text · ${sourceLines} line${sourceLines === 1 ? '' : 's'}` : 'paste text') : files.length ? `${files.length} file${files.length === 1 ? '' : 's'}` : mode === 'folder' ? 'no folder chosen' : 'no files chosen';

  return (
    <Dialog
      title="Import a diagram"
      description="Mermaid (flowcharts, ER, sequence, class and state diagrams), draw.io, Graphviz DOT, Kubernetes, Compose, Terraform, SQL (CREATE TABLE, migrations) or AWS Step Functions. Converted in your browser; nothing leaves this machine."
      onClose={props.onClose}
      width={1008}
      className="import-dialog"
      footer={
        <div className="import-foot">
          <label className="foot-field">
            Name
            <span className={cx('name-box', taken && 'invalid')}>
              <input value={name ?? suggested} onChange={(e) => setName(e.target.value)} spellCheck={false} aria-label="Diagram name" data-testid="import-name" onKeyDown={(e) => e.key === 'Enter' && void submit()} />
              <span>.dg</span>
            </span>
          </label>
          <label className="foot-field">
            in
            <span className="select-box">
              <Folder size={14} />
              <select value={folder} onChange={(e) => setFolder(e.target.value)} aria-label="Folder">
                <option value="">Top level</option>
                {folders.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
              <ChevronsUpDown size={14} className="select-chev" />
            </span>
          </label>
          {(taken || error) && <span className="foot-error">{error ?? `${finalName}.dg already exists`}</span>}
          <span style={{ flex: 1 }} />
          <Button onClick={props.onClose}>Cancel</Button>
          <Button variant="primary" onClick={submit} disabled={!canCreate}>
            <FilePlusCorner size={15} /> Create diagram
          </Button>
        </div>
      }
    >
      <div
        className={cx('import-grid', dropping && 'dropping')}
        onDragOver={(e) => {
          if (!dragHasFiles(e.dataTransfer)) return;
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = 'copy';
          setDropping(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropping(false);
        }}
        onDrop={onDrop}
        data-testid="import-dialog"
      >
        <div className="import-left">
          <Segmented
            label="Source"
            value={mode}
            onChange={(m) => {
              setMode(m);
              setOverride('');
              if (m !== 'paste' && !files.length) (m === 'folder' ? folderPicker : picker).current?.click();
            }}
            options={[
              { value: 'paste', label: 'Paste', icon: <ClipboardPaste size={14} /> },
              { value: 'files', label: 'Files', icon: <FileUp size={14} /> },
              { value: 'folder', label: 'Folder', icon: <FolderUp size={14} /> },
            ]}
          />
          <input
            ref={picker}
            type="file"
            multiple
            accept={ACCEPT}
            hidden
            data-testid="import-file"
            onChange={async (e) => {
              // currentTarget is gone after the await: keep the element.
              const el = e.currentTarget;
              const list = el.files ? [...el.files] : [];
              el.value = '';
              if (list.length) addFiles(await readFiles(list), 'files');
            }}
          />
          <input
            ref={folderPicker}
            type="file"
            hidden
            data-testid="import-folder"
            {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
            onChange={async (e) => {
              const el = e.currentTarget;
              const list = el.files ? [...el.files].filter((f) => importable(f.name)) : [];
              el.value = '';
              if (list.length) addFiles(await readFiles(list), 'folder');
            }}
          />
          <div className="source-box">
            <div className="source-head">
              <FileText size={13} />
              <span className="grow">{headText}</span>
              {pages.length > 1 && (
                <select className="input sm" value={page} onChange={(e) => setPage(Number(e.target.value))} aria-label="draw.io page">
                  {pages.map((p, i) => (
                    <option key={i} value={i}>
                      {p}
                    </option>
                  ))}
                </select>
              )}
              {input.length > 0 && (
                <span className={cx('format-chip', !format && 'unknown', !!override && 'override')} data-testid="import-format">
                  {format ? <Check size={12} /> : <TriangleAlert size={12} />}
                  {format ? formatLabel(format) : 'Unknown format'}
                </span>
              )}
              <Menu
                align="right"
                trigger={(open, t) => (
                  <button type="button" className="change-btn" onClick={t} aria-expanded={open} aria-label="Change format">
                    Change <ChevronDown size={12} />
                  </button>
                )}
              >
                {(close) => (
                  <>
                    <MenuLabel>Format</MenuLabel>
                    <MenuItem
                      checked={!override}
                      hint={!override ? <Check size={14} /> : undefined}
                      onClick={() => {
                        close();
                        setOverride('');
                      }}
                    >
                      Detect automatically{detected ? ` (${formatLabel(detected)})` : ''}
                    </MenuItem>
                    <MenuSeparator />
                    {FORMATS.map((f) => (
                      <MenuItem
                        key={f.id}
                        checked={override === f.id}
                        hint={override === f.id ? <Check size={14} /> : <span className="mono">{f.ext}</span>}
                        onClick={() => {
                          close();
                          setOverride(f.id);
                        }}
                      >
                        {f.label}
                      </MenuItem>
                    ))}
                  </>
                )}
              </Menu>
            </div>
            {mode === 'paste' ? (
              <CodeInput
                value={text}
                onChange={setText}
                placeholder={PASTE_PLACEHOLDER}
              />
            ) : files.length ? (
              <div className="import-files">
                <ul>
                  {files.map((f) => (
                    <li key={f.path}>
                      <FileText size={14} />
                      <span className="ellipsis" title={f.path}>
                        {f.path}
                      </span>
                      <span className="muted">{f.content.length < 1024 ? `${f.content.length} B` : `${Math.round(f.content.length / 1024)} KB`}</span>
                      <button type="button" className="link-btn" aria-label={`Remove ${f.path}`} onClick={() => setFiles((cur) => cur.filter((c) => c !== f))}>
                        <X size={13} />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <div className="import-pick">
                {mode === 'folder' ? <FolderUp size={24} strokeWidth={1.5} /> : <FileUp size={24} strokeWidth={1.5} />}
                <span>{mode === 'folder' ? 'A Terraform module, a folder of Kubernetes manifests or SQL migrations' : 'One or more files to convert'}</span>
                <Button onClick={() => (mode === 'folder' ? folderPicker : picker).current?.click()}>{mode === 'folder' ? 'Choose a folder…' : 'Choose files…'}</Button>
              </div>
            )}
            <div className="drop-foot" title="Drop .mmd .drawio .dot .yaml .tf .sql .asl.json files, or a Terraform module or migrations folder">
              <Upload size={14} />
              <span>Drop</span>
              <b>.mmd .drawio .dot .yaml .tf .sql .json</b>
              <span>files or a folder</span>
            </div>
          </div>
        </div>
        <div className="import-right">
          <div className="import-preview-head">
            <span>Preview</span>
            {format && LANE_FORMATS.has(format) && (
              <label className="lanes-toggle" title="Draw an activity diagram: each top-level subgraph (a role, team or system) becomes a swimlane">
                <input type="checkbox" checked={lanes || marked} disabled={marked} onChange={(e) => setLanes(e.target.checked)} data-testid="import-lanes" /> Subgraphs as swimlanes
              </label>
            )}
            {counts && (
              <span className="muted" data-testid="import-counts">
                {diagram?.kind === 'mindmap'
                  ? `${counts.nodes} topic${counts.nodes === 1 ? '' : 's'}`
                  : diagram?.kind === 'sequence'
                  ? `Sequence diagram · ${counts.nodes} participant${counts.nodes === 1 ? '' : 's'} · ${counts.edges} message${counts.edges === 1 ? '' : 's'}${counts.groups ? ` · ${counts.groups} box${counts.groups === 1 ? '' : 'es'}` : ''}`
                  : `${counts.nodes} node${counts.nodes === 1 ? '' : 's'} · ${counts.edges} edge${counts.edges === 1 ? '' : 's'}${counts.groups ? ` · ${counts.groups} ${asLanes || diagram?.kind === 'activity' ? 'lane' : 'group'}${counts.groups === 1 ? '' : 's'}` : ''}`}
              </span>
            )}
          </div>
          <div className={cx('import-canvas', stale && out && 'stale')} data-testid="import-preview">
            {out?.svg ? (
              <div className="thumb-svg" dangerouslySetInnerHTML={{ __html: out.svg }} />
            ) : (
              <div className="import-empty">
                {!input.length ? (
                  <>
                    <Upload size={24} strokeWidth={1.5} />
                    <span>Paste text, choose files, or drop them anywhere in Diagrammar</span>
                  </>
                ) : stale ? (
                  <div className="thumb-loading" />
                ) : (
                  <span>Nothing to draw</span>
                )}
              </div>
            )}
          </div>
          {out && warnings.length > 0 && <NotesBox notes={warnings} testId="import-warnings" />}
          {out && infos.length > 0 && <NotesBox notes={infos} info testId="import-info" />}
          {out?.source && (
            <details className="import-code">
              <summary>
                <ChevronRight size={13} />
                Diagrammar source · {out.source.replace(/\n$/, '').split('\n').length} lines
              </summary>
              <pre>
                <code>{out.source}</code>
              </pre>
            </details>
          )}
        </div>
      </div>
    </Dialog>
  );
}
