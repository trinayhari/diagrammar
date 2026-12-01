/** Minimal fetch-based EventSource for Node tests (Node 24 has no global EventSource). */
import type { EventSourceLike } from '../src/lib/backend/api';

export function nodeEventSource(url: string): EventSourceLike {
  const ctrl = new AbortController();
  const handlers = new Map<string, Array<(e: MessageEvent) => void>>();
  const es: EventSourceLike = {
    onopen: null,
    onerror: null,
    addEventListener: (type, fn) => handlers.set(type, [...(handlers.get(type) ?? []), fn]),
    close: () => ctrl.abort(),
  };
  void (async () => {
    try {
      const res = await fetch(url, { signal: ctrl.signal, headers: { accept: 'text/event-stream' } });
      es.onopen?.(new Event('open'));
      const reader = res.body!.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          let type = 'message';
          let data = '';
          for (const line of block.split('\n')) {
            if (line.startsWith('event:')) type = line.slice(6).trim();
            else if (line.startsWith('data:')) data += line.slice(5).trim();
          }
          if (data) for (const h of handlers.get(type) ?? []) h({ data } as MessageEvent);
        }
      }
    } catch {
      if (!ctrl.signal.aborted) es.onerror?.(new Event('error'));
    }
  })();
  return es;
}

export const until = async (cond: () => boolean, ms = 3000) => {
  const t = Date.now();
  while (!cond()) {
    if (Date.now() - t > ms) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 10));
  }
};
