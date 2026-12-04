import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parse } from '@diagrammar/core';
import { describe, expect, it } from 'vitest';
import { detectFileFormat, detectFormat, drawioPages, importable, runImport, sniffFormat, suggestImportName } from '../src/lib/importers';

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
    const r = await runImport('mermaid', [{ path: 'pasted', content: 'gantt\n  title Plan\n' }]);
    expect(r.source).toBe('');
    expect(r.warnings.join(' ')).toMatch(/"gantt" diagrams aren't supported yet; Diagrammar imports: flowchart/);
  });
  it('picks the most common format across files', () => {
    expect(detectFormat([fixture('terraform-modules/main.tf'), { path: 'README.md', content: 'hi' }, { path: 'vars.tf', content: '' }])).toBe('terraform');
  });
});

describe('runImport', () => {
  it('imports a Mermaid sequenceDiagram as kind sequence', async () => {
    const content = 'sequenceDiagram\n  actor U as User\n  U->>+API: GET /\n  API-->>-U: 200\n';
    expect(sniffFormat(content)).toBe('mermaid');
    const r = await runImport('mermaid', [{ path: 'pasted', content }]);
    expect(r.warnings).toEqual([]);
    const d = parse(r.source).diagram;
    expect(d.kind).toBe('sequence');
    expect(d.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
    expect(d.nodes.map((n) => [n.id, n.label, n.shape])).toEqual([
      ['U', 'User', 'person'],
      ['API', 'API', d.nodes[1].shape],
    ]);
    expect(d.edges.map((e) => [e.from, e.to, e.label, e.style])).toEqual([
      ['U', 'API', 'GET /', 'solid'],
      ['API', 'U', '200', 'dashed'],
    ]);
  });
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

describe('SQL import', () => {
  it('detects SQL from the .sql extension and from CREATE TABLE / ALTER TABLE text', () => {
    expect(detectFileFormat({ path: 'db/schema.sql', content: '' })).toBe('sql');
    expect(detectFileFormat({ path: '001_init.up.sql', content: 'select 1' })).toBe('sql');
    expect(sniffFormat('-- schema\nCREATE TABLE users (\n  id serial primary key\n);')).toBe('sql');
    expect(sniffFormat('/* dump */\ncreate table if not exists t (a int);')).toBe('sql');
    expect(sniffFormat('CREATE TEMPORARY TABLE t (a int);')).toBe('sql');
    expect(sniffFormat('ALTER TABLE users ADD COLUMN bio text;')).toBe('sql');
    expect(sniffFormat('SET NAMES utf8;\nCREATE TABLE `t` (`a` int) ENGINE=InnoDB;')).toBe('sql');
    // a Diagrammar ER source isn't SQL
    expect(sniffFormat('kind er\nusers { id: uuid [pk] }\norders.user_id -> users.id\n')).toBe('diagrammar');
  });
  it('treats a migrations folder as one multi-file import, in file-name order', async () => {
    const files = [
      { path: 'migrations/2_posts.sql', content: 'CREATE TABLE posts (id int primary key, user_id int references users);' },
      { path: 'migrations/1_users.sql', content: 'CREATE TABLE users (id int primary key);' },
      { path: 'migrations/1_users.down.sql', content: 'DROP TABLE users;' },
    ];
    expect(detectFormat(files)).toBe('sql');
    const r = await runImport('sql', files);
    const d = parse(r.source).diagram;
    expect(d.diagnostics).toEqual([]);
    expect(d.kind).toBe('er');
    expect(d.nodes.map((n) => n.id)).toEqual(['users', 'posts']);
    expect(d.edges.map((e) => e.id)).toEqual(['posts.user_id->users.id']);
    expect(r.warnings).toEqual([expect.stringMatching(/Skipped 1 down migration/)]);
    expect(suggestImportName(files, r.source, [], 'sql')).toBe('schema');
    expect(suggestImportName([{ path: 'blog.sql', content: '' }], r.source, [], 'sql')).toBe('blog');
  });
});

describe('Step Functions import', () => {
  it('detects ASL JSON and SAM / CloudFormation templates by content, as files or pasted', () => {
    const asl = fixture('stepfunctions/order-processing.asl.json');
    const sam = fixture('stepfunctions/sam-template.yaml');
    expect(detectFileFormat(asl)).toBe('stepfunctions');
    expect(detectFileFormat(sam)).toBe('stepfunctions');
    expect(sniffFormat(asl.content)).toBe('stepfunctions');
    expect(sniffFormat(sam.content)).toBe('stepfunctions');
    expect(sniffFormat('StartAt: A\nStates:\n  A:\n    Type: Pass\n    End: true\n')).toBe('stepfunctions');
    expect(sniffFormat('{"Resources": {"M": {"Type": "AWS::StepFunctions::StateMachine"}}}')).toBe('stepfunctions');
    // Minified ASL, on one line.
    expect(sniffFormat('{"StartAt":"A","States":{"A":{"Type":"Pass","End":true}}}')).toBe('stepfunctions');
    // A folder drop takes .asl.json but not every JSON file.
    expect(importable('sfn/order.asl.json')).toBe(true);
    expect(importable('package.json')).toBe(false);
    expect(importable('tsconfig.json')).toBe(false);
    // Kubernetes and Compose YAML stay what they are.
    expect(detectFileFormat(fixture('k8s/deployment.yaml'))).toBe('kubernetes');
    expect(sniffFormat('services:\n  web:\n    image: nginx\n')).toBe('compose');
  });

  it('imports into a kind state diagram, named after the file', async () => {
    const files = [fixture('stepfunctions/order-processing.asl.json')];
    expect(detectFormat(files)).toBe('stepfunctions');
    const r = await runImport('stepfunctions', files);
    expect(r.warnings).toEqual([]);
    const { diagram } = parse(r.source);
    expect(diagram.diagnostics).toEqual([]);
    expect(diagram.kind).toBe('state');
    expect(suggestImportName(files, r.source, [], 'stepfunctions')).toBe('order-processing');
    expect(suggestImportName([{ path: 'pasted', content: '' }], 'kind state\n', [], 'stepfunctions')).toBe('state-machine');
  });

  it('says what it looked for on input without a state machine', async () => {
    const r = await runImport('stepfunctions', [{ path: 'pasted', content: '{"a": 1}' }]);
    expect(r.source).toBe('');
    expect(r.warnings.join(' ')).toMatch(/No Step Functions state machine found/);
  });
});
