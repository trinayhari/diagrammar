/**
 * Sequence diagrams through every outer surface: the built CLI (render, check, import, export), the HTTP API
 * (in-process, as http.test.ts) and MCP over the in-memory transport (render, read, every edit op, bad shapes).
 *
 * The CLI tests run the existing dist/cli.js; they don't rebuild it (other work may be mid-edit in core's src).
 */
import { execFile, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importMermaid, parse } from '@diagrammar/core';
import { createApp } from '../src/http.js';
import { createMcpServer, editOpSchema } from '../src/mcp.js';
import { DiagramStore } from '../src/store.js';
import { cli } from './build.js';
import { tempDir } from './helpers.js';

const run = promisify(execFile);
const THEMES = ['default', 'dark', 'mono', 'sketch'];

const FLOW = `kind sequence
title "Login"
autonumber
# who
user: User [shape: person]
group app "App" [color: blue] {
  web: Web
  db: DB [shape: cylinder]
}
user -> web: POST /login [activate]
web -> web: hash password
web -> db: SELECT user
db ..> web: row
alt "ok" {
  web ..> user: 200 [deactivate]
} else "bad password" {
  web ..> user: 401 [deactivate]
}
loop retry "3x" {
  web -> db: ping [async]
}
note over web, db: bcrypt
`;

const MERMAID = `%%{init: {'theme': 'dark'}}%%
sequenceDiagram
    autonumber
    actor U as User
    participant C as Client App
    participant AS as Authorization Server
    U->>C: Click login
    C->>+AS: GET /authorize
    AS-->>-C: 302 ?code=abc
    loop until token
      C-)AS: POST /token
    end
    Note over C,AS: PKCE
`;

let dir: string;
let cleanup: () => Promise<void>;

beforeAll(async () => {
  ({ dir, cleanup } = await tempDir('diagrammar-seq-'));
  await writeFile(join(dir, 'flow.dg'), FLOW);
  await writeFile(join(dir, 'bad.dg'), 'kind sequence\nalt "x" {\n  a -> b\n');
  await writeFile(join(dir, 'warn.dg'), 'kind sequence\na -> b\nnote over zz: hi\n');
  await writeFile(join(dir, 'auth.mmd'), MERMAID);
});
afterAll(async () => {
  await cleanup();
});

const isPng = (b: Buffer) => b.subarray(1, 4).toString() === 'PNG';

// ---------------------------------------------------------------------------
// The built CLI
// ---------------------------------------------------------------------------

describe.skipIf(!existsSync(cli))('diagrammar CLI on a sequence diagram (built dist/cli.js)', () => {
  const node = (args: string[], input?: string) => spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8', ...(input !== undefined ? { input } : {}) });

  it('renders SVG and PNG in every theme', async () => {
    for (const theme of THEMES) {
      await run(process.execPath, [cli, 'render', 'flow.dg', '-o', `flow-${theme}.svg`, '-t', theme], { cwd: dir });
      const svg = await readFile(join(dir, `flow-${theme}.svg`), 'utf8');
      expect(svg).toMatch(/^<svg /);
      expect(svg).toContain(`data-fd-theme="${theme}"`);
      expect(svg).toContain('data-fd-kind="lifeline"');
      expect(svg).toContain('data-fd-kind="frame" data-fd-id="alt1"');
      expect(svg).toContain('data-fd-kind="frame" data-fd-id="retry"');
      expect(svg).toContain('data-fd-kind="note" data-fd-id="note1"');
      expect(svg).toContain('data-fd-kind="badge"');
      expect(svg).not.toMatch(/NaN|Infinity/);
      await run(process.execPath, [cli, 'render', 'flow.dg', '-o', `flow-${theme}.png`, '-t', theme, '-s', '1'], { cwd: dir });
      const png = await readFile(join(dir, `flow-${theme}.png`));
      expect(isPng(png), theme).toBe(true);
      expect(png.readUInt32BE(16), theme).toBeGreaterThan(200);
      expect(png.readUInt32BE(20), theme).toBeGreaterThan(200);
    }
  }, 60_000);

  it('renders to stdout with -o -, and PNG by default next to the input', async () => {
    const res = node(['render', 'flow.dg', '-o', '-']);
    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toMatch(/^<svg /);
    expect(res.stdout).toContain('data-fd-kind="lifeline"');
    const def = node(['render', 'flow.dg']);
    expect(def.status, def.stderr).toBe(0);
    expect(isPng(await readFile(join(dir, 'flow.png')))).toBe(true);
  });

  it('check: exit 0 for a clean file, 1 with the error and its hint for a broken one, warnings with --strict', () => {
    const ok = node(['check', 'flow.dg']);
    expect(ok.status, ok.stdout + ok.stderr).toBe(0);
    expect(ok.stdout + ok.stderr).toMatch(/0 errors/);
    const bad = node(['check', 'bad.dg']);
    expect(bad.status).toBe(1);
    const out = bad.stdout + bad.stderr;
    expect(out).toContain('bad.dg:2:1: error: "alt" frame is never closed');
    expect(out).toContain('Add a line with "}" after its messages.');
    const warn = node(['check', 'warn.dg']);
    expect(warn.status).toBe(0);
    expect(warn.stdout + warn.stderr).toMatch(/warn\.dg:3:1: warning: The note names "zz", which isn't a participant/);
    expect(node(['check', '--strict', 'warn.dg']).status).toBe(1);
  });

  it('a broken sequence file still renders (exit 1, the error on stderr)', async () => {
    const res = node(['render', 'bad.dg', '-o', 'bad.svg']);
    expect(res.status).toBe(1);
    expect(res.stderr).toMatch(/frame is never closed/);
    expect(await readFile(join(dir, 'bad.svg'), 'utf8')).toMatch(/^<svg /);
  });

  it('imports a Mermaid sequenceDiagram from a .mmd file', async () => {
    const res = node(['import', 'mermaid', 'auth.mmd', '-o', 'auth.dg']);
    expect(res.status, res.stderr).toBe(0);
    const src = await readFile(join(dir, 'auth.dg'), 'utf8');
    expect(src).toMatch(/^kind sequence\n/);
    const d = parse(src).diagram;
    expect(d.diagnostics).toEqual([]);
    expect(d.sequence!.participants.map((id) => d.nodes.find((n) => n.id === id)!.label)).toEqual(['User', 'Client App', 'Authorization Server']);
    expect(d.edges).toHaveLength(4);
    expect(d.sequence!.frames.map((f) => f.op)).toEqual(['loop']);
    expect(src).toBe(importMermaid(MERMAID).source);
    // and the imported file checks clean
    expect(node(['check', 'auth.dg']).status).toBe(0);
  });

  it('imports a Mermaid sequenceDiagram from stdin, CRLF too, and renders it with -r', async () => {
    const res = node(['import', 'mermaid', '-'], MERMAID.replace(/\n/g, '\r\n'));
    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toBe(importMermaid(MERMAID).source);
    const r = node(['import', 'mermaid', '-', '-o', 'stdin.dg', '-r', 'stdin.svg'], MERMAID);
    expect(r.status, r.stderr).toBe(0);
    expect(await readFile(join(dir, 'stdin.svg'), 'utf8')).toContain('data-fd-kind="lifeline"');
  });

  // Cosmetic: the import summary uses graph words for a sequence diagram.
  it('says what it imported in sequence terms (participants and messages)', () => {
    const res = node(['import', 'mermaid', 'auth.mmd', '-o', 'auth2.dg']);
    expect(res.status).toBe(0);
    // Graph wording ("4 nodes, 9 edges, 0 groups") misleads for a sequence diagram.
    expect(res.stdout + res.stderr).toMatch(/3 participants, 4 messages/);
  });

  it('exports to .mmd that re-imports to the same flow, and to .svg/.drawio/.excalidraw files', async () => {
    for (const ext of ['mmd', 'svg', 'drawio', 'excalidraw']) {
      const res = node(['export', 'flow.dg', '-o', `out.${ext}`]);
      expect(res.status, `${ext}: ${res.stderr}`).toBe(0);
      expect((await readFile(join(dir, `out.${ext}`), 'utf8')).length, ext).toBeGreaterThan(100);
    }
    const mmd = await readFile(join(dir, 'out.mmd'), 'utf8');
    expect(mmd).toMatch(/^sequenceDiagram\n/);
    const back = parse(importMermaid(mmd).source).diagram;
    const orig = parse(FLOW).diagram;
    expect(back.diagnostics).toEqual([]);
    expect(back.edges.map((e) => [e.label, e.style])).toEqual(orig.edges.map((e) => [e.label, e.style]));
    expect(back.sequence!.frames.map((f) => [f.op, f.label])).toEqual(orig.sequence!.frames.map((f) => [f.op, f.label]));
    expect(back.sequence!.notes.map((n) => n.text)).toEqual(['bcrypt']);
    expect(await readFile(join(dir, 'out.svg'), 'utf8')).toMatch(/^<svg /);
    expect(() => JSON.parse(readFileSync(join(dir, 'out.excalidraw'), 'utf8'))).not.toThrow();
    expect(readFileSync(join(dir, 'out.drawio'), 'utf8')).toMatch(/<mxfile/);
    // --format mermaid to stdout
    const res = node(['export', 'flow.dg', '-o', '-', '-f', 'mermaid']);
    expect(res.status).toBe(0);
    expect(res.stdout).toBe(mmd);
  });
});

// ---------------------------------------------------------------------------
// HTTP API (in-process)
// ---------------------------------------------------------------------------

describe('HTTP API with sequence diagrams', () => {
  let store: DiagramStore;
  let app: ReturnType<typeof createApp>;
  const req = (path: string, init?: RequestInit & { json?: unknown }) => {
    const { json, ...rest } = init ?? {};
    return app.request(path, {
      ...rest,
      ...(json !== undefined ? { method: 'POST', body: JSON.stringify(json), headers: { 'Content-Type': 'application/json' } } : {}),
    });
  };

  beforeAll(async () => {
    store = new DiagramStore(join(dir, 'http-ws'));
    app = createApp({ store, webDir: join(dir, 'no-web'), keepAliveMs: 200 });
    await store.create('seq/login', FLOW);
  });
  afterAll(async () => {
    await store.close();
  });

  it('POST /api/render.svg renders a sequence source in every theme, with diagnostics headers', async () => {
    for (const theme of THEMES) {
      const res = await req('/api/render.svg', { json: { source: FLOW, theme } });
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toMatch(/image\/svg\+xml/);
      expect(res.headers.get('x-diagrammar-errors')).toBe('0');
      const svg = await res.text();
      expect(svg).toContain(`data-fd-theme="${theme}"`);
      expect(svg).toContain('data-fd-kind="lifeline"');
      expect(svg).not.toMatch(/NaN|Infinity/);
    }
    const bad = await req('/api/render.svg', { json: { source: 'kind sequence\nalt "x" {\n  a -> b\n' } });
    expect(bad.status).toBe(200);
    expect(bad.headers.get('x-diagrammar-errors')).toBe('1');
    const png = await req('/api/render.png', { json: { source: FLOW, scale: 1 } });
    expect(png.status).toBe(200);
    expect(isPng(Buffer.from(await png.arrayBuffer()))).toBe(true);
  });

  it('GET /api/diagrams/:name/export.(svg|png|mermaid)', async () => {
    const svg = await req('/api/diagrams/seq/login/export.svg?theme=mono');
    expect(svg.status).toBe(200);
    const text = await svg.text();
    expect(text).toContain('data-fd-theme="mono"');
    expect(text).toContain('data-fd-kind="frame" data-fd-id="alt1"');
    expect(svg.headers.get('content-disposition')).toMatch(/filename="login\.svg"/);

    const png = await req('/api/diagrams/seq/login/export.png?scale=1');
    expect(png.status).toBe(200);
    expect(isPng(Buffer.from(await png.arrayBuffer()))).toBe(true);

    const mmd = await req('/api/diagrams/seq/login/export.mermaid');
    expect(mmd.status).toBe(200);
    const m = await mmd.text();
    expect(m).toMatch(/^sequenceDiagram\n/);
    expect(m).toContain('alt ok');
    expect(m).toContain('else bad password');
    expect(m).toContain('loop 3x');
    expect(parse(importMermaid(m).source).diagram.diagnostics).toEqual([]);

    expect((await req('/api/diagrams/seq/login/export.gif')).status).toBe(400);
  });

  it('POST /api/import with from: mermaid and a sequenceDiagram creates a kind sequence diagram', async () => {
    const res = await req('/api/import', { json: { from: 'mermaid', source: MERMAID, name: 'seq/imported' } });
    expect(res.status).toBe(201);
    const body = (await res.json()) as { name: string; errors: number; warnings: string[] };
    expect(body).toMatchObject({ name: 'seq/imported', errors: 0 });
    const file = await store.read('seq/imported');
    expect(file.source).toMatch(/^kind sequence\n/);
    expect(parse(file.source).diagram.diagnostics).toEqual([]);

    // a title passed alongside wins over none in the text
    const titled = await req('/api/import', { json: { from: 'mermaid', source: MERMAID, name: 'seq/titled', title: 'Auth' } });
    expect(titled.status).toBe(201);
    expect(parse((await store.read('seq/titled')).source).diagram.title).toBe('Auth');

    // an empty sequenceDiagram has nothing to draw
    const empty = await req('/api/import', { json: { from: 'mermaid', source: 'sequenceDiagram\n' } });
    expect(empty.status).toBe(400);
    expect(((await empty.json()) as { hint: string }).hint).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// MCP (in-memory transport)
// ---------------------------------------------------------------------------

describe('MCP with sequence diagrams', () => {
  let store: DiagramStore;
  let client: Client;

  beforeAll(async () => {
    store = new DiagramStore(join(dir, 'mcp-ws'));
    const server = createMcpServer(store, { cwd: dir });
    const [a, b] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: 'test', version: '1.0.0' });
    await Promise.all([server.connect(a), client.connect(b)]);
    await store.create('seq/flow', FLOW);
  });
  afterAll(async () => {
    await client.close();
    await store.close();
  });

  async function call(name: string, args: Record<string, unknown> = {}) {
    const res = (await client.callTool({ name, arguments: args })) as CallToolResult;
    const text = res.content.filter((c) => c.type === 'text').map((c) => (c as { text: string }).text).join('\n');
    const images = res.content.filter((c) => c.type === 'image') as Array<{ data: string; mimeType: string }>;
    return { text, images, isError: !!res.isError };
  }

  it('render_diagram: a saved sequence diagram as PNG and SVG, and unsaved source in every theme', async () => {
    const png = await call('render_diagram', { name: 'seq/flow' });
    expect(png.isError, png.text).toBe(false);
    expect(png.text).toMatch(/3 participants, 7 messages/);
    expect(png.text).toMatch(/Diagnostics: none/i);
    expect(png.images).toHaveLength(1);
    expect(isPng(Buffer.from(png.images[0].data, 'base64'))).toBe(true);
    const svg = await call('render_diagram', { name: 'seq/flow', format: 'svg' });
    expect(svg.text).toContain('data-fd-kind="lifeline"');
    for (const theme of THEMES) {
      const r = await call('render_diagram', { source: FLOW, format: 'svg', theme });
      expect(r.isError).toBe(false);
      expect(r.text).toContain(`data-fd-theme="${theme}"`);
    }
    const broken = await call('render_diagram', { source: 'kind sequence\nalt "x" {\n  a -> b\n' });
    expect(broken.isError).toBe(false);
    expect(broken.text).toMatch(/frame is never closed/);
    expect(broken.text).toMatch(/Add a line with "}"/);
  });

  it('read_diagram: numbered source, the flow with every id, diagnostics', async () => {
    const r = await call('read_diagram', { name: 'seq/flow' });
    expect(r.isError, r.text).toBe(false);
    expect(r.text).toMatch(/1\s*\|?\s*kind sequence/);
    for (const s of ['Kind: sequence (autonumber)', 'Participants (3), left to right:', 'group app "App": web, db', 'alt1: alt "ok" {', '} else "bad password" {', 'retry: loop "3x" {', 'note1: note over web, db "bcrypt"'])
      expect(r.text).toContain(s);
    // messages are listed with their position ("[0]" or "1.") and id
    expect(r.text).toMatch(/(\[0\]|1\.) user->web "POST \/login" \[activate\]/);
    expect(r.text).toMatch(/(\[1\]|2\.) web->web "hash password" \(self\)/);
  });

  const ops: Array<[string, Record<string, unknown>, (src: string) => void]> = [
    ['add_edge with a place', { op: 'add_edge', from: 'db', to: 'web', label: 'cached', arrow: '..>', after: 'web->db' }, (s) => expect(s).toContain('web -> db: SELECT user\ndb ..> web: cached\n')],
    ['move_edge', { op: 'move_edge', id: 'web->web', in: 'retry' }, (s) => expect(s).toContain('  web -> db: ping [async]\n  web -> web: hash password\n}')],
    ['reorder_node', { op: 'reorder_node', id: 'user', after: 'app' }, (s) => expect(parse(s).diagram.sequence!.participants).toEqual(['web', 'db', 'user'])],
    ['add_frame around', { op: 'add_frame', frame: 'opt', label: 'cache miss', around: ['web->db', 'db->web'] }, (s) => expect(s).toContain('opt "cache miss" {\n  web -> db: SELECT user\n  db ..> web: row\n}')],
    ['add_frame at a place, with id and color', { op: 'add_frame', frame: 'break', id: 'stop', label: 'locked', after: 'alt1', attrs: { color: 'red' } }, (s) => expect(s).toContain('}\nbreak stop "locked" [color: red] {\n}\nloop')],
    ['update_frame', { op: 'update_frame', id: 'alt1', frame: 'critical', label: 'auth' }, (s) => expect(s).toContain('critical "auth" {\n  web ..> user: 200 [deactivate]\n} option "bad password" {')],
    ['remove_frame', { op: 'remove_frame', id: 'retry' }, (s) => expect(s).toContain('}\nweb -> db: ping [async]\nnote over')],
    ['remove_frame dropping messages', { op: 'remove_frame', id: 'retry', keepMessages: false }, (s) => expect(s).not.toContain('ping')],
    ['add_branch', { op: 'add_branch', frame: 'alt1', label: 'locked' }, (s) => expect(s).toContain('  web ..> user: 401 [deactivate]\n} else "locked" {\n}')],
    ['remove_branch', { op: 'remove_branch', frame: 'alt1', section: 1 }, (s) => expect(s).toContain('  web ..> user: 200 [deactivate]\n  web ..> user: 401 [deactivate]\n}')],
    ['add_note', { op: 'add_note', participants: ['user'], position: 'left of', text: 'waits', before: 'alt1' }, (s) => expect(s).toContain('note left of user: waits\nalt "ok" {')],
    ['update_note', { op: 'update_note', id: 'note1', text: 'argon2', participants: 'db', position: 'right of' }, (s) => expect(s).toContain('note right of db: argon2')],
    ['remove_note', { op: 'remove_note', id: 'note1' }, (s) => expect(s).not.toContain('bcrypt')],
    ['update_edge flags', { op: 'update_edge', id: 'web->db', attrs: { activate: true, async: true } }, (s) => expect(s).toContain('web -> db: SELECT user [activate, async]')],
    ['set autonumber', { op: 'set', key: 'autonumber', value: 10 }, (s) => expect(s).toMatch(/\nautonumber 10\n/)],
    ['set mirror', { op: 'set', key: 'mirror', value: 'on' }, (s) => expect(s).toMatch(/\nmirror on\n/)],
    ['add_note with \\n', { op: 'add_note', participants: 'db', text: 'one\\ntwo' }, (s) => expect(parse(s).diagram.sequence!.notes[1].text).toBe('one\ntwo')],
    ['add_frame label with \\n', { op: 'add_frame', frame: 'opt', label: 'one\\ntwo', around: ['web->db'] }, (s) => expect(parse(s).diagram.sequence!.frames[0].label).toBe('one\ntwo')],
    // Bug: toEditOp turns \n into a line break in add_frame/add_note/update_* labels but not in add_branch's label,
    // so a section label written "one\ntwo" keeps a literal backslash-n.
    ['add_branch label with \\n', { op: 'add_branch', frame: 'alt1', label: 'one\\ntwo' }, (s) => expect(parse(s).diagram.sequence!.frames.find((f) => f.id === 'alt1')!.branches[1].label).toBe('one\ntwo')],
  ];

  for (const [name, op, check] of ops) {
    it(`edit_diagram: ${name}`, async () => {
      const id = `seq/op-${name.replace(/[^a-z]+/gi, '-').replace(/-+$/, '').toLowerCase()}`;
      await store.create(id, FLOW);
      const r = await call('edit_diagram', { name: id, operations: [op] });
      expect(r.isError, r.text).toBe(false);
      const src = (await store.read(id)).source;
      expect(parse(src).diagram.diagnostics.filter((d) => d.severity === 'error'), src).toEqual([]);
      check(src);
      expect(src).toContain('# who');
    });
  }

  it('edit_diagram: a refused sequence op says why, with a hint, and saves nothing', async () => {
    const before = (await store.read('seq/flow')).source;
    for (const [op, msg] of [
      [{ op: 'move_edge', id: 'web->db', after: 'nope' }, /No message, frame or note "nope"/],
      [{ op: 'remove_branch', frame: 'retry', section: 1 }, /has no section 1/],
      [{ op: 'add_note', participants: 'ghost', text: 'x' }, /No node "ghost"/],
      [{ op: 'add_frame', frame: 'loop', around: ['user->web', 'web->user'] }, /different frames/],
      [{ op: 'update_frame', id: 'alt9', label: 'x' }, /No frame "alt9"/],
    ] as Array<[Record<string, unknown>, RegExp]>) {
      const r = await call('edit_diagram', { name: 'seq/flow', operations: [op] });
      expect(r.isError, JSON.stringify(op)).toBe(true);
      expect(r.text).toMatch(msg);
      expect(r.text).toMatch(/Hint: /);
    }
    expect((await store.read('seq/flow')).source).toBe(before);
  });

  it('edit_diagram: bad op shapes are rejected by the schema with a message naming the field', async () => {
    const before = (await store.read('seq/flow')).source;
    const bad: Array<[Record<string, unknown>, RegExp]> = [
      [{ op: 'add_frame', frame: 'loops' }, /frame/],
      [{ op: 'add_frame', frame: 'alt', around: 'web->db' }, /around/],
      [{ op: 'move_edge' }, /id/],
      [{ op: 'move_edge', id: 'web->db', index: -1 }, /index/],
      [{ op: 'move_edge', id: 'web->db', index: 1.5 }, /index/],
      [{ op: 'move_edge', id: 'web->db', in: 'alt1', section: -1 }, /section/],
      [{ op: 'remove_branch', frame: 'alt1', section: 0 }, /section/],
      [{ op: 'remove_branch', frame: 'alt1' }, /section/],
      [{ op: 'add_note', participants: 5, text: 'x' }, /participants/],
      [{ op: 'add_note', participants: 'web' }, /text/],
      [{ op: 'update_note', id: 'note1', position: 'under' }, /position/],
      [{ op: 'update_frame', id: 'alt1', frame: 'switch' }, /frame/],
      [{ op: 'remove_frame', id: 'alt1', keepMessages: 'no' }, /keepMessages/],
      [{ op: 'reorder_node', id: 5, before: 'web' }, /id/],
      [{ op: 'set', key: 'autonumbr', value: 'on' }, /key/],
      [{ op: 'add_frames', frame: 'alt' }, /op/],
    ];
    for (const [op, field] of bad) {
      const parsed = editOpSchema.safeParse(op);
      expect(parsed.success, JSON.stringify(op)).toBe(false);
      const r = await call('edit_diagram', { name: 'seq/flow', operations: [op] });
      expect(r.isError, JSON.stringify(op)).toBe(true);
      expect(r.text, JSON.stringify(op)).toMatch(field);
    }
    expect((await store.read('seq/flow')).source).toBe(before);
  });

  // Bug (core move_edge): moving the first message to index 0, where it already is, moves it into the loop frame
  // that follows it.
  it('edit_diagram: a batch that builds a whole flow from participants', async () => {
    await store.create('seq/batch', 'kind sequence\nuser: User [shape: person]\napi: API\ndb: DB [shape: cylinder]\n');
    const r = await call('edit_diagram', {
      name: 'seq/batch',
      operations: [
        { op: 'add_edge', from: 'user', to: 'api', label: 'GET /orders', attrs: { activate: true } },
        { op: 'add_edge', from: 'api', to: 'db', label: 'SELECT' },
        { op: 'add_edge', from: 'db', to: 'api', label: 'rows', arrow: '..>' },
        { op: 'add_frame', frame: 'loop', label: 'each page', around: ['api->db', 'db->api'] },
        { op: 'add_frame', frame: 'alt', label: 'found', after: 'loop1' },
        { op: 'add_edge', from: 'api', to: 'user', label: '200', arrow: '..>', in: 'alt1', attrs: { deactivate: true } },
        { op: 'add_branch', frame: 'alt1', label: 'none' },
        { op: 'add_edge', from: 'api', to: 'user', label: '404', arrow: '..>', in: 'alt1', section: 1, attrs: { deactivate: true } },
        { op: 'add_note', participants: ['api', 'db'], text: 'read replica', in: 'loop1' },
        { op: 'reorder_node', id: 'db', before: 'api' },
        { op: 'move_edge', id: 'user->api', index: 0 },
        { op: 'set', key: 'autonumber', value: 'on' },
      ],
    });
    expect(r.isError, r.text).toBe(false);
    const src = (await store.read('seq/batch')).source;
    expect(parse(src).diagram.diagnostics).toEqual([]);
    expect(src).toBe(
      'kind sequence\nautonumber\nuser: User [shape: person]\ndb: DB [shape: cylinder]\napi: API\nuser -> api: GET /orders [activate]\nloop "each page" {\n  api -> db: SELECT\n  db ..> api: rows\n  note over api, db: read replica\n}\nalt "found" {\n  api ..> user: 200 [deactivate]\n} else "none" {\n  api ..> user: 404 [deactivate]\n}\n',
    );
  });
});
