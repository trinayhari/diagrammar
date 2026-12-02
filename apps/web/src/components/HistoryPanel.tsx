import { Clock, HardDrive, RotateCcw, RotateCcwClock, Sparkles, UserRound, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Backend, HistoryEntry } from '../lib/backend/types';
import { summaryLines, timeAgo } from '../lib/util';
import { IconButton, cx } from './ui';

export interface HistoryPreview {
  id: string;
  at: string | number;
  source: string;
  author: string;
}

export function authorLabel(a: string) {
  return a === 'agent' ? 'Agent' : a === 'external' ? 'File on disk' : a === 'user' ? 'You' : a;
}

/** A small "who" chip: icon + name, colored by kind of author. */
export function AuthorChip({ author }: { author: string }) {
  const label = author === 'external' ? 'Disk' : authorLabel(author);
  return (
    <span className={cx('author-chip', author)} title={authorLabel(author)}>
      <AuthorIcon author={author} size={11} />
      {label}
    </span>
  );
}

/** Re-render every `ms` so relative times ("2 min ago") stay current. */
function useTick(ms: number) {
  const [, set] = useState(0);
  useEffect(() => {
    const t = setInterval(() => set((n) => n + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
}

export function AuthorIcon({ author, size = 13 }: { author: string; size?: number }) {
  if (author === 'agent') return <Sparkles size={size} />;
  if (author === 'external') return <HardDrive size={size} />;
  return <UserRound size={size} />;
}

export function HistoryPanel(props: {
  backend: Backend;
  name: string;
  /** Changes when the diagram is saved, to refresh the list. */
  refreshKey: string | undefined;
  preview: HistoryPreview | null;
  onPreview: (p: HistoryPreview | null) => void;
  onRestore: (p: HistoryPreview) => void;
  onClose: () => void;
}) {
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null);
  useTick(30_000);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const t = setTimeout(
      () =>
        props.backend
          .history(props.name)
          .then((e) => alive && (setEntries(e), setError(null)))
          .catch((e) => alive && setError((e as Error).message)),
      entries ? 400 : 0,
    );
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [props.backend, props.name, props.refreshKey]);

  const open = async (e: HistoryEntry) => {
    if (props.preview?.id === e.id) return props.onPreview(null);
    try {
      const source = await props.backend.historySource(props.name, e.id);
      props.onPreview({ id: e.id, at: e.at, source, author: String(e.author) });
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <aside className="history" data-testid="history">
      <div className="panel-head">
        <RotateCcwClock size={14} />
        <span>History</span>
        <IconButton label="Close history" size="sm" onClick={props.onClose}>
          <X size={14} />
        </IconButton>
      </div>
      <div className="history-list">
        {error && <div className="history-empty">{error}</div>}
        {!error && entries && !entries.length && <div className="history-empty">No saved versions yet. Every save records one.</div>}
        {!entries && !error && <div className="history-empty">Loading…</div>}
        {entries?.map((e, i) => {
          const { lines, more } = summaryLines(e.summary);
          return (
            <div key={e.id} className={cx('history-item', props.preview?.id === e.id && 'on')}>
              <button type="button" className="history-open" onClick={() => open(e)} title={e.summary}>
                <span className="history-head">
                  <AuthorChip author={String(e.author)} />
                  <time className="history-time" dateTime={new Date(e.at).toISOString()} title={new Date(e.at).toLocaleString()}>
                    {timeAgo(e.at)}
                  </time>
                  {i === 0 && <span className="pill">current</span>}
                </span>
                <ul className="history-lines">
                  {lines.map((l, k) => (
                    <li key={k}>{l}</li>
                  ))}
                  {more > 0 && <li className="history-more">+{more} more</li>}
                </ul>
              </button>
              {props.preview?.id === e.id && i > 0 && (
                <button type="button" className="btn sm primary" onClick={() => props.onRestore(props.preview!)}>
                  <RotateCcw size={13} /> Restore
                </button>
              )}
            </div>
          );
        })}
      </div>
      <div className="panel-foot">
        <Clock size={12} /> {props.backend.info.kind === 'local' ? 'Last 50 versions, kept in this browser' : 'Snapshots from .diagrammar/history'}
      </div>
    </aside>
  );
}
