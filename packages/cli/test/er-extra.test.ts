// Extra end-to-end tests for ER diagrams over MCP, written by a separate tester: import_diagram from SQL (source and a
// folder of migrations), then edit_diagram row operations on the result. Tests marked `it.fails` document product
// bugs (see the `// BUG:` comment above each); they pass while the bug is there.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse } from '@diagrammar/core';
import { createMcpServer } from '../src/mcp.js';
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
  return { text, images, isError: !!res.isError };
}

async function clean(name: string) {
  const { source } = await store.read(name);
  const { diagram } = parse(source);
  expect(diagram.diagnostics, source).toEqual([]);
  return { source, diagram };
}

const PG = `-- pg_dump style
CREATE TABLE public.teams (
    id uuid NOT NULL,
    name text NOT NULL
);
CREATE TABLE public.users (
    id uuid NOT NULL,
    team_id uuid,
    email character varying(255) NOT NULL,
    "display name" text
);
COMMENT ON COLUMN public.users.email IS 'login; lower-cased';
ALTER TABLE ONLY public.teams ADD CONSTRAINT teams_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.users ADD CONSTRAINT users_pkey PRIMARY KEY (id);
ALTER TABLE ONLY public.users ADD CONSTRAINT users_email_key UNIQUE (email);
ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_team_id_fkey FOREIGN KEY (team_id) REFERENCES public.teams(id) ON DELETE SET NULL;
`;

describe('ER over MCP: import, then edit', () => {
  it('imports a pg_dump-style schema from source into a clean kind er diagram', async () => {
    const r = await call('import_diagram', { from: 'sql', source: PG, name: 'er-extra/pg' });
    expect(r.isError, r.text).toBe(false);
    expect(r.text).toMatch(/^Imported "er-extra\/pg" from the SQL source/);
    expect(r.images).toHaveLength(1);
    expect(r.text).toContain('table users "users":');
    expect(r.text).toContain('users.team_id->teams.id (card 0..n:0..1)');
    const { source } = await clean('er-extra/pg');
    expect(source).toBe(
      'kind er\n\nteams {\n  id: uuid [pk]\n  name: text\n}\n\nusers {\n  id: uuid [pk]\n  team_id: uuid [fk, null]\n  email: character varying(255) [unique, note: "login; lower-cased"]\n  "display name": text [null]\n}\n\nusers.team_id -> teams.id\n',
    );
  });

  it('refuses to overwrite an imported diagram unless asked', async () => {
    const again = await call('import_diagram', { from: 'sql', source: PG, name: 'er-extra/pg' });
    expect(again.isError).toBe(true);
    expect(again.text).toMatch(/already exists/);
    expect(again.text).toMatch(/Hint: .*overwrite: true/);
  });

  it('edits the imported tables with row operations, keeping the source clean', async () => {
    const r = await call('edit_diagram', {
      name: 'er-extra/pg',
      operations: [
        { op: 'add_node', id: 'orders' },
        { op: 'add_row', table: 'orders', name: 'id', type: 'bigint', pk: true },
        { op: 'add_row', table: 'orders', name: 'user_id', type: 'uuid', fk: true },
        { op: 'add_row', table: 'orders', name: 'total', type: 'numeric(10, 2)', nullable: true, after: 'id' },
        { op: 'add_edge', from: 'orders.user_id', to: 'users.id', label: 'places' },
        { op: 'update_row', table: 'teams', name: 'id', newName: 'team_key', type: 'bigint' },
        { op: 'update_row', table: 'users', name: 'display name', note: 'shown in the app' },
        { op: 'remove_row', table: 'users', name: 'email' },
        { op: 'rename_node', id: 'users', newId: 'accounts' },
      ],
    });
    expect(r.isError, r.text).toBe(false);
    expect(r.text).toContain('Applied 9 operations');
    const { source, diagram } = await clean('er-extra/pg');
    expect(source).toContain('accounts: users {\n  id: uuid [pk]\n  team_id: uuid [fk, null]\n  "display name": text [null, note: "shown in the app"]\n}');
    expect(source).toContain('orders {\n  id: bigint [pk]\n  total: numeric(10, 2) [null]\n  user_id: uuid [fk]\n}');
    expect(diagram.edges.map((e) => e.id)).toEqual(['accounts.team_id->teams.team_key', 'orders.user_id->accounts.id']);
    expect(diagram.edges[1]).toMatchObject({ label: 'places', arrowStart: 'zero-or-many', arrowEnd: 'one' });
  });

  it('saves nothing when an operation would break the source, and says why', async () => {
    const before = (await store.read('er-extra/pg')).source;
    // renaming a connected row to a name with a space would leave an edge that doesn't parse
    const r = await call('edit_diagram', { name: 'er-extra/pg', operations: [{ op: 'update_row', table: 'accounts', name: 'team_id', newName: 'team id' }] });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/not saved|Nothing was saved|wasn't saved/i);
    expect((await store.read('er-extra/pg')).source).toBe(before);
    // an unknown row is an EditError with the rows listed
    const bad = await call('edit_diagram', { name: 'er-extra/pg', operations: [{ op: 'remove_row', table: 'orders', name: 'userid' }] });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/Table "orders" has no row "userid" — did you mean "user_id"\?/);
    expect(bad.text).toMatch(/Hint: Its rows: id, total, user_id/);
    expect((await store.read('er-extra/pg')).source).toBe(before);
  });

  it('groups tables whole, then removes the group with its tables and their row edges (keepMembers false)', async () => {
    let r = await call('edit_diagram', { name: 'er-extra/pg', operations: [{ op: 'add_group', id: 'billing', label: 'Billing', members: ['orders', 'teams'] }] });
    expect(r.isError, r.text).toBe(false);
    let { diagram } = await clean('er-extra/pg');
    expect(diagram.nodes.filter((n) => n.parent === 'billing').map((n) => n.id)).toEqual(['orders', 'teams']);
    r = await call('edit_diagram', { name: 'er-extra/pg', operations: [{ op: 'remove_group', id: 'billing', keepMembers: false }] });
    expect(r.isError, r.text).toBe(false);
    ({ diagram } = await clean('er-extra/pg'));
    expect(diagram.nodes.map((n) => n.id)).toEqual(['accounts']);
    expect(diagram.edges).toEqual([]);
    expect(diagram.nodes[0].rows!.map((x) => x.name)).toEqual(['id', 'team_id', 'display name']);
  });

  it('imports a folder of migrations by path, skipping down migrations', async () => {
    const mig = join(dir, 'db', 'migrations');
    await mkdir(mig, { recursive: true });
    await writeFile(join(mig, '1_init.up.sql'), 'CREATE TABLE IF NOT EXISTS users (id bigserial PRIMARY KEY, email text NOT NULL UNIQUE);\n');
    await writeFile(join(mig, '1_init.down.sql'), 'DROP TABLE users;\n');
    await writeFile(join(mig, '2_posts.up.sql'), '-- posts\nCREATE TABLE posts (\n  id bigserial PRIMARY KEY,\n  author_id bigint NOT NULL REFERENCES users(id),\n  /* soft delete */ deleted_at timestamptz\n);\n');
    await writeFile(join(mig, '10_rename.up.sql'), 'ALTER TABLE posts RENAME COLUMN author_id TO user_id;\nALTER TABLE users ADD COLUMN name text;\n');
    const r = await call('import_diagram', { from: 'sql', path: 'db/migrations', name: 'er-extra/migrations' });
    expect(r.isError, r.text).toBe(false);
    expect(r.text).toMatch(/SQL folder .*migrations\/ \(4 files\)/);
    expect(r.text).toMatch(/Skipped 1 down migration/);
    const { diagram } = await clean('er-extra/migrations');
    expect(diagram.nodes.map((n) => [n.id, n.rows!.map((x) => x.name)])).toEqual([
      ['users', ['id', 'email', 'name']],
      ['posts', ['id', 'user_id', 'deleted_at']],
    ]);
    expect(diagram.edges.map((e) => e.id)).toEqual(['posts.user_id->users.id']);
  });

  it('says nothing was imported from SQL without tables, with a hint', async () => {
    const r = await call('import_diagram', { from: 'sql', source: 'CREATE INDEX i ON t (a);\nINSERT INTO t VALUES (1);' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/Nothing was imported/);
    expect(r.text).toMatch(/No CREATE TABLE statements found/);
    expect(r.text).toMatch(/Hint:/);
  });

  // BUG: a table comment with a line break makes importSql write source that doesn't parse (printAttrs leaves the
  // "\n" unquoted). Over MCP, with other tables the import is saved with 6 errors and that table is gone (its edge
  // makes a stray table "t.a_id"); with only that table, import_diagram answers "Nothing was imported from the SQL
  // source: it has nothing to draw", which sends the agent looking in the wrong place.
  it('imports a schema with a multi-line table comment into a diagram without errors', async () => {
    const one = await call('import_diagram', { from: 'sql', source: "CREATE TABLE t (id int PRIMARY KEY);\nCOMMENT ON TABLE t IS 'Line one.\nLine two.';", name: 'er-extra/comment1' });
    expect(one.isError, one.text).toBe(false);
    const r = await call('import_diagram', {
      from: 'sql',
      source: "CREATE TABLE a (id int PRIMARY KEY);\nCREATE TABLE t (id int PRIMARY KEY, a_id int REFERENCES a(id));\nCOMMENT ON TABLE t IS 'Line one.\nLine two.';",
      name: 'er-extra/comment',
    });
    expect(r.isError, r.text).toBe(false);
    const { diagram } = await clean('er-extra/comment');
    expect(diagram.nodes.map((n) => n.id)).toEqual(['a', 't']);
  });

  // BUG: add_row into a one-line body with a type that holds ";" splits the row in two without any error, so
  // edit_diagram saves a table with a bogus extra row ("b" of type "')").
  it('adds a row with an enum type to a one-line table', async () => {
    await call('create_diagram', { name: 'er-extra/enum', source: 'kind er\nt { id: int [pk] }\n' });
    const r = await call('edit_diagram', { name: 'er-extra/enum', operations: [{ op: 'add_row', table: 't', name: 'kind', type: "enum('a;b')" }] });
    expect(r.isError, r.text).toBe(false);
    const { diagram } = await clean('er-extra/enum');
    expect(diagram.nodes[0].rows!.map((x) => [x.name, x.type])).toEqual([
      ['id', 'int'],
      ['kind', "enum('a;b')"],
    ]);
  });
});
