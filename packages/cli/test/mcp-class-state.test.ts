import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KIND_GUIDES, parse } from '@diagrammar/core';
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
  const images = res.content.filter((c) => c.type === 'image');
  return { res, text, images, isError: !!res.isError };
}

const errors = (src: string) => parse(src).diagram.diagnostics.filter((d) => d.severity === 'error');

describe('class diagrams over MCP', () => {
  it('lists class and state in the kinds table and serves their references', async () => {
    const all = await call('diagram_syntax');
    expect(all.text).toContain('| class |');
    expect(all.text).toContain('| state |');
    for (const kind of ['class', 'state']) {
      const r = await call('diagram_syntax', { kind });
      expect(r.isError).toBe(false);
      expect(r.text).toContain(KIND_GUIDES[kind].guide.trim().split('\n')[0]);
      for (const ex of KIND_GUIDES[kind].examples) expect(r.text).toContain(ex);
    }
    const ex = await call('diagram_syntax', { example: 'class-observer' });
    expect(ex.text).toContain('kind class');
  });

  it('creates a class diagram from kind and describes its classes', async () => {
    const src = 'Shape [abstract] {\n  +area(): number\n}\nCircle {\n  -radius: number\n}\nCircle -> Shape [rel: extends]\n';
    const r = await call('create_diagram', { name: 'model/shapes', source: src, kind: 'class' });
    expect(r.isError, r.text).toBe(false);
    expect((await store.read('model/shapes')).source.startsWith('kind class\n')).toBe(true);
    expect(r.text).toContain('class Shape "Shape" (abstract):');
    expect(r.text).toContain('Circle->Shape (extends)');
    expect(r.images).toHaveLength(1);
  });

  it('adds members and relationships with edit_diagram', async () => {
    const r = await call('edit_diagram', {
      name: 'model/shapes',
      operations: [
        { op: 'add_row', table: 'Circle', name: 'area', params: '', type: 'number', visibility: '+' },
        { op: 'add_row', table: 'Circle', name: '+static unit(): Circle' },
        { op: 'add_node', id: 'Drawable', attrs: { interface: true } },
        { op: 'add_row', table: 'Drawable', name: 'draw', params: 'ctx: Canvas', type: 'void', visibility: '+', abstract: true },
        { op: 'add_edge', from: 'Circle', to: 'Drawable', attrs: { rel: 'implements' } },
        { op: 'add_node', id: 'Canvas' },
        { op: 'add_edge', from: 'Canvas', to: 'Shape', label: 'draws', attrs: { rel: 'aggregates', from: '1', to: '0..*' } },
        { op: 'update_row', table: 'Circle', name: 'radius', visibility: '#', static: true },
      ],
    });
    expect(r.isError, r.text).toBe(false);
    const src = (await store.read('model/shapes')).source;
    expect(src).toContain('  #static radius: number\n');
    expect(src).toContain('  +area(): number\n');
    expect(src).toContain('  +static unit(): Circle\n');
    expect(src).toContain('Drawable [interface] {\n  +abstract draw(ctx: Canvas): void\n}');
    expect(src).toContain('Circle -> Drawable [rel: implements]');
    expect(src).toContain('Canvas -> Shape: draws [rel: aggregates, from: 1, to: 0..*]');
    expect(errors(src)).toEqual([]);
    const circle = parse(src).diagram.nodes.find((n) => n.id === 'Circle')!;
    expect(circle.rows!.map((m) => m.name)).toEqual(['radius', 'area', 'unit']);
    expect(r.text).toContain('Canvas->Shape "draws" (aggregates, from "1", to "0..*")');
  });

  it('validates member fields in the schema', () => {
    expect(editOpSchema.safeParse({ op: 'add_row', table: 'A', name: 'x', visibility: '*' }).success).toBe(false);
    expect(editOpSchema.safeParse({ op: 'update_row', table: 'A', name: 'x', visibility: null, params: null }).success).toBe(true);
    expect(editOpSchema.safeParse({ op: 'add_edge', from: '[*]', to: 'a', group: 'g' }).success).toBe(true);
  });

  it('renders a class diagram with no error diagnostics', async () => {
    const r = await call('render_diagram', { name: 'model/shapes', format: 'svg' });
    expect(r.isError, r.text).toBe(false);
    expect(r.text).not.toMatch(/Error on line/);
  });

  it('imports a Mermaid classDiagram', async () => {
    const r = await call('import_diagram', { from: 'mermaid', name: 'model/animals', source: 'classDiagram\n  Animal <|-- Duck\n  Animal : +int age\n  class Duck{\n    +swim()\n  }\n' });
    expect(r.isError, r.text).toBe(false);
    const src = (await store.read('model/animals')).source;
    expect(src.startsWith('kind class')).toBe(true);
    expect(src).toContain('Duck -> Animal [rel: extends]');
    expect(errors(src)).toEqual([]);
  });
});

describe('state machines over MCP', () => {
  it('creates a state machine and adds transitions from [*], inside a composite too', async () => {
    const src = 'idle -> running: start\ngroup running "Running" {\n  fetching -> parsing\n}\n';
    const c = await call('create_diagram', { name: 'jobs/job', source: src, kind: 'state' });
    expect(c.isError, c.text).toBe(false);
    const r = await call('edit_diagram', {
      name: 'jobs/job',
      operations: [
        { op: 'add_edge', from: '[*]', to: 'idle' },
        { op: 'add_edge', from: '[*]', to: 'fetching', group: 'running' },
        { op: 'add_edge', from: 'parsing', to: '[*]', group: 'running' },
        { op: 'add_node', id: 'failed' },
        { op: 'add_edge', from: 'running', to: 'failed', label: 'error [retries > 3] / alert' },
        { op: 'add_edge', from: 'failed', to: '[*]' },
        { op: 'add_row', table: 'fetching', name: 'entry / start timer' },
      ],
    });
    expect(r.isError, r.text).toBe(false);
    const saved = (await store.read('jobs/job')).source;
    expect(errors(saved)).toEqual([]);
    const d = parse(saved).diagram;
    const edge = (id: string) => d.edges.find((e) => e.id === id);
    expect(edge('[*]->idle')?.from).toBe('_start');
    expect(edge('[*]->fetching')?.from).toBe('running._start');
    expect(edge('parsing->[*]')?.to).toBe('running._end');
    expect(edge('running->failed')?.label).toBe('error [retries > 3] / alert');
    expect(d.nodes.find((n) => n.id === 'fetching')?.rows?.map((x) => x.name)).toEqual(['entry / start timer']);
    const rm = await call('edit_diagram', { name: 'jobs/job', operations: [{ op: 'remove_edge', id: '[*]->idle' }] });
    expect(rm.isError, rm.text).toBe(false);
    const after = (await store.read('jobs/job')).source;
    expect(after).not.toContain('[*] -> idle');
    expect(after).not.toMatch(/^_start$/m);
  });

  it('refuses [*] outside a state machine, with a hint', async () => {
    await call('create_diagram', { name: 'plain', source: 'a -> b\n' });
    const r = await call('edit_diagram', { name: 'plain', operations: [{ op: 'add_edge', from: '[*]', to: 'a' }] });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/kind state/);
  });

  it('renders the state machine with no errors', async () => {
    const r = await call('render_diagram', { name: 'jobs/job' });
    expect(r.isError, r.text).toBe(false);
    expect(r.images).toHaveLength(1);
  });
});
