import { Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { IconCache } from '../lib/engine';
import { IconPreview, iconMarkup } from './shapes';
import { cx } from './ui';

export const POPULAR_ICONS = [
  'aws:lambda',
  'aws:api-gateway',
  'aws:s3',
  'aws:dynamodb',
  'aws:ec2',
  'aws:rds',
  'azure:functions',
  'azure:app-service',
  'azure:cosmos-db',
  'azure:aks',
  'gcp:cloud-run',
  'gcp:bigquery',
  'gcp:gke',
  'gcp:cloud-storage',
  'k8s:pod',
  'k8s:deploy',
  'k8s:svc',
  'k8s:ing',
  'logos:kubernetes',
  'logos:docker-icon',
  'logos:postgresql',
  'logos:redis',
  'logos:mongodb-icon',
  'logos:kafka-icon',
  'logos:nginx',
  'logos:react',
  'logos:nodejs-icon',
  'logos:python',
  'logos:github-icon',
  'logos:stripe',
  'logos:openai-icon',
  'logos:cloudflare-icon',
  'lucide:user',
  'lucide:users',
  'lucide:database',
  'lucide:server',
  'lucide:globe',
  'lucide:smartphone',
  'lucide:monitor',
  'lucide:cloud',
  'lucide:lock',
  'lucide:key-round',
  'lucide:mail',
  'lucide:bot',
  'lucide:file-text',
  'lucide:hard-drive',
  'lucide:cpu',
  'lucide:shield-check',
];

export function IconPicker(props: { icons: IconCache; search: (q: string) => Promise<string[]>; value?: string; onPick: (name: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<string[]>(POPULAR_ICONS);
  const [loading, setLoading] = useState(false);
  const [, force] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const [active, setActive] = useState(0);

  useEffect(() => input.current?.focus(), []);

  useEffect(() => {
    let cancelled = false;
    const query = q.trim();
    if (!query) {
      setResults(POPULAR_ICONS);
      return;
    }
    setLoading(true);
    const t = setTimeout(async () => {
      const r = await props.search(query).catch(() => []);
      if (cancelled) return;
      setResults(r.slice(0, 60));
      setActive(0);
      setLoading(false);
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q]);

  useEffect(() => {
    let alive = true;
    props.icons.ensure(results).then((changed) => alive && changed && force((n) => n + 1));
    return () => {
      alive = false;
    };
  }, [results]);

  return (
    <div
      className="icon-picker"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          props.onClose();
        } else if (e.key === 'Enter' && results[active]) {
          e.preventDefault();
          props.onPick(results[active]);
        } else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
          e.preventDefault();
          setActive((a) => Math.min(results.length - 1, a + (e.key === 'ArrowDown' ? 6 : 1)));
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
          e.preventDefault();
          setActive((a) => Math.max(0, a - (e.key === 'ArrowUp' ? 6 : 1)));
        }
      }}
    >
      <label className="icon-search">
        <Search size={14} />
        <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search icons (aws, database, user…)" spellCheck={false} />
      </label>
      <div className="icon-grid" role="listbox">
        {results.map((name, i) => (
          <button
            type="button"
            key={name}
            role="option"
            aria-selected={name === props.value}
            className={cx('icon-cell', name === props.value && 'on', i === active && 'active')}
            title={name}
            onClick={() => props.onPick(name)}
            onMouseEnter={() => setActive(i)}
          >
            <IconPreview svg={iconMarkup(props.icons.resolver(name))} size={22} />
          </button>
        ))}
        {!results.length && !loading && <div className="icon-empty">No icons found</div>}
      </div>
      <div className="icon-foot">{results[active] ?? (loading ? 'Searching…' : 'Icons from Iconify')}</div>
    </div>
  );
}
