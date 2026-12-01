import { describe, expect, it } from 'vitest';
import { INTEROP_EXPORTS, exportFileName, exportInterop } from '../src/lib/exporters';
import { IconCache, LayoutEngine } from '../src/lib/engine';

const src = 'title "Checkout"\nweb: Web [icon: logos:react]\napi: API\ngroup back "Backend" {\n  db: DB [shape: cylinder]\n}\nweb -> api: calls\napi -> db\n';

describe('interop exports', async () => {
  const view = await new LayoutEngine(false).view(src);
  const icons = new IconCache(async (names) => Object.fromEntries(names.map((n) => [n, { body: '<circle cx="12" cy="12" r="10"/>', width: 24, height: 24 }])));
  await icons.ensure(icons.needed(view.diagram));

  it('exports Excalidraw with icons from the icon cache', () => {
    const scene = JSON.parse(exportInterop('excalidraw', view, icons.resolver));
    expect(scene.type).toBe('excalidraw');
    expect(scene.elements.some((e: { type: string; text?: string }) => e.type === 'text' && e.text === 'API')).toBe(true);
    // The icon is embedded as an image file.
    expect(scene.elements.some((e: { type: string }) => e.type === 'image')).toBe(true);
    expect(Object.values(scene.files ?? {}).length).toBeGreaterThan(0);
  });
  it('exports draw.io with embedded icons, and Mermaid', () => {
    const xml = exportInterop('drawio', view, icons.resolver);
    expect(xml).toMatch(/^<mxfile/);
    expect(xml).toContain('data:image/svg+xml');
    const mmd = exportInterop('mermaid', view);
    expect(mmd).toMatch(/^flowchart LR/m);
    expect(mmd).toContain('subgraph');
  });
  it('names files by format', () => {
    expect(exportFileName('pay/checkout', INTEROP_EXPORTS.excalidraw.ext)).toBe('checkout.excalidraw');
    expect(INTEROP_EXPORTS.mermaid.ext).toBe('mmd');
  });
});
