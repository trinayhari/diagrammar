import type { SourceFile } from '@diagrammar/core';
import { AlertTriangle, FileText, Import, Upload, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { parseCached } from '../lib/engine';
import { ACCEPT, FORMATS, MULTI_FILE, detectFormat, dragHasFiles, drawioPages, filesFromDrop, formatLabel, readFiles, runImport, suggestImportName, type ImportFormat } from '../lib/importers';
import { hashString, normalizeDiagramName } from '../lib/util';
import { Button, Dialog, cx } from './ui';

interface Converted {
  key: string;
  source: string;
  warnings: string[];
  svg: string;
}

/**
 * Import Mermaid, draw.io, DOT, Kubernetes, Compose or Terraform: paste text or pick/drop files, the format is
 * detected (with an override), and the converted diagram is previewed live with the importer's notes.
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
  const [text, setText] = useState('');
  const [override, setOverride] = useState<ImportFormat | ''>('');
  const [page, setPage] = useState(0);
  const [name, setName] = useState<string | null>(null);
  const [out, setOut] = useState<Converted | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dropping, setDropping] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  const input = useMemo<SourceFile[]>(() => (files.length ? files : text.trim() ? [{ path: 'pasted', content: text }] : []), [files, text]);
  const detected = useMemo(() => detectFormat(input), [input]);
  const format = override || detected;
  const pages = useMemo(() => (format === 'drawio' && input[0] ? drawioPages(input[0].content) : []), [format, input]);
  const key = JSON.stringify([format, page, input.map((f) => [f.path, hashString(f.content)])]);

  // Convert + preview, debounced while typing.
  useEffect(() => {
    if (!input.length) return setOut(null);
    if (!format) return setOut({ key, source: '', warnings: ['Could not tell the format. Pick it in the Format menu.'], svg: '' });
    let alive = true;
    const t = setTimeout(
      async () => {
        const res = await runImport(format, input, { page: pages.length > 1 ? page : undefined });
        const svg = res.source.trim() ? await props.renderPreview(res.source).catch(() => '') : '';
        if (alive) setOut({ key, source: res.source, warnings: res.warnings, svg });
      },
      files.length ? 0 : 250,
    );
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [key]);

  const diagram = out?.source ? parseCached(out.source).diagram : null;
  const errors = diagram?.diagnostics.filter((d) => d.severity === 'error') ?? [];
  const counts = diagram ? { nodes: diagram.nodes.length, groups: diagram.groups.length, edges: diagram.edges.length } : null;
  const suggested = useMemo(() => suggestImportName(input, out?.source ?? '', props.existing, format), [input, out?.source, props.existing, format]);
  const prefix = props.folder ? props.folder + '/' : '';
  const finalName = normalizeDiagramName(name ?? prefix + suggested) || suggested;
  const taken = props.existing.includes(finalName);
  const stale = !out || out.key !== key;
  const canCreate = !!out?.source.trim() && !!counts && counts.nodes + counts.groups > 0 && !taken && !busy && !stale;

  const addFiles = (more: SourceFile[]) => {
    if (!more.length) return;
    setError(null);
    setPage(0);
    setOverride('');
    // Terraform modules and Kubernetes manifests come in several files; other formats replace the selection.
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
    addFiles(await filesFromDrop(e.dataTransfer));
  };

  return (
    <Dialog
      title="Import diagram"
      description="Mermaid, draw.io, Graphviz DOT, Kubernetes manifests, Docker Compose or Terraform, converted to Diagrammar in your browser."
      onClose={props.onClose}
      width={980}
      className="import-dialog"
      footer={
        <>
          <span className="foot-note">
            Saved as <code>{finalName}.dg</code>
          </span>
          <Button variant="ghost" onClick={props.onClose}>
            Cancel
          </Button>
          <Button variant="primary" onClick={submit} disabled={!canCreate}>
            <Import size={14} /> Create diagram
          </Button>
        </>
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
        <div className="import-input">
          <div className="import-source-head">
            <Button onClick={() => picker.current?.click()}>
              <Upload size={14} /> Choose files…
            </Button>
            <span className="field-help">or drop them here (a folder works for Terraform)</span>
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
                if (list.length) addFiles(await readFiles(list));
              }}
            />
          </div>
          {files.length > 0 ? (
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
              <button type="button" className="link-btn" onClick={() => setFiles([])}>
                Paste text instead
              </button>
            </div>
          ) : (
            <textarea
              className="input import-text"
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={'Paste Mermaid, draw.io XML, DOT, Kubernetes or Compose YAML, or Terraform…\n\nflowchart LR\n  A[Client] --> B(API)\n  B --> C[(Database)]'}
              spellCheck={false}
              autoFocus
              aria-label="Text to import"
              data-testid="import-text"
            />
          )}
          <div className="import-options">
            <label className="field-inline">
              <span>Format</span>
              <select className="input sm" value={override} onChange={(e) => setOverride(e.target.value as ImportFormat | '')} aria-label="Format" data-testid="import-format">
                <option value="">{detected ? `Auto: ${formatLabel(detected)}` : 'Auto-detect'}</option>
                {FORMATS.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.label}
                  </option>
                ))}
              </select>
            </label>
            {pages.length > 1 && (
              <label className="field-inline">
                <span>Page</span>
                <select className="input sm" value={page} onChange={(e) => setPage(Number(e.target.value))} aria-label="draw.io page">
                  {pages.map((p, i) => (
                    <option key={i} value={i}>
                      {p}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="field-inline grow">
              <span>Name</span>
              <input className={cx('input sm', taken && 'invalid')} value={name ?? prefix + suggested} onChange={(e) => setName(e.target.value)} spellCheck={false} aria-label="Diagram name" data-testid="import-name" />
            </label>
          </div>
          {(taken || error) && <div className="field-help error">{error ?? `"${finalName}" already exists`}</div>}
        </div>
        <div className="import-preview">
          <div className="import-preview-head">
            <span>Preview</span>
            {counts && (
              <span className="muted" data-testid="import-counts">
                {counts.nodes} node{counts.nodes === 1 ? '' : 's'} · {counts.edges} edge{counts.edges === 1 ? '' : 's'}
                {counts.groups ? ` · ${counts.groups} group${counts.groups === 1 ? '' : 's'}` : ''}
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
                    <Upload size={26} strokeWidth={1.25} />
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
          {out && (out.warnings.length > 0 || errors.length > 0) && (
            <ul className="import-warnings" data-testid="import-warnings">
              {[...out.warnings, ...errors.map((d) => `Line ${d.line}: ${d.message}`)].map((w, i) => (
                <li key={i}>
                  <AlertTriangle size={13} />
                  <span>{w}</span>
                </li>
              ))}
            </ul>
          )}
          {out?.source && (
            <details className="import-code">
              <summary>Diagrammar source ({out.source.split('\n').length} lines)</summary>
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
