import { ApiBackend } from './api';
import { LocalBackend } from './local';
import type { Backend } from './types';

export * from './types';
export { ApiBackend } from './api';
export { LocalBackend } from './local';

/**
 * Use `diagrammar serve` when it answers `GET /api/info`, otherwise keep diagrams in this browser.
 * `?backend=local` forces browser-only mode.
 */
export async function detectBackend(opts: { base?: string; timeoutMs?: number; fetch?: typeof fetch } = {}): Promise<Backend> {
  const force = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('backend') : null;
  if (force === 'local') return new LocalBackend();
  const f = opts.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 1500);
  try {
    const res = await f(`${opts.base ?? ''}/api/info`, { signal: ctrl.signal, headers: { accept: 'application/json' } });
    if (res.ok && (res.headers.get('content-type') ?? '').includes('json')) {
      const info = (await res.json()) as { version?: string; dir?: string; mcpUrl?: string };
      if (info && typeof info === 'object') return new ApiBackend({ base: opts.base, fetch: opts.fetch, info });
    }
  } catch {
    /* no server: fall through */
  } finally {
    clearTimeout(timer);
  }
  return new LocalBackend();
}
