import { describe, expect, it } from 'vitest';
import { LocalBackend, memoryKV, memorySnapshots } from '../src/lib/backend/local';
import { migrateLegacyKeys } from '../src/lib/migrate';

describe('migrateLegacyKeys (FlowDraft → Diagrammar)', () => {
  it('moves flowdraft:* keys to diagrammar:*, keeping newer values', async () => {
    const kv = memoryKV();
    kv.setItem('flowdraft:appearance', '"dark"');
    kv.setItem('flowdraft:diagram:shop', JSON.stringify({ source: 'a -> b', version: 'v1', updatedAt: 1 }));
    kv.setItem('flowdraft:split', '0.5');
    kv.setItem('diagrammar:split', '0.3');
    kv.setItem('other', 'x');
    expect(migrateLegacyKeys(kv)).toBe(2);
    expect(kv.keys().sort()).toEqual(['diagrammar:appearance', 'diagrammar:diagram:shop', 'diagrammar:split', 'other']);
    expect(kv.getItem('diagrammar:split')).toBe('0.3');
    expect(migrateLegacyKeys(kv)).toBe(0);
    // browser-only diagrams kept before the rename are still there
    const b = new LocalBackend({ kv, snapshots: memorySnapshots(), channel: null });
    expect((await b.get('shop')).source).toBe('a -> b');
  });
});
