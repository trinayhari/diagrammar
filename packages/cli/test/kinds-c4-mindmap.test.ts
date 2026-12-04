import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EXAMPLES, KIND_GUIDES, parse } from '@diagrammar/core';
import { createMcpServer, editOpSchema } from '../src/mcp.js';
import { DiagramStore } from '../src/store.js';
import { tempDir } from './helpers.js';

let dir: string;
let cleanup: () => Promise<void>;
let store: DiagramStore;
let client: Client;

beforeAll(async () => {
  ({ dir, cleanup } = await tempDir());
  store = new DiagramStore(join(dir, 'diagrams'));
  const server = createMcpServer(store, { editorUrl: 'http://127.0.0.1:5178', cwd: dir });
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '1.0.0' });
  await Promise.all([server.connect(a), client.connect(b)]);
});
afterAll(async () => {
  await client.close();
  await cleanup();
});

async function call(name: string, args: Record<string, unknown> = {}) {
  const res = (await client.callTool({ name, arguments: args })) as CallToolResult;
  const text = res.content.filter((c) => c.type === 'text').map((c) => (c as { text: string }).text).join('\n');
  const images = res.content.filter((c) => c.type === 'image') as Array<{ data: string; mimeType: string }>;
  return { res, text, images, isError: !!res.isError };
}

function expectPng(images: Array<{ data: string; mimeType: string }>) {
  expect(images).toHaveLength(1);
  expect(images[0].mimeType).toBe('image/png');
  expect(Buffer.from(images[0].data, 'base64').subarray(1, 4).toString()).toBe('PNG');
}

const C4 = `title "Banking"
customer: Customer [c4: person, description: "A bank customer"]
group ibs "Internet Banking" [kind: system-boundary] {
  api: API [c4: container, tech: "Java, Spring", description: "Serves the API"]
  db: Database [c4: container-db, tech: PostgreSQL]
}
customer -> api: Uses [tech: HTTPS]
api -> db: Reads [tech: JDBC]
`;

const MINDMAP = `kind mindmap
title "Launch"
Launch plan
  Marketing [color: purple]
    Blog post
  Engineering
    Load test
  Sales
`;

const source = async (name: string) => (await store.read(name)).source;

describe('diagram_syntax for c4 and mindmap', () => {
  it('returns the c4 guide with its examples', async () => {
    const r = await call('diagram_syntax', { kind: 'c4' });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('# C4 diagrams (`kind c4`)');
    expect(r.text).toContain(KIND_GUIDES.c4.guide.trim().split('\n')[0]);
    for (const ex of KIND_GUIDES.c4.examples) expect(r.text).toContain(`- ${ex}:`);
    expect(r.text).toContain('c4-context');
    expect(r.text).toContain('call diagram_syntax without kind');
  });

  it('returns the mind map guide (case-insensitive kind) with its examples', async () => {
    const r = await call('diagram_syntax', { kind: ' MindMap ' });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('# Mind maps (`kind mindmap`)');
    for (const ex of KIND_GUIDES.mindmap.examples) expect(r.text).toContain(`- ${ex}:`);
  });

  it('returns the new examples in full', async () => {
    for (const name of ['c4-context', 'c4-containers', 'mindmap-launch', 'mindmap-study', 'deployment']) {
      const r = await call('diagram_syntax', { example: name });
      expect(r.isError, name).toBe(false);
      expect(r.text).toContain(EXAMPLES[name].source.trim());
    }
  });

  it('lists c4 and mindmap among the kinds of the main guide', async () => {
    const r = await call('diagram_syntax');
    expect(r.text).toMatch(/\bc4\b/);
    expect(r.text).toMatch(/\bmindmap\b/);
  });
});

describe('create_diagram with a kind', () => {
  it('adds the kind line for kind: c4 and reports the C4 structure', async () => {
    const r = await call('create_diagram', { name: 'arch/bank', source: C4, kind: 'c4' });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('Created "arch/bank"');
    expectPng(r.images);
    const saved = await source('arch/bank');
    expect(saved).toMatch(/^kind c4\n/m);
    const d = parse(saved).diagram;
    expect(d.kind).toBe('c4');
    expect(d.diagnostics).toEqual([]);
    expect(d.nodes.find((n) => n.id === 'api')?.c4).toMatchObject({ type: 'container', tech: 'Java, Spring' });
  });

  it('creates a mind map (kind line in the source or as an argument)', async () => {
    let r = await call('create_diagram', { name: 'ideas/launch', source: MINDMAP });
    expect(r.isError).toBe(false);
    expectPng(r.images);
    expect(r.text).toContain('marketing');
    r = await call('create_diagram', { name: 'ideas/plain', source: 'Root\n  A\n  B\n', kind: 'mindmap' });
    expect(r.isError).toBe(false);
    const d = parse(await source('ideas/plain')).diagram;
    expect(d.kind).toBe('mindmap');
    expect(d.diagnostics).toEqual([]);
    expect(d.nodes.map((n) => `${n.id}<${n.topic?.parent ?? ''}`)).toEqual(['root<', 'a<root', 'b<root']);
  });

  it('refuses a kind that disagrees with the source, and an outline with two central topics', async () => {
    let r = await call('create_diagram', { name: 'ideas/clash', source: MINDMAP, kind: 'c4' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('Nothing was saved');
    r = await call('create_diagram', { name: 'ideas/two-roots', source: 'kind mindmap\nOne\nTwo\n' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('A mind map has one central topic');
    expect(await store.exists('ideas/two-roots')).toBe(false);
  });
});

describe('edit_diagram on the new kinds', () => {
  it('the edit op schema takes parent on add_node and update_node', () => {
    expect(editOpSchema.safeParse({ op: 'add_node', id: 'x', parent: 'y' }).success).toBe(true);
    expect(editOpSchema.safeParse({ op: 'update_node', id: 'x', parent: 'y' }).success).toBe(true);
    expect(editOpSchema.safeParse({ op: 'update_node', id: 'x', parent: null }).success).toBe(true);
    expect(editOpSchema.safeParse({ op: 'add_node', id: 'x', parent: 3 }).success).toBe(false);
  });

  it('adds, moves, relabels and removes topics with parent ops', async () => {
    await call('create_diagram', { name: 'ideas/edit', source: MINDMAP });
    const r = await call('edit_diagram', {
      name: 'ideas/edit',
      operations: [
        { op: 'add_node', id: 'press_kit', label: 'Press kit', parent: 'marketing' },
        { op: 'add_node', id: 'support', label: 'Support' },
        { op: 'update_node', id: 'load_test', parent: 'sales' },
        { op: 'update_node', id: 'sales', label: 'Sales & partners' },
        { op: 'remove_node', id: 'engineering' },
      ],
    });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('Applied 5 operations');
    expectPng(r.images);
    const d = parse(await source('ideas/edit')).diagram;
    expect(d.diagnostics).toEqual([]);
    expect(d.nodes.map((n) => `${n.id}<${n.topic?.parent ?? ''}`)).toEqual([
      'launch_plan<',
      'marketing<launch_plan',
      'blog_post<marketing',
      'press_kit<marketing',
      'sales<launch_plan',
      'load_test<sales',
      'support<launch_plan',
    ]);
    expect(d.nodes.find((n) => n.id === 'sales')?.label).toBe('Sales & partners');
  });

  it('refuses edges on a mind map and saves nothing, with the hint', async () => {
    const before = await store.read('ideas/edit');
    const r = await call('edit_diagram', { name: 'ideas/edit', operations: [{ op: 'add_edge', from: 'sales', to: 'marketing' }] });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('Mind maps have no edges to edit');
    expect(r.text).toContain('Hint:');
    expect((await store.read('ideas/edit')).version).toBe(before.version);
  });

  it('refuses a move into the topic’s own subtree', async () => {
    const r = await call('edit_diagram', { name: 'ideas/edit', operations: [{ op: 'update_node', id: 'marketing', parent: 'blog_post' }] });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('own subtopic');
  });

  it('refuses parent on a graph', async () => {
    await call('create_diagram', { name: 'plain/graph', source: 'a -> b\n' });
    const r = await call('edit_diagram', { name: 'plain/graph', operations: [{ op: 'add_node', id: 'c', parent: 'a' }] });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('"parent" is for mind map topics');
  });

  it('sets C4 attributes on nodes, edges and boundaries (non-string values stringified)', async () => {
    const r = await call('edit_diagram', {
      name: 'arch/bank',
      operations: [
        { op: 'add_node', id: 'mail', label: 'E-mail System', attrs: { c4: 'system', external: true, description: 'Sends e-mail, notifications' } },
        { op: 'update_node', id: 'db', attrs: { description: 'Accounts', tech: null } },
        { op: 'add_edge', from: 'api', to: 'mail', label: 'Sends e-mail using', attrs: { tech: 'SMTP' } },
        { op: 'update_edge', id: 'customer->api', attrs: { tech: 'HTTPS/2' } },
        { op: 'add_group', id: 'bank', label: 'Big Bank', attrs: { kind: 'enterprise-boundary' } },
        { op: 'update_group', id: 'ibs', parent: 'bank' },
      ],
    });
    expect(r.isError, r.text).toBe(false);
    const d = parse(await source('arch/bank')).diagram;
    expect(d.diagnostics).toEqual([]);
    expect(d.nodes.find((n) => n.id === 'mail')?.c4).toEqual({ type: 'system', external: true, description: 'Sends e-mail, notifications' });
    expect(d.nodes.find((n) => n.id === 'db')?.c4).toEqual({ type: 'container-db', external: false, description: 'Accounts' });
    expect(d.edges.find((e) => e.id === 'api->mail')?.tech).toBe('SMTP');
    expect(d.edges.find((e) => e.id === 'customer->api')?.tech).toBe('HTTPS/2');
    expect(d.groups.find((g) => g.id === 'ibs')?.parent).toBe('bank');
    expect(r.text).toContain('c4 system (external)');
  });

  it('read_diagram shows a mind map as its outline of ids', async () => {
    const r = await call('read_diagram', { name: 'ideas/edit' });
    expect(r.text).toContain('Kind: mindmap');
    expect(r.text).toContain('press_kit "Press kit"');
  });
});

describe('import_diagram from Mermaid C4 and mindmap', () => {
  it('imports a C4Container diagram as kind c4', async () => {
    const r = await call('import_diagram', {
      from: 'mermaid',
      name: 'imported/c4',
      source: `C4Container
title Internet Banking
Person(customer, "Customer", "A customer, with accounts")
System_Boundary(ibs, "Internet Banking") {
  Container(spa, "SPA", "TypeScript, React", "The UI")
  ContainerDb(db, "Database", "PostgreSQL")
}
System_Ext(mail, "Mail", "Sends mail")
Rel(customer, spa, "Uses", "HTTPS")
Rel(spa, db, "Reads", $techn="JDBC")
BiRel(spa, mail, "Mails")
UpdateRelStyle(customer, spa, $textColor="blue")`,
    });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('Imported "imported/c4"');
    expect(r.text).toContain('UpdateRelStyle');
    expectPng(r.images);
    const d = parse(await source('imported/c4')).diagram;
    expect(d.kind).toBe('c4');
    expect(d.title).toBe('Internet Banking');
    expect(d.diagnostics).toEqual([]);
    expect(d.nodes.find((n) => n.id === 'spa')).toMatchObject({ parent: 'ibs', c4: { type: 'container', tech: 'TypeScript, React', description: 'The UI' } });
    expect(d.nodes.find((n) => n.id === 'mail')?.c4?.external).toBe(true);
    expect(d.edges.map((e) => [e.id, e.tech])).toEqual([
      ['customer->spa', 'HTTPS'],
      ['spa->db', 'JDBC'],
      ['spa->mail', undefined],
    ]);
  });

  it('imports a Mermaid mindmap as kind mindmap', async () => {
    const r = await call('import_diagram', {
      from: 'mermaid',
      name: 'imported/mindmap',
      source: 'mindmap\n  root((Launch))\n    Marketing\n      Blog[Blog post]\n      ::icon(fa fa-book)\n    Sales:::hot\n',
    });
    expect(r.isError).toBe(false);
    expect(r.text).toContain(':::class');
    const d = parse(await source('imported/mindmap')).diagram;
    expect(d.kind).toBe('mindmap');
    expect(d.diagnostics).toEqual([]);
    expect(d.nodes.map((n) => [n.label, n.topic?.depth])).toEqual([
      ['Launch', 0],
      ['Marketing', 1],
      ['Blog post', 2],
      ['Sales', 1],
    ]);
    expect(d.nodes[2].icon).toMatch(/:book$/);
  });

  it('reports an empty Mermaid C4 diagram as nothing to import', async () => {
    const r = await call('import_diagram', { from: 'mermaid', name: 'imported/empty', source: 'C4Context\n  title Nothing here' });
    expect(r.isError).toBe(true);
    expect(await store.exists('imported/empty')).toBe(false);
  });
});

describe('export_diagram and render_diagram for the new kinds', () => {
  it('exports a C4 diagram to Mermaid, draw.io, Excalidraw and SVG', async () => {
    let r = await call('export_diagram', { name: 'arch/bank', path: 'out/bank.mmd' });
    expect(r.isError).toBe(false);
    const mmd = await readFile(join(dir, 'out', 'bank.mmd'), 'utf8');
    expect(mmd.split('\n')[0]).toBe('C4Container');
    expect(mmd).toContain('Container(api, "API", "Java, Spring", "Serves the API")');
    expect(mmd).toContain('Rel(customer, api, "Uses", "HTTPS/2")');

    r = await call('export_diagram', { name: 'arch/bank', path: 'out/bank.drawio' });
    expect(r.isError).toBe(false);
    const xml = await readFile(join(dir, 'out', 'bank.drawio'), 'utf8');
    expect(xml).toContain('<mxfile');
    expect(xml).toContain('fdC4=container');
    expect(xml).toContain('[HTTPS/2]');

    r = await call('export_diagram', { name: 'arch/bank', path: 'out/bank.excalidraw' });
    expect(r.isError).toBe(false);
    const scene = JSON.parse(await readFile(join(dir, 'out', 'bank.excalidraw'), 'utf8'));
    expect(scene.type).toBe('excalidraw');
    expect(scene.elements.some((e: { text?: string }) => e.text?.includes('[Container: Java, Spring]'))).toBe(true);

    r = await call('export_diagram', { name: 'arch/bank', path: 'out/bank.svg', theme: 'dark' });
    expect(r.isError).toBe(false);
    const svg = await readFile(join(dir, 'out', 'bank.svg'), 'utf8');
    expect(svg).toContain('data-fd-c4="container"');
    expect(svg).not.toMatch(/NaN/);
  });

  it('exports a mind map to Mermaid, draw.io, Excalidraw and SVG', async () => {
    let r = await call('export_diagram', { name: 'ideas/launch', path: 'out/launch.mmd' });
    expect(r.isError).toBe(false);
    const mmd = await readFile(join(dir, 'out', 'launch.mmd'), 'utf8');
    expect(mmd).toContain('mindmap\n  launch_plan((Launch plan))\n    Marketing\n      Blog post\n');

    r = await call('export_diagram', { name: 'ideas/launch', path: 'out/launch.drawio' });
    expect(r.isError).toBe(false);
    const xml = await readFile(join(dir, 'out', 'launch.drawio'), 'utf8');
    expect(xml).toContain('curved=1');
    expect(xml).toContain('Blog post');

    r = await call('export_diagram', { name: 'ideas/launch', path: 'out/launch.excalidraw' });
    expect(r.isError).toBe(false);
    const scene = JSON.parse(await readFile(join(dir, 'out', 'launch.excalidraw'), 'utf8'));
    expect(scene.elements.some((e: { text?: string }) => e.text === 'Load test')).toBe(true);

    r = await call('export_diagram', { name: 'ideas/launch', path: 'out/launch.svg' });
    expect(r.isError).toBe(false);
    const svg = await readFile(join(dir, 'out', 'launch.svg'), 'utf8');
    expect(svg).toContain('data-fd-topic="root"');
  });

  it('renders saved and unsaved diagrams of both kinds', async () => {
    let r = await call('render_diagram', { name: 'ideas/launch' });
    expect(r.isError).toBe(false);
    expectPng(r.images);
    r = await call('render_diagram', { source: EXAMPLES['c4-context'].source, format: 'svg', theme: 'sketch' });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('data-fd-c4="person"');
    expect(r.text).toContain('Diagnostics: none');
    r = await call('render_diagram', { source: 'kind mindmap\nRoot\n  A\nlayout {\n  a: 1, 2\n}', format: 'svg' });
    expect(r.text).toContain('layout block is ignored');
    expect(r.text).toContain('data-fd-kind="branch"');
  });
});
