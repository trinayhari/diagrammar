/**
 * One-time moves of what the editor kept in the browser before the project was renamed from FlowDraft to
 * Diagrammar: localStorage keys `flowdraft:*` become `diagrammar:*` (settings, browser-only diagrams), and the
 * IndexedDB history database `flowdraft` is copied into `diagrammar` (see `indexedDbSnapshots`).
 */
import type { KV } from './backend/local';

export const STORAGE_PREFIX = 'diagrammar:';
export const LEGACY_STORAGE_PREFIX = 'flowdraft:';
export const LEGACY_DB_NAME = 'flowdraft';

/** Move `flowdraft:*` keys to `diagrammar:*`, keeping a newer value already there. Returns how many moved. */
export function migrateLegacyKeys(kv: KV): number {
  let moved = 0;
  for (const key of kv.keys()) {
    if (!key.startsWith(LEGACY_STORAGE_PREFIX)) continue;
    const next = STORAGE_PREFIX + key.slice(LEGACY_STORAGE_PREFIX.length);
    const value = kv.getItem(key);
    if (value !== null && kv.getItem(next) === null) {
      kv.setItem(next, value);
      moved++;
    }
    kv.removeItem(key);
  }
  return moved;
}
