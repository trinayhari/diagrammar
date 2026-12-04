import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from '@diagrammar/core';
import { describe, expect, it } from 'vitest';
import { detectFileFormat, detectFormat, drawioPages, runImport, sniffFormat, suggestImportName } from '../src/lib/importers';

const FIX = fileURLToPath(new URL('../../../packages/core/test/interop/fixtures/', import.meta.url));
const fixture = (p: string) => ({ path: p.split('/').pop()!, content: readFileSync(FIX + p, 'utf8') });

describe('format detection', () => {
  it('detects by extension', () => {
    expect(detectFileFormat({ path: 'a.mmd', content: '' })).toBe('mermaid');
    expect(detectFileFormat({ path: 'a.gv', content: '' })).toBe('dot');
    expect(detectFileFormat({ path: 'a.drawio', content: '' })).toBe('drawio');
    expect(detectFileFormat({ path: 'main.tf', content: '' })).toBe('terraform');
    expect(detectFileFormat({ path: 'x/docker-compose.yml', content: 'version: "3"' })).toBe('compose');
    expect(detectFileFormat({ path: 'compose.prod.yaml', content: '' })).toBe('compose');
    expect(detectFileFormat({ path: 'checkout.dg', content: '' })).toBe('diagrammar');
    expect(detectFileFormat({ path: 'legacy.fd', content: '' })).toBe('diagrammar');
  });
  it('tells Kubernetes from Compose YAML by content', () => {
    expect(detectFileFormat(fixture('k8s/deployment.yaml'))).toBe('kubernetes');
    expect(detectFileFormat({ path: 'stack.yml', content: fixture('compose/docker-compose.yml').content })).toBe('compose');
  });
  it('detects draw.io in .xml files', () => {
    expect(detectFileFormat({ path: 'export.xml', content: fixture('drawio/siblings.drawio').content })).toBe('drawio');
  });
  it('sniffs pasted text', () => {
    expect(sniffFormat('flowchart LR\n  a --> b')).toBe('mermaid');
    expect(sniffFormat('%% comment\ngraph TD;\n a-->b')).toBe('mermaid');
    expect(sniffFormat('digraph G {\n a -> b\n}')).toBe('dot');
    expect(sniffFormat('graph {\n a -- b\n}')).toBe('dot');
    expect(sniffFormat('resource "aws_s3_bucket" "logs" {\n}')).toBe('terraform');
    expect(sniffFormat('apiVersion: v1\nkind: Service\n')).toBe('kubernetes');
    expect(sniffFormat('services:\n  web:\n    image: nginx\n')).toBe('compose');
    expect(sniffFormat('<mxfile><diagram/></mxfile>')).toBe('drawio');
    expect(sniffFormat('title "x"\nweb -> api\n')).toBe('diagrammar');
    expect(sniffFormat('hello there')).toBeNull();
  });
  it('sniffs Mermaid with Windows line endings and front matter', () => {
    expect(sniffFormat('---\r\ntitle: Flow\r\n---\r\nflowchart LR\r\n  A --> B\r\n')).toBe('mermaid');
  });
  it('detects other Mermaid diagram types as Mermaid, so the importer names what it imports', async () => {
    for (const head of ['sequenceDiagram', 'classDiagram', 'stateDiagram-v2', 'erDiagram', 'gantt', 'C4Context', 'mindmap']) {
      expect(sniffFormat(`${head}\n  x\n`), head).toBe('mermaid');
    }
    const r = await runImport('mermaid', [{ path: 'pasted', content: 'sequenceDiagram\n  Alice->>John: Hi\n' }]);
    expect(r.source).toBe('');
    expect(r.warnings.join(' ')).toMatch(/"sequenceDiagram" diagrams aren't supported yet; Diagrammar imports: flowchart/);
  });
  it('picks the most common format across files', () => {
    expect(detectFormat([fixture('terraform-modules/main.tf'), { path: 'README.md', content: 'hi' }, { path: 'vars.tf', content: '' }])).toBe('terraform');
  });
});

describe('runImport', () => {
  it('imports Mermaid', async () => {
    const r = await runImport('mermaid', [fixture('mermaid/subgraphs.mmd')]);
    const d = parse(r.source).diagram;
    expect(d.nodes.length).toBeGreaterThan(3);
    expect(d.groups.length).toBeGreaterThan(0);
    expect(d.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
  });
  it('imports a draw.io page, and lists pages for the picker', async () => {
    const f = fixture('drawio/handmade.drawio');
    const pages = drawioPages(f.content);
    expect(pages.length).toBe(2);
    const first = await runImport('drawio', [f]);
    expect(first.warnings.some((w) => /pages/.test(w))).toBe(false);
    const second = await runImport('drawio', [f], { page: 1 });
    expect(second.source).not.toBe(first.source);
    expect(parse(first.source).diagram.nodes.length).toBeGreaterThan(2);
  });
  it('imports Kubernetes and Compose', async () => {
    const k = await runImport('kubernetes', [fixture('k8s-multi/app.yaml'), fixture('k8s-multi/data.yaml')]);
    expect(parse(k.source).diagram.nodes.length).toBeGreaterThan(2);
    const c = await runImport('compose', [fixture('compose/docker-compose.yml')]);
    expect(parse(c.source).diagram.nodes.length).toBeGreaterThan(2);
  });
  it('imports Terraform from several files with their paths', async () => {
    const r = await runImport('terraform', [
      { path: 'main.tf', content: fixture('terraform-modules/main.tf').content },
      { path: 'modules/network/main.tf', content: fixture('terraform-modules/modules/network/main.tf').content },
    ]);
    expect(parse(r.source).diagram.nodes.length).toBeGreaterThan(3);
  });
  it('uses one file for single-file formats, and says so', async () => {
    const r = await runImport('mermaid', [fixture('mermaid/links.mmd'), fixture('mermaid/shapes.mmd')]);
    expect(r.warnings[0]).toMatch(/one file at a time; used links\.mmd/);
  });
  it('turns bad input into warnings', async () => {
    const r = await runImport('mermaid', [{ path: 'pasted', content: 'not a flowchart' }]);
    expect(r.source.trim()).toBe('');
    expect(r.warnings.length).toBeGreaterThan(0);
    expect((await runImport('dot', [])).warnings[0]).toMatch(/Nothing to import/);
  });
});

describe('suggestImportName', () => {
  it('uses the file name, or the title for generic names, and avoids taken names', () => {
    expect(suggestImportName([{ path: 'Order Flow.drawio', content: '' }], '', [], 'drawio')).toBe('order-flow');
    expect(suggestImportName([{ path: 'main.tf', content: '' }], 'title "Terraform infrastructure"\n', [], 'terraform')).toBe('terraform');
    expect(suggestImportName([{ path: 'pasted', content: '' }], 'title "Platform overview"\n', ['platform-overview'], 'mermaid')).toBe('platform-overview-2');
  });
});
