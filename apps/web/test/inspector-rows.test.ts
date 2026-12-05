import { parse } from '@diagrammar/core';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Inspector } from '../src/components/Inspector';
import type { IconCache } from '../src/lib/engine';

const noop = () => {};
const icons = { resolver: () => undefined } as unknown as IconCache;

const html = (source: string, sel: string, activeRow: { table: string; row: string } | null) =>
  renderToStaticMarkup(
    createElement(Inspector, {
      diagram: parse(source).diagram,
      selection: [sel],
      icons,
      searchIcons: async () => [],
      onApply: noop,
      onDelete: noop,
      onClose: noop,
      onRenameId: noop,
      onSelect: noop,
      onReveal: noop,
      onPeek: noop,
      activeRow,
    }),
  );

describe('inspector: the row clicked on the canvas', () => {
  it('marks a class member picked on the canvas', () => {
    const out = html('kind class\nCard {\n  -last4: string\n  +pay(): void\n}', 'node:Card', { table: 'Card', row: 'last4' });
    const marked = out.match(/<button[^>]*aria-current="true"[^>]*>/g) ?? [];
    expect(marked).toHaveLength(1);
    expect(marked[0]).toMatch(/aria-label="Member [^"]*last4/);
    expect(marked[0]).toContain('conn-row active');
  });

  it('marks a table row, and nothing for another node', () => {
    const src = 'kind er\nusers { id: uuid [pk]; email: text }\nteams { id: uuid [pk] }';
    expect(html(src, 'node:users', { table: 'users', row: 'email' })).toMatch(/aria-current="true"[^>]*aria-label="Row email/);
    expect(html(src, 'node:teams', { table: 'users', row: 'email' })).not.toContain('aria-current');
  });
});
