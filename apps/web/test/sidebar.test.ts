import { describe, expect, it } from 'vitest';
import { buildTree } from '../src/components/Sidebar';

const meta = (name: string) => ({ name, updatedAt: '2026-01-01T00:00:00Z', version: '1' }) as Parameters<typeof buildTree>[0][number];

describe('buildTree', () => {
  it('lists folders first, then names in natural order', () => {
    const tree = buildTree(['old-10', 'old-2', 'old-1', 'b/x', 'Alpha'].map(meta));
    expect(tree.map((n) => n.label)).toEqual(['b', 'Alpha', 'old-1', 'old-2', 'old-10']);
  });
});
