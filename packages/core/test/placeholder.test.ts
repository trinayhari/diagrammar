import { describe, expect, it } from 'vitest';
import { placeholderIcon, placeholderName, placeholderNotice, render } from '../src/index.js';

describe('placeholderIcon', () => {
  it('is a 48 px tile naming the icon and carrying its notice', () => {
    const p = placeholderIcon('aws:lambda', 'AWS icons are downloading (first run, ~14 MB)…');
    expect(p.width).toBe(48);
    expect(p.height).toBe(48);
    expect(p.body).toContain('>lambda</text>');
    expect(p.body).toContain('>AWS</text>');
    expect(p.body).toContain('<title>AWS icons are downloading (first run, ~14 MB)…</title>');
    expect(placeholderName(p)).toBe('aws:lambda');
    expect(placeholderNotice(p)).toBe('AWS icons are downloading (first run, ~14 MB)…');
  });

  it('escapes what it embeds and fits long names on two lines', () => {
    const p = placeholderIcon('gcp:security-command-center', 'Run "diagrammar icons install" <now> & retry');
    expect(p.body).not.toMatch(/<now>/);
    expect(placeholderNotice(p)).toBe('Run "diagrammar icons install" <now> & retry');
    expect(p.body.match(/<text /g)).toHaveLength(3); // vendor + two lines
    expect(p.body).toContain('>Google Cloud</text>');
  });

  it('tells real icons apart', () => {
    expect(placeholderName({ body: '<path d="M0 0h1"/>', width: 1, height: 1 })).toBeUndefined();
    expect(placeholderNotice(undefined)).toBeUndefined();
  });

  it('renders like any icon, without an unknown-icon warning', async () => {
    const r = await render('fn: Checkout [icon: aws:lambda]', { icons: (n) => (n.startsWith('aws:') ? placeholderIcon(n) : undefined) });
    expect(r.diagnostics).toEqual([]);
    expect(r.svg).toContain('data-fd-placeholder="aws:lambda"');
  });
});
