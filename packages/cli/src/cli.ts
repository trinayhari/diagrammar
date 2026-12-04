#!/usr/bin/env node
import { spawn } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { EXAMPLES, THEMES, parse, type Diagnostic } from '@diagrammar/core';
import { AgentActivity } from './activity.js';
import { DiagrammarError } from './errors.js';
import { defaultIcons } from './icons.js';
import { defaultOfficialStore, mb, type OfficialIconStore } from './official-icons.js';
import { createApp, startServer, type RunningServer } from './http.js';
import { createMcpServer } from './mcp.js';
import { launchCommand, packageVersion, shellLine } from './paths.js';
import { EXPORT_FORMATS, EXTENSIONS, exportSource, formatFromPath, renderDiagram, type ExportFormat } from './rendering.js';
import { FORMAT_LABEL, IMPORT_FORMATS, ImportError, checkImportKind, convertImport, helmTemplate, isEmptyImport, parseImportFormat, phraseWarning, readImportPath } from './importing.js';
import { DiagramStore, normalizeName } from './store.js';
import { env, isSourceFile, stripSourceExt } from './names.js';

const DEFAULT_PORT = 5178;
const DEFAULT_HOST = '127.0.0.1';
const defaultDir = () => env('DIR') || './diagrams';

const HELP: Record<string, string> = {
  main: `diagrammar ${packageVersion()} — diagrams as code, with a live editor and an MCP server for AI agents

Usage: diagrammar <command> [options]

Commands:
  serve            Start the editor and HTTP API (and MCP over HTTP at /mcp)
  mcp              Run the MCP server over stdio (also starts the editor in the same process)
  render <file>    Render a .dg file to PNG, SVG, draw.io, Mermaid or Excalidraw
  export <file>    Same as render: export a .dg file (-o out.svg|png|drawio|mmd|excalidraw)
  import <from> <path>
                   Turn Terraform, Kubernetes, Helm, Compose, SQL, Step Functions, Mermaid, DOT or draw.io into a .dg file
  check <files>    Check .dg files for errors (exit code 1 if any)
  init             Create a diagrams folder with an example and print MCP config snippets
  icons <status|install|clear>
                   The AWS and Google Cloud icons, which are downloaded from AWS and Google on first use

Run "diagrammar <command> --help" for a command's options.
Docs: the language reference is printed by an agent's diagram_syntax tool, or see docs/SYNTAX.md.`,
  serve: `Usage: diagrammar serve [options]

Start the Diagrammar editor and HTTP API on http://127.0.0.1:5178. MCP clients can also connect over
Streamable HTTP at http://127.0.0.1:5178/mcp.

Options:
  -d, --dir <dir>     Workspace folder of .dg files (default: $DIAGRAMMAR_DIR or ./diagrams)
  -p, --port <port>   Port (default 5178; the next free one is used if it's taken)
      --host <host>   Interface to listen on (default 127.0.0.1; 0.0.0.0 serves your network)
      --open          Open the editor in a browser
      --web <dir>     Serve the editor from this folder instead of the bundled build
      --allow-read <dir>
                      Let MCP's import_diagram read this folder too (repeatable; also $DIAGRAMMAR_ALLOW_READ)
      --allow-write <dir>
                      Let MCP's export_diagram write this folder too (repeatable; also $DIAGRAMMAR_ALLOW_WRITE)
  -h, --help          Show this help`,
  mcp: `Usage: diagrammar mcp [options]

Run the Diagrammar MCP server over stdio for an agent (Claude Code, Claude Desktop, Cursor, Codex...).
It also starts the editor on the same port as "serve" so tool results can link to it; if another
Diagrammar already serves the same folder on that port, its URL is reused (and this process starts its
own editor if that one stops). Logs go to stderr.

Options:
  -d, --dir <dir>     Workspace folder of .dg files (default: $DIAGRAMMAR_DIR or ./diagrams)
  -p, --port <port>   Editor port (default 5178)
      --host <host>   Editor interface (default 127.0.0.1)
      --no-editor     Don't start the editor (tool results then have no editor links)
      --allow-read <dir>
                      Let import_diagram read this folder too (repeatable; also $DIAGRAMMAR_ALLOW_READ).
                      By default it reads only the current folder and the workspace, never hidden files.
      --allow-write <dir>
                      Let export_diagram write this folder too (repeatable; also $DIAGRAMMAR_ALLOW_WRITE).
                      By default it writes only in the current folder, the workspace and --allow-read folders.
  -h, --help          Show this help

Example (Claude Code):  claude mcp add diagrammar -- ${shellLine(launchCommand(), 'mcp', '--dir', './diagrams')}`,
  render: `Usage: diagrammar render <file.dg> [options]   (also: diagrammar export)

Render or export a diagram file. The format follows the output's extension: .png (default), .svg,
.drawio (draw.io / diagrams.net), .mmd (Mermaid), .excalidraw (Excalidraw).

Options:
  -o, --out <file>      Output file (default: <file>.png next to the input; "-" writes to stdout, SVG unless --format)
  -f, --format <fmt>    ${EXPORT_FORMATS.join(', ')} (default: from the output's extension)
  -t, --theme <name>    Theme: ${THEMES.join(', ')}
  -s, --scale <n>       PNG pixel ratio (default 2)
  -h, --help            Show this help`,
  import: `Usage: diagrammar import <from> <path|-> [options]

Convert existing infrastructure or diagrams to Diagrammar source. <from> is one of:
  terraform    a .tf file, or a folder of them (modules included)
  kubernetes   a manifest (.yaml/.yml/.json), or a folder of them (also: k8s)
  helm         a chart folder (with Chart.yaml) or .tgz, rendered with "helm template" (needs helm)
  compose      a compose file, or a folder with compose.yaml / docker-compose.yml
  sql          SQL DDL (CREATE TABLE …, .sql), or a folder of migrations applied in file-name order → an ER diagram
  stepfunctions  AWS Step Functions: a state machine definition (.asl.json), or a SAM / CloudFormation
               template (.yaml/.json) with AWS::StepFunctions::StateMachine → a state machine (also: sfn, asl)
  mermaid      a Mermaid flowchart, erDiagram, sequenceDiagram, classDiagram, stateDiagram, C4 or mindmap diagram (.mmd)
  dot          a Graphviz file (.dot/.gv)
  drawio       a draw.io file (.drawio/.xml)
"-" reads from stdin. Without -o or --name the source is printed to stdout; notes go to stderr.

Options:
  -o, --out <file.dg>   Write the source to this file
  -n, --name <name>     Save it as a diagram in the workspace (with history), e.g. "infra/aws"
  -d, --dir <dir>       Workspace folder for --name (default: $DIAGRAMMAR_DIR or ./diagrams)
      --force           Replace an existing file or diagram
      --title <text>    Diagram title
      --direction <d>   right, down, left or up
      --kind activity   mermaid/dot/drawio: an activity diagram, top-level subgraphs as swimlanes
  -r, --render <file>   Also render the result (e.g. out.png, out.svg)
      --rbac            kubernetes/helm: also draw RBAC objects
      --fold-services   kubernetes/helm: draw a ClusterIP Service as part of the one workload behind it
      --keep-glue       terraform: keep glue resources (associations, attachments, …)
Helm:
  -f, --values <file>   Values file (repeatable)
      --release <name>  Release name (default: the chart's name)
      --namespace <ns>  Namespace to template into
  -h, --help            Show this help

Examples:
  diagrammar import terraform ./infra -o infra.dg
  diagrammar import helm ./charts/web -f values-prod.yaml --name k8s/web
  diagrammar import sql ./db/migrations -o schema.dg
  diagrammar import stepfunctions statemachine/order.asl.json -o order-flow.dg
  kubectl get deploy,svc,ing -o yaml | diagrammar import kubernetes - -o cluster.dg`,
  check: `Usage: diagrammar check [files or folders...]

Check .dg files (folders are searched recursively; default: the workspace folder) and print
diagnostics as file:line:col. Exits with code 1 when there are errors.

Options:
      --strict        Also exit 1 on warnings (e.g. unknown icons)
  -h, --help          Show this help`,
  icons: `Usage: diagrammar icons <status|install|clear> [aws|gcp]

The official icon sets. Azure's and the Kubernetes icons ship with Diagrammar. AWS's and Google Cloud's terms allow
using their icons in diagrams but not redistributing them, so they aren't in the npm package: the first time a
diagram uses one, Diagrammar downloads them from the vendor's own release (checking its SHA-256), converts them,
and caches them. Until then, and offline, those icons draw as placeholder tiles.

Commands:
  status             Where each set comes from, and the cache folder
  install [set]      Download and convert AWS and Google Cloud icons now (or just one: aws, gcp)
  clear [set]        Delete the downloaded sets from the cache

Options:
      --force        install: download again even if cached
  -h, --help         Show this help

Environment:
  DIAGRAMMAR_ICON_CACHE      Cache folder (default: $XDG_CACHE_HOME/diagrammar/icons or ~/.cache/diagrammar/icons)
  DIAGRAMMAR_ICONS_DIR       A folder with aws.json / gcp.json, or the vendors' zips, used instead of downloading
  DIAGRAMMAR_ICONS_DOWNLOAD  0: don't download on first use (install still does)`,
  init: `Usage: diagrammar init [options]

Create the workspace folder with an example diagram and print the config snippets that connect
Claude Code, Claude Desktop, Cursor and Codex to Diagrammar's MCP server.

Options:
  -d, --dir <dir>     Workspace folder to create (default: $DIAGRAMMAR_DIR or ./diagrams)
  -h, --help          Show this help`,
};

const log = (...a: unknown[]) => console.error(...a);

function fail(message: string, code = 1): never {
  log(`diagrammar: ${message}`);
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

interface DiagrammarInfo {
  app?: string;
  dir?: string;
  editorUrl?: string;
  version?: string;
}

async function probe(host: string, port: number): Promise<DiagrammarInfo | undefined> {
  const h = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host.includes(':') ? `[${host}]` : host;
  return probeUrl(`http://${h}:${port}`);
}

async function probeUrl(base: string): Promise<DiagrammarInfo | undefined> {
  try {
    const res = await fetch(`${base.replace(/\/$/, '')}/api/info`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return undefined;
    const info = (await res.json()) as DiagrammarInfo;
    return info.app === 'diagrammar' || info.app === 'flowdraft' || (info.dir && info.version) ? info : undefined;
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
 * Start the editor server on `port`, or the next free port. If a Diagrammar serving the same folder
 * already listens there, return its URL instead of starting another.
 */
async function startOrReuse(
  store: DiagramStore,
  opts: { port: number; host: string; web?: string; urlRef: { url?: string }; allowRead?: string[]; allowWrite?: string[]; activity?: AgentActivity },
): Promise<{ url: string; server?: RunningServer; reused: boolean }> {
  const allowedHosts = opts.host === '0.0.0.0' || opts.host === '::' ? ['*'] : [opts.host];
  const app = createApp({ store, webDir: opts.web, baseUrl: () => opts.urlRef.url, allowedHosts, cwd: process.cwd(), allowRead: opts.allowRead, allowWrite: opts.allowWrite, activity: opts.activity });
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
      log(`Port ${port} is in use${info ? ` by Diagrammar for another folder (${info.dir})` : ''}; trying ${port + 1}.`);
    }
  }
  throw new Error(`No free port found from ${opts.port} to ${opts.port + 19}`);
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/** --allow-read folders plus $DIAGRAMMAR_ALLOW_READ (separated like PATH), absolute. */
function allowReadOf(flags: string[] = []): string[] {
  return foldersOf(flags, 'ALLOW_READ');
}

/** --allow-write folders plus $DIAGRAMMAR_ALLOW_WRITE (separated like PATH), absolute. */
function allowWriteOf(flags: string[] = []): string[] {
  return foldersOf(flags, 'ALLOW_WRITE');
}

/** `name` is the variable without its prefix: DIAGRAMMAR_<name> (or the pre-rename FLOWDRAFT_<name>). */
function foldersOf(flags: string[], name: string): string[] {
  const fromEnv = (env(name) ?? '').split(delimiter).filter(Boolean);
  return [...flags, ...fromEnv].map((p) => resolve(p.replace(/^~(?=$|[/\\])/, homedir())));
}

async function cmdServe(argv: string[]) {
  const { values } = parseArgs({
    args: argv,
    options: {
      dir: { type: 'string', short: 'd' },
      port: { type: 'string', short: 'p' },
      host: { type: 'string' },
      open: { type: 'boolean' },
      web: { type: 'string' },
      'allow-read': { type: 'string', multiple: true },
      'allow-write': { type: 'string', multiple: true },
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
    allowRead: allowReadOf(values['allow-read']),
    allowWrite: allowWriteOf(values['allow-write']),
  });
  urlRef.url = url;
  if (reused) {
    console.log(`Diagrammar is already running for ${store.dir} at ${url}`);
    if (values.open) openBrowser(url);
    await store.close();
    return;
  }
  console.log(`Diagrammar ${packageVersion()} — editing ${store.dir}`);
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
      'allow-read': { type: 'string', multiple: true },
      'allow-write': { type: 'string', multiple: true },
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

  const allowRead = allowReadOf(values['allow-read']);
  const allowWrite = allowWriteOf(values['allow-write']);
  // Agent presence for the editor: ours when this process serves it, forwarded when it reuses another's.
  const activity = new AgentActivity();
  let forwardTo: string | undefined;
  let forwarded = '';
  activity.on('update', () => {
    const a = activity.list()[0];
    if (!forwardTo || !a) return;
    const key = a.lastTool ? `${a.client} ${a.lastTool.at}` : a.client;
    if (key === forwarded) return;
    forwarded = key;
    const body = a.lastTool ? { client: a.client, tool: a.lastTool.name, args: { name: a.lastTool.diagram } } : { client: a.client };
    void fetch(`${forwardTo}/api/agent-activity`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(1500) }).catch(() => {});
  });
  const mcp = createMcpServer(store, { editorUrl: () => urlRef.url, cwd: process.cwd(), allowRead, allowWrite, activity });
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
  log(`Diagrammar MCP server ${packageVersion()} on stdio — workspace ${store.dir}`);

  // Watch even without an editor: edits made in a text editor or by git get history snapshots (so
  // restore_version can bring them back) and are credited to "external" rather than to the agent.
  await store.watch().catch((e) => log(`Could not watch ${store.dir} (${(e as Error).message}); changes made by other programs won't be in history.`));

  const editorOpts = { port: parsePort(values.port), host: values.host ?? DEFAULT_HOST, web: values.web ? resolve(values.web) : undefined, urlRef, allowRead, allowWrite, activity };
  const startEditor = async () => {
    try {
      const res = await startOrReuse(store, editorOpts);
      urlRef.url = res.url;
      server = res.server;
      forwardTo = res.reused ? res.url : undefined;
      log(res.reused ? `Using the Diagrammar editor already running at ${res.url}` : `Editor: ${res.url}`);
      if (res.reused) followReused(res.url);
    } catch (e) {
      urlRef.url = undefined;
      log(`Could not start the editor (${(e as Error).message}); continuing without editor links.`);
    }
  };
  // A reused editor belongs to another process (another agent session, or "diagrammar serve"). When it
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
    }, Number(env('REUSE_CHECK_MS')) || 5000);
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

/**
 * Say on stderr when AWS or Google Cloud icons start downloading (first use), how far along they are on a terminal,
 * and when they're cached. Returns a function that stops reporting.
 */
function reportIconDownloads(store: OfficialIconStore = defaultOfficialStore(), opts: { failures?: boolean } = {}): () => void {
  const tty = process.stderr.isTTY;
  let last = 0;
  const offChange = store.onChange((prefix, state) => {
    const m = store.manifest(prefix)!;
    if (state === 'downloading') log(store.notice(prefix).replace(/ they're drawn as placeholders until then\.$/, ''));
    else if (state === 'ready') {
      if (tty) process.stderr.write('\r\x1b[K');
      log(`Downloaded ${m.name} ${m.version} (${m.total} icons) to ${store.locate(prefix)?.path}`);
    } else if (state === 'failed') {
      if (tty) process.stderr.write('\r\x1b[K');
      // (Renders print it as a note with their output.)
      if (opts.failures) log(store.notice(prefix));
    }
  });
  const offProgress = store.onProgress(({ prefix, received, total }) => {
    if (!tty || Date.now() - last < 200) return;
    last = Date.now();
    process.stderr.write(`\r\x1b[K  ${prefix}: ${mb(received)} of ${mb(total)}${received >= total ? ', converting…' : ''}`);
  });
  return () => {
    offChange();
    offProgress();
  };
}

async function cmdIcons(argv: string[]) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { force: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } });
  const [sub = 'status', only] = positionals;
  if (values.help) return console.log(HELP.icons);
  const store = defaultOfficialStore();
  const downloadable = store.prefixes.filter((p) => store.downloadable(p));
  if (only && !store.manifest(only)) fail(`unknown icon set "${only}"; the official sets are ${store.prefixes.join(', ')}`);
  const where: Record<string, string> = { dir: 'DIAGRAMMAR_ICONS_DIR', bundled: 'bundled', checkout: 'source checkout', cache: 'downloaded' };
  switch (sub) {
    case 'status': {
      for (const s of store.status()) {
        if (only && s.prefix !== only) continue;
        const state =
          s.state === 'ready'
            ? `${where[s.location!.source]}: ${s.location!.path}`
            : `not downloaded yet (~${mb(s.downloadBytes ?? 0)} from ${s.source} on first use${store.autoDownload ? '' : '; DIAGRAMMAR_ICONS_DOWNLOAD=0'})`;
        console.log(`${s.prefix.padEnd(6)} ${s.name} ${s.version}: ${state}`);
      }
      console.log(`\nCache: ${store.cacheDir}${store.iconsDir ? `\nDIAGRAMMAR_ICONS_DIR: ${store.iconsDir}` : ''}`);
      const missing = downloadable.filter((p) => store.state(p) !== 'ready');
      if (missing.length) console.log(`Download now with: ${shellLine(launchCommand(), 'icons', 'install')}`);
      return;
    }
    case 'install': {
      const todo = only ? [only] : downloadable;
      if (only && !store.downloadable(only)) return console.log(`${store.manifest(only)!.name} ship with Diagrammar; there's nothing to download.`);
      const stop = reportIconDownloads(store, { failures: true });
      let failed = 0;
      for (const p of todo) {
        const here = values.force ? undefined : store.verify(p); // a damaged download doesn't count
        if (here && !values.force) {
          console.log(`${store.manifest(p)!.name} ${store.manifest(p)!.version}: already here (${here.path})`);
          continue;
        }
        // A copy found elsewhere (the source checkout, DIAGRAMMAR_ICONS_DIR) still gets cached with --force.
        await store.ensure(p, { force: !!values.force }).catch(() => failed++);
      }
      stop();
      if (failed) process.exitCode = 1;
      return;
    }
    case 'clear': {
      const removed = store.clear(only);
      console.log(removed.length ? removed.map((f) => `Removed ${f}`).join('\n') : `Nothing cached in ${store.cacheDir}.`);
      return;
    }
    default:
      fail(`unknown icons command "${sub}"; use status, install or clear`);
  }
}

function formatDiag(file: string, d: Diagnostic) {
  return `${file}:${d.line}:${d.col}: ${d.severity}: ${d.message}${d.hint ? ` (${d.hint})` : ''}`;
}

async function cmdRender(argv: string[], cmd = 'render') {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      out: { type: 'string', short: 'o' },
      format: { type: 'string', short: 'f' },
      theme: { type: 'string', short: 't' },
      scale: { type: 'string', short: 's' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) return console.log(HELP.render);
  const input = positionals[0];
  if (!input) fail(`${cmd} needs a .dg file. Usage: diagrammar ${cmd} <file.dg> [-o out.png]`);
  if (values.theme && !THEMES.includes(values.theme)) fail(`unknown theme "${values.theme}"; use one of: ${THEMES.join(', ')}`);
  let asked: ExportFormat | undefined;
  if (values.format) {
    const f = values.format.toLowerCase() === 'mmd' ? 'mermaid' : values.format.toLowerCase();
    if (!EXPORT_FORMATS.includes(f as ExportFormat)) fail(`unknown format "${values.format}"; use one of: ${EXPORT_FORMATS.join(', ')}`);
    asked = f as ExportFormat;
  }
  const source = await readFile(input, 'utf8').catch(() => fail(`can't read ${input}`));
  const out = values.out ?? stripSourceExt(input) + (asked ? `.${EXTENSIONS[asked]}` : '.png');
  const fromPath = out === '-' ? undefined : formatFromPath(out);
  if (asked && fromPath && asked !== fromPath) fail(`"${out}" has a ${fromPath} extension but --format is ${asked}`);
  const format = asked ?? (out === '-' ? 'svg' : fromPath);
  if (!format) fail(`can't tell the format of "${out}"; use .png, .svg, .drawio, .mmd or .excalidraw (or pass --format)`);
  const scale = values.scale ? Number(values.scale) : undefined;
  const stop = reportIconDownloads();
  const result = await exportSource(source, format, { theme: values.theme, scale, iconWait: Infinity }).catch((e) => {
    if (e instanceof DiagrammarError) fail(`${e.message}. ${e.hint}`);
    throw e;
  });
  stop();
  for (const d of result.result.diagnostics) log(formatDiag(input, d));
  for (const n of result.result.notices) log(`note: ${n}`);
  if (out === '-') process.stdout.write(result.data);
  else {
    await mkdir(dirname(resolve(out)), { recursive: true });
    await writeFile(out, result.data);
    log(`Wrote ${out}`);
  }
  if (result.result.diagnostics.some((d) => d.severity === 'error')) process.exitCode = 1;
}

/** Importer messages speak MCP ("from: \"helm\" and path: \"x\""); say it as a command here. */
function cliPhrase(s: string): string {
  return s
    .replace(/from: "(\w+)" and path: "([^"]+)"/g, '"diagrammar import $1 $2"')
    .replace(/from: "(\w+)" with this path/g, '"diagrammar import $1 <path>"')
    .replace(/(as|with) from: "(\w+)"/g, '$1 "diagrammar import $2 -"');
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

async function cmdImport(argv: string[]) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      out: { type: 'string', short: 'o' },
      name: { type: 'string', short: 'n' },
      dir: { type: 'string', short: 'd' },
      force: { type: 'boolean' },
      title: { type: 'string' },
      direction: { type: 'string' },
      kind: { type: 'string' },
      render: { type: 'string', short: 'r' },
      rbac: { type: 'boolean' },
      'fold-services': { type: 'boolean' },
      'keep-glue': { type: 'boolean' },
      values: { type: 'string', short: 'f', multiple: true },
      release: { type: 'string' },
      namespace: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) return console.log(HELP.import);
  const [fromArg, input] = positionals;
  if (!fromArg || !input) fail(`import needs a format and a path. Usage: diagrammar import <${IMPORT_FORMATS.join('|')}> <path|-> [-o out.dg]`);
  const from = parseImportFormat(fromArg);
  if (!from) fail(`unknown import format "${fromArg}"; use one of: ${IMPORT_FORMATS.join(', ')}`);
  if (values.out && values.name) fail('pass either -o (a file) or --name (a diagram in the workspace), not both');
  if (values.direction && !['right', 'down', 'left', 'up'].includes(values.direction)) fail(`invalid direction "${values.direction}"; use right, down, left or up`);
  const kindCheck = checkImportKind(values.kind, from!);
  if (kindCheck.error) fail(kindCheck.error);
  if (from !== 'helm' && (values.values || values.release || values.namespace)) fail('--values, --release and --namespace are for "import helm" only');
  if (values.out && !isSourceFile(values.out.toLowerCase())) fail(`-o writes Diagrammar source; use a .dg file (e.g. ${values.out.replace(/\.[^./\\]*$/, '')}.dg), and --render for an image`);
  const dir = values.dir ?? defaultDir();
  const ctx = { cwd: process.cwd(), workspace: dir };
  let result;
  let notes: string[] = [];
  let title = values.title;
  try {
    let inputData: { text: string } | { files: { path: string; content: string }[] };
    if (input === '-') {
      if (from === 'helm') fail('helm imports a chart folder or .tgz, not stdin. Pipe "helm template" output to "diagrammar import kubernetes -" instead.');
      inputData = { text: await readStdin() };
    } else if (from === 'helm') {
      const res = await helmTemplate(input, ctx, { values: values.values, releaseName: values.release, namespace: values.namespace });
      inputData = { files: res.files };
      notes = res.notes;
      title ??= `${res.chart} (Helm chart)`;
      log(`helm template rendered ${res.files.length} template${res.files.length === 1 ? '' : 's'} (release "${res.release}")`);
    } else {
      const res = await readImportPath(from, input, ctx);
      inputData = { files: res.files };
      notes = res.notes;
      if (res.isDir) log(`Read ${res.files.length} file${res.files.length === 1 ? '' : 's'} from ${res.display}`);
    }
    result = await convertImport(from, inputData, { title, direction: values.direction as 'right' | undefined, kind: kindCheck.kind, rbac: values.rbac, foldServices: values['fold-services'], keepGlue: values['keep-glue'] });
  } catch (e) {
    if (e instanceof ImportError) fail(`${e.message}\n${cliPhrase(e.hint)}`);
    throw e;
  }
  for (const w of [...notes, ...result.warnings]) log(`note: ${cliPhrase(phraseWarning(w, 'cli'))}`);
  if (isEmptyImport(result)) fail(`nothing to import: the ${FORMAT_LABEL[from]} input has nothing to draw`);
  const { diagram } = parse(result.source);
  const errors = diagram.diagnostics.filter((d) => d.severity === 'error');
  for (const d of errors) log(formatDiag(values.out ?? values.name ?? '<stdout>', d));
  const n = (k: number, w: string) => `${k} ${w}${k === 1 ? '' : 's'}`;
  const stats =
    diagram.kind === 'mindmap'
      ? ` (${n(diagram.nodes.length, 'topic')})`
      : diagram.kind === 'sequence'
      ? ` (${n(diagram.nodes.length, 'participant')}, ${n(diagram.edges.length, 'message')}, ${diagram.groups.length} box${diagram.groups.length === 1 ? '' : 'es'})`
      : ` (${n(diagram.nodes.length, 'node')}, ${n(diagram.edges.length, 'edge')}, ${n(diagram.groups.length, 'group')})`;
  if (values.name) {
    const store = new DiagramStore(dir);
    const name = normalizeName(values.name);
    if ((await store.exists(name)) && !values.force) fail(`diagram "${name}" already exists in ${store.dir}; pass --force to replace it`);
    const res = (await store.exists(name)) ? await store.write(name, result.source, { author: 'user' }) : await store.create(name, result.source, { author: 'user' });
    log(`Saved "${res.name}" in ${store.dir}${stats}. Open it with: diagrammar serve --dir ${dir} → /d/${res.name}`);
    await store.close();
  } else if (values.out) {
    if (existsSync(values.out) && !values.force) fail(`${values.out} exists; pass --force to replace it`);
    await mkdir(dirname(resolve(values.out)), { recursive: true });
    await writeFile(values.out, result.source);
    log(`Wrote ${values.out}${stats}`);
  } else process.stdout.write(result.source);
  if (values.render) {
    const format = formatFromPath(values.render);
    if (!format) fail(`can't tell the format of "${values.render}"; use .png, .svg, .drawio, .mmd or .excalidraw`);
    const stop = reportIconDownloads();
    const out = await exportSource(result.source, format, { iconWait: Infinity });
    stop();
    for (const n of out.result.notices) log(`note: ${n}`);
    await mkdir(dirname(resolve(values.render)), { recursive: true });
    await writeFile(values.render, out.data);
    log(`Wrote ${values.render}`);
  }
  if (errors.length) process.exitCode = 1;
}

async function findSources(path: string): Promise<string[]> {
  if (!existsSync(path)) return [path];
  if (!statSync(path).isDirectory()) return [path];
  const out: string[] = [];
  for (const e of await readdir(path, { withFileTypes: true })) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const p = join(path, e.name);
    if (e.isDirectory()) out.push(...(await findSources(p)));
    else if (isSourceFile(e.name)) out.push(p);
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
  const files = (await Promise.all(targets.map(findSources))).flat();
  if (!files.length) fail(`no .dg files found in ${targets.join(', ')}`);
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
    const { diagnostics } = await renderDiagram(source, { iconWait: false });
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
  const example = join(abs, 'example.dg');
  if (!existsSync(example)) {
    await writeFile(example, EXAMPLES['aws-serverless'].source);
    console.log(`Created ${relative(process.cwd(), example) || example}`);
  } else console.log(`${relative(process.cwd(), example)} already exists; left it alone.`);
  const rel = relative(process.cwd(), abs) || '.';
  const relArg = rel.startsWith('..') ? abs : `./${rel.replace(/^\.\//, '')}`;
  const launch = launchCommand();
  const mcpArgs = (d: string) => [...launch.args, 'mcp', '--dir', d];
  const json = (d: string) => JSON.stringify({ mcpServers: { diagrammar: { command: launch.command, args: mcpArgs(d) } } }, null, 2);
  console.log(`
Connect your agent to Diagrammar's MCP server:

Claude Code (run in this folder):
  claude mcp add diagrammar -- ${shellLine(launch, 'mcp', '--dir', relArg)}
  (or commit this as .mcp.json to share it with your team)
${indent(json(relArg))}

Claude Desktop (Settings › Developer › Edit Config, claude_desktop_config.json):
${indent(json(abs))}

Cursor (.cursor/mcp.json in this project):
${indent(json(relArg))}

Codex (~/.codex/config.toml):
  [mcp_servers.diagrammar]
  command = ${JSON.stringify(launch.command)}
  args = [${mcpArgs(abs).map((a) => JSON.stringify(a)).join(', ')}]

Or run "diagrammar serve" and point any MCP client at http://127.0.0.1:${DEFAULT_PORT}/mcp (Streamable HTTP).
Open the editor with: ${shellLine(launch.command === 'npx' ? { command: 'npx', args: ['diagrammar'] } : launch, 'serve', '--dir', relArg, '--open')}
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
      case 'export':
        return await cmdRender(rest, 'export');
      case 'import':
        return await cmdImport(rest);
      case 'check':
        return await cmdCheck(rest);
      case 'init':
        return await cmdInit(rest);
      case 'icons':
        return await cmdIcons(rest);
      case '-v':
      case '--version':
      case 'version':
        return console.log(packageVersion());
      case undefined:
      case '-h':
      case '--help':
      case 'help':
        return console.log(rest[0] && HELP[rest[0] === 'export' ? 'render' : rest[0]] ? HELP[rest[0] === 'export' ? 'render' : rest[0]] : HELP.main);
      default:
        fail(`unknown command "${cmd}". Run "diagrammar --help".`);
    }
  } catch (e) {
    if ((e as { code?: string }).code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' || (e as { code?: string }).code === 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE') {
      fail(`${(e as Error).message}\nRun "diagrammar ${cmd} --help".`);
    }
    if (e instanceof DiagrammarError) fail(`${e.message}. ${e.hint}`);
    throw e;
  }
}

await main();
