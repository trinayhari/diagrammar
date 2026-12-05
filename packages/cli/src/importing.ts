/**
 * Importing other formats as Diagrammar source: reading the input (inline text, a file, or a folder of
 * manifests / .tf files) within limits, running `helm template` for charts, and calling core's importers.
 * Shared by the MCP server (import_diagram), the HTTP API (POST /api/import) and the CLI (diagrammar import).
 */
import { execFile } from 'node:child_process';
import { lstat, mkdtemp, readdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import {
  importDockerCompose,
  importDot,
  importDrawio,
  importKubernetes,
  importMermaid,
  importSql,
  importStepFunctions,
  importTerraform,
  toActivity,
  parse,
  type Direction,
  type ImportResult,
  type SourceFile,
} from '@diagrammar/core';
import { DiagrammarError } from './errors.js';
import { DATA_DIRS, env } from './names.js';

export type ImportFormat = 'mermaid' | 'dot' | 'drawio' | 'kubernetes' | 'helm' | 'terraform' | 'compose' | 'sql' | 'stepfunctions';
export const IMPORT_FORMATS: ImportFormat[] = ['mermaid', 'dot', 'drawio', 'kubernetes', 'helm', 'terraform', 'compose', 'sql', 'stepfunctions'];

/** Kinds an import can be turned into (`kind` option), and the formats that take it. */
export type ImportKind = 'activity';
export const IMPORT_KINDS: ImportKind[] = ['activity'];
export const KIND_FORMATS: ImportFormat[] = ['mermaid', 'dot', 'drawio'];

/** Check an import's `kind` option: undefined when absent, else the kind or an error message. */
export function checkImportKind(kind: unknown, format: ImportFormat): { kind?: ImportKind; error?: string } {
  if (kind === undefined || kind === null || kind === '' || kind === 'graph') return {};
  if (typeof kind !== 'string' || !(IMPORT_KINDS as string[]).includes(kind)) return { error: `Unknown import kind "${String(kind)}"; use ${IMPORT_KINDS.map((k) => `"${k}"`).join(' or ')} (or leave it out for a graph).` };
  if (!KIND_FORMATS.includes(format)) return { error: `kind "${kind}" is for from: ${KIND_FORMATS.map((f) => `"${f}"`).join(', ')}; from is "${format}".` };
  return { kind: kind as ImportKind };
}

/** Names people also use for the formats (CLI and HTTP accept them). */
const ALIASES: Record<string, ImportFormat> = {
  mmd: 'mermaid',
  graphviz: 'dot',
  gv: 'dot',
  'draw.io': 'drawio',
  dio: 'drawio',
  k8s: 'kubernetes',
  kube: 'kubernetes',
  tf: 'terraform',
  hcl: 'terraform',
  'docker-compose': 'compose',
  'docker compose': 'compose',
  ddl: 'sql',
  postgres: 'sql',
  postgresql: 'sql',
  mysql: 'sql',
  sqlite: 'sql',
  migrations: 'sql',
  'step-functions': 'stepfunctions',
  'step functions': 'stepfunctions',
  stepfunction: 'stepfunctions',
  sfn: 'stepfunctions',
  asl: 'stepfunctions',
  states: 'stepfunctions',
};

export function parseImportFormat(s: string): ImportFormat | undefined {
  const k = s.trim().toLowerCase();
  return (IMPORT_FORMATS as string[]).includes(k) ? (k as ImportFormat) : Object.prototype.hasOwnProperty.call(ALIASES, k) ? ALIASES[k] : undefined;
}

export const FORMAT_LABEL: Record<ImportFormat, string> = {
  mermaid: 'Mermaid',
  dot: 'Graphviz DOT',
  drawio: 'draw.io',
  kubernetes: 'Kubernetes',
  helm: 'Helm',
  terraform: 'Terraform',
  compose: 'Docker Compose',
  sql: 'SQL',
  stepfunctions: 'Step Functions',
};

/** File names each format reads. Anything else is refused, so a path can't pull a key file or a .env into a diagram. */
const FILE_PATTERNS: Record<Exclude<ImportFormat, 'helm'>, RegExp> = {
  mermaid: /\.(mmd|mermaid)$/i,
  dot: /\.(dot|gv)$/i,
  drawio: /\.(drawio|dio|xml)$/i,
  kubernetes: /\.(ya?ml|json)$/i,
  terraform: /\.tf(\.json)?$/i,
  compose: /\.ya?ml$/i,
  sql: /\.sql$/i,
  stepfunctions: /\.(json|ya?ml)$/i,
};
const EXTENSIONS_TEXT: Record<Exclude<ImportFormat, 'helm'>, string> = {
  mermaid: '.mmd or .mermaid',
  dot: '.dot or .gv',
  drawio: '.drawio, .dio or .xml',
  kubernetes: '.yaml, .yml or .json',
  terraform: '.tf or .tf.json',
  compose: '.yaml or .yml',
  sql: '.sql',
  stepfunctions: '.asl.json, .json, .yaml or .yml',
};
/** Formats that read a whole folder (recursively). */
const FOLDER_FORMATS = new Set<ImportFormat>(['kubernetes', 'terraform', 'sql']);
const COMPOSE_NAMES = ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml'];

export interface ImportLimits {
  /** Most files read from a folder. */
  maxFiles: number;
  /** Largest single file. */
  maxFileBytes: number;
  /** Most bytes read in total (also caps helm template output). */
  maxTotalBytes: number;
  /** Deepest folder level searched below the given folder. */
  maxDepth: number;
  /** Most folder entries looked at while searching a folder (bounds a walk of a huge tree such as / or ~). */
  maxEntries: number;
}

export const IMPORT_LIMITS: ImportLimits = { maxFiles: 500, maxFileBytes: 5 * 1024 * 1024, maxTotalBytes: 20 * 1024 * 1024, maxDepth: 8, maxEntries: 20_000 };

const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(n % (1024 * 1024) ? 1 : 0)} MB` : `${Math.round(n / 1024)} KB`);

export class ImportError extends DiagrammarError {
  constructor(message: string, hint: string, code = 'import_failed') {
    super(message, hint, 400, code);
  }
}

export interface PathContext {
  /** Folder relative paths resolve against. */
  cwd: string;
  /** The diagrams workspace; its `.diagrammar/` folder (and a pre-rename `.flowdraft/` one) is never read. */
  workspace?: string;
  /**
   * Folders reads must stay inside (after following symlinks), with no hidden file or folder (.ssh, .aws,
   * .env…) below them. Set when a model picks the path (MCP); left out for a person at the CLI.
   */
  roots?: string[];
  limits?: Partial<ImportLimits>;
}

/**
 * The folders an MCP server may import from: its working directory, the diagrams workspace and any
 * --allow-read folders. The working directory is left out when it's / or the home folder (Claude Desktop
 * starts servers in /), which would open every file on the machine to a prompt-injected model.
 */
export function defaultReadRoots(cwd: string, workspace: string, extra: string[] = []): string[] {
  const broad = new Set([resolve('/'), resolve(homedir())]);
  const roots = [...(broad.has(resolve(cwd)) ? [] : [resolve(cwd)]), resolve(workspace), ...extra.map((x) => resolve(cwd, x))];
  return [...new Set(roots)];
}

/** What was read for an import: the files (paths relative to `root`) and notes on what was left out. */
export interface ImportInput {
  files: SourceFile[];
  /** The file or folder given, absolute. */
  root: string;
  /** The path as given, or relative to cwd, for messages. */
  display: string;
  isDir: boolean;
  /** Notes about files skipped (too big, over the limit, symlinks). */
  notes: string[];
}

function isInside(child: string, parent: string) {
  return child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);
}

async function realOrSelf(p: string) {
  return realpath(p).catch(() => resolve(p));
}

/**
 * Resolve a user/model-given path and refuse Diagrammar's own history folder (also through symlinks) and,
 * when ctx.roots is set, anything whose real path is outside the roots or hidden below them.
 */
export async function resolveInputPath(path: string, ctx: PathContext): Promise<{ abs: string; real: string; display: string }> {
  if (!path.trim()) throw new ImportError('Empty path', 'Pass a file or folder, e.g. "./infra" or "k8s/deployment.yaml".', 'bad_path');
  if (path.includes('\0')) throw new ImportError('Invalid path', 'Pass a plain file or folder path.', 'bad_path');
  const abs = isAbsolute(path) ? resolve(path) : resolve(ctx.cwd, path);
  const real = await realOrSelf(abs);
  if (ctx.workspace) {
    const ws = await realOrSelf(ctx.workspace);
    const given = resolve(ctx.workspace);
    if (DATA_DIRS.some((d) => isInside(real, join(ws, d)) || isInside(abs, join(given, d)))) {
      throw new ImportError(`"${path}" is inside Diagrammar's own history folder`, 'Import from your project files instead, e.g. "./k8s" or "infra/main.tf".', 'forbidden_path');
    }
  }
  const segments = real.split(sep);
  const dataDir = DATA_DIRS.find((d) => segments.includes(d));
  if (dataDir) {
    throw new ImportError(`"${path}" is inside a ${dataDir} history folder`, 'Import from your project files instead, e.g. "./k8s" or "infra/main.tf".', 'forbidden_path');
  }
  if (ctx.roots) {
    const roots = await Promise.all(ctx.roots.map(realOrSelf));
    const root = roots.filter((r) => isInside(real, r)).sort((a, b) => b.length - a.length)[0];
    if (!root) {
      throw new ImportError(
        `"${path}" is outside the folders this server may read (${ctx.roots.join(', ')})`,
        `Import from a path inside ${ctx.roots.length === 1 ? 'that folder' : 'one of them'}, or read the file yourself and pass its text as source. To let the server read another folder, add --allow-read <folder> to its command (e.g. diagrammar mcp --allow-read ~/src/infra).`,
        'forbidden_path',
      );
    }
    const hidden = relative(root, real).split(sep).find((s) => s.startsWith('.'));
    if (hidden) {
      throw new ImportError(
        `"${path}" is in a hidden ${real.endsWith(sep + hidden) ? 'file or folder' : 'folder'} (${hidden})`,
        'Hidden files and folders (.env, .ssh, .aws, .terraform…) aren\'t imported. Pass the project\'s own manifests or .tf files, or read the file yourself and pass its text as source.',
        'forbidden_path',
      );
    }
  }
  const rel = relative(ctx.cwd, abs);
  return { abs, real, display: rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel : abs };
}

/**
 * Read the input for `format` from a file or folder. Folders: Kubernetes reads every .yaml/.yml/.json and
 * Terraform every .tf/.tf.json below it (skipping dot-folders such as .terraform and .git, node_modules and
 * symlinked folders), SQL every .sql (migrations, applied in file-name order by the importer); Compose looks for
 * compose.yaml / docker-compose.yml in it. Throws ImportError with a hint.
 */
export async function readImportPath(format: Exclude<ImportFormat, 'helm'>, path: string, ctx: PathContext): Promise<ImportInput> {
  const limits = { ...IMPORT_LIMITS, ...ctx.limits };
  const { abs, real, display } = await resolveInputPath(path, ctx);
  const st = await stat(abs).catch(() => undefined);
  if (!st) throw new ImportError(`"${display}" doesn't exist`, `Paths are relative to ${ctx.cwd}. Check the spelling, or pass an absolute path.`, 'not_found');
  const notes: string[] = [];
  const pattern = FILE_PATTERNS[format];
  let total = 0;
  const readOne = async (file: string, relPath: string): Promise<SourceFile | undefined> => {
    const size = (await stat(file)).size;
    if (size > limits.maxFileBytes) {
      notes.push(`Skipped ${relPath}: ${kb(size)} is over the ${kb(limits.maxFileBytes)} limit per file.`);
      return undefined;
    }
    if (total + size > limits.maxTotalBytes) {
      notes.push(`Skipped ${relPath}: reading it would pass the ${kb(limits.maxTotalBytes)} limit in total.`);
      return undefined;
    }
    total += size;
    return { path: relPath, content: await readFile(file, 'utf8') };
  };

  if (st.isFile()) {
    // Both the name given and, for a symlink, its target: "k8s.yaml" linking to ~/.ssh/id_rsa is refused.
    if (!pattern.test(abs) || !pattern.test(real)) {
      throw new ImportError(
        `"${display}" isn't a ${FORMAT_LABEL[format]} file`,
        `from: "${format}" reads ${EXTENSIONS_TEXT[format]} files${FOLDER_FORMATS.has(format) ? ' (or a folder of them)' : ''}. Pass the right file, another "from", or the text itself as source.`,
        'bad_path',
      );
    }
    if (st.size > limits.maxFileBytes) throw new ImportError(`"${display}" is ${kb(st.size)}`, `Files over ${kb(limits.maxFileBytes)} aren't imported. Split it, or import a smaller part.`, 'too_large');
    const f = await readOne(abs, basename(abs));
    return { files: f ? [f] : [], root: abs, display, isDir: false, notes };
  }
  if (!st.isDirectory()) throw new ImportError(`"${display}" is neither a file nor a folder`, 'Pass a regular file or a folder.', 'bad_path');

  if (format === 'compose') {
    for (const n of COMPOSE_NAMES) {
      const p = join(abs, n);
      if ((await lstat(p).catch(() => undefined))?.isFile()) {
        const f = await readOne(p, n);
        if (!f) break;
        return { files: [f], root: p, display: join(display, n), isDir: false, notes };
      }
    }
    throw new ImportError(`No compose file in "${display}"`, `Looked for ${COMPOSE_NAMES.join(', ')}. Pass the compose file's path.`, 'not_found');
  }
  if (!FOLDER_FORMATS.has(format)) {
    throw new ImportError(`"${display}" is a folder`, `from: "${format}" imports one ${EXTENSIONS_TEXT[format]} file; pass its path.`, 'bad_path');
  }

  const files: SourceFile[] = [];
  const charts: string[] = [];
  let overCount = 0;
  let deep = 0;
  let seen = 0;
  let truncated = false;
  const walk = async (dir: string, rel: string, depth: number): Promise<void> => {
    if (truncated) return;
    const entries = (await readdir(dir, { withFileTypes: true }).catch(() => [])).sort((a, b) => a.name.localeCompare(b.name));
    seen += entries.length;
    if (seen > limits.maxEntries) {
      truncated = true;
      return;
    }
    // A Helm chart's templates aren't YAML until helm renders them: leave the chart out and say how to import it.
    if (format === 'kubernetes' && entries.some((e) => e.name === 'Chart.yaml' && e.isFile())) {
      charts.push(rel);
      return;
    }
    // Files before sub-folders, so the folder's own manifests win when the file limit is hit.
    for (const e of entries.filter((x) => !x.isDirectory())) {
      if (!pattern.test(e.name) || e.name.startsWith('.')) continue;
      const p = join(dir, e.name);
      const relPath = rel ? `${rel}/${e.name}` : e.name;
      if (e.isSymbolicLink()) {
        const target = await realOrSelf(p);
        if (!isInside(target, real) || !(await stat(target).catch(() => undefined))?.isFile()) {
          notes.push(`Skipped ${relPath}: a symbolic link to outside the folder.`);
          continue;
        }
        if (!pattern.test(target) || relative(real, target).split(sep).some((s) => s.startsWith('.'))) {
          notes.push(`Skipped ${relPath}: a symbolic link to a file that isn't ${EXTENSIONS_TEXT[format]}, or is hidden.`);
          continue;
        }
      } else if (!e.isFile()) continue;
      if (files.length >= limits.maxFiles) {
        overCount++;
        continue;
      }
      const f = await readOne(p, relPath);
      if (f) files.push(f);
    }
    for (const e of entries.filter((x) => x.isDirectory())) {
      if (e.name.startsWith('.') || e.name === 'node_modules') continue;
      if (depth >= limits.maxDepth) {
        deep++;
        continue;
      }
      await walk(join(dir, e.name), rel ? `${rel}/${e.name}` : e.name, depth + 1);
    }
  };
  await walk(abs, '', 0);
  if (charts.includes('')) {
    throw new ImportError(`"${display}" is a Helm chart`, `Its templates aren't plain YAML: import it with from: "helm" and path: "${display}" (needs helm installed), or import the output of helm template as from: "kubernetes".`, 'bad_path');
  }
  if (charts.length) {
    const paths = charts.map((c) => join(display, c));
    notes.push(`Left out ${charts.length === 1 ? 'a Helm chart' : `${charts.length} Helm charts`} (${paths.join(', ')}): templates aren't plain YAML. Import ${charts.length === 1 ? 'it' : 'each'} with from: "helm" and path: "${paths[0]}".`);
  }
  if (overCount) notes.push(`Read the first ${limits.maxFiles} files; ${overCount} more were skipped (limit ${limits.maxFiles} files). Import a smaller folder to see the rest.`);
  if (deep) notes.push(`Didn't look in ${deep} folder${deep === 1 ? '' : 's'} more than ${limits.maxDepth} levels deep.`);
  if (truncated) notes.push(`Stopped searching after ${limits.maxEntries} folder entries: "${display}" is very big. Import a smaller folder (the one with the manifests or .tf files) to be sure nothing is missing.`);
  if (!files.length) {
    throw new ImportError(
      `No ${EXTENSIONS_TEXT[format]} files in "${display}"`,
      charts.length
        ? `It only holds Helm charts: import one with from: "helm" and path: "${join(display, charts[0])}".`
        : `from: "${format}" reads ${EXTENSIONS_TEXT[format]} files in the folder and its sub-folders. Check the path.`,
      'not_found',
    );
  }
  return { files, root: abs, display, isDir: true, notes };
}

// ---------------------------------------------------------------------------
// Helm
// ---------------------------------------------------------------------------

export interface HelmOptions {
  /** Values files (`--values`), resolved like the chart path. */
  values?: string[];
  /** Inline values YAML, passed as an extra values file after `values`. */
  valuesYaml?: string;
  releaseName?: string;
  namespace?: string;
  /** The helm binary: default $DIAGRAMMAR_HELM (or $FLOWDRAFT_HELM), else `helm` on PATH. */
  helm?: string;
  timeoutMs?: number;
}

const DNS_LABEL = /^[a-z0-9]([-a-z0-9]*[a-z0-9])?$/;

/** The helm binary to run, or undefined when there's none. */
export async function findHelm(explicit?: string): Promise<string | undefined> {
  const want = explicit ?? env('HELM');
  if (want) return (await stat(want).catch(() => undefined))?.isFile() ? want : undefined;
  const names = process.platform === 'win32' ? ['helm.exe', 'helm'] : ['helm'];
  for (const dir of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    for (const n of names) {
      const p = join(dir, n);
      if ((await stat(p).catch(() => undefined))?.isFile()) return p;
    }
  }
  return undefined;
}

function run(cmd: string, args: string[], opts: { timeoutMs: number; maxBuffer: number; cwd: string }) {
  // HELM_NO_PLUGINS: `helm template` of a local chart needs no plugin, so none (downloaders, post-renderers) may run.
  const env = { ...process.env, HELM_NO_PLUGINS: '1' };
  return new Promise<{ stdout: string; stderr: string; code: number | null; timedOut: boolean; tooBig: boolean }>((res, rej) => {
    execFile(cmd, args, { timeout: opts.timeoutMs, maxBuffer: opts.maxBuffer, killSignal: 'SIGKILL', cwd: opts.cwd, env, windowsHide: true, encoding: 'utf8' }, (err, stdout, stderr) => {
      if (err && (err as NodeJS.ErrnoException).code === 'ENOENT') return rej(err);
      const e = err as (Error & { code?: number | string; killed?: boolean; signal?: string }) | null;
      res({
        stdout,
        stderr,
        code: e ? (typeof e.code === 'number' ? e.code : 1) : 0,
        timedOut: !!e?.killed && e.signal === 'SIGKILL' && !/maxBuffer/i.test(e.message),
        tooBig: !!e && /maxBuffer/i.test(e.message),
      });
    });
  });
}

/** Split `helm template` output into one file per template (`# Source: chart/templates/x.yaml`). */
export function splitHelmOutput(out: string): SourceFile[] {
  const files: SourceFile[] = [];
  const byPath = new Map<string, SourceFile>();
  for (const doc of out.split(/^---\s*$/m)) {
    if (!doc.trim()) continue;
    const m = /^# Source: (.+)$/m.exec(doc);
    const path = m ? m[1].trim() : 'rendered.yaml';
    const existing = byPath.get(path);
    if (existing) existing.content += `\n---\n${doc}`;
    else {
      const f = { path, content: doc };
      byPath.set(path, f);
      files.push(f);
    }
  }
  return files;
}

/**
 * A symlink in a chart folder that points outside it, if any. Helm follows symlinks when it loads a chart,
 * so a template could print a file such as ~/.ssh/id_rsa (`.Files.Get`) into the rendered YAML.
 */
async function chartLinkOutside(root: string, maxEntries: number): Promise<string | undefined> {
  let seen = 0;
  const walk = async (dir: string): Promise<string | undefined> => {
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (++seen > maxEntries) return undefined;
      const p = join(dir, e.name);
      if (e.isSymbolicLink()) {
        const target = await realOrSelf(p);
        if (!isInside(target, root)) return relative(root, p);
      } else if (e.isDirectory()) {
        const hit = await walk(p);
        if (hit) return hit;
      }
    }
    return undefined;
  };
  return walk(root);
}

/**
 * Render a local chart (a folder with Chart.yaml, or a packaged .tgz) with `helm template`. Never
 * contacts a repository: charts must be on disk (`helm pull <repo/chart> --untar` first).
 */
export async function helmTemplate(
  chartPath: string,
  ctx: PathContext,
  opts: HelmOptions = {},
): Promise<{ files: SourceFile[]; chart: string; release: string; display: string; notes: string[] }> {
  const limits = { ...IMPORT_LIMITS, ...ctx.limits };
  const helm = await findHelm(opts.helm);
  if (!helm) {
    throw new ImportError(
      'Helm charts need the helm command, and it isn\'t installed (or not on PATH)',
      'Install helm (https://helm.sh/docs/intro/install/) and try again, or render the chart yourself — helm template <release> <chart> > rendered.yaml — and import that with from: "kubernetes". Set DIAGRAMMAR_HELM to use a helm binary that isn\'t on PATH.',
      'helm_missing',
    );
  }
  const { abs, display } = await resolveInputPath(chartPath, ctx);
  const st = await stat(abs).catch(() => undefined);
  if (!st) {
    throw new ImportError(
      `"${display}" doesn't exist`,
      `Pass a chart folder (with Chart.yaml) or a .tgz on disk; paths are relative to ${ctx.cwd}. For a chart from a repository, download it first: helm pull bitnami/nginx --untar.`,
      'not_found',
    );
  }
  if (st.isDirectory() && !(await stat(join(abs, 'Chart.yaml')).catch(() => undefined))) {
    throw new ImportError(`"${display}" has no Chart.yaml`, 'Pass the chart\'s folder (the one with Chart.yaml), or a packaged .tgz chart. For plain manifests use from: "kubernetes".', 'bad_path');
  }
  if (st.isFile() && !/\.(tgz|tar\.gz)$/i.test(abs)) {
    throw new ImportError(`"${display}" isn't a chart`, 'Pass a chart folder (with Chart.yaml) or a packaged chart (.tgz).', 'bad_path');
  }
  if (st.isDirectory()) {
    const link = await chartLinkOutside(await realOrSelf(abs), limits.maxEntries);
    if (link) {
      throw new ImportError(
        `"${display}" has a symbolic link that leaves the chart (${link})`,
        'Helm follows links when it renders, so charts that link outside their folder aren\'t rendered. Replace the link with a copy of the file, or render the chart yourself (helm template) and import the YAML with from: "kubernetes" and source.',
        'forbidden_path',
      );
    }
  }
  // Default the release to the chart's name: helm then names objects "<chart>" rather than "release-<chart>".
  const chartName = st.isDirectory()
    ? /^name:\s*["']?([A-Za-z0-9._-]+)/m.exec(await readFile(join(abs, 'Chart.yaml'), 'utf8').catch(() => ''))?.[1]
    : basename(abs).replace(/(-v?\d[\w.+-]*)?\.(tgz|tar\.gz)$/i, '');
  const release = opts.releaseName ?? (chartName && DNS_LABEL.test(chartName.toLowerCase()) && chartName.length <= 53 ? chartName.toLowerCase() : 'release');
  if (!DNS_LABEL.test(release) || release.length > 53) throw new ImportError(`Invalid release name "${release}"`, 'Use lowercase letters, digits and "-", at most 53 characters, e.g. "web".', 'bad_request');
  if (opts.namespace !== undefined && (!DNS_LABEL.test(opts.namespace) || opts.namespace.length > 63)) {
    throw new ImportError(`Invalid namespace "${opts.namespace}"`, 'Use lowercase letters, digits and "-", e.g. "shop".', 'bad_request');
  }
  // Absolute paths only, so nothing a model passes can be read by helm as a flag. --skip-tests leaves out
  // `helm test` hook pods, which aren't part of what gets deployed.
  const args = ['template', release, abs, '--skip-tests'];
  const notes: string[] = [];
  let tmp: string | undefined;
  try {
    for (const v of opts.values ?? []) {
      const r = await resolveInputPath(v, ctx);
      if (!(await stat(r.abs).catch(() => undefined))?.isFile()) throw new ImportError(`Values file "${r.display}" doesn't exist`, `Paths are relative to ${ctx.cwd}.`, 'not_found');
      // helm echoes bits of a file it can't parse: only values files may be passed, not any file.
      if (!/\.(ya?ml|json)$/i.test(r.abs) || !/\.(ya?ml|json)$/i.test(r.real)) {
        throw new ImportError(`"${r.display}" isn't a values file`, 'Values files are .yaml, .yml or .json. Or pass the values inline as valuesYaml.', 'bad_path');
      }
      args.push('--values', r.abs);
    }
    if (opts.valuesYaml?.trim()) {
      tmp = await mkdtemp(join(tmpdir(), 'diagrammar-helm-'));
      const f = join(tmp, 'values.yaml');
      await writeFile(f, opts.valuesYaml);
      args.push('--values', f);
    }
    if (opts.namespace) args.push('--namespace', opts.namespace);
    const timeoutMs = opts.timeoutMs ?? 30_000;
    const res = await run(helm, args, { timeoutMs, maxBuffer: limits.maxTotalBytes, cwd: ctx.cwd });
    if (res.timedOut) throw new ImportError(`helm template timed out after ${Math.round(timeoutMs / 1000)} s`, 'Render the chart yourself (helm template <release> <chart> > rendered.yaml) and import that with from: "kubernetes".', 'helm_failed');
    if (res.tooBig) throw new ImportError(`helm template printed more than ${kb(limits.maxTotalBytes)}`, 'Disable parts of the chart with values, or render it yourself and import a subset with from: "kubernetes".', 'too_large');
    if (res.code !== 0) {
      const err = res.stderr.trim().split('\n').slice(-6).join('\n') || `exit code ${res.code}`;
      const hint = /missing in charts\/ directory|dependencies/.test(err)
        ? `The chart's dependencies aren't downloaded: run helm dependency build ${display}, then import again.`
        : /values|yaml/i.test(err)
          ? 'Fix the values (files or valuesYaml) helm complains about, then import again.'
          : 'Fix what helm reports, or render the chart yourself and import the YAML with from: "kubernetes".';
      throw new ImportError(`helm template failed:\n${err}`, hint, 'helm_failed');
    }
    const warn = res.stderr
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !/^walk\.go/.test(l));
    if (warn.length) notes.push(...warn.slice(0, 5).map((l) => `helm: ${l}`));
    const files = splitHelmOutput(res.stdout);
    const chart = files.map((f) => f.path.split('/')[0]).find((x) => x && x !== 'rendered.yaml') ?? chartName ?? basename(abs);
    if (!files.length) notes.push('helm template rendered no objects with these values.');
    return { files, chart, release, display, notes };
  } finally {
    if (tmp) await rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Converting
// ---------------------------------------------------------------------------

export interface ConvertOptions {
  title?: string;
  direction?: Direction;
  /** mermaid/dot/drawio: import as this diagram kind ("activity": top-level subgraphs become swimlanes). */
  kind?: ImportKind;
  /** kubernetes/helm: also draw RBAC objects. */
  rbac?: boolean;
  /** kubernetes/helm: draw a ClusterIP Service in front of one workload as part of it. */
  foldServices?: boolean;
  /** terraform: keep glue resources (associations, attachments, policies…) as nodes. */
  keepGlue?: boolean;
}

/** Core's notes name its options as code ("pass { rbac: true }"); say it the way the caller passes it. */
export function phraseWarning(w: string, style: 'mcp' | 'cli'): string {
  const flag: Record<string, string> = { rbac: 'rbac', keepGlue: 'keep-glue', foldServices: 'fold-services' };
  return w.replace(/pass \{ (rbac|keepGlue|foldServices): true \}/g, (_, k: string) => (style === 'mcp' ? `pass ${k}: true` : `pass --${flag[k]}`));
}

/** Run core's importer for `format` on files (as read by readImportPath / helmTemplate) or on inline text. */
export async function convertImport(format: ImportFormat, input: { text: string } | { files: SourceFile[] }, opts: ConvertOptions = {}): Promise<ImportResult> {
  const text = 'text' in input ? input.text : input.files.map((f) => f.content).join('\n');
  const files = 'files' in input ? input.files : undefined;
  const o = { ...(opts.title ? { title: opts.title } : {}), ...(opts.direction ? { direction: opts.direction } : {}) };
  let res: ImportResult;
  switch (format) {
    case 'mermaid':
      res = importMermaid(text, { activity: opts.kind === 'activity' });
      break;
    case 'dot':
      res = importDot(text);
      break;
    case 'drawio':
      res = await importDrawio(text);
      break;
    case 'kubernetes':
    case 'helm':
      res = importKubernetes(files ?? text, { ...o, ...(opts.rbac ? { rbac: true } : {}), ...(opts.foldServices ? { foldServices: true } : {}) });
      break;
    case 'terraform':
      res = importTerraform(files ?? text, { ...o, ...(opts.keepGlue ? { keepGlue: true } : {}) });
      break;
    case 'compose':
      res = importDockerCompose(text, o);
      break;
    case 'sql':
      res = importSql(files ?? text, o);
      break;
    case 'stepfunctions':
      res = importStepFunctions(text, o);
      break;
  }
  if (opts.kind === 'activity' && KIND_FORMATS.includes(format)) res = toActivity(res);
  // Mermaid, DOT and draw.io take no options: apply title/direction on top.
  if ((opts.title || opts.direction) && ['mermaid', 'dot', 'drawio'].includes(format) && res.source.trim()) res = { ...res, source: setDirectives(res.source, opts) };
  return res;
}

/** Replace or add the title/direction lines at the top of imported source. */
function setDirectives(source: string, opts: ConvertOptions): string {
  let s = source;
  const put = (key: 'title' | 'direction', value: string) => {
    const re = new RegExp(`^${key}\\b.*$`, 'm');
    if (re.test(s)) s = s.replace(re, `${key} ${value}`);
    else {
      // After a kind line (`kind er` stays first), else at the top.
      const kind = /^kind\s+\S+[^\n]*\n/.exec(s);
      s = kind ? `${kind[0]}${key} ${value}\n${s.slice(kind[0].length)}` : `${key} ${value}\n${s}`;
    }
  };
  if (opts.direction) put('direction', opts.direction);
  if (opts.title) put('title', JSON.stringify(opts.title));
  return s;
}

/** Whether an import produced anything to draw. */
export function isEmptyImport(res: ImportResult): boolean {
  const { diagram } = parse(res.source);
  return !diagram.nodes.length && !diagram.groups.length;
}

/** Folder names that say what's in them but not whose it is: "terraform" alone would clash across projects. */
const GENERIC_DIRS = /^(terraform|tf|infra|infrastructure|iac|k8s|kube|kubernetes|kubernetes-manifests|manifests|deploy|deployment|deployments|helm|helm-chart|helm-charts|chart|charts|compose|docker|ops|devops|migrations|migrate|sql|statemachines?|state-machines?|stepfunctions|workflows?)$/;

/**
 * A diagram name for an import, from the file or folder name ("infra/main.tf" → "infra"). A generic
 * folder name gets its parent in front as a folder: "microservices-demo/terraform" → "microservices-demo/terraform".
 */
export function suggestName(format: ImportFormat, path?: string, chart?: string): string {
  const clean = (x: string) =>
    x
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '');
  if (chart) return clean(chart) || `imported-${format}`;
  if (!path) return `imported-${format}`;
  const abs = resolve(path);
  const file = basename(abs);
  const inFolder = /^(main\.tf|compose\.ya?ml|docker-compose\.ya?ml|chart\.ya?ml)$/i.test(file) || /\.tf$/i.test(file);
  const dir = inFolder ? dirname(abs) : abs;
  // `order.asl.json` (Step Functions' convention) is "order".
  const base = clean(inFolder ? basename(dir) : file.replace(/\.[^.]+$/, '').replace(/\.asl$/i, ''));
  const parent = clean(basename(dirname(dir)));
  if (base && GENERIC_DIRS.test(base) && parent && (inFolder || !/\.[^./]+$/.test(file))) return `${parent}/${base}`;
  return base || `imported-${format}`;
}
