#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { EXAMPLES, THEMES, type Diagnostic } from '@flowdraft/core';
import { FlowdraftError } from './errors.js';
import { defaultIcons } from './icons.js';
import { createApp, startServer, type RunningServer } from './http.js';
import { createMcpServer } from './mcp.js';
import { packageVersion } from './paths.js';
import { exportSource, formatFromPath, renderDiagram } from './rendering.js';
import { DiagramStore } from './store.js';

const DEFAULT_PORT = 5178;
const DEFAULT_HOST = '127.0.0.1';
const defaultDir = () => process.env.FLOWDRAFT_DIR || './diagrams';

const HELP: Record<string, string> = {
  main: `flowdraft ${packageVersion()} — diagrams as code, with a live editor and an MCP server for AI agents

Usage: flowdraft <command> [options]

Commands:
  serve            Start the editor and HTTP API (and MCP over HTTP at /mcp)
  mcp              Run the MCP server over stdio (also starts the editor in the same process)
  render <file>    Render a .fd file to PNG, SVG, draw.io or Mermaid
  check <files>    Check .fd files for errors (exit code 1 if any)
  init             Create a diagrams folder with an example and print MCP config snippets

Run "flowdraft <command> --help" for a command's options.
Docs: the language reference is printed by an agent's diagram_syntax tool, or see docs/SYNTAX.md.`,
  serve: `Usage: flowdraft serve [options]

Start the FlowDraft editor and HTTP API on http://127.0.0.1:5178. MCP clients can also connect over
Streamable HTTP at http://127.0.0.1:5178/mcp.

Options:
  -d, --dir <dir>     Workspace folder of .fd files (default: $FLOWDRAFT_DIR or ./diagrams)
  -p, --port <port>   Port (default 5178; the next free one is used if it's taken)
      --host <host>   Interface to listen on (default 127.0.0.1; 0.0.0.0 serves your network)
      --open          Open the editor in a browser
      --web <dir>     Serve the editor from this folder instead of the bundled build
  -h, --help          Show this help`,
  mcp: `Usage: flowdraft mcp [options]

Run the FlowDraft MCP server over stdio for an agent (Claude Code, Claude Desktop, Cursor, Codex...).
It also starts the editor on the same port as "serve" so tool results can link to it; if another
FlowDraft already serves the same folder on that port, its URL is reused (and this process starts its
own editor if that one stops). Logs go to stderr.

Options:
  -d, --dir <dir>     Workspace folder of .fd files (default: $FLOWDRAFT_DIR or ./diagrams)
  -p, --port <port>   Editor port (default 5178)
      --host <host>   Editor interface (default 127.0.0.1)
      --no-editor     Don't start the editor (tool results then have no editor links)
  -h, --help          Show this help

Example (Claude Code):  claude mcp add flowdraft -- npx -y flowdraft mcp --dir ./diagrams`,
  render: `Usage: flowdraft render <file.fd> [options]

Render a diagram file. The format follows the output's extension: .png (default), .svg, .drawio, .mmd.

Options:
  -o, --out <file>    Output file (default: <file>.png next to the input; "-" writes SVG to stdout)
  -t, --theme <name>  Theme: ${THEMES.join(', ')}
  -s, --scale <n>     PNG pixel ratio (default 2)
  -h, --help          Show this help`,
  check: `Usage: flowdraft check [files or folders...]

Check .fd files (folders are searched recursively; default: the workspace folder) and print
diagnostics as file:line:col. Exits with code 1 when there are errors.

Options:
      --strict        Also exit 1 on warnings (e.g. unknown icons)
  -h, --help          Show this help`,
  init: `Usage: flowdraft init [options]

Create the workspace folder with an example diagram and print the config snippets that connect
Claude Code, Claude Desktop, Cursor and Codex to FlowDraft's MCP server.

Options:
  -d, --dir <dir>     Workspace folder to create (default: $FLOWDRAFT_DIR or ./diagrams)
  -h, --help          Show this help`,
};

const log = (...a: unknown[]) => console.error(...a);

function fail(message: string, code = 1): never {
  log(`flowdraft: ${message}`);
  process.exit(code);
}

function parsePort(v: string | undefined): number {
  if (v === undefined) return DEFAULT_PORT;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 65535) fail(`invalid port "${v}"`);
  return n;
}

function openBrowser(url: string) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try {
    spawn(cmd, args, { detached: true, stdio: 'ignore' }).on('error', () => log(`Open ${url} in your browser.`)).unref();
  } catch {
    log(`Open ${url} in your browser.`);
  }
}

interface FlowdraftInfo {
  app?: string;
  dir?: string;
  editorUrl?: string;
  version?: string;
}

async function probe(host: string, port: number): Promise<FlowdraftInfo | undefined> {
  const h = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host.includes(':') ? `[${host}]` : host;
  return probeUrl(`http://${h}:${port}`);
}

async function probeUrl(base: string): Promise<FlowdraftInfo | undefined> {
  try {
    const res = await fetch(`${base.replace(/\/$/, '')}/api/info`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return undefined;
    const info = (await res.json()) as FlowdraftInfo;
    return info.app === 'flowdraft' || (info.dir && info.version) ? info : undefined;
  } catch {
    return undefined;
  }
}

function sameDir(a: string, b: string) {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return resolve(a) === resolve(b);
  }
}

/**
 * Start the editor server on `port`, or the next free port. If a FlowDraft serving the same folder
 * already listens there, return its URL instead of starting another.
 */
async function startOrReuse(
  store: DiagramStore,
  opts: { port: number; host: string; web?: string; urlRef: { url?: string } },
): Promise<{ url: string; server?: RunningServer; reused: boolean }> {
  const allowedHosts = opts.host === '0.0.0.0' || opts.host === '::' ? ['*'] : [opts.host];
  const app = createApp({ store, webDir: opts.web, baseUrl: () => opts.urlRef.url, allowedHosts, cwd: process.cwd() });
  for (let port = opts.port, tries = 0; tries < 20; port++, tries++) {
    try {
      const server = await startServer(app, { port, host: opts.host });
      return { url: server.url, server, reused: false };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e;
      const info = await probe(opts.host, port);
      if (info?.dir && sameDir(info.dir, store.dir)) {
        const h = opts.host === '0.0.0.0' ? 'localhost' : opts.host;
        return { url: (info.editorUrl ?? `http://${h}:${port}`).replace(/\/$/, ''), reused: true };
      }
      if (opts.port === 0) throw e;
      log(`Port ${port} is in use${info ? ` by FlowDraft for another folder (${info.dir})` : ''}; trying ${port + 1}.`);
    }
  }
  throw new Error(`No free port found from ${opts.port} to ${opts.port + 19}`);
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

async function cmdServe(argv: string[]) {
  const { values } = parseArgs({
    args: argv,
    options: {
      dir: { type: 'string', short: 'd' },
      port: { type: 'string', short: 'p' },
      host: { type: 'string' },
      open: { type: 'boolean' },
      web: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) return console.log(HELP.serve);
  const store = new DiagramStore(values.dir ?? defaultDir());
  await store.watch();
  if (values.web && !existsSync(join(values.web, 'index.html'))) log(`Warning: ${values.web} has no index.html; serving the fallback page.`);
  const urlRef: { url?: string } = {};
  const { url, server, reused } = await startOrReuse(store, {
    port: parsePort(values.port),
    host: values.host ?? DEFAULT_HOST,
    web: values.web ? resolve(values.web) : undefined,
    urlRef,
  });
  urlRef.url = url;
  if (reused) {
    console.log(`FlowDraft is already running for ${store.dir} at ${url}`);
    if (values.open) openBrowser(url);
    await store.close();
    return;
  }
  console.log(`FlowDraft ${packageVersion()} — editing ${store.dir}`);
  console.log(`  Editor:  ${url}`);
  console.log(`  MCP:     ${url}/mcp  (Streamable HTTP)`);
  if (values.open) openBrowser(url);
  const stop = async () => {
    await server?.close();
    await store.close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

async function cmdMcp(argv: string[]) {
  const { values } = parseArgs({
    args: argv,
    options: {
      dir: { type: 'string', short: 'd' },
      port: { type: 'string', short: 'p' },
      host: { type: 'string' },
      'no-editor': { type: 'boolean' },
      web: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) return log(HELP.mcp);
  // stdout is the protocol channel: route any stray console.log to stderr.
  console.log = console.error;
  console.info = console.error;
  const store = new DiagramStore(values.dir ?? defaultDir());
  await mkdir(store.dir, { recursive: true });
  const urlRef: { url?: string } = {};
  let server: RunningServer | undefined;
  const editor = !values['no-editor'];

  const mcp = createMcpServer(store, { editorUrl: () => urlRef.url, cwd: process.cwd() });
  const transport = new StdioServerTransport();
  let closing = false;
  const shutdown = async () => {
    if (closing) return;
    closing = true;
    await server?.close().catch(() => {});
    await store.close().catch(() => {});
    process.exit(0);
  };
  transport.onclose = () => void shutdown();
  process.stdin.on('end', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
  await mcp.connect(transport);
  log(`FlowDraft MCP server ${packageVersion()} on stdio — workspace ${store.dir}`);

  // Watch even without an editor: edits made in a text editor or by git get history snapshots (so
  // restore_version can bring them back) and are credited to "external" rather than to the agent.
  await store.watch().catch((e) => log(`Could not watch ${store.dir} (${(e as Error).message}); changes made by other programs won't be in history.`));

  const editorOpts = { port: parsePort(values.port), host: values.host ?? DEFAULT_HOST, web: values.web ? resolve(values.web) : undefined, urlRef };
  const startEditor = async () => {
    try {
      const res = await startOrReuse(store, editorOpts);
      urlRef.url = res.url;
      server = res.server;
      log(res.reused ? `Using the FlowDraft editor already running at ${res.url}` : `Editor: ${res.url}`);
      if (res.reused) followReused(res.url);
    } catch (e) {
      urlRef.url = undefined;
      log(`Could not start the editor (${(e as Error).message}); continuing without editor links.`);
    }
  };
  // A reused editor belongs to another process (another agent session, or "flowdraft serve"). When it
  // goes away, start our own so the links we hand out keep working.
  const followReused = (url: string) => {
    let checking = false;
    const timer = setInterval(async () => {
      if (checking || closing) return;
      checking = true;
      try {
        const info = await probeUrl(url);
        if (info?.dir && sameDir(info.dir, store.dir)) return;
        clearInterval(timer);
        log(`The editor at ${url} stopped; starting one in this process.`);
        await startEditor();
      } finally {
        checking = false;
      }
    }, Number(process.env.FLOWDRAFT_REUSE_CHECK_MS) || 5000);
    timer.unref();
  };
  if (editor) await startEditor();
  // Warm up icon sets so the first search_icons call is quick.
  setTimeout(() => {
    try {
      defaultIcons().search('lambda', 1);
    } catch {
      // ignore
    }
  }, 50).unref();
}

function formatDiag(file: string, d: Diagnostic) {
  return `${file}:${d.line}:${d.col}: ${d.severity}: ${d.message}${d.hint ? ` (${d.hint})` : ''}`;
}

async function cmdRender(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      out: { type: 'string', short: 'o' },
      theme: { type: 'string', short: 't' },
      scale: { type: 'string', short: 's' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) return console.log(HELP.render);
  const input = positionals[0];
  if (!input) fail('render needs a .fd file. Usage: flowdraft render <file.fd> [-o out.png]');
  if (values.theme && !THEMES.includes(values.theme)) fail(`unknown theme "${values.theme}"; use one of: ${THEMES.join(', ')}`);
  const source = await readFile(input, 'utf8').catch(() => fail(`can't read ${input}`));
  const out = values.out ?? input.replace(/\.fd$/i, '') + '.png';
  const format = out === '-' ? 'svg' : formatFromPath(out);
  if (!format) fail(`can't tell the format of "${out}"; use .png, .svg, .drawio or .mmd`);
  const scale = values.scale ? Number(values.scale) : undefined;
  const result = await exportSource(source, format, { theme: values.theme, scale }).catch((e) => {
    if (e instanceof FlowdraftError) fail(`${e.message}. ${e.hint}`);
    throw e;
  });
  for (const d of result.result.diagnostics) log(formatDiag(input, d));
  if (out === '-') process.stdout.write(result.data);
  else {
    await mkdir(dirname(resolve(out)), { recursive: true });
    await writeFile(out, result.data);
    log(`Wrote ${out}`);
  }
  if (result.result.diagnostics.some((d) => d.severity === 'error')) process.exitCode = 1;
}

async function findFd(path: string): Promise<string[]> {
  if (!existsSync(path)) return [path];
  if (!statSync(path).isDirectory()) return [path];
  const out: string[] = [];
  for (const e of await readdir(path, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const p = join(path, e.name);
    if (e.isDirectory()) out.push(...(await findFd(p)));
    else if (e.name.endsWith('.fd')) out.push(p);
  }
  return out.sort();
}

async function cmdCheck(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { strict: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } },
  });
  if (values.help) return console.log(HELP.check);
  const targets = positionals.length ? positionals : [defaultDir()];
  const files = (await Promise.all(targets.map(findFd))).flat();
  if (!files.length) fail(`no .fd files found in ${targets.join(', ')}`);
  let errors = 0;
  let warnings = 0;
  for (const file of files) {
    let source: string;
    try {
      source = await readFile(file, 'utf8');
    } catch {
      console.log(`${file}: error: can't read file`);
      errors++;
      continue;
    }
    const { diagnostics } = await renderDiagram(source);
    for (const d of [...diagnostics].sort((a, b) => a.line - b.line || a.col - b.col)) {
      console.log(formatDiag(file, d));
      if (d.severity === 'error') errors++;
      else warnings++;
    }
  }
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
  console.log(`${plural(files.length, 'file')} checked: ${plural(errors, 'error')}, ${plural(warnings, 'warning')}.`);
  if (errors || (values.strict && warnings)) process.exitCode = 1;
}

async function cmdInit(argv: string[]) {
  const { values } = parseArgs({ args: argv, options: { dir: { type: 'string', short: 'd' }, help: { type: 'boolean', short: 'h' } } });
  if (values.help) return console.log(HELP.init);
  const dir = values.dir ?? defaultDir();
  const abs = resolve(dir);
  await mkdir(abs, { recursive: true });
  const example = join(abs, 'example.fd');
  if (!existsSync(example)) {
    await writeFile(example, EXAMPLES['aws-serverless'].source);
    console.log(`Created ${relative(process.cwd(), example) || example}`);
  } else console.log(`${relative(process.cwd(), example)} already exists; left it alone.`);
  const rel = relative(process.cwd(), abs) || '.';
  const relArg = rel.startsWith('..') ? abs : `./${rel.replace(/^\.\//, '')}`;
  const json = (d: string) => JSON.stringify({ mcpServers: { flowdraft: { command: 'npx', args: ['-y', 'flowdraft', 'mcp', '--dir', d] } } }, null, 2);
  console.log(`
Connect your agent to FlowDraft's MCP server:

Claude Code (run in this folder):
  claude mcp add flowdraft -- npx -y flowdraft mcp --dir ${relArg}
  (or commit this as .mcp.json to share it with your team)
${indent(json(relArg))}

Claude Desktop (Settings › Developer › Edit Config, claude_desktop_config.json):
${indent(json(abs))}

Cursor (.cursor/mcp.json in this project):
${indent(json(relArg))}

Codex (~/.codex/config.toml):
  [mcp_servers.flowdraft]
  command = "npx"
  args = ["-y", "flowdraft", "mcp", "--dir", ${JSON.stringify(abs)}]

Or run "flowdraft serve" and point any MCP client at http://127.0.0.1:${DEFAULT_PORT}/mcp (Streamable HTTP).
Open the editor with: npx flowdraft serve --dir ${relArg} --open
`);
}

function indent(s: string) {
  return s
    .split('\n')
    .map((l) => '  ' + l)
    .join('\n');
}

export async function main(argv = process.argv.slice(2)) {
  const [cmd, ...rest] = argv;
  try {
    switch (cmd) {
      case 'serve':
        return await cmdServe(rest);
      case 'mcp':
        return await cmdMcp(rest);
      case 'render':
        return await cmdRender(rest);
      case 'check':
        return await cmdCheck(rest);
      case 'init':
        return await cmdInit(rest);
      case '-v':
      case '--version':
      case 'version':
        return console.log(packageVersion());
      case undefined:
      case '-h':
      case '--help':
      case 'help':
        return console.log(rest[0] && HELP[rest[0]] ? HELP[rest[0]] : HELP.main);
      default:
        fail(`unknown command "${cmd}". Run "flowdraft --help".`);
    }
  } catch (e) {
    if ((e as { code?: string }).code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' || (e as { code?: string }).code === 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE') {
      fail(`${(e as Error).message}\nRun "flowdraft ${cmd} --help".`);
    }
    if (e instanceof FlowdraftError) fail(`${e.message}. ${e.hint}`);
    throw e;
  }
}

await main();
