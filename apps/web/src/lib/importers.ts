/**
 * Import other diagram formats in the browser with core's interop module (no server needed, so it works in
 * local mode too): format detection from file names and content, running the importer, and a name to save as.
 */
import {
  toActivity,
  importDockerCompose,
  importDot,
  importDrawio,
  importKubernetes,
  importMermaid,
  importSql,
  importStepFunctions,
  importTerraform,
  type ImportResult,
  type SourceFile,
} from '@diagrammar/core';
import { baseName, normalizeDiagramName } from './util';

export type ImportFormat = 'mermaid' | 'dot' | 'drawio' | 'kubernetes' | 'compose' | 'terraform' | 'sql' | 'stepfunctions' | 'diagrammar';

export const FORMATS: Array<{ id: ImportFormat; label: string; ext: string }> = [
  { id: 'mermaid', label: 'Mermaid (flowchart, erDiagram, sequenceDiagram, classDiagram, stateDiagram, C4, mind map)', ext: '.mmd' },
  { id: 'drawio', label: 'draw.io', ext: '.drawio' },
  { id: 'dot', label: 'Graphviz DOT', ext: '.dot' },
  { id: 'kubernetes', label: 'Kubernetes YAML', ext: '.yaml' },
  { id: 'compose', label: 'Docker Compose', ext: 'compose.yml' },
  { id: 'terraform', label: 'Terraform', ext: '.tf' },
  { id: 'sql', label: 'SQL (CREATE TABLE)', ext: '.sql' },
  { id: 'stepfunctions', label: 'AWS Step Functions', ext: '.asl.json' },
  { id: 'diagrammar', label: 'Diagrammar', ext: '.dg' }, // also reads pre-rename .fd files
];

export const formatLabel = (f: ImportFormat) => FORMATS.find((x) => x.id === f)?.label ?? f;

/** What the file picker offers. */
export const ACCEPT = '.mmd,.mermaid,.dot,.gv,.drawio,.xml,.yaml,.yml,.json,.tf,.sql,.dg,.fd,.txt';

const isYaml = (p: string) => /\.ya?ml$/i.test(p);
const isComposeName = (p: string) => /(^|\/)(docker-)?compose(\.[\w-]+)?\.ya?ml$/i.test(p);

/**
 * Mermaid diagram types other than flowcharts (erDiagram imports as tables). The rest are detected as Mermaid so
 * the importer can say which ones import, rather than the dialog saying it can't tell the format.
 */
const MERMAID_OTHER =
  /^(sequenceDiagram|classDiagram(-v2)?|stateDiagram(-v2)?|erDiagram|journey|gantt|pie|quadrantChart|requirementDiagram|gitGraph|mindmap|timeline|sankey(-beta)?|xychart(-beta)?|block(-beta)?|packet(-beta)?|kanban|architecture(-beta)?|radar(-beta)?|C4(Context|Container|Component|Dynamic|Deployment))\b/;

/** How much of a text the SQL check reads (pg_dump preambles run long before the first CREATE TABLE). */
const SQL_SNIFF_CHARS = 200_000;
/** SQL DDL: a CREATE TABLE / ALTER TABLE statement at the start of a line. */
const SQL_DDL = /^\s*(create\s+(or\s+replace\s+)?((global|local)\s+)?(temp(orary)?\s+|unlogged\s+)?table|alter\s+table)\b/im;

/**
 * AWS Step Functions: Amazon States Language (`"StartAt"` and `"States"`, as JSON or YAML keys), or a SAM /
 * CloudFormation template that defines a state machine.
 */
const isStepFunctions = (t: string) =>
  /AWS::(StepFunctions|Serverless)::StateMachine\b/.test(t) || (/(^|[{,])\s*["']?StartAt["']?\s*:/m.test(t) && /(^|[{,])\s*["']?States["']?\s*:/m.test(t));

/** Detect a format from text alone (pasted content, or a file whose extension says nothing). */
export function sniffFormat(text: string): ImportFormat | null {
  // Windows line endings (a README copied on Windows, a .mmd saved with CRLF) must not defeat the line regexes.
  const t = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const head = t.slice(0, 4000);
  // SQL dumps (pg_dump, mysqldump) open with long preambles of SET, comments and functions: look further for DDL.
  const sqlHead = t.slice(0, SQL_SNIFF_CHARS);
  if (/<mxfile\b|<mxGraphModel\b/.test(head)) return 'drawio';
  // Mermaid: the first non-comment, non-front-matter line.
  const firstLine =
    t
      .replace(/^---\n[\s\S]*?\n---\n/, '')
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('%%')) ?? '';
  if (/^(flowchart|graph)(\s+(LR|RL|TB|TD|BT))?\s*;?$/i.test(firstLine) || /^(flowchart|graph)\s+(LR|RL|TB|TD|BT)\b/i.test(firstLine)) return 'mermaid';
  if (MERMAID_OTHER.test(firstLine)) return 'mermaid';
  if (/^\s*(strict\s+)?(di)?graph\b[^{\n]*\{/im.test(head) && !/^\s*(flowchart|graph)\s+(LR|RL|TB|TD|BT)/im.test(head)) return 'dot';
  if (/^\s*(resource|module|data|provider|variable|terraform)\s+("[^"]*"\s*)*\{/m.test(head)) return 'terraform';
  if (isStepFunctions(sqlHead)) return 'stepfunctions';
  if (/^\s*apiVersion\s*:/m.test(head) && /^\s*kind\s*:/m.test(head)) return 'kubernetes';
  if (/^services\s*:/m.test(head)) return 'compose';
  if (SQL_DDL.test(sqlHead)) return 'sql';
  if (/^\s*items\s*:/m.test(head) && /kind\s*:\s*List/.test(head)) return 'kubernetes';
  // A Diagrammar ER source starts `kind er` and may have only tables (no edges yet).
  if (/^\s*kind\s+[a-z][\w-]*\s*(#.*)?$/m.test(head) && !/^\s*kind\s*:/m.test(head)) return 'diagrammar';
  if (/^\s*(title|direction|theme|kind)\b/m.test(head) && /(->|--|=>|\.\.>|<->)/.test(head)) return 'diagrammar';
  if (/^\s*[\w.-]+\s*(->|=>|\.\.>|<->|--)\s*[\w.-]+/m.test(head)) return 'diagrammar';
  return null;
}

/**
 * An importer note that only says what was left out on purpose ("Skipped statements that don't define tables: …",
 * "Skipped 1 down migration…"): information, shown neutrally, not a warning about the conversion.
 */
export const isInfoNote = (note: string) => /^Skipped\b/.test(note);

/** Detect the format of one file from its name, then its content. */
export function detectFileFormat(file: SourceFile): ImportFormat | null {
  const p = file.path.toLowerCase();
  if (/\.(mmd|mermaid)$/.test(p)) return 'mermaid';
  if (/\.(dot|gv)$/.test(p)) return 'dot';
  if (/\.drawio(\.xml)?$/.test(p)) return 'drawio';
  if (/\.tf$/.test(p)) return 'terraform';
  if (/\.sql$/.test(p)) return 'sql';
  if (/\.(dg|fd)$/.test(p)) return 'diagrammar';
  if (isYaml(p)) {
    if (isComposeName(p)) return 'compose';
    const s = sniffFormat(file.content);
    return s === 'compose' || s === 'kubernetes' || s === 'stepfunctions' ? s : /^services\s*:/m.test(file.content) ? 'compose' : 'kubernetes';
  }
  return sniffFormat(file.content);
}

/** The format for a set of files: the most common detected one (ties go to the first file's). */
export function detectFormat(files: SourceFile[]): ImportFormat | null {
  const counts = new Map<ImportFormat, number>();
  let first: ImportFormat | null = null;
  for (const f of files) {
    const k = detectFileFormat(f);
    if (!k) continue;
    first ??= k;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  let best = first;
  for (const [k, n] of counts) if (best && n > (counts.get(best) ?? 0)) best = k;
  return best;
}

/** Formats whose importer takes several files at once. */
export const MULTI_FILE: ReadonlySet<ImportFormat> = new Set(['kubernetes', 'terraform', 'sql']);

/** draw.io page names, in order (an uncompressed or compressed `<diagram>` each). */
export function drawioPages(xml: string): string[] {
  const out: string[] = [];
  const re = /<diagram\b([^>]*)>/g;
  for (let m; (m = re.exec(xml)); ) {
    const name = /\bname="([^"]*)"/.exec(m[1])?.[1];
    out.push(name ? name.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"') : `Page ${out.length + 1}`);
  }
  return out;
}

export interface ImportOptions {
  /** draw.io page index. */
  page?: number;
  /** Mermaid, DOT, draw.io: import as an activity diagram, top-level subgraphs as swimlanes. */
  kind?: 'activity';
}

/** Formats whose groups can become swimlanes (ImportOptions.kind). */
export const LANE_FORMATS: ReadonlySet<ImportFormat> = new Set(['mermaid', 'dot', 'drawio']);

/** Run the importer for a format. Never throws: problems come back as warnings. */
export async function runImport(format: ImportFormat, files: SourceFile[], opts: ImportOptions = {}): Promise<ImportResult> {
  const usable = files.filter((f) => f.content.trim());
  if (!usable.length) return { source: '', warnings: ['Nothing to import yet: paste some text or choose a file.'] };
  const warnings: string[] = [];
  let pick = usable;
  if (!MULTI_FILE.has(format) && usable.length > 1) {
    // Single-file formats: the first file of that format.
    const match = usable.find((f) => detectFileFormat(f) === format) ?? usable[0];
    pick = [match];
    warnings.push(`${formatLabel(format)} imports one file at a time; used ${match.path}.`);
  }
  const text = pick[0].content;
  let res: ImportResult;
  try {
    switch (format) {
      case 'mermaid':
        res = importMermaid(text, { activity: opts.kind === 'activity' });
        break;
      case 'dot':
        res = importDot(text);
        break;
      case 'drawio':
        res = await importDrawio(text, opts.page !== undefined ? { page: opts.page } : {});
        // The dialog offers a page picker instead of the API's advice.
        res = { ...res, warnings: res.warnings.filter((w) => !/^The file has \d+ pages/.test(w)) };
        break;
      case 'kubernetes':
        res = importKubernetes(pick);
        break;
      case 'compose':
        res = importDockerCompose(text);
        break;
      case 'terraform':
        res = importTerraform(pick);
        break;
      case 'sql':
        res = importSql(pick);
        break;
      case 'stepfunctions':
        res = importStepFunctions(text);
        break;
      case 'diagrammar':
        res = { source: text.endsWith('\n') ? text : text + '\n', warnings: [] };
        break;
    }
    if (opts.kind === 'activity' && LANE_FORMATS.has(format)) res = toActivity(res);
  } catch (e) {
    res = { source: '', warnings: [`Could not import: ${(e as Error).message}`] };
  }
  return { source: res.source, warnings: [...warnings, ...res.warnings] };
}

/**
 * A SQL migration's file name (without .sql) says nothing about the schema: `001_create_users.up`, `V1__init`,
 * `V2_1__add_orders`, `20240101120000_x`, or a bare `migration` / `schema` / `init`.
 */
export const isMigrationName = (stem: string) => /^(\d+_[\w-]+(\.(up|down))?|V\d+(?:[._]\d+)*__[\w.-]+|migrations?|schema|init)$/i.test(stem);

/** A diagram name for an import: the file's name (or the diagram's title), unused in the workspace. */
export function suggestImportName(files: SourceFile[], source: string, existing: string[], format: ImportFormat | null): string {
  const named = files.find((f) => f.path && f.path !== 'pasted');
  let stem = '';
  if (named) {
    const b = baseName(named.path).replace(/\.(drawio\.xml|asl\.json|asl\.ya?ml|[a-z0-9]+)$/i, '');
    // Generic file names say little: prefer the diagram's title.
    if (!/^(main|index|docker-compose|compose|deployment|manifest|diagram|untitled)$/i.test(b) && !(format === 'sql' && isMigrationName(b))) stem = b;
  }
  if (!stem) {
    const title = /^title\s+"([^"]+)"/m.exec(source)?.[1];
    if (title && !/^(Terraform infrastructure)$/.test(title)) stem = title.replace(/^Kubernetes:\s*/, 'k8s-');
  }
  if (!stem) stem = format === 'kubernetes' ? 'kubernetes' : format === 'terraform' ? 'terraform' : format === 'compose' ? 'compose' : format === 'sql' ? 'schema' : format === 'stepfunctions' ? 'state-machine' : 'imported';
  const base = normalizeDiagramName(stem.replace(/\//g, '-')).slice(0, 60) || 'imported';
  let n = base;
  for (let i = 2; existing.includes(n); i++) n = `${base}-${i}`;
  return n;
}

/** Read browser File objects as SourceFiles (relative paths kept for folder drops and directory picks). */
export async function readFiles(list: Iterable<File & { relPath?: string }>): Promise<SourceFile[]> {
  const out: SourceFile[] = [];
  for (const f of list) {
    const path = f.relPath || (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name;
    out.push({ path, content: await f.text() });
  }
  return out;
}

/**
 * Files with an extension we can import (used to filter folder drops). Of JSON files only `.asl.json` (Step
 * Functions): a folder's other JSON (package.json, tsconfig, lock files) would only add noise.
 */
export const importable = (path: string) => /\.(mmd|mermaid|dot|gv|drawio|xml|ya?ml|asl\.json|tf|sql|dg|fd)$/i.test(path);

/** Files from a drop, walking dropped folders (e.g. a Terraform module tree). */
export async function filesFromDrop(dt: DataTransfer): Promise<SourceFile[]> {
  const entries = [...dt.items].map((i) => (i.kind === 'file' ? i.webkitGetAsEntry() : null)).filter((e): e is FileSystemEntry => !!e);
  if (!entries.length || entries.every((e) => e.isFile)) return readFiles([...dt.files]);
  const files: Array<File & { relPath?: string }> = [];
  const walk = async (e: FileSystemEntry, depth: number): Promise<void> => {
    if (files.length > 200 || depth > 8) return;
    if (e.isFile) {
      if (!importable(e.name)) return;
      const f = await new Promise<File>((res, rej) => (e as FileSystemFileEntry).file(res, rej));
      files.push(Object.assign(f, { relPath: e.fullPath.replace(/^\//, '') }));
    } else if (e.isDirectory && !/^(\.|node_modules$)/.test(e.name)) {
      const reader = (e as FileSystemDirectoryEntry).createReader();
      for (;;) {
        const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const c of batch) await walk(c, depth + 1);
      }
    }
  };
  for (const e of entries) await walk(e, 0);
  return readFiles(files);
}

/** A drag carries files (not text or an element dragged inside the page). */
export const dragHasFiles = (dt: DataTransfer | null) => !!dt && [...dt.types].includes('Files');
