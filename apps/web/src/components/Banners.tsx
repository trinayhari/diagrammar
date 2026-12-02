import type { Diagnostic } from '@diagrammar/core';
import { CircleAlert, CircleCheck, Eye, GitMerge, RotateCcw, Trash2, TriangleAlert, X } from 'lucide-react';
import { useState } from 'react';
import type { IncomingChange } from '../lib/session';
import { timeAgo } from '../lib/util';
import { AuthorIcon, type HistoryPreview } from './HistoryPanel';
import { Button, cx } from './ui';

/** "An agent changed this diagram", as a subject and the rest, for the conflict banner. */
export function changedBy(author: string, agentName?: string): [string, string] {
  if (author === 'agent') return [agentName ?? 'An agent', 'changed this diagram'];
  if (author === 'external') return ['The file', 'changed on disk'];
  if (author === 'user') return ['You', 'changed this diagram in another tab'];
  if (!author || author === 'someone') return ['Someone else', 'changed this diagram'];
  return [author, 'changed this diagram'];
}

export function MergeBanner(props: { incoming: IncomingChange; agentName?: string; onMine: () => void; onTheirs: () => void; onMerge: () => void; onDiff: () => void }) {
  const [who, what] = changedBy(String(props.incoming.author), props.agentName);
  return (
    <div className="banner warn" role="alert" data-testid="merge-banner">
      <AuthorIcon author={props.incoming.author} size={15} />
      <span className="banner-text">
        <strong>{who}</strong> {what} while you had unsaved edits.
        {props.incoming.merged !== undefined ? ' The changes don’t overlap, so they can be merged.' : ' The changes overlap.'}
      </span>
      <Button variant="ghost" onClick={props.onDiff}>
        <Eye size={14} /> View diff
      </Button>
      {props.incoming.merged !== undefined && (
        <Button variant="primary" onClick={props.onMerge}>
          <GitMerge size={14} /> Merge both
        </Button>
      )}
      <Button onClick={props.onMine}>Keep mine</Button>
      <Button onClick={props.onTheirs}>Take theirs</Button>
    </div>
  );
}

export function DeletedBanner(props: { onRestore: () => void; onClose: () => void }) {
  return (
    <div className="banner danger" role="alert">
      <Trash2 size={15} />
      <span className="banner-text">This diagram was deleted elsewhere. Your copy is still here.</span>
      <Button variant="primary" onClick={props.onRestore}>
        Save it again
      </Button>
      <Button variant="ghost" onClick={props.onClose}>
        Close it
      </Button>
    </div>
  );
}

export function PreviewBanner(props: { preview: HistoryPreview; onRestore: () => void; onClose: () => void }) {
  return (
    <div className="banner info canvas-ui" data-testid="preview-banner">
      <AuthorIcon author={props.preview.author} size={14} />
      <span className="banner-text">
        <strong title={new Date(props.preview.at).toLocaleString()}>Version from {timeAgo(props.preview.at)}</strong>
      </span>
      <Button variant="primary" onClick={props.onRestore}>
        <RotateCcw size={14} /> Restore
      </Button>
      <Button variant="ghost" onClick={props.onClose}>
        <X size={14} /> Back
      </Button>
    </div>
  );
}

export function ProblemsStrip(props: { diagnostics: Diagnostic[]; onJump: (line: number, col: number) => void; cursor?: { line: number; col: number } }) {
  const [open, setOpen] = useState(false);
  const errors = props.diagnostics.filter((d) => d.severity === 'error').length;
  const warnings = props.diagnostics.length - errors;
  const first = props.diagnostics[0];
  const any = props.diagnostics.length > 0;
  return (
    <div className={cx('problems', open && 'open')} data-testid="problems">
      <button type="button" className={cx('problems-bar', any && 'clickable')} onClick={() => any && setOpen((o) => !o)} aria-expanded={any ? open : undefined} >
        {!any ? (
          <>
            <CircleCheck size={14} className="ok" />
            <span>No problems</span>
          </>
        ) : (
          <>
            {errors > 0 ? <CircleAlert size={14} className="err" /> : <TriangleAlert size={14} className="warn" />}
            {errors > 0 && (
              <span className="problems-count err">
                {errors} error{errors === 1 ? '' : 's'}
              </span>
            )}
            {warnings > 0 && (
              <span className="problems-count warn">
                {warnings} warning{warnings === 1 ? '' : 's'}
              </span>
            )}
            <span className="problems-first" title={first.hint ? `${first.message}\n${first.hint}` : first.message}>
              Line {first.line} · {first.message}
            </span>
          </>
        )}
        {props.cursor && (
          <span className="cursor-pos" aria-label={`Line ${props.cursor.line}, column ${props.cursor.col}`}>
            Ln {props.cursor.line}, Col {props.cursor.col}
          </span>
        )}
      </button>
      {open && any && (
        <ul className="problems-list">
          {props.diagnostics.map((d, i) => (
            <li key={i}>
              <button type="button" onClick={() => props.onJump(d.line, d.col)}>
                {d.severity === 'error' ? <CircleAlert size={13} className="err" /> : <TriangleAlert size={13} className="warn" />}
                <span className="problem-loc">
                  {d.line}:{d.col}
                </span>
                <span className="problem-msg">
                  {d.message}
                  {d.hint && <span className="problem-hint">{d.hint}</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Banners(props: {
  snap: import('../lib/session').SessionSnapshot | null;
  onResolve: (c: 'mine' | 'theirs' | 'merge') => void;
  onDiff: () => void;
  onRestoreDeleted: () => void;
  onCloseDeleted: () => void;
  /** What to call an agent that changed the diagram (from presence). */
  agentName?: string;
}) {
  const s = props.snap;
  if (!s) return null;
  if (s.deleted) return <DeletedBanner onRestore={props.onRestoreDeleted} onClose={props.onCloseDeleted} />;
  if (s.incoming)
    return (
      <MergeBanner
        incoming={s.incoming}
        agentName={props.agentName}
        onMine={() => props.onResolve('mine')}
        onTheirs={() => props.onResolve('theirs')}
        onMerge={() => props.onResolve('merge')}
        onDiff={props.onDiff}
      />
    );
  return null;
}
