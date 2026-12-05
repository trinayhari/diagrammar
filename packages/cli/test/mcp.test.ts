import { existsSync } from 'node:fs';
import { mkdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EXAMPLES, parse } from '@diagrammar/core';
import { lineDiff, numbered, createMcpServer, pinnedOverlaps, resolveExportTarget } from '../src/mcp.js';
import { renderDiagram } from '../src/rendering.js';
import { DiagramStore } from '../src/store.js';
import { tempDir } from './helpers.js';

let dir: string;
let cleanup: () => Promise<void>;
let store: DiagramStore;
let client: Client;

const EDITOR = 'http://127.0.0.1:5178';

beforeAll(async () => {
  ({ dir, cleanup } = await tempDir());
  store = new DiagramStore(join(dir, 'diagrams'));
  const server = createMcpServer(store, { editorUrl: EDITOR, cwd: dir });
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
  const buf = Buffer.from(images[0].data, 'base64');
  expect(buf.subarray(1, 4).toString()).toBe('PNG');
  expect(Math.max(buf.readUInt32BE(16), buf.readUInt32BE(20))).toBeLessThanOrEqual(1568);
}

const SOURCE = `title "Checkout"
direction right

# Who starts the flow
user: Shopper [shape: person]
group aws "AWS" [color: orange] {
  api: API Gateway [icon: logos:aws-api-gateway]
  fn: Checkout [icon: logos:aws-lambda]
  db: Orders [shape: cylinder]
}
user -> api: HTTPS
api -> fn
fn -> db: write
`;

describe('server metadata', () => {
  it('has instructions, a small tool set, resources and a prompt', async () => {
    expect(client.getInstructions()).toContain('diagram_syntax');
    expect(client.getInstructions()).toContain('import_diagram');
    expect(client.getServerVersion()?.name).toBe('diagrammar');
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        'create_diagram',
        'delete_diagram',
        'diagram_history',
        'diagram_syntax',
        'edit_diagram',
        'export_diagram',
        'import_diagram',
        'list_diagrams',
        'read_diagram',
        'render_diagram',
        'restore_version',
        'search_icons',
        'update_diagram',
      ].sort(),
    );
    for (const t of tools) expect(t.description!.length, t.name).toBeGreaterThan(60);
    const edit = tools.find((t) => t.name === 'edit_diagram')!;
    expect(edit.description).toMatch(/preferred/);
    expect(JSON.stringify(edit.inputSchema)).toContain('add_node');
    expect(tools.find((t) => t.name === 'read_diagram')!.annotations?.readOnlyHint).toBe(true);
    expect(tools.find((t) => t.name === 'delete_diagram')!.annotations?.destructiveHint).toBe(true);
  });

  it('serves the syntax resource, diagram resources and the draw_diagram prompt', async () => {
    await store.write('res/one', 'a -> b');
    const syntax = await client.readResource({ uri: 'diagrammar://syntax' });
    expect((syntax.contents[0] as { text: string }).text).toContain('# Diagrammar diagram syntax');
    const { resources } = await client.listResources();
    expect(resources.map((r) => r.uri)).toContain('diagrammar://diagrams/res/one');
    const one = await client.readResource({ uri: 'diagrammar://diagrams/res/one' });
    expect((one.contents[0] as { text: string }).text).toBe('a -> b');
    const { resourceTemplates } = await client.listResourceTemplates();
    expect(resourceTemplates[0].uriTemplate).toBe('diagrammar://diagrams/{+name}');
    const prompt = await client.getPrompt({ name: 'draw_diagram', arguments: { description: 'a CI pipeline' } });
    const text = (prompt.messages[0].content as { text: string }).text;
    expect(text).toContain('a CI pipeline');
    expect(text).toContain('create_diagram');
  });
});

describe('diagram_syntax', () => {
  it('returns the guide with examples, or one example', async () => {
    let r = await call('diagram_syntax');
    expect(r.text).toContain('# Diagrammar diagram syntax');
    expect(r.text).toContain('- aws-serverless:');
    expect(r.text).toContain('logos:');
    r = await call('diagram_syntax', { example: 'kubernetes' });
    expect(r.text).toContain(EXAMPLES.kubernetes.source.trim());
    r = await call('diagram_syntax', { example: 'nope' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('web-app');
  });
});

describe('create / read / update', () => {
  it('creates a diagram and returns link, summary, diagnostics and an image', async () => {
    const r = await call('create_diagram', { name: 'shop/checkout', source: SOURCE });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('Created "shop/checkout"');
    expect(r.text).toContain(`${EDITOR}/d/shop/checkout`);
    expect(r.text).toContain('Diagnostics: none');
    expect(r.text).toMatch(/node fn "Checkout" \(.*icon logos:aws-lambda\)/);
    expectPng(r.images);
    expect(await store.read('shop/checkout')).toMatchObject({ source: SOURCE, lastAuthor: 'agent' });
  });

  it('refuses source with errors, with line numbers, hints and the offending line', async () => {
    const r = await call('create_diagram', { name: 'bad', source: 'a: A\nb: B [shape: blob]\na -> b\n' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('NOT saved');
    expect(r.text).toMatch(/Error on line 2: Unknown shape "blob" \(Use one of: .*cylinder/);
    expect(r.text).toContain('> 2 | b: B [shape: blob]');
    expect(r.images).toHaveLength(0);
    expect(await store.exists('bad')).toBe(false);
    const forced = await call('create_diagram', { name: 'bad', source: 'a: A\nb: B [shape: blob]\n', force: true });
    expect(forced.isError).toBe(false);
    expect(forced.text).toContain('Fix the 1 error above first');
  });

  it('suggests icons for unknown icon names', async () => {
    const r = await call('create_diagram', { name: 'icons', source: 'db: Table [icon: logos:aws-dynamo]\n' });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('Warning on line 1: Unknown icon "logos:aws-dynamo" (Did you mean aws:dynamodb');
  });

  it('refuses to overwrite unless asked, and rejects bad names with a hint', async () => {
    let r = await call('create_diagram', { name: 'shop/checkout', source: 'x' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('already exists');
    expect(r.text).toContain('edit_diagram');
    r = await call('create_diagram', { name: '../escape', source: 'x' });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/Invalid diagram name.*\nHint: Use lowercase/);
  });

  it('reads with line numbers, version and last author', async () => {
    const file = await store.read('shop/checkout');
    const r = await call('read_diagram', { name: 'shop/checkout' });
    expect(r.text).toContain(`version ${file.version}`);
    expect(r.text).toContain('by an agent');
    expect(r.text).toContain('  5 | user: Shopper [shape: person]');
    expect(r.text).toContain(`baseVersion "${file.version}"`);
    const missing = await call('read_diagram', { name: 'nope' });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain('list_diagrams');
  });

  it('updates with baseVersion and explains conflicts with the current source', async () => {
    const v1 = (await store.read('shop/checkout')).version;
    // The person in the editor saves first.
    await store.write('shop/checkout', SOURCE + 'fn ..> user: receipt\n', { author: 'user' });
    const r = await call('update_diagram', { name: 'shop/checkout', source: SOURCE + 'fn -> api\n', baseVersion: v1 });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/Conflict: "shop\/checkout" was changed by a person in the editor \(probably the human in the editor\)/);
    expect(r.text).toContain('NOT saved');
    expect(r.text).toContain('fn ..> user: receipt');
    const v2 = (await store.read('shop/checkout')).version;
    expect(r.text).toContain(`baseVersion "${v2}"`);

    const ok = await call('update_diagram', { name: 'shop/checkout', source: SOURCE + 'fn ..> user: receipt\nfn -> api\n', baseVersion: v2 });
    expect(ok.isError).toBe(false);
    expect(ok.text).toContain('Changes: added edge fn->api');
    expectPng(ok.images);
    const missing = await call('update_diagram', { name: 'new', source: 'a', baseVersion: 'x' });
    expect(missing.text).toContain('create_diagram');
  });

  it('requires baseVersion for whole-source rewrites, so a person\'s edits are never silently replaced', async () => {
    const before = await store.read('shop/checkout');
    const r = await call('update_diagram', { name: 'shop/checkout', source: 'a -> b\n' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('baseVersion');
    expect((await store.read('shop/checkout')).source).toBe(before.source);
  });

  it('never replaces a diagram created between its existence check and its write', async () => {
    await store.write('racy', 'made -> by_person\n', { author: 'user' });
    const exists = store.exists.bind(store);
    store.exists = async () => false; // the editor creates "racy" right after create_diagram looked
    try {
      const r = await call('create_diagram', { name: 'racy', source: 'agent -> version\n' });
      expect(r.isError).toBe(true);
      expect(r.text).toContain('just created by someone else');
      expect((await store.read('racy')).source).toBe('made -> by_person\n');
    } finally {
      store.exists = exists;
    }
  });

  it('warns when a rewrite drops pinned positions or comments', async () => {
    await store.write('pinned', 'a\nb\n# note\na -> b\n\nlayout {\n  a: 10, 20\n}\n');
    const r = await call('update_diagram', { name: 'pinned', source: 'a\nb\na -> b\n', baseVersion: (await store.read('pinned')).version });
    expect(r.text).toContain('drops pinned positions of a');
    expect(r.text).toContain('1 comment line');
  });
});

describe('edit_diagram', () => {
  const HUMAN = `title "Shop"
direction right

# Customers come in through the CDN
user: Customer [shape: person]
api: API   # main entry point
db: Orders [shape: cylinder]

user -> api
api -> db

layout {
  user: 0, 40
  api: 200, 40
}
`;

  it('applies structured edits, keeping the layout block, comments and formatting', async () => {
    await store.write('human', HUMAN, { author: 'user' });
    const r = await call('edit_diagram', {
      name: 'human',
      operations: [
        { op: 'add_node', id: 'cache', label: 'Redis', attrs: { shape: 'cylinder', color: 'red', width: 120 } },
        { op: 'add_edge', from: 'api', to: 'cache', label: 'reads', arrow: '..>' },
        { op: 'update_node', id: 'db', label: 'Orders DB' },
        { op: 'set', key: 'spacing', value: 1.2 },
      ],
    });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('Applied 4 operations to "human"');
    expect(r.text).toMatch(/Changes: added node cache; added edge api->cache; relabeled db/);
    expect(r.text).toMatch(/\+ +\d+ \| .*cache: Redis/);
    expectPng(r.images);
    const after = (await store.read('human')).source;
    expect(after).toContain('# Customers come in through the CDN');
    expect(after).toContain('api: API   # main entry point');
    expect(after).toMatch(/layout \{\n  user: 0, 40\n  api: 200, 40\n/);
    expect(after).toContain('cache: Redis [shape: cylinder, color: red, width: 120]');
    expect(after).toContain('api ..> cache: reads');
    expect(after).toContain('db: Orders DB [shape: cylinder]');
  });

  it('reads \\n in labels as a line break, as the language does, not as a literal backslash', async () => {
    await store.write('breaks', 'a -> b\n');
    const r = await call('edit_diagram', {
      name: 'breaks',
      operations: [
        { op: 'update_node', id: 'a', label: 'Web server\\nEC2' },
        { op: 'add_node', id: 'c', label: 'Real\nnewline' },
        { op: 'update_edge', id: 'a->b', label: 'HTTP\\n:80' },
        { op: 'add_group', id: 'g', label: 'VPC\\n10.0.0.0/16', members: ['b'] },
      ],
    });
    expect(r.isError).toBe(false);
    const diagram = parse((await store.read('breaks')).source).diagram;
    expect(diagram.nodes.find((n) => n.id === 'a')?.label).toBe('Web server\nEC2');
    expect(diagram.nodes.find((n) => n.id === 'c')?.label).toBe('Real\nnewline');
    expect(diagram.edges[0].label).toBe('HTTP\n:80');
    expect(diagram.groups.find((g) => g.id === 'g')?.label).toBe('VPC\n10.0.0.0/16');
  });

  it('names pinned nodes that overlap other nodes, and how to unpin them', async () => {
    await store.write('pins', 'a -> b -> c\ngroup g {\n  d\n}\n');
    const layout = (await renderDiagram('a -> b -> c\ngroup g {\n  d\n}\n')).layout;
    const b = layout.nodes.b;
    // A person drags "a" onto "b".
    await store.write('pins', `a -> b -> c\ngroup g {\n  d\n}\n\nlayout {\n  a: ${Math.round(b.x + 4)}, ${Math.round(b.y + 4)}\n}\n`, { author: 'user' });
    const r = await call('edit_diagram', { name: 'pins', operations: [{ op: 'update_node', id: 'c', label: 'See' }] });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/Overlaps: a overlaps node b\b/);
    expect(r.text).toContain('{"op": "unpin", "ids": ["a"]}');
    const fixed = await call('edit_diagram', { name: 'pins', operations: [{ op: 'unpin', ids: ['a'] }] });
    expect(fixed.text).not.toContain('Overlaps:');
  });

  it('finds overlaps of pinned nodes with nodes and foreign groups only', async () => {
    const src = 'group g {\n  x\n}\ny\nz\nlayout {\n  y: 0, 0\n}\n';
    const { diagram, layout } = await renderDiagram(src);
    const g = layout.groups.g;
    layout.nodes.y = { x: g.x + 1, y: g.y + 1, w: 10, h: 10 };
    layout.nodes.z = { x: 5000, y: 5000, w: 10, h: 10 };
    expect(pinnedOverlaps(diagram, layout)).toEqual(['y overlaps group g']);
    delete diagram.positions.y;
    expect(pinnedOverlaps(diagram, layout)).toEqual([]);
  });

  it('reports a failing operation with a hint and saves nothing', async () => {
    const before = (await store.read('human')).version;
    const r = await call('edit_diagram', { name: 'human', operations: [{ op: 'add_edge', from: 'api', to: 'db' }, { op: 'remove_node', id: 'dbb' }] });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('Operation 2 (remove_node): No node "dbb"');
    expect(r.text).toMatch(/Hint: Known nodes: .*db/);
    expect((await store.read('human')).version).toBe(before);
  });

  it('honors baseVersion, and applies to the latest version without it', async () => {
    const stale = (await store.read('human')).version;
    await store.write('human', (await store.read('human')).source + 'user -> db\n', { author: 'user' });
    let r = await call('edit_diagram', { name: 'human', baseVersion: stale, operations: [{ op: 'remove_edge', id: 'api->db' }] });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('Conflict');
    r = await call('edit_diagram', { name: 'human', operations: [{ op: 'remove_edge', id: 'api->db' }] });
    expect(r.isError).toBe(false);
    const src = (await store.read('human')).source;
    expect(src).toContain('user -> db');
    expect(src).not.toMatch(/^api -> db$/m);
  });

  it('validates operations with the schema', async () => {
    const r = await call('edit_diagram', { name: 'human', operations: [{ op: 'explode', id: 'x' }] });
    expect(r.isError).toBe(true);
  });
});

describe('render, export, list, search, history, delete', () => {
  it('renders saved diagrams and unsaved source as png or svg', async () => {
    let r = await call('render_diagram', { name: 'shop/checkout' });
    expectPng(r.images);
    expect(r.text).toContain('Rendered "shop/checkout"');
    r = await call('render_diagram', { source: 'a -> b', format: 'svg', theme: 'dark' });
    expect(r.images).toHaveLength(0);
    expect(r.text).toContain('data-fd-theme="dark"');
    r = await call('render_diagram', {});
    expect(r.isError).toBe(true);
  });

  it('exports to files, inferring the format from the extension', async () => {
    let r = await call('export_diagram', { name: 'shop/checkout', path: 'docs/checkout.svg' });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('Wrote SVG of "shop/checkout" to docs/checkout.svg');
    expect((await readFile(join(dir, 'docs', 'checkout.svg'), 'utf8')).startsWith('<svg')).toBe(true);
    r = await call('export_diagram', { name: 'shop/checkout', path: join(dir, 'out') + '/', format: 'png' });
    expect(existsSync(join(dir, 'out', 'checkout.png'))).toBe(true);
    r = await call('export_diagram', { name: 'shop/checkout', path: 'svgs/' });
    expect(existsSync(join(dir, 'svgs', 'checkout.svg'))).toBe(true);
    r = await call('export_diagram', { name: 'shop/checkout', path: 'docs/checkout' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('.svg, .png, .drawio, .mmd');
    // A path without an extension gets the format's.
    r = await call('export_diagram', { name: 'shop/checkout', path: 'docs/plain', format: 'png' });
    expect(r.isError).toBe(false);
    expect(existsSync(join(dir, 'docs', 'plain.png'))).toBe(true);
    // Re-exporting replaces the file and says so.
    r = await call('export_diagram', { name: 'shop/checkout', path: 'docs/checkout.svg' });
    expect(r.text).toContain('replacing the file that was there');
  });

  it('only writes export files: never a diagram, the history folder, other extensions or symlinks', async () => {
    const fd = store.pathOf('shop/checkout');
    const before = await readFile(fd, 'utf8');
    let r = await call('export_diagram', { name: 'shop/checkout', path: fd, format: 'svg' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('only writes');
    expect(await readFile(fd, 'utf8')).toBe(before);

    // A dotfile gets the format's extension instead of being overwritten.
    r = await call('export_diagram', { name: 'shop/checkout', path: join(dir, '.bashrc'), format: 'svg' });
    expect(r.text).toContain('.bashrc.svg');
    expect(existsSync(join(dir, '.bashrc'))).toBe(false);

    r = await call('export_diagram', { name: 'shop/checkout', path: 'notes.txt', format: 'png' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('"notes.png"');

    r = await call('export_diagram', { name: 'shop/checkout', path: 'docs/x.png', format: 'svg' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('format is "svg"');

    r = await call('export_diagram', { name: 'shop/checkout', path: join(store.dir, '.diagrammar', 'history', 'x.svg') });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('history folder');

    await writeFile(join(dir, 'secret.txt'), 'keep');
    await symlink(join(dir, 'secret.txt'), join(dir, 'link.svg'));
    r = await call('export_diagram', { name: 'shop/checkout', path: 'link.svg' });
    expect(r.isError).toBe(true);
    expect(r.text).toContain('symbolic link');
    expect(await readFile(join(dir, 'secret.txt'), 'utf8')).toBe('keep');
  });

  it('writes only inside cwd, the workspace and --allow-read / --allow-write folders', async () => {
    const other = await tempDir();
    const extra = await tempDir();
    try {
      // an absolute path elsewhere is refused, listing the folders it may write
      let r = await call('export_diagram', { name: 'shop/checkout', path: join(other.dir, 'x.svg') });
      expect(r.isError).toBe(true);
      expect(r.text).toContain('outside the folders this server may write');
      expect(r.text).toContain(dir);
      expect(r.text).toContain('--allow-write');
      expect(existsSync(join(other.dir, 'x.svg'))).toBe(false);
      // so is a symlinked folder inside cwd that points elsewhere
      await symlink(other.dir, join(dir, 'elsewhere'));
      r = await call('export_diagram', { name: 'shop/checkout', path: 'elsewhere/x.svg' });
      expect(r.isError).toBe(true);
      expect(r.text).toContain('outside the folders');
      expect(existsSync(join(other.dir, 'x.svg'))).toBe(false);
      // and a hidden folder below an allowed one
      r = await call('export_diagram', { name: 'shop/checkout', path: '.git/hooks/x.svg' });
      expect(r.isError).toBe(true);
      expect(r.text).toContain('hidden folder (.git)');
      // the workspace is always writable
      r = await call('export_diagram', { name: 'shop/checkout', path: join(store.dir, 'exports') + '/' });
      expect(r.isError).toBe(false);

      // --allow-write adds folders
      const s2 = new DiagramStore(join(other.dir, 'ws'));
      await s2.create('a', 'a -> b\n');
      const server = createMcpServer(s2, { cwd: other.dir, allowWrite: [extra.dir] });
      const [x, y] = InMemoryTransport.createLinkedPair();
      const c2 = new Client({ name: 'test', version: '1.0.0' });
      await Promise.all([server.connect(x), c2.connect(y)]);
      const res = (await c2.callTool({ name: 'export_diagram', arguments: { name: 'a', path: join(extra.dir, 'a.svg') } })) as CallToolResult;
      expect(res.isError).toBeFalsy();
      expect(existsSync(join(extra.dir, 'a.svg'))).toBe(true);
      await c2.close();
    } finally {
      await other.cleanup();
      await extra.cleanup();
    }
  });

  it('leaves out a working directory of / or the home folder', async () => {
    for (const cwd of ['/', homedir()]) {
      const server = createMcpServer(store, { cwd });
      const [x, y] = InMemoryTransport.createLinkedPair();
      const c2 = new Client({ name: 'test', version: '1.0.0' });
      await Promise.all([server.connect(x), c2.connect(y)]);
      const res = (await c2.callTool({ name: 'export_diagram', arguments: { name: 'shop/checkout', path: 'diagrammar-test-never/x.svg' } })) as CallToolResult;
      expect(res.isError).toBe(true);
      expect((res.content[0] as { text: string }).text).toContain(`outside the folders this server may write (${store.dir})`);
      await c2.close();
    }
    expect(existsSync(join(homedir(), 'diagrammar-test-never'))).toBe(false);
    // the CLI passes no roots: anywhere goes (but still only export files)
    const r = await resolveExportTarget(join(homedir(), 'x.svg'), undefined, 'a', { cwd: dir, workspace: store.dir });
    expect(r).toMatchObject({ format: 'svg' });
  });

  it('lists diagrams', async () => {
    const r = await call('list_diagrams');
    expect(r.text).toMatch(/- shop\/checkout — "Checkout" \(\d+ nodes, updated just now\)/);
    expect(r.text).toContain(`${EDITOR}/d/<name>`);
  });

  it('searches icons, several at once', async () => {
    const r = await call('search_icons', { query: 'lambda, postgres, zzzzqqq', limit: 3 });
    expect(r.text).toMatch(/"lambda": aws:lambda \(AWS Lambda · AWS\), lucide:lambda \(Lucide\), /);
    expect(r.text).toMatch(/"postgres": logos:postgresql/);
    expect(r.text).toMatch(/"zzzzqqq": no matches/);
    const loose = await call('search_icons', { query: 'billing ledger' });
    expect(loose.text).toMatch(/"billing ledger": no close match; loosely related: /);
    expect(r.text).toContain('[icon: aws:lambda]');
    const cloud = await call('search_icons', { query: 'cosmos, bigquery, k8s deployment', limit: 2 });
    expect(cloud.text).toMatch(/"cosmos": azure:cosmos-db \(Azure Cosmos DB · Azure\)/);
    expect(cloud.text).toMatch(/"bigquery": gcp:bigquery \(BigQuery · Google Cloud\)/);
    expect(cloud.text).toMatch(/"k8s deployment": k8s:deploy \(Deployment · Kubernetes\)/);
  });

  it('lists history and restores a version', async () => {
    const h = await call('diagram_history', { name: 'shop/checkout' });
    expect(h.text).toMatch(/agent: created: 4 nodes, 3 edges/);
    expect(h.text).toMatch(/user: added edge fn->user/);
    const first = (await store.history('shop/checkout')).at(-1)!;
    const r = await call('restore_version', { name: 'shop/checkout', id: first.id });
    expect(r.isError).toBe(false);
    expect(r.text).toContain(`Restored "shop/checkout" to ${first.id}`);
    expectPng(r.images);
    expect((await store.read('shop/checkout')).source).toBe(SOURCE);
    const bad = await call('restore_version', { name: 'shop/checkout', id: 'nope' });
    expect(bad.isError).toBe(true);
    expect(bad.text).toContain('diagram_history');
  });

  it('deletes and points at restore_version', async () => {
    const r = await call('delete_diagram', { name: 'icons' });
    expect(r.text).toContain('Deleted "icons"');
    expect(r.text).toContain('restore_version');
    expect(await store.exists('icons')).toBe(false);
  });
});

describe('helpers', () => {
  it('numbers lines and diffs', () => {
    expect(numbered('a\nb\n')).toBe('  1 | a\n  2 | b');
    expect(lineDiff('a\nb\nc', 'a\nB\nc')).toBe('-   2 | b\n+   2 | B');
    expect(lineDiff('a', 'a')).toBe('(no line changes)');
  });
});

describe('diagram kinds over MCP', () => {
  it('lists the kinds in diagram_syntax and returns the graph reference for kind graph', async () => {
    const r = await call('diagram_syntax');
    expect(r.text).toContain('## Choosing a kind');
    expect(r.text).toContain('| graph |');
    const g = await call('diagram_syntax', { kind: 'graph' });
    expect(g.isError).toBe(false);
    expect(g.text).toContain('## Choosing a kind');
    const bad = await call('diagram_syntax', { kind: 'nope' });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/No diagram kind "nope". Kinds: graph/);
  });

  it('create_diagram checks kind against the source', async () => {
    const bad = await call('create_diagram', { name: 'kinds/bad', source: 'a -> b', kind: 'nope' });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/No diagram kind "nope"/);
    const ok = await call('create_diagram', { name: 'kinds/ok', source: 'kind graph\na -> b', kind: 'graph' });
    expect(ok.isError).toBe(false);
    expect((await store.read('kinds/ok')).source).toBe('kind graph\na -> b');
    const plain = await call('create_diagram', { name: 'kinds/plain', source: 'a -> b', kind: 'graph' });
    expect(plain.isError).toBe(false);
    expect((await store.read('kinds/plain')).source).toBe('a -> b');
  });

  it('edit_diagram sets the kind line', async () => {
    await call('create_diagram', { name: 'kinds/set', source: 'title "T"\na -> b' });
    const r = await call('edit_diagram', { name: 'kinds/set', operations: [{ op: 'set', key: 'kind', value: 'graph' }] });
    expect(r.isError).toBe(false);
    expect((await store.read('kinds/set')).source).toBe('kind graph\ntitle "T"\na -> b\n');
  });
});

describe('sequence diagrams over MCP', () => {
  it('serves the sequence reference and its examples', async () => {
    const r = await call('diagram_syntax', { kind: 'sequence' });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('# Sequence diagrams (`kind sequence`)');
    expect(r.text).toContain('- sequence: ');
    expect(r.text).toContain('- sequence-checkout: ');
    const all = await call('diagram_syntax');
    expect(all.text).toContain('| sequence |');
    const ex = await call('diagram_syntax', { example: 'sequence' });
    expect(ex.text).toContain(EXAMPLES.sequence.source.trim());
  });

  it('creates one from kind + source, and reports participants and messages', async () => {
    const r = await call('create_diagram', { name: 'seq/login', kind: 'sequence', source: 'user: User [shape: person]\napi: API\nuser -> api: POST /login [activate]\napi ..> user: 200 [deactivate]' });
    expect(r.isError).toBe(false);
    expect(r.text).toContain('2 participants, 2 messages');
    expect(r.text).toContain('Kind: sequence');
    expect(r.text).toContain('[0] user->api "POST /login" [activate]');
    expectPng(r.images);
    expect((await store.read('seq/login')).source).toMatch(/^kind sequence\n/);
  });

  it('edits the flow with ordered ops', async () => {
    const r = await call('edit_diagram', {
      name: 'seq/login',
      operations: [
        { op: 'add_node', id: 'db', label: 'Users DB', attrs: { shape: 'cylinder' } },
        { op: 'add_edge', from: 'api', to: 'db', label: 'SELECT', after: 'user->api' },
        { op: 'add_edge', from: 'db', to: 'api', label: 'row', arrow: '..>', after: 'api->db' },
        { op: 'add_frame', frame: 'alt', label: 'password ok', around: ['api->user', 'api->user'] },
        { op: 'add_edge', from: 'api', to: 'user', label: '401', arrow: '..>', in: 'alt1' },
        { op: 'add_branch', frame: 'alt1', label: 'wrong password', before: 'api->user#2' },
        { op: 'add_note', participants: ['api', 'db'], text: 'bcrypt compare', after: 'db->api' },
        { op: 'reorder_node', id: 'db', before: 'api' },
        { op: 'move_edge', id: 'db->api', after: 'api->db' },
        { op: 'set', key: 'autonumber', value: 'on' },
        { op: 'update_edge', id: 'api->db', attrs: { async: true } },
      ],
    });
    expect(r.isError, r.text).toBe(false);
    const src = (await store.read('seq/login')).source;
    expect(src).toBe(
      'kind sequence\nautonumber\nuser: User [shape: person]\ndb: Users DB [shape: cylinder]\napi: API\nuser -> api: POST /login [activate]\napi -> db: SELECT [async]\ndb ..> api: row\nnote over api, db: bcrypt compare\nalt "password ok" {\n  api ..> user: 200 [deactivate]\n} else "wrong password" {\n  api ..> user: 401\n}\n',
    );
    expect(parse(src).diagram.diagnostics).toEqual([]);
    expect(r.text).toContain('alt1: alt "password ok" {');
  });

  it('explains a bad place with a hint, and saves nothing', async () => {
    const before = (await store.read('seq/login')).source;
    const r = await call('edit_diagram', { name: 'seq/login', operations: [{ op: 'move_edge', id: 'api->user', after: 'api->dbb' }] });
    expect(r.isError).toBe(true);
    expect(r.text).toMatch(/No message, frame or note "api->dbb".*did you mean "api->db"/);
    expect((await store.read('seq/login')).source).toBe(before);
    const schema = await call('edit_diagram', { name: 'seq/login', operations: [{ op: 'add_frame', frame: 'loops' }] });
    expect(schema.isError).toBe(true);
  });

  it('imports a Mermaid sequenceDiagram and exports it back', async () => {
    const r = await call('import_diagram', { from: 'mermaid', name: 'seq/imported', source: 'sequenceDiagram\n  participant A as Alice\n  participant B as Bob\n  A->>+B: Hello\n  B-->>-A: Hi\n  loop every minute\n    A-)B: ping\n  end\n  Note over A,B: friends' });
    expect(r.isError, r.text).toBe(false);
    const src = (await store.read('seq/imported')).source;
    expect(src).toMatch(/^kind sequence\n/);
    expect(parse(src).diagram.diagnostics).toEqual([]);
    for (const format of ['mermaid', 'drawio', 'excalidraw', 'svg'] as const) {
      const e = await call('export_diagram', { name: 'seq/imported', path: `exports/seq.${format === 'mermaid' ? 'mmd' : format}`, format });
      expect(e.isError, `${format}: ${e.text}`).toBe(false);
    }
    const mmd = await readFile(join(dir, 'exports/seq.mmd'), 'utf8');
    expect(mmd).toMatch(/^sequenceDiagram/);
    expect(mmd).toContain('loop every minute');
  });

  it('suggests kind sequence for a graph of numbered steps', async () => {
    const r = await call('create_diagram', { name: 'seq/numbered', source: 'browser -> app: 1. GET /login\napp -> idp: 2. redirect\nidp -> app: 3. code\napp -> browser: 4. cookie' });
    expect(r.isError).toBe(false);
    expect(r.text).toMatch(/Hint: 4 of the edges are numbered steps.*kind sequence/);
    const plain = await call('create_diagram', { name: 'seq/plain', source: 'a -> b: reads\nb -> c: writes' });
    expect(plain.text).not.toContain('numbered steps');
  });
});

describe('activity diagrams over MCP', () => {
  const REFUND = EXAMPLES['activity-refund'].source;

  it('diagram_syntax lists activity and serves its reference', async () => {
    const r = await call('diagram_syntax');
    expect(r.text).toContain('| activity |');
    const a = await call('diagram_syntax', { kind: 'activity' });
    expect(a.isError).toBe(false);
    expect(a.text).toContain('# Activity diagrams');
    expect(a.text).toContain('add_lane');
  });

  it('creates an activity diagram, edits it with lane ops and renders it', async () => {
    const c = await call('create_diagram', { name: 'flows/refund', source: REFUND.replace('kind activity\n', ''), kind: 'activity' });
    expect(c.isError).toBe(false);
    expectPng(c.images);
    expect((await store.read('flows/refund')).source.startsWith('kind activity\n')).toBe(true);
    const e = await call('edit_diagram', {
      name: 'flows/refund',
      operations: [
        { op: 'add_lane', id: 'legal', label: 'Legal' },
        { op: 'add_node', id: 'check', label: 'Legal check', lane: 'legal' },
        { op: 'update_node', id: 'reject', lane: 'legal' },
        { op: 'add_edge', from: 'ok', to: 'check', label: 'disputed' },
        { op: 'update_lane', id: 'support', label: 'Help desk' },
      ],
    });
    expect(e.isError, e.text).toBe(false);
    const d = parse((await store.read('flows/refund')).source).diagram;
    expect(d.groups.map((g) => [g.id, g.label])).toContainEqual(['legal', 'Legal']);
    expect(d.nodes.find((n) => n.id === 'reject')!.parent).toBe('legal');
    expect(d.nodes.find((n) => n.id === 'check')!.parent).toBe('legal');
    const bad = await call('edit_diagram', { name: 'flows/refund', operations: [{ op: 'move', id: 'check', x: 1, y: 1 }] });
    expect(bad.isError).toBe(true);
    expect(bad.text).toMatch(/laid out automatically/);
  });

  it('imports a Mermaid flowchart as an activity diagram only when asked', async () => {
    const mmd = 'flowchart LR\n  subgraph a [Alice]\n    s((Start)) --> x[Ask]\n  end\n  subgraph b [Bob]\n    y[Answer]\n  end\n  x --> y';
    const plain = await call('import_diagram', { from: 'mermaid', source: mmd, name: 'flows/plain' });
    expect(plain.isError).toBe(false);
    expect(parse((await store.read('flows/plain')).source).diagram.kind).toBe('graph');
    const lanes = await call('import_diagram', { from: 'mermaid', source: mmd, name: 'flows/lanes', kind: 'activity' });
    expect(lanes.isError, lanes.text).toBe(false);
    const d = parse((await store.read('flows/lanes')).source).diagram;
    expect(d.kind).toBe('activity');
    expect(d.groups.every((g) => g.lane)).toBe(true);
    expect(d.nodes.find((n) => n.id === 's')!.shape).toBe('start');
    const wrong = await call('import_diagram', { from: 'compose', source: 'services:\n  a:\n    image: x', kind: 'activity' });
    expect(wrong.isError).toBe(true);
    expect(wrong.text).toMatch(/kind "activity" is for from/);
  });

  it('exports an activity diagram to draw.io with swimlanes and to Mermaid with subgraphs', async () => {
    await call('create_diagram', { name: 'flows/export', source: REFUND });
    const drawio = await call('export_diagram', { name: 'flows/export', path: join(dir, 'refund.drawio') });
    expect(drawio.isError, drawio.text).toBe(false);
    expect(await readFile(join(dir, 'refund.drawio'), 'utf8')).toMatch(/swimlane;/);
    const mmd = await call('export_diagram', { name: 'flows/export', path: join(dir, 'refund.mmd') });
    expect(mmd.isError, mmd.text).toBe(false);
    expect(await readFile(join(dir, 'refund.mmd'), 'utf8')).toContain('subgraph customer ["Customer"]');
  });
});
