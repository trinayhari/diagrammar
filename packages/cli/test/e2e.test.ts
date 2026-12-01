import { execFile, execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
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
  ({ dir, cleanup } = await tempDir('flowdraft-e2e-'));
  port = await freePort();
}, 180_000);

afterAll(async () => {
  for (const c of clients) await c.close().catch(() => {});
  await cleanup();
});

describe('flowdraft mcp (built dist/cli.js over stdio)', () => {
  it('serves tools over stdio and the editor on the same process', async () => {
    const { client, stderr } = await connect(['mcp', '--dir', 'diagrams', '--port', String(port)], dir);
    clients.push(client);
    const { tools } = await client.listTools();
    expect(tools.length).toBe(12);

    await until(() => stderr().includes('Editor: http://127.0.0.1:'), 10_000, 'editor start');
    const res = (await client.callTool({
      name: 'create_diagram',
      arguments: { name: 'e2e/pipeline', source: 'title "Pipeline"\ndirection right\nsrc: Source [icon: logos:github-icon]\nbuild: Build\nsrc -> build\n' },
    })) as CallToolResult;
    expect(res.isError).toBeFalsy();
    const text = (res.content[0] as { text: string }).text;
    expect(text).toContain(`http://127.0.0.1:${port}/d/e2e/pipeline`);
    expect(res.content.some((c) => c.type === 'image')).toBe(true);
    expect(await readFile(join(dir, 'diagrams', 'e2e', 'pipeline.fd'), 'utf8')).toContain('Pipeline');

    // The editor server runs in the same process and sees the diagram.
    const info = await (await fetch(`http://127.0.0.1:${port}/api/info`)).json();
    expect(info.dir).toBe(join(dir, 'diagrams'));
    const list = await (await fetch(`http://127.0.0.1:${port}/api/diagrams`)).json();
    expect(list.diagrams.map((d: { name: string }) => d.name)).toEqual(['e2e/pipeline']);
    expect(stderr()).toContain('FlowDraft MCP server');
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
    await until(() => stderr().includes('Using the FlowDraft editor already running'), 10_000, 'reuse message');
    const res = (await client.callTool({ name: 'read_diagram', arguments: { name: 'e2e/pipeline' } })) as CallToolResult;
    expect((res.content[0] as { text: string }).text).toContain(`http://127.0.0.1:${port}/d/e2e/pipeline`);
  });

  it('moves to another port when the port belongs to a different workspace', async () => {
    const { client, stderr } = await connect(['mcp', '--dir', 'other', '--port', String(port)], dir);
    clients.push(client);
    await until(() => /Editor: http:\/\/127\.0\.0\.1:\d+/.test(stderr()), 10_000, 'editor on another port');
    expect(stderr()).toContain(`Port ${port} is in use by FlowDraft for another folder`);
  });

  it('takes over the editor when the process it reused exits', async () => {
    const own = await freePort();
    const a = await connect(['mcp', '--dir', 'takeover', '--port', String(own)], dir);
    await until(() => a.stderr().includes(`Editor: http://127.0.0.1:${own}`), 10_000, 'first editor');
    const b = await connect(['mcp', '--dir', 'takeover', '--port', String(own)], dir, { FLOWDRAFT_REUSE_CHECK_MS: '100' });
    clients.push(b.client);
    await until(() => b.stderr().includes('Using the FlowDraft editor already running'), 10_000, 'reuse');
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
    await writeFile(join(dir, 'quiet', 'q.fd'), 'a -> b\nb -> c\n'); // a person in their text editor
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

describe('flowdraft render / check / init / --help', () => {
  it('renders to png and svg', async () => {
    const file = join(dir, 'r.fd');
    await writeFile(file, 'a -> b\n');
    await run(process.execPath, [cli, 'render', file]);
    expect((await readFile(join(dir, 'r.png'))).subarray(1, 4).toString()).toBe('PNG');
    await run(process.execPath, [cli, 'render', file, '-o', join(dir, 'out', 'r.svg'), '--theme', 'dark']);
    expect(await readFile(join(dir, 'out', 'r.svg'), 'utf8')).toContain('data-fd-theme="dark"');
    const { stdout } = await run(process.execPath, [cli, 'render', file, '-o', '-']);
    expect(stdout.startsWith('<svg')).toBe(true);
  });

  it('checks files and exits 1 on errors', async () => {
    await writeFile(join(dir, 'good.fd'), 'a -> b\n');
    await writeFile(join(dir, 'bad.fd'), 'a [shape: blob]\n');
    const ok = await run(process.execPath, [cli, 'check', join(dir, 'good.fd')]);
    expect(ok.stdout).toContain('1 file checked: 0 errors');
    const bad = await run(process.execPath, [cli, 'check', join(dir, 'good.fd'), join(dir, 'bad.fd')]).catch((e) => e);
    expect(bad.code).toBe(1);
    expect(bad.stdout).toContain(`${join(dir, 'bad.fd')}:1:`);
    expect(bad.stdout).toContain('Unknown shape "blob"');
  });

  it('inits a workspace and prints MCP config snippets', async () => {
    const { stdout } = await run(process.execPath, [cli, 'init', '--dir', 'fresh'], { cwd: dir });
    expect(existsSync(join(dir, 'fresh', 'example.fd'))).toBe(true);
    for (const s of ['claude mcp add flowdraft', 'Claude Desktop', 'Cursor', '[mcp_servers.flowdraft]', '"mcpServers"']) expect(stdout).toContain(s);
  });

  it('prints help for each command', async () => {
    for (const cmd of ['serve', 'mcp', 'render', 'check', 'init']) {
      const { stdout, stderr } = await run(process.execPath, [cli, cmd, '--help']);
      expect(stdout + stderr).toContain(`Usage: flowdraft ${cmd}`);
    }
    const bad = await run(process.execPath, [cli, 'nope']).catch((e) => e);
    expect(bad.code).toBe(1);
    expect(bad.stderr).toContain('unknown command');
  });
});
