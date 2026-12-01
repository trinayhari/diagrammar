import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { tempDir, until } from './helpers.js';

const pkg = resolve(fileURLToPath(new URL('..', import.meta.url)));
const cli = join(pkg, 'dist', 'cli.js');
const run = promisify(execFile);

function newestMtime(dir: string): number {
  let t = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    t = Math.max(t, e.isDirectory() ? newestMtime(p) : statSync(p).mtimeMs);
  }
  return t;
}

/** The test runs the real built CLI; build it (and core) when missing or older than the sources. */
function ensureBuilt() {
  const core = resolve(pkg, '..', 'core');
  if (!existsSync(join(core, 'dist', 'index.js')) || statSync(join(core, 'dist', 'index.js')).mtimeMs < newestMtime(join(core, 'src'))) {
    execFileSync('pnpm', ['run', 'build'], { cwd: core, stdio: 'ignore' });
  }
  if (!existsSync(cli) || statSync(cli).mtimeMs < newestMtime(join(pkg, 'src'))) {
    execFileSync('pnpm', ['run', 'build'], { cwd: pkg, stdio: 'ignore' });
  }
}

function freePort(): Promise<number> {
  return new Promise((res, rej) => {
    const s = createServer();
    s.once('error', rej);
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as { port: number }).port;
      s.close(() => res(port));
    });
  });
}

async function connect(args: string[], cwd: string, env?: Record<string, string>) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [cli, ...args],
    cwd,
    stderr: 'pipe',
    ...(env ? { env: { ...(process.env as Record<string, string>), ...env } } : {}),
  });
  let stderr = '';
  transport.stderr?.on('data', (d) => (stderr += d.toString()));
  const client = new Client({ name: 'e2e', version: '1.0.0' });
  await client.connect(transport);
  return { client, stderr: () => stderr };
}

let dir: string;
let cleanup: () => Promise<void>;
let port: number;
const clients: Client[] = [];

beforeAll(async () => {
  ensureBuilt();
  ({ dir, cleanup } = await tempDir('diagrammar-e2e-'));
  port = await freePort();
}, 180_000);

afterAll(async () => {
  for (const c of clients) await c.close().catch(() => {});
  await cleanup();
});

describe('diagrammar mcp (built dist/cli.js over stdio)', () => {
  it('serves tools over stdio and the editor on the same process', async () => {
    const { client, stderr } = await connect(['mcp', '--dir', 'diagrams', '--port', String(port)], dir);
    clients.push(client);
    const { tools } = await client.listTools();
    expect(tools.length).toBe(13);

    await until(() => stderr().includes('Editor: http://127.0.0.1:'), 10_000, 'editor start');
    const res = (await client.callTool({
      name: 'create_diagram',
      arguments: { name: 'e2e/pipeline', source: 'title "Pipeline"\ndirection right\nsrc: Source [icon: logos:github-icon]\nbuild: Build\nsrc -> build\n' },
    })) as CallToolResult;
    expect(res.isError).toBeFalsy();
    const text = (res.content[0] as { text: string }).text;
    expect(text).toContain(`http://127.0.0.1:${port}/d/e2e/pipeline`);
    expect(res.content.some((c) => c.type === 'image')).toBe(true);
    expect(await readFile(join(dir, 'diagrams', 'e2e', 'pipeline.dg'), 'utf8')).toContain('Pipeline');

    // The editor server runs in the same process and sees the diagram.
    const info = await (await fetch(`http://127.0.0.1:${port}/api/info`)).json();
    expect(info.dir).toBe(join(dir, 'diagrams'));
    const list = await (await fetch(`http://127.0.0.1:${port}/api/diagrams`)).json();
    expect(list.diagrams.map((d: { name: string }) => d.name)).toEqual(['e2e/pipeline']);
    expect(stderr()).toContain('Diagrammar MCP server');
  });

  it('serves the same tools over Streamable HTTP at /mcp', async () => {
    const http = new Client({ name: 'e2e-http', version: '1.0.0' });
    await http.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`)));
    clients.push(http);
    expect(http.getInstructions()).toContain('diagram_syntax');
    const res = (await http.callTool({ name: 'render_diagram', arguments: { name: 'e2e/pipeline' } })) as CallToolResult;
    expect(res.content.some((c) => c.type === 'image')).toBe(true);
    const edit = (await http.callTool({
      name: 'edit_diagram',
      arguments: { name: 'e2e/pipeline', operations: [{ op: 'add_node', id: 'deploy', label: 'Deploy' }, { op: 'add_edge', from: 'build', to: 'deploy' }] },
    })) as CallToolResult;
    expect(edit.isError).toBeFalsy();
    expect((edit.content[0] as { text: string }).text).toContain(`http://127.0.0.1:${port}/d/e2e/pipeline`);
  });

  it('reuses an editor already serving the same folder instead of failing', async () => {
    const { client, stderr } = await connect(['mcp', '--dir', join(dir, 'diagrams'), '--port', String(port)], dir);
    clients.push(client);
    await until(() => stderr().includes('Using the Diagrammar editor already running'), 10_000, 'reuse message');
    const res = (await client.callTool({ name: 'read_diagram', arguments: { name: 'e2e/pipeline' } })) as CallToolResult;
    expect((res.content[0] as { text: string }).text).toContain(`http://127.0.0.1:${port}/d/e2e/pipeline`);
  });

  it('moves to another port when the port belongs to a different workspace', async () => {
    const { client, stderr } = await connect(['mcp', '--dir', 'other', '--port', String(port)], dir);
    clients.push(client);
    await until(() => /Editor: http:\/\/127\.0\.0\.1:\d+/.test(stderr()), 10_000, 'editor on another port');
    expect(stderr()).toContain(`Port ${port} is in use by Diagrammar for another folder`);
  });

  it('takes over the editor when the process it reused exits', async () => {
    const own = await freePort();
    const a = await connect(['mcp', '--dir', 'takeover', '--port', String(own)], dir);
    await until(() => a.stderr().includes(`Editor: http://127.0.0.1:${own}`), 10_000, 'first editor');
    const b = await connect(['mcp', '--dir', 'takeover', '--port', String(own)], dir, { DIAGRAMMAR_REUSE_CHECK_MS: '100' });
    clients.push(b.client);
    await until(() => b.stderr().includes('Using the Diagrammar editor already running'), 10_000, 'reuse');
    await a.client.close(); // the other agent session ends, and its editor with it
    await until(() => b.stderr().includes('starting one in this process'), 10_000, 'takeover');
    await until(() => b.stderr().includes(`Editor: http://127.0.0.1:${own}`), 10_000, 'own editor');
    const info = await (await fetch(`http://127.0.0.1:${own}/api/info`)).json();
    expect(info.dir).toBe(join(dir, 'takeover'));
    const res = (await b.client.callTool({ name: 'create_diagram', arguments: { name: 'x', source: 'a -> b\n' } })) as CallToolResult;
    expect((res.content[0] as { text: string }).text).toContain(`http://127.0.0.1:${own}/d/x`);
  });

  it('records edits made by other programs in history even without an editor', async () => {
    const { client } = await connect(['mcp', '--dir', 'quiet', '--no-editor'], dir);
    clients.push(client);
    await client.callTool({ name: 'create_diagram', arguments: { name: 'q', source: 'a -> b\n' } });
    await writeFile(join(dir, 'quiet', 'q.dg'), 'a -> b\nb -> c\n'); // a person in their text editor
    await until(
      async () => JSON.stringify((await client.callTool({ name: 'diagram_history', arguments: { name: 'q' } })).content).match(/external: [^\\]*added edge b->c/),
      10_000,
      'external snapshot',
    );
    const read = (await client.callTool({ name: 'read_diagram', arguments: { name: 'q' } })) as CallToolResult;
    expect((read.content[0] as { text: string }).text).toContain('by another program');
  });

  it('runs without an editor', async () => {
    const { client } = await connect(['mcp', '--dir', 'diagrams', '--no-editor'], dir);
    clients.push(client);
    const res = (await client.callTool({ name: 'list_diagrams', arguments: {} })) as CallToolResult;
    const text = (res.content[0] as { text: string }).text;
    expect(text).toContain('e2e/pipeline');
    expect(text).not.toContain('http://');
  });
});

describe('diagrammar render / check / init / --help', () => {
  it('renders to png and svg', async () => {
    const file = join(dir, 'r.dg');
    await writeFile(file, 'a -> b\n');
    await run(process.execPath, [cli, 'render', file]);
    expect((await readFile(join(dir, 'r.png'))).subarray(1, 4).toString()).toBe('PNG');
    await run(process.execPath, [cli, 'render', file, '-o', join(dir, 'out', 'r.svg'), '--theme', 'dark']);
    expect(await readFile(join(dir, 'out', 'r.svg'), 'utf8')).toContain('data-fd-theme="dark"');
    const { stdout } = await run(process.execPath, [cli, 'render', file, '-o', '-']);
    expect(stdout.startsWith('<svg')).toBe(true);
  });

  it('checks files and exits 1 on errors', async () => {
    await writeFile(join(dir, 'good.dg'), 'a -> b\n');
    await writeFile(join(dir, 'bad.dg'), 'a [shape: blob]\n');
    const ok = await run(process.execPath, [cli, 'check', join(dir, 'good.dg')]);
    expect(ok.stdout).toContain('1 file checked: 0 errors');
    const bad = await run(process.execPath, [cli, 'check', join(dir, 'good.dg'), join(dir, 'bad.dg')]).catch((e) => e);
    expect(bad.code).toBe(1);
    expect(bad.stdout).toContain(`${join(dir, 'bad.dg')}:1:`);
    expect(bad.stdout).toContain('Unknown shape "blob"');
  });

  it('renders and checks legacy .fd files, and reads FLOWDRAFT_DIR as a fallback', async () => {
    await mkdir(join(dir, 'legacy'), { recursive: true });
    await writeFile(join(dir, 'legacy', 'old.fd'), 'a -> b\n');
    await run(process.execPath, [cli, 'render', join(dir, 'legacy', 'old.fd')]);
    expect(existsSync(join(dir, 'legacy', 'old.png'))).toBe(true);
    const env: NodeJS.ProcessEnv = { ...process.env, FLOWDRAFT_DIR: join(dir, 'legacy') };
    delete env.DIAGRAMMAR_DIR;
    const ok = await run(process.execPath, [cli, 'check'], { env });
    expect(ok.stdout).toContain('1 file checked: 0 errors');
  });

  it('inits a workspace and prints MCP config snippets', async () => {
    const { stdout } = await run(process.execPath, [cli, 'init', '--dir', 'fresh'], { cwd: dir });
    expect(existsSync(join(dir, 'fresh', 'example.dg'))).toBe(true);
    for (const s of ['claude mcp add diagrammar', 'Claude Desktop', 'Cursor', '[mcp_servers.diagrammar]', '"mcpServers"']) expect(stdout).toContain(s);
    // Run from this checkout, the snippets start this checkout's CLI: `npx diagrammar` would fetch another copy (or
    // nothing, before it's on npm).
    expect(stdout).toContain(`claude mcp add diagrammar -- node ${cli} mcp --dir ./fresh`);
    expect(stdout).toContain(`command = "node"`);
    expect(stdout).not.toContain('npx');
    const config = JSON.parse(stdout.slice(stdout.indexOf('{'), stdout.indexOf('\n  }\n', stdout.indexOf('{')) + 4));
    expect(config.mcpServers.diagrammar).toEqual({ command: 'node', args: [cli, 'mcp', '--dir', './fresh'] });
  });

  it('prints help for each command', async () => {
    for (const cmd of ['serve', 'mcp', 'render', 'check', 'init', 'import']) {
      const { stdout, stderr } = await run(process.execPath, [cli, cmd, '--help']);
      expect(stdout + stderr).toContain(`Usage: diagrammar ${cmd}`);
    }
    const bad = await run(process.execPath, [cli, 'nope']).catch((e) => e);
    expect(bad.code).toBe(1);
    expect(bad.stderr).toContain('unknown command');
  });
});

const FIXTURES = resolve(pkg, '..', 'core', 'test', 'interop', 'fixtures');

describe('diagrammar import / export', () => {
  it('imports a Terraform folder to a .dg file and renders it', async () => {
    const out = join(dir, 'imp', 'infra.dg');
    const { stderr } = await run(process.execPath, [cli, 'import', 'terraform', join(FIXTURES, 'terraform-modules'), '-o', out, '--render', join(dir, 'imp', 'infra.png')]);
    expect(stderr).toMatch(/Read 2 files from/);
    expect(stderr).toMatch(/Wrote .*infra\.dg \(\d+ nodes, \d+ edges, \d+ groups\)/);
    const source = await readFile(out, 'utf8');
    expect(source).toContain('group module.network');
    expect((await readFile(join(dir, 'imp', 'infra.png'))).subarray(1, 4).toString()).toBe('PNG');
    // refuses to replace without --force
    const again = await run(process.execPath, [cli, 'import', 'terraform', join(FIXTURES, 'terraform-modules'), '-o', out]).catch((e) => e);
    expect(again.code).toBe(1);
    expect(again.stderr).toMatch(/exists; pass --force/);
    await run(process.execPath, [cli, 'import', 'tf', join(FIXTURES, 'terraform', 'main.tf'), '-o', out, '--force', '--keep-glue']);
    expect(await readFile(out, 'utf8')).not.toBe(source);
  });

  it('reads stdin and prints to stdout, with notes on stderr', () => {
    const yaml = execFileSync('cat', [join(FIXTURES, 'k8s', 'deployment.yaml')]);
    const res = spawnSync(process.execPath, [cli, 'import', 'k8s', '-'], { input: yaml, encoding: 'utf8' });
    expect(res.status).toBe(0);
    expect(res.stdout).toMatch(/^title /);
    expect(res.stdout).toContain('deploy.');
    const mmd = spawnSync(process.execPath, [cli, 'import', 'mermaid', '-', '--direction', 'down'], { input: 'flowchart LR\n  a --> b\n', encoding: 'utf8' });
    expect(mmd.stdout).toContain('direction down');
    expect(mmd.stdout).toContain('a -> b');
  });

  it('saves into a workspace with --name, and explains mistakes', async () => {
    const ws = join(dir, 'ws-import');
    const { stderr } = await run(process.execPath, [cli, 'import', 'compose', join(FIXTURES, 'compose'), '--name', 'shop/compose', '--dir', ws]);
    expect(stderr).toMatch(/Saved "shop\/compose" in/);
    expect(existsSync(join(ws, 'shop', 'compose.dg'))).toBe(true);
    expect(readdirSync(join(ws, '.diagrammar', 'history', 'shop', 'compose'))[0]).toMatch(/-user\.dg$/);
    const dup = await run(process.execPath, [cli, 'import', 'compose', join(FIXTURES, 'compose'), '--name', 'shop/compose', '--dir', ws]).catch((e) => e);
    expect(dup.stderr).toMatch(/already exists.*--force/);

    const bad = await run(process.execPath, [cli, 'import', 'visio', 'x']).catch((e) => e);
    expect(bad.stderr).toMatch(/unknown import format "visio"; use one of: mermaid, dot/);
    const wrong = await run(process.execPath, [cli, 'import', 'mermaid', join(FIXTURES, 'dot', 'pipeline.dot')]).catch((e) => e);
    expect(wrong.stderr).toMatch(/isn't a Mermaid file/);
    const png = await run(process.execPath, [cli, 'import', 'mermaid', join(FIXTURES, 'mermaid', 'links.mmd'), '-o', 'x.png']).catch((e) => e);
    expect(png.stderr).toMatch(/use a \.dg file .*--render/);
    const nohelm = await run(process.execPath, [cli, 'import', 'helm', dir], { env: { ...process.env, DIAGRAMMAR_HELM: join(dir, 'no-helm') } }).catch((e) => e);
    expect(nohelm.code).toBe(1);
    expect(nohelm.stderr).toMatch(/isn't installed[\s\S]*"diagrammar import kubernetes -"/);
  });

  it('exports to every format by extension', async () => {
    const file = join(dir, 'x.dg');
    await writeFile(file, 'title "X"\ngroup g "G" {\n  a: API [icon: logos:aws-lambda]\n  b: DB [shape: cylinder]\n}\na -> b: SQL\n');
    for (const [ext, check] of [
      ['svg', (s: string) => s.startsWith('<svg')],
      ['drawio', (s: string) => s.startsWith('<mxfile') && s.includes('data:image/svg+xml')],
      ['mmd', (s: string) => /flowchart/.test(s) && s.includes('SQL')],
      ['excalidraw', (s: string) => JSON.parse(s).type === 'excalidraw'],
    ] as const) {
      const out = join(dir, 'exp', `x.${ext}`);
      await run(process.execPath, [cli, 'export', file, '-o', out]);
      expect(check(await readFile(out, 'utf8')), ext).toBe(true);
    }
    await run(process.execPath, [cli, 'export', file, '-o', join(dir, 'exp', 'x.png')]);
    expect((await readFile(join(dir, 'exp', 'x.png'))).subarray(1, 4).toString()).toBe('PNG');
    const { stdout } = await run(process.execPath, [cli, 'export', file, '-o', '-', '--format', 'excalidraw']);
    expect(JSON.parse(stdout).elements.length).toBeGreaterThan(2);
    const bad = await run(process.execPath, [cli, 'export', file, '-o', join(dir, 'x.pdf')]).catch((e) => e);
    expect(bad.stderr).toMatch(/\.excalidraw/);
  });

  it('import_diagram works through the built server over stdio', async () => {
    const { client } = await connect(['mcp', '--dir', 'mcp-import', '--no-editor', '--allow-read', FIXTURES], dir);
    clients.push(client);
    const res = (await client.callTool({ name: 'import_diagram', arguments: { from: 'kubernetes', path: join(FIXTURES, 'k8s-multi'), name: 'cluster' } })) as CallToolResult;
    expect(res.isError).toBeFalsy();
    // folders that weren't allowed stay closed
    const outside = (await client.callTool({ name: 'import_diagram', arguments: { from: 'kubernetes', path: join(FIXTURES, '..'), name: 'x' } })) as CallToolResult;
    expect(outside.isError).toBe(true);
    expect((outside.content[0] as { text: string }).text).toMatch(/outside the folders this server may read/);
    expect((res.content[0] as { text: string }).text).toMatch(/^Imported "cluster" from the Kubernetes folder/);
    expect(res.content.some((c) => c.type === 'image')).toBe(true);
    const exp = (await client.callTool({ name: 'export_diagram', arguments: { name: 'cluster', path: 'out/' , format: 'excalidraw' } })) as CallToolResult;
    expect((exp.content[0] as { text: string }).text).toMatch(/Wrote EXCALIDRAW of "cluster" to out\/cluster\.excalidraw/);
    expect(JSON.parse(await readFile(join(dir, 'out', 'cluster.excalidraw'), 'utf8')).type).toBe('excalidraw');
  });

  it('export_diagram writes outside cwd only into --allow-write folders', async () => {
    const elsewhere = await tempDir();
    const allowed = await tempDir();
    try {
      const { client } = await connect(['mcp', '--dir', 'mcp-write', '--no-editor', '--allow-write', allowed.dir], dir);
      clients.push(client);
      await client.callTool({ name: 'create_diagram', arguments: { name: 'w', source: 'a -> b\n' } });
      const refused = (await client.callTool({ name: 'export_diagram', arguments: { name: 'w', path: join(elsewhere.dir, 'w.svg') } })) as CallToolResult;
      expect(refused.isError).toBe(true);
      expect((refused.content[0] as { text: string }).text).toContain(allowed.dir);
      expect(existsSync(join(elsewhere.dir, 'w.svg'))).toBe(false);
      const ok = (await client.callTool({ name: 'export_diagram', arguments: { name: 'w', path: join(allowed.dir, 'w.svg') } })) as CallToolResult;
      expect(ok.isError).toBeFalsy();
      expect(existsSync(join(allowed.dir, 'w.svg'))).toBe(true);
    } finally {
      await elsewhere.cleanup();
      await allowed.cleanup();
    }
  });
});
