import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { KIND_GUIDES, parse } from '@diagrammar/core';
import { createMcpServer, editOpSchema } from '../src/mcp.js';
import { convertImport } from '../src/importing.js';
import { summarizeChange } from '../src/store.js';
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

const SCHEMA = `users: Users {
  id: uuid [pk]
  team_id: uuid [fk]
}
teams { id: uuid [pk]; name: text }
users.team_id -> teams.id
`;

describe('ER diagrams over MCP', () => {
  it('lists er in the kinds table and serves its reference and examples', async () => {
    const all = await call('diagram_syntax');
    expect(all.text).toContain('| er |');
    const er = await call('diagram_syntax', { kind: 'er' });
    expect(er.isError).toBe(false);
    expect(er.text).toContain(KIND_GUIDES.er.guide.trim().split('\n')[0]);
    expect(er.text).toContain('er-schema');
    const ex = await call('diagram_syntax', { example: 'er-schema' });
    expect(ex.text).toContain('kind er');
  });

  it('creates an ER diagram from kind, and describes its tables', async () => {
    const r = await call('create_diagram', { name: 'db/billing', source: SCHEMA, kind: 'er' });
    expect(r.isError).toBe(false);
    expect((await store.read('db/billing')).source.startsWith('kind er\n')).toBe(true);
    expect(r.text).toContain('table users "Users":');
    expect(r.text).toContain('users.team_id->teams.id (card 0..n:1)');
    expect(r.images).toHaveLength(1);
  });

  it('edits rows and row edges with edit_diagram', async () => {
    const r = await call('edit_diagram', {
      name: 'db/billing',
      operations: [
        { op: 'add_node', id: 'orders' },
        { op: 'add_row', table: 'orders', name: 'id', type: 'bigint', pk: true },
        { op: 'add_row', table: 'orders', name: 'user_id', type: 'uuid', fk: true },
        { op: 'add_edge', from: 'orders.user_id', to: 'users.id', label: 'places' },
        { op: 'update_row', table: 'users', name: 'team_id', newName: 'org_id', nullable: true },
        { op: 'add_row', table: 'teams', name: 'plan', type: 'text', note: 'free or pro' },
        { op: 'remove_row', table: 'teams', name: 'name' },
      ],
    });
    expect(r.isError, r.text).toBe(false);
    const src = (await store.read('db/billing')).source;
    expect(src).toBe(
      'kind er\nusers: Users {\n  id: uuid [pk]\n  org_id: uuid [fk, null]\n}\nteams { id: uuid [pk]; plan: text [note: "free or pro"] }\norders {\n  id: bigint [pk]\n  user_id: uuid [fk]\n}\nusers.org_id -> teams.id\norders.user_id -> users.id: places\n',
    );
    expect(parse(src).diagram.diagnostics).toEqual([]);
  });

  it('explains a bad row reference and saves nothing', async () => {
    const before = (await store.read('db/billing')).source;
    const r = await call('edit_diagram', { name: 'db/billing', operations: [{ op: 'add_edge', from: 'orders.usr_id', to: 'users.id' }] });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/Table "orders" has no row "usr_id" — did you mean "user_id"\?/);
    expect(r.text).toMatch(/Its rows: id, user_id/);
    expect((await store.read('db/billing')).source).toBe(before);
  });

  it('accepts crow\'s-foot heads and card in attributes', async () => {
    const r = await call('edit_diagram', {
      name: 'db/billing',
      operations: [{ op: 'update_edge', id: 'orders.user_id->users.id', attrs: { card: '1..n:1' } }],
    });
    expect(r.isError, r.text).toBe(false);
    expect(r.text).toContain('orders.user_id->users.id "places" (card 1..n:1)');
    expect(editOpSchema.safeParse({ op: 'add_row', table: 't', name: 'x', nullable: 'yes' }).success).toBe(false);
    expect(editOpSchema.safeParse({ op: 'remove_row', table: 't', name: 'x' }).success).toBe(true);
  });

  it('renames and removes tables with their row edges', async () => {
    const r = await call('edit_diagram', {
      name: 'db/billing',
      operations: [
        { op: 'rename_node', id: 'users', newId: 'accounts' },
        { op: 'remove_node', id: 'teams' },
      ],
    });
    expect(r.isError, r.text).toBe(false);
    const src = (await store.read('db/billing')).source;
    expect(src).toContain('orders.user_id -> accounts.id: places [card: 1..n:1]');
    expect(src).not.toContain('teams');
    expect(parse(src).diagram.diagnostics).toEqual([]);
  });

  it('renders an ER diagram to svg with rows', async () => {
    const r = await call('render_diagram', { name: 'db/billing', format: 'svg', theme: 'dark' });
    expect(r.isError, r.text).toBe(false);
    expect(r.text).toContain('data-fd-kind="row" data-fd-id="orders.user_id"');
  });

  it('summarizes row changes and gives hints for unknown kinds', async () => {
    const a = 'kind er\nt { id: int [pk]; a: int }\n';
    const b = 'kind er\nt { id: int [pk]; a: text; b: int }\n';
    expect(summarizeChange(a, b)).toBe('added row t.b; changed row t.a');
    const bad = await call('diagram_syntax', { kind: 'erd' });
    expect(bad.text).toMatch(/Hint: pick one/);
    const bad2 = await call('create_diagram', { name: 'x/y', source: 'a', kind: 'erd' });
    expect(bad2.text).toMatch(/Hint: leave kind out/);
  });

  it('puts an imported title after the kind line', async () => {
    const r = await convertImport('mermaid', { text: 'erDiagram\n  A ||--o{ B : has' }, { title: 'Shop', direction: 'down' });
    expect(r.source.startsWith('kind er\ndirection down\ntitle "Shop"\n') || r.source.startsWith('kind er\ntitle "Shop"\ndirection down\n'), r.source).toBe(true);
    expect(parse(r.source).diagram.diagnostics).toEqual([]);
  });
});
