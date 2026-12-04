import { lstat, mkdir, realpath, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import * as z from 'zod';
import {
  ARROWS,
  DIAGRAM_KINDS,
  EXAMPLES,
  EditError,
  KIND_GUIDES,
  SYNTAX_GUIDE,
  THEMES,
  applyEdit,
  applyEdits,
  describe,
  isDiagramKind,
  formatDiagnostics,
  sequenceNudge,
  parse,
  type ArrowOp,
  type Box,
  type Diagnostic,
  type Diagram,
  type EditOp,
  type Layout,
} from '@diagrammar/core';
import type { AgentActivity } from './activity.js';
import { ConflictError, ExistsError, DiagrammarError, NotFoundError } from './errors.js';
import { DATA_DIRS } from './names.js';
import { defaultIcons, type IconRegistry } from './icons.js';
import { packageVersion } from './paths.js';
import { FORMAT_LABEL, IMPORT_FORMATS, IMPORT_LIMITS, ImportError, checkImportKind, convertImport, defaultReadRoots, helmTemplate, isEmptyImport, phraseWarning, readImportPath, suggestName, type ImportFormat } from './importing.js';
import { EXPORT_FORMATS, exportSource, formatFromPath, renderDiagram, type ExportFormat } from './rendering.js';
import { svgSize, svgToPng } from './png.js';
import { normalizeName, summarizeChange, type DiagramStore } from './store.js';

export interface McpOptions {
  /** Base URL of the editor (e.g. http://127.0.0.1:5178); links are `${editorUrl}/d/<name>`. Omit when no editor runs. */
  editorUrl?: string | (() => string | undefined);
  icons?: IconRegistry;
  /** Folder relative export paths resolve against (default process.cwd()). */
  cwd?: string;
  /**
   * Extra folders import_diagram may read (--allow-read). It always may read cwd (unless that's / or the
   * home folder) and the workspace; paths are checked after following symlinks.
   */
  allowRead?: string[];
  /**
   * Extra folders export_diagram may write (--allow-write). Like reads, writes always may go to cwd (unless
   * that's / or the home folder), the workspace and the --allow-read folders, after following symlinks.
   */
  allowWrite?: string[];
  /** Where to record which agent called which tool (the editor's agent presence). */
  activity?: AgentActivity;
  /**
   * How long a tool that renders waits for AWS or Google Cloud icons that are downloading (first use) before it
   * answers with placeholders and a notice (default 20 s; the download carries on, and later renders have them).
   */
  iconWaitMs?: number;
  /** The transport this server is connected to, for `activity` (default "stdio"). */
  transport?: 'stdio' | 'http';
}

/** Longest side of images returned to agents: big enough to read labels, small enough for their context. */
const IMAGE_MAX = 1568;

export const SERVER_INSTRUCTIONS = `Diagrammar makes diagrams (architecture, cloud infrastructure, flowcharts, data flows, sequence diagrams of who calls whom) from short text files (.dg) that render to clean auto-laid-out images and that people also edit in a live editor.

How to diagram with Diagrammar:
1. Call diagram_syntax once to learn the language (it's small) and pick the diagram's kind from its table (graph is the default); pass kind for another kind's statements, example: "aws-serverless" etc. to see full examples.
2. Use search_icons for icons — the official AWS, Azure, Google Cloud and Kubernetes architecture icons (aws:lambda, azure:functions, gcp:cloud-run, k8s:pod) and product logos (logos:postgresql) — never guess icon names.
3. create_diagram with a descriptive name ("payments/checkout-flow"). It returns errors with line numbers and hints (fix them and call again), a structure summary, the editor link, and a PNG: look at it and fix what reads badly.
4. For changes, prefer edit_diagram (structured operations): it keeps a person's layout, comments and formatting. Call read_diagram first when a person may have edited the diagram.
5. Give the user the editor link; export_diagram writes svg/png/drawio/mermaid/excalidraw files.
To diagram something that already exists, import it instead of retyping it: import_diagram from: "terraform" path: "./infra" (also kubernetes manifests, helm charts, docker compose, sql DDL or migrations for a database schema, stepfunctions (ASL or SAM/CloudFormation) for a state machine, mermaid flowcharts, erDiagrams, sequenceDiagrams, classDiagrams and stateDiagrams, dot, drawio), then look at the image and tidy it with edit_diagram (shorter labels, drop noise, regroup).
Never remove the "layout { }" block: it holds positions a person dragged into place.`;

// ---------------------------------------------------------------------------
// Text helpers
// ---------------------------------------------------------------------------

/** Source with line numbers, for agents to refer to diagnostics. */
export function numbered(source: string, from = 1, to = Infinity): string {
  const lines = source.split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  const width = String(lines.length).length;
  const out: string[] = [];
  for (let i = Math.max(1, from); i <= Math.min(lines.length, to); i++) out.push(`${String(i).padStart(width + 2)} | ${lines[i - 1]}`);
  return out.join('\n');
}

/** Diagnostics formatted with core's formatDiagnostics, each followed by the offending line. */
export function formatDiagnosticsWithSource(diags: Diagnostic[], source: string): string {
  if (!diags.length) return 'none';
  const lines = source.split('\n');
  return diags
    .map((d) => {
      const text = formatDiagnostics([d]);
      const line = lines[d.line - 1];
      return line !== undefined && line.trim() ? `${text}\n    > ${d.line} | ${line}` : text;
    })
    .join('\n');
}

/** core's describe(), minus the redundant "icon, icon x" for icon nodes. */
function summary(d: Diagram): string {
  return describe(d).replace(/\(icon, icon /g, '(icon ');
}

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function stats(d: Diagram) {
  if (d.kind === 'sequence') return `${plural(d.nodes.length, 'participant')}, ${plural(d.edges.length, 'message')}${d.groups.length ? `, ${d.groups.length} box${d.groups.length === 1 ? '' : 'es'}` : ''}`;
  if (d.kind === 'mindmap') return plural(d.nodes.length, 'topic');
  return `${plural(d.nodes.length, 'node')}, ${plural(d.edges.length, 'edge')}, ${plural(d.groups.length, 'group')}`;
}

function errorsOf(diags: Diagnostic[]) {
  return diags.filter((d) => d.severity === 'error');
}

/**
 * Pinned nodes (positions a person dragged into place) that now sit on top of other nodes or inside a
 * group they don't belong to. Automatic layout never overlaps, so only pins cause this, and an agent
 * can see it in the image but is told to leave the layout block alone: name it and the way out.
 */
export function pinnedOverlaps(diagram: Diagram, layout: Layout): string[] {
  const pinned = Object.keys(diagram.positions).filter((id) => layout.nodes[id]);
  if (!pinned.length) return [];
  const hit = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const parentOf = new Map<string, string | null>([...diagram.nodes, ...diagram.groups].map((x) => [x.id, x.parent]));
  const ancestors = (id: string) => {
    const out = new Set<string>();
    for (let p = parentOf.get(id); p; p = parentOf.get(p)) out.add(p);
    return out;
  };
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of pinned) {
    const box = layout.nodes[id];
    const nodes = Object.entries(layout.nodes)
      .filter(([other, b]) => other !== id && hit(box, b) && !seen.has(`${other}|${id}`))
      .map(([other]) => other);
    nodes.forEach((o) => seen.add(`${id}|${o}`));
    const mine = ancestors(id);
    const groups = Object.entries(layout.groups)
      .filter(([g, b]) => !mine.has(g) && hit(box, b))
      .map(([g]) => g)
      // Only the innermost foreign group is worth naming.
      .filter((g, _, all) => !all.some((o) => o !== g && ancestors(o).has(g)));
    const what = [...nodes.map((n) => `node ${n}`), ...groups.map((g) => `group ${g}`)];
    if (what.length) out.push(`${id} overlaps ${what.join(', ')}`);
  }
  return out;
}

/** A compact line diff (LCS) of two sources, for confirming what an edit changed. */
export function lineDiff(a: string, b: string, maxLines = 30): string {
  const x = a.split('\n');
  const y = b.split('\n');
  if (x.length * y.length > 4_000_000) return '(diff too large to show)';
  const n = x.length;
  const m = y.length;
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = x[i] === y[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: string[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) {
      i++;
      j++;
    } else if (i < n && (j >= m || dp[i + 1][j] >= dp[i][j + 1])) {
      out.push(`- ${String(i + 1).padStart(3)} | ${x[i]}`);
      i++;
    } else {
      out.push(`+ ${String(j + 1).padStart(3)} | ${y[j]}`);
      j++;
    }
  }
  if (!out.length) return '(no line changes)';
  return out.length > maxLines ? [...out.slice(0, maxLines), `… ${out.length - maxLines} more changed lines`].join('\n') : out.join('\n');
}

function relativeTime(iso: string): string {
  const s = Math.round((Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

const AUTHOR_LABEL = { user: 'a person in the editor', agent: 'an agent', external: 'another program (a text editor, git, or another process)' };

// ---------------------------------------------------------------------------
// Export targets
// ---------------------------------------------------------------------------

/** File extensions export_diagram may write for each format (the first is the default). */
export const EXPORT_EXTENSIONS: Record<ExportFormat, string[]> = {
  svg: ['.svg'],
  png: ['.png'],
  drawio: ['.drawio', '.drawio.xml', '.dio'],
  mermaid: ['.mmd', '.mermaid'],
  excalidraw: ['.excalidraw', '.excalidraw.json'],
};

const ALL_EXPORT_EXTENSIONS = Object.values(EXPORT_EXTENSIONS)
  .flat()
  .map((e) => `"${e}"`)
  .join(', ');

function isInside(child: string, parent: string) {
  return child === parent || child.startsWith(parent.endsWith(sep) ? parent : parent + sep);
}

/** The nearest existing ancestor's real path, with the rest of the path appended (resolves symlinked folders). */
async function realTarget(p: string): Promise<string> {
  const rest: string[] = [];
  let cur = p;
  for (;;) {
    try {
      return join(await realpath(cur), ...rest.reverse());
    } catch {
      const parent = dirname(cur);
      if (parent === cur) return p;
      rest.push(basename(cur));
      cur = parent;
    }
  }
}

/**
 * Where export_diagram may write. Arguments come from a model (and possibly a prompt injection), so the
 * file must carry an export extension that matches the format: it can only ever create or replace
 * .svg/.png/.drawio/.mmd/.excalidraw files, never a diagram's source, the history folder, a dotfile or a script,
 * and never through a symlink. With `roots` (MCP), the file must also land inside one of them, after following
 * symlinks, and not in a hidden folder below it (.git, .ssh…); the CLI passes no roots.
 */
export async function resolveExportTarget(
  path: string,
  format: ExportFormat | undefined,
  diagramName: string,
  opts: { cwd: string; workspace: string; roots?: string[] },
): Promise<{ target: string; format: ExportFormat; replaced: boolean } | { error: string }> {
  if (!path.trim()) return { error: 'Pass a path, e.g. "docs/architecture.svg" or "docs/" for a folder.' };
  let target = isAbsolute(path) ? path : resolve(opts.cwd, path);
  const isDir = /[\\/]$/.test(path) || (await stat(target).then((s) => s.isDirectory()).catch(() => false));
  if (isDir) {
    format ??= 'svg';
    target = join(target, `${basename(diagramName)}${EXPORT_EXTENSIONS[format][0]}`);
  } else {
    const fromPath = formatFromPath(target);
    if (fromPath && format && fromPath !== format) {
      return { error: `"${path}" has a ${fromPath} extension but format is "${format}". Use a ${EXPORT_EXTENSIONS[format].join(' or ')} file, or drop format.` };
    }
    if (!fromPath) {
      if (!format) return { error: `Can't tell the format from "${path}". Pass format (${EXPORT_FORMATS.join(', ')}) or use an extension: .svg, .png, .drawio, .mmd, .excalidraw.` };
      if (extname(target)) {
        return { error: `export_diagram only writes ${ALL_EXPORT_EXTENSIONS} files; "${path}" isn't one. Use e.g. "${path.replace(/\.[^./\\]*$/, '')}${EXPORT_EXTENSIONS[format][0]}".` };
      }
      target += EXPORT_EXTENSIONS[format][0];
    }
    format ??= fromPath!;
  }
  const real = await realTarget(target);
  const ws = await realTarget(opts.workspace);
  const internal = DATA_DIRS.map((d) => join(ws, d)).find((d) => isInside(real, d));
  if (internal) return { error: `"${path}" is inside Diagrammar's own history folder (${internal}). Export somewhere else, e.g. "docs/".` };
  if (opts.roots) {
    const roots = await Promise.all(opts.roots.map(realTarget));
    const root = roots.filter((r) => isInside(real, r)).sort((a, b) => b.length - a.length)[0];
    if (!root) {
      return {
        error: `"${path}" is outside the folders this server may write (${opts.roots.join(', ')}). Export to a path inside ${opts.roots.length === 1 ? 'that folder' : 'one of them'}, e.g. "docs/${basename(target)}". To let the server write another folder, add --allow-write <folder> to its command (e.g. diagrammar mcp --allow-write ~/src/site/assets), or export from a shell with diagrammar export.`,
      };
    }
    const hidden = relative(root, dirname(real)).split(sep).find((seg) => seg.startsWith('.'));
    if (hidden) return { error: `"${path}" is in a hidden folder (${hidden}); export_diagram doesn't write there. Pick a visible folder such as "docs/", or add that folder itself with --allow-write.` };
  }
  const existing = await lstat(target).catch(() => undefined);
  if (existing?.isSymbolicLink()) return { error: `"${path}" is a symbolic link; export_diagram won't write through links. Pick another file name.` };
  if (existing && !existing.isFile()) return { error: `"${path}" exists and isn't a regular file. Pick another file name.` };
  return { target, format, replaced: !!existing };
}

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

const attrValue = z.union([z.string(), z.number(), z.boolean()]);
const attrs = z
  .record(z.string(), attrValue)
  .describe('Attributes, e.g. {"shape": "cylinder", "color": "green"} or {"icon": "aws:lambda"}. Same keys as in the [key: value] syntax.');
const attrPatch = z
  .record(z.string(), z.union([attrValue, z.null()]))
  .describe('Attributes to change; null removes one. e.g. {"color": "red", "icon": null}');
const nodeId = z.string().describe('Node id, e.g. "order_db"');
const diagramName = z.string().describe('Diagram name as list_diagrams shows it, e.g. "aws/serverless-api"');
const arrowOp = z.enum(ARROWS as [ArrowOp, ...ArrowOp[]]);

/** Where a sequence diagram's message, note or frame goes (add_edge, move_edge, add_note, add_frame). */
const place = {
  after: z.string().optional().describe('Sequence diagrams: put it right after this message ("from->to"), frame (alt1) or note (note1)'),
  before: z.string().optional().describe('Sequence diagrams: put it right before this message, frame or note'),
  index: z.number().int().min(0).optional().describe('Sequence diagrams: the position it gets among the messages, 0 = first, as describe numbers them ([0], [1]…); past the end appends'),
  in: z.string().optional().describe('Sequence diagrams: append it inside this frame (its last section)'),
  section: z.number().int().min(0).optional().describe('With in: the frame section to append to, 0 = the first'),
};
const frameOp = z.enum(['alt', 'opt', 'loop', 'par', 'break', 'critical']);
const notePosition = z.enum(['over', 'left of', 'right of']);
const participants = z.union([z.string(), z.array(z.string())]).describe('Participant id(s); "over" takes one or more, "left of"/"right of" one');

export const editOpSchema = z.discriminatedUnion('op', [
  z
    .object({
      op: z.literal('add_node'),
      id: nodeId,
      label: z.string().optional().describe('Display text (defaults to the id); \\n breaks the line'),
      group: z.string().nullable().optional().describe('Id of the group to put it in; omit for top level'),
      lane: z.string().nullable().optional().describe('Activity diagrams: id of the lane to put the step in (same as group)'),
      attrs: attrs.optional(),
      parent: z.string().nullable().optional().describe('Mind maps only: the topic to add it under (omit for a branch of the central topic)'),
    })
    .describe(
      'Add a node, e.g. {"op":"add_node","id":"cache","label":"Redis","group":"data","attrs":{"shape":"cylinder","color":"red"}}. C4: attrs {"c4":"container","tech":"Go","description":"..."}. Mind map: {"op":"add_node","id":"press","label":"Press kit","parent":"marketing"} adds a topic line under its parent',
    ),
  z
    .object({
      op: z.literal('update_node'),
      id: nodeId,
      label: z.string().optional(),
      attrs: attrPatch.optional(),
      group: z.string().nullable().optional().describe('Move into this group (null = top level)'),
      parent: z.string().nullable().optional().describe('Mind maps only: move the topic, with its subtopics, under this topic'),
      lane: z.string().nullable().optional().describe('Activity diagrams: move the step into this lane (same as group)'),
    })
    .describe('Change a node\'s label, attributes or group, e.g. {"op":"update_node","id":"api","label":"API v2","attrs":{"color":"blue"}}; in a mind map, parent moves a topic'),
  z.object({ op: z.literal('remove_node'), id: nodeId }).describe('Remove a node and the edges touching it (in a mind map: the topic and everything under it)'),
  z
    .object({ op: z.literal('rename_node'), id: nodeId, newId: z.string() })
    .describe('Change a node\'s id everywhere (edges, layout) — the label is separate, use update_node for that'),
  z
    .object({
      op: z.literal('add_edge'),
      from: z.string().describe('Node or group id, or "table.column" for a row of a table; "[*]" (start) in a state machine'),
      to: z.string().describe('Node or group id, or "table.column"; "[*]" (final state) in a state machine'),
      label: z.string().optional(),
      arrow: arrowOp.optional().describe('Arrow kind: -> (default), ..> dashed, => thick; <-> <..> <=> both ways; <- <.. reversed; -- .. == no head (solid, dashed, thick)'),
      attrs: attrs.optional(),
      group: z.string().nullable().optional().describe('State machines: write the transition inside this group (composite state), so "[*]" is its own start or end'),
      ...place,
    })
    .describe(
      'Connect two nodes (or groups), e.g. {"op":"add_edge","from":"api","to":"cache","label":"reads","arrow":"..>"}; in an ER diagram a foreign key: {"op":"add_edge","from":"orders.user_id","to":"users.id"} (attrs.card "1:1" etc. for another cardinality). In a class diagram a relationship: {"op":"add_edge","from":"Circle","to":"Shape","attrs":{"rel":"extends"}} (rel: extends, implements, composes, aggregates, depends, associates; attrs.from/to are end multiplicities like "1", "0..*"). In a state machine a transition: {"op":"add_edge","from":"[*]","to":"idle"}, {"op":"add_edge","from":"running","to":"failed","label":"error [retries > 3] / alert"}. In a sequence diagram this is a message, added at the end unless a place is given: {"op":"add_edge","from":"api","to":"db","label":"SELECT","after":"user->api","attrs":{"activate":true}}',
    ),
  z
    .object({
      op: z.literal('update_edge'),
      id: z.string().describe('Edge id "from->to" ("from->to#2" for the second edge between the same pair)'),
      label: z.string().nullable().optional().describe('New label; null removes it'),
      arrow: arrowOp.optional().describe('New arrow kind, as in add_edge'),
      attrs: attrPatch.optional(),
    })
    .describe(
      'Change an edge, e.g. {"op":"update_edge","id":"api->db","label":"SQL","attrs":{"style":"dashed"}}. Sequence diagrams: message flags are attrs set to true (null removes): activate, deactivate, async, create, destroy',
    ),
  z.object({ op: z.literal('remove_edge'), id: z.string().describe('Edge id "from->to"') }).describe('Remove one edge'),
  z
    .object({
      op: z.literal('add_group'),
      id: z.string(),
      label: z.string().optional(),
      parent: z.string().nullable().optional().describe('Id of the enclosing group, for nesting (default: the group its members are all in; null for top level)'),
      attrs: attrs.optional(),
      members: z.array(z.string()).optional().describe('Ids of existing nodes to move into the new group'),
    })
    .describe('Add a group (boundary), e.g. {"op":"add_group","id":"vpc","label":"VPC","attrs":{"color":"orange"},"members":["api","db"]}'),
  z
    .object({
      op: z.literal('update_group'),
      id: z.string(),
      label: z.string().optional(),
      attrs: attrPatch.optional(),
      parent: z.string().nullable().optional(),
    })
    .describe('Change a group\'s label, attributes or parent'),
  z
    .object({ op: z.literal('remove_group'), id: z.string(), keepMembers: z.boolean().optional().describe('true (recommended) keeps its nodes, moving them out; false deletes them too') })
    .describe('Remove a group'),
  z
    .object({
      op: z.literal('add_lane'),
      id: z.string(),
      label: z.string().optional(),
      attrs: attrs.optional(),
      members: z.array(z.string()).optional().describe('Ids of existing steps to move into the new lane'),
    })
    .describe('Activity diagrams: add a swimlane (after the others), e.g. {"op":"add_lane","id":"legal","label":"Legal","members":["review"]}'),
  z
    .object({ op: z.literal('update_lane'), id: z.string(), label: z.string().optional(), attrs: attrPatch.optional() })
    .describe('Activity diagrams: rename or recolor a lane'),
  z
    .object({ op: z.literal('remove_lane'), id: z.string(), keepMembers: z.boolean().optional().describe('true (default) keeps its steps but leaves them outside every lane (move them first with update_node {id, lane}); false deletes them too') })
    .describe('Activity diagrams: remove a lane'),
  z
    .object({ op: z.literal('set'), key: z.enum(['kind', 'title', 'direction', 'theme', 'spacing', 'autonumber', 'mirror']), value: z.union([z.string(), z.number(), z.null()]) })
    .describe(
      `Set a directive, e.g. {"op":"set","key":"direction","value":"down"}. theme: ${THEMES.join(' | ')}; null removes it. Sequence diagrams: autonumber "on" or a start number, mirror "on" | "off" | "auto"`,
    ),
  z
    .object({
      op: z.literal('add_row'),
      table: z.string().describe('Table (node) id; a node without a body gets one. In a class diagram the class, in a state machine the state'),
      name: z.string().describe('Column name, e.g. "user_id". Class diagrams: the member\'s name ("area"), or the whole member as written ("+area(r: number): number"); state machines: the activity line ("entry / start timer")'),
      type: z.string().optional().describe('Column type as written, e.g. "uuid", "varchar(255)", "timestamptz"; a class member\'s type (a method\'s return type)'),
      pk: z.boolean().optional().describe('Primary key'),
      fk: z.boolean().optional().describe('Foreign key (then add the relationship: add_edge from "table.col" to "other.id")'),
      unique: z.boolean().optional(),
      nullable: z.boolean().optional(),
      note: z.string().optional().describe('Short comment shown under the row'),
      visibility: z.enum(['+', '-', '#', '~']).optional().describe('Class member visibility: + public, - private, # protected, ~ package'),
      params: z.string().optional().describe('Class members: makes it a method; its parameters as written, "" for none (e.g. "id: string, force: boolean")'),
      static: z.boolean().optional().describe('Class members: static (drawn underlined)'),
      abstract: z.boolean().optional().describe('Class members: abstract (drawn in italics)'),
      after: z.string().optional().describe('Insert after this row (default: last)'),
    })
    .describe(
      'Add a row (column) to a table, e.g. {"op":"add_row","table":"orders","name":"user_id","type":"uuid","fk":true}; a member to a class, e.g. {"op":"add_row","table":"Circle","name":"area","params":"","type":"number","visibility":"+"}; an activity to a state, e.g. {"op":"add_row","table":"running","name":"entry / start timer"}',
    ),
  z
    .object({
      op: z.literal('update_row'),
      table: z.string(),
      name: z.string().describe('The row to change'),
      newName: z.string().optional().describe('Rename it; edges at "table.row" follow'),
      type: z.string().nullable().optional().describe('New type; null removes it'),
      pk: z.boolean().optional(),
      fk: z.boolean().optional(),
      unique: z.boolean().optional(),
      nullable: z.boolean().optional(),
      note: z.string().nullable().optional().describe('New note; null removes it'),
      visibility: z.enum(['+', '-', '#', '~']).nullable().optional().describe('Class members: new visibility; null removes it'),
      params: z.string().nullable().optional().describe('Class members: new parameters ("" for none); null turns a method into a field'),
      static: z.boolean().optional(),
      abstract: z.boolean().optional(),
    })
    .describe('Change a table row or class member; fields left out stay, e.g. {"op":"update_row","table":"users","name":"email","unique":true,"nullable":false}, {"op":"update_row","table":"Circle","name":"radius","visibility":"-","type":"number"}'),
  z
    .object({ op: z.literal('remove_row'), table: z.string(), name: z.string() })
    .describe('Remove a table row and the edges at it'),
  z
    .object({ op: z.literal('move'), id: nodeId, x: z.number(), y: z.number() })
    .describe('Pin a node at x, y (top-left, px) in the layout block. Rarely needed: layout is automatic (not in activity diagrams, which have no pins)'),
  z
    .object({ op: z.literal('unpin'), ids: z.array(z.string()).optional().describe('Nodes to return to automatic layout; omit for all') })
    .describe('Remove pinned positions. Only when the user asks to re-layout'),
  z
    .object({ op: z.literal('move_edge'), id: z.string().describe('Message id "from->to" ("#2" for a repeat)'), ...place })
    .describe('Sequence diagrams: move a message to another place in the flow, e.g. {"op":"move_edge","id":"db->api","after":"api->db"} or {"op":"move_edge","id":"api->user","in":"alt1","section":1}'),
  z
    .object({
      op: z.literal('reorder_node'),
      id: z.string().describe('Participant (or group/box) to move'),
      before: z.string().optional().describe('Put it left of this participant or box'),
      after: z.string().optional().describe('Put it right of this participant or box'),
    })
    .describe('Sequence diagrams: move a participant left or right (rewrites the declaration order), e.g. {"op":"reorder_node","id":"cache","after":"api"}'),
  z
    .object({
      op: z.literal('add_frame'),
      frame: frameOp.describe('alt (alternatives), opt (optional), loop, par (parallel), break, critical'),
      label: z.string().optional().describe('The guard / condition, drawn as [label]'),
      id: z.string().optional().describe('Optional id; else the frame is alt1, loop1… by line order'),
      around: z.array(z.string()).optional().describe('[first, last]: the message (frame, note) ids to wrap, in one frame or the top level'),
      attrs: attrs.optional(),
      ...place,
    })
    .describe('Sequence diagrams: wrap messages in a frame, e.g. {"op":"add_frame","frame":"loop","label":"every 5s","around":["api->stripe","stripe->api"]}; without around an empty frame goes at the place'),
  z
    .object({ op: z.literal('update_frame'), id: z.string(), frame: frameOp.optional(), label: z.string().nullable().optional(), attrs: attrPatch.optional() })
    .describe('Sequence diagrams: change a frame\'s operator, guard label or color, e.g. {"op":"update_frame","id":"alt1","label":"card ok"}'),
  z
    .object({ op: z.literal('remove_frame'), id: z.string(), keepMessages: z.boolean().optional().describe('true (default) keeps its messages in place; false removes them too') })
    .describe('Sequence diagrams: remove a frame'),
  z
    .object({
      op: z.literal('add_branch'),
      frame: z.string().describe('Frame id'),
      label: z.string().optional().describe('The new section\'s guard, e.g. "declined"'),
      before: z.string().optional().describe('The message (note, inner frame) in this frame that starts the new section; omit for an empty section at the end'),
    })
    .describe('Sequence diagrams: add a section to a frame (} else … { for alt, } and for par, } option for critical), e.g. {"op":"add_branch","frame":"alt1","label":"declined","before":"api->user"}'),
  z
    .object({ op: z.literal('remove_branch'), frame: z.string(), section: z.number().int().min(1).describe('The section whose divider goes, counted from 0 as in add_edge: 1 = the first "} else"') })
    .describe('Sequence diagrams: remove a frame section divider; its messages join the section before'),
  z
    .object({ op: z.literal('add_note'), participants, position: notePosition.optional().describe('over (default), left of, right of'), text: z.string(), attrs: attrs.optional(), ...place })
    .describe('Sequence diagrams: add a note, e.g. {"op":"add_note","participants":["api","db"],"text":"one transaction","after":"api->db"}'),
  z
    .object({ op: z.literal('update_note'), id: z.string().describe('note1, note2… in line order'), text: z.string().optional(), position: notePosition.optional(), participants: participants.optional(), attrs: attrPatch.optional() })
    .describe('Sequence diagrams: change a note'),
  z.object({ op: z.literal('remove_note'), id: z.string() }).describe('Sequence diagrams: remove a note'),
]);

type EditOpInput = z.infer<typeof editOpSchema>;

function stringifyAttrs<T extends Record<string, string | number | boolean | null> | undefined>(a: T) {
  if (!a) return undefined;
  const out: Record<string, string | null> = {};
  for (const [k, v] of Object.entries(a)) out[k] = v === null ? null : String(v);
  return out;
}

/**
 * Labels are display text, but agents write them the way the language does: `\n` (a backslash and an n) for a line
 * break, as in `api: "API\nGateway"`. Turn that into the newline it means, so it isn't printed as a literal `\n`.
 */
export function labelText<T extends string | null | undefined>(label: T): T {
  return (typeof label === 'string' ? label.replace(/\\n/g, '\n') : label) as T;
}

/** Convert validated tool input to core's EditOp (attribute values become strings, `\n` in labels a line break). */
export function toEditOp(op: EditOpInput): EditOp {
  switch (op.op) {
    case 'add_node':
    case 'add_edge':
    case 'add_group':
    case 'add_frame':
    case 'add_lane':
      return { ...op, ...('label' in op ? { label: labelText(op.label) } : {}), attrs: stringifyAttrs(op.attrs) as Record<string, string> | undefined } as EditOp;
    case 'update_node':
    case 'update_edge':
    case 'update_group':
    case 'update_frame':
    case 'update_lane':
      return { ...op, ...('label' in op ? { label: labelText(op.label) } : {}), attrs: stringifyAttrs(op.attrs) } as EditOp;
    case 'set':
      return { op: 'set', key: op.key, value: op.value === null ? null : String(op.value) };
    case 'add_branch':
      return { ...op, label: labelText(op.label) } as EditOp;
    case 'add_note':
    case 'update_note':
      return { ...op, ...(op.text !== undefined ? { text: labelText(op.text) } : {}), attrs: stringifyAttrs(op.attrs) } as EditOp;
    default:
      return op as EditOp;
  }
}

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------

type ToolContent = CallToolResult['content'];

function fail(text: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text }] };
}

function errorResult(e: unknown): CallToolResult {
  if (e instanceof DiagrammarError) return fail(`${e.message}.\nHint: ${e.hint}`);
  if (e instanceof EditError) return fail(`Edit failed: ${e.message}${e.hint ? `\nHint: ${e.hint}` : ''}`);
  if (e instanceof z.ZodError) return fail(`Invalid arguments: ${e.message}`);
  return fail(`Internal error: ${e instanceof Error ? e.message : String(e)}`);
}

function safe<A>(fn: (args: A) => Promise<CallToolResult>): (args: A) => Promise<CallToolResult> {
  return async (args) => {
    try {
      return await fn(args);
    } catch (e) {
      return errorResult(e);
    }
  };
}

export function createMcpServer(store: DiagramStore, opts: McpOptions = {}): McpServer {
  const icons = opts.icons ?? defaultIcons();
  const iconWait = opts.iconWaitMs ?? 20_000;
  /** Placeholder notices, one line each ("AWS icons are downloading (first run, ~14 MB)…"). */
  const noticeLines = (notices: string[]) => (notices.length ? `\nIcons: ${notices.join('\n')}` : '');
  const cwd = opts.cwd ?? process.cwd();
  const readRoots = defaultReadRoots(cwd, store.dir, opts.allowRead);
  const writeRoots = defaultReadRoots(cwd, store.dir, [...(opts.allowRead ?? []), ...(opts.allowWrite ?? [])]);
  const editorBase = () => {
    const u = typeof opts.editorUrl === 'function' ? opts.editorUrl() : opts.editorUrl;
    return u ? u.replace(/\/$/, '') : undefined;
  };
  const editorLink = (name: string) => {
    const base = editorBase();
    return base ? `${base}/d/${name}` : undefined;
  };

  const server = new McpServer(
    { name: 'diagrammar', title: 'Diagrammar', version: packageVersion() },
    { instructions: SERVER_INSTRUCTIONS, capabilities: { logging: {} } },
  );

  // Agent presence: every tool call is recorded with the client's name (over stdio it's known from
  // initialize; stateless HTTP requests don't carry it, so the HTTP handler records hellos itself).
  const activity = opts.activity;
  const transport = opts.transport ?? 'stdio';
  if (activity) {
    if (transport === 'stdio') server.server.oninitialized = () => activity.hello(server.server.getClientVersion()?.name, 'stdio');
    const register = server.registerTool.bind(server) as (...a: unknown[]) => unknown;
    (server as unknown as { registerTool: (...a: unknown[]) => unknown }).registerTool = (name: unknown, config: unknown, cb: unknown) =>
      register(name, config, (args: unknown, extra: unknown) => {
        activity.toolCall(String(name), args, { client: transport === 'stdio' ? server.server.getClientVersion()?.name : undefined, transport });
        return (cb as (a: unknown, e: unknown) => unknown)(args, extra);
      });
  }

  /** Render and build the standard "here's your diagram" answer: summary, diagnostics, link and image. */
  async function diagramReport(headline: string, name: string, source: string, version: string, extra: string[] = []): Promise<ToolContent> {
    const result = await renderDiagram(source, { icons, iconWait });
    const png = svgToPng(result.svg, { scale: 2, maxSize: IMAGE_MAX });
    const { width, height } = svgSize(result.svg);
    const link = editorLink(name);
    const errors = errorsOf(result.diagnostics);
    const shrink = IMAGE_MAX / Math.max(width, height, 1);
    const text = [
      `${headline} — ${stats(result.diagram)}. Version ${version}.`,
      link ? `Editor: ${link}` : '',
      ...extra,
      `\nDiagnostics: ${formatDiagnosticsWithSource(result.diagnostics, source)}`,
      noticeLines(result.notices),
      overlapNote(result.diagram, result.layout),
      kindNudge(result.diagram),
      `\nStructure:\n${summary(result.diagram)}`,
      `\nThe rendered diagram (${Math.round(width)}×${Math.round(height)} px${shrink < 1 ? `, shown at ${Math.round(shrink * 100)}% so small text may be hard to read` : ''}) is attached. ${result.diagram.kind === 'mindmap' ? 'Check that topics are short and sit under the right branches;' : result.diagram.kind === 'sequence' ? 'Check that labels are readable, messages come in the right order between the right participants, and frames cover the right messages;' : 'Check that labels are readable, edges go where you meant and the flow reads in one direction;'} fix problems with edit_diagram (baseVersion "${version}").` +
        (errors.length ? ` Fix the ${plural(errors.length, 'error')} above first.` : ''),
    ]
      .filter(Boolean)
      .join('\n');
    return [
      { type: 'text', text },
      { type: 'image', data: png.toString('base64'), mimeType: 'image/png' },
    ];
  }

  /** A graph that reads as another kind (numbered steps → sequence) gets a hint to switch. */
  function kindNudge(diagram: Diagram): string {
    const nudge = sequenceNudge(diagram);
    return nudge ? `\n${nudge}` : '';
  }

  function overlapNote(diagram: Diagram, layout: Layout): string {
    const overlaps = pinnedOverlaps(diagram, layout);
    if (!overlaps.length) return '';
    const ids = [...new Set(overlaps.map((o) => o.split(' ')[0]))];
    return `\nOverlaps: ${overlaps.join('; ')}. ${ids.join(', ')} ${ids.length === 1 ? 'has a position' : 'have positions'} pinned in the layout block (placed by hand), which automatic layout doesn't move. Don't change it unasked: tell the user, or if they want a fresh layout, edit_diagram with {"op": "unpin", "ids": ${JSON.stringify(ids)}}.`;
  }

  function notSaved(what: string, diags: Diagnostic[], source: string, retry: string): CallToolResult {
    const errors = errorsOf(diags);
    return fail(
      `${what} was NOT saved: ${plural(errors.length, 'error')}.\n\n${formatDiagnosticsWithSource(diags, source)}\n\n${retry}`,
    );
  }

  /** Notes about things a full rewrite dropped that a person may care about. */
  function rewriteWarnings(before: string, after: string): string[] {
    const a = parse(before).diagram;
    const b = parse(after).diagram;
    const notes: string[] = [];
    const lostPins = Object.keys(a.positions).filter((id) => !b.positions[id] && b.nodes.some((n) => n.id === id));
    if (lostPins.length)
      notes.push(
        `Note: the new source drops pinned positions of ${lostPins.join(', ')} (the layout block a person arranged). If that wasn't intended, restore_version the previous version, or use edit_diagram, which keeps them.`,
      );
    const comments = (s: string) => s.split('\n').filter((l) => /^\s*(#|\/\/)/.test(l)).length;
    const lost = comments(before) - comments(after);
    if (lost > 0) notes.push(`Note: ${plural(lost, 'comment line')} from the previous version ${lost === 1 ? 'is' : 'are'} gone.`);
    return notes;
  }

  // --- diagram_syntax --------------------------------------------------------
  server.registerTool(
    'diagram_syntax',
    {
      title: 'Diagrammar syntax guide',
      description:
        'Returns the Diagrammar language reference (nodes, edges, groups, shapes, colors, icons, layout), the table of diagram kinds to choose from (graph, the default, for architecture and flows; others such as sequence for who calls whom in what order) and the list of example diagrams. Call this once before your first diagram, and pick the kind first. Pass kind (e.g. "sequence") for that kind\'s statements, or example (e.g. "aws-serverless", "kubernetes", "flowchart") to get that example\'s full source.',
      inputSchema: {
        kind: z.string().optional().describe(`Diagram kind whose reference to return: ${DIAGRAM_KINDS.join(', ')}`),
        example: z.string().optional().describe(`Example name: ${Object.keys(EXAMPLES).join(', ')}`),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    safe(async ({ kind, example }) => {
      if (kind && !example) {
        const k = kind.trim().toLowerCase();
        if (!isDiagramKind(k)) return fail(`No diagram kind "${kind}". Kinds: ${DIAGRAM_KINDS.join(', ')}.\nHint: pick one from the "Choosing a kind" table (call diagram_syntax without kind), e.g. kind: "er" for a database schema.`);
        if (k !== 'graph') {
          const own = KIND_GUIDES[k];
          const list = own.examples.map((name) => `- ${name}: ${EXAMPLES[name]?.description ?? ''}`).join('\n');
          const text = `${own.guide}\n## Examples\nCall diagram_syntax with example: "<name>" for the full source.\n${list}\n\nThe rest of the language (comments, quoting, colors, themes, title) is the graph reference: call diagram_syntax without kind.\n`;
          return { content: [{ type: 'text', text }] };
        }
      }
      if (example) {
        const ex = EXAMPLES[example.trim()];
        if (!ex) return fail(`No example named "${example}". Examples: ${Object.keys(EXAMPLES).join(', ')}.`);
        return { content: [{ type: 'text', text: `Example "${example}": ${ex.description}\n\n\`\`\`\n${ex.source}\`\`\`` }] };
      }
      const examples = Object.entries(EXAMPLES)
        .map(([k, v]) => `- ${k}: ${v.description}`)
        .join('\n');
      const sets = icons
        .listSets()
        .map((s) => `- ${s.prefix}: ${s.name}${s.version ? ` (${s.version})` : ''}. ${s.description}`)
        .join('\n');
      const text = `${SYNTAX_GUIDE}\n## Examples\nCall diagram_syntax with example: "<name>" for the full source.\n${examples}\n\n## Icon sets (find names with search_icons)\n${sets}\n`;
      return { content: [{ type: 'text', text }] };
    }),
  );

  // --- create_diagram --------------------------------------------------------
  server.registerTool(
    'create_diagram',
    {
      title: 'Create a diagram',
      description: `Create a new diagram from Diagrammar source, save it in the workspace, and render it. Returns diagnostics (line numbers + hints), a structure summary, the editor URL to give the user, and the rendered PNG so you can check what you drew.
Refuses to save source with errors (fix them and call again) unless force is true. Fails if the name exists, unless overwrite is true (to change an existing diagram use edit_diagram).
Example: {"name": "shop/checkout", "source": "title \\"Checkout\\"\\ndirection right\\n\\nuser: Shopper [shape: person]\\napi: API [icon: aws:api-gateway]\\ndb: Orders [shape: cylinder]\\nuser -> api: HTTPS\\napi -> db"}`,
      inputSchema: {
        name: z.string().describe('Diagram name: lowercase words with "-", "/" for folders, e.g. "aws/serverless-api". No extension.'),
        source: z.string().describe('Diagrammar source (see diagram_syntax)'),
        kind: z.string().optional().describe(`What the diagram draws: ${DIAGRAM_KINDS.join(', ')} (default graph). Added as the source's kind line when it has none`),
        overwrite: z.boolean().optional().describe('Replace an existing diagram with this name'),
        force: z.boolean().optional().describe('Save even when there are errors'),
      },
      annotations: { destructiveHint: false, openWorldHint: false },
    },
    safe(async ({ name, source, kind, overwrite, force }) => {
      name = normalizeName(name);
      if (kind !== undefined) {
        const k = kind.trim().toLowerCase();
        if (!isDiagramKind(k)) return fail(`No diagram kind "${kind}". Kinds: ${DIAGRAM_KINDS.join(', ')}. Nothing was saved.\nHint: leave kind out for a graph, or use one of the kinds above (e.g. "er" for a database schema).`);
        const own = parse(source).diagram;
        if (own.kindSet && own.kind !== k) return fail(`kind is "${k}" but the source's kind line says "${own.kind}". Nothing was saved.\nHint: leave kind out, or make them agree.`);
        if (!own.kindSet && k !== 'graph') source = applyEdit(source, { op: 'set', key: 'kind', value: k });
      }
      const existing = (await store.exists(name)) ? await store.read(name) : undefined;
      if (existing && !overwrite) {
        return fail(
          `A diagram named "${name}" already exists (version ${existing.version}, updated ${relativeTime(existing.updatedAt)}). Nothing was saved.\nHint: use edit_diagram to change it (read_diagram shows its source), pick another name, or pass overwrite: true to replace it.`,
        );
      }
      const { diagram } = parse(source);
      if (errorsOf(diagram.diagnostics).length && !force) {
        return notSaved(`Diagram "${name}"`, diagram.diagnostics, source, 'Fix the errors and call create_diagram again (or pass force: true to save it anyway).');
      }
      // Not overwriting: create atomically, so a diagram someone made since the check above isn't replaced.
      // Overwriting: only replace the version we just looked at.
      let res;
      try {
        res = existing
          ? await store.write(name, source, { author: 'agent', baseVersion: existing.version })
          : await store.create(name, source, { author: 'agent' });
      } catch (e) {
        if (e instanceof ExistsError) {
          return fail(`A diagram named "${name}" was just created by someone else. Nothing was saved.\nHint: read_diagram "${name}" to see it, then edit_diagram to change it, or pick another name.`);
        }
        if (e instanceof ConflictError) return conflictResult(e);
        throw e;
      }
      const extra = existing ? rewriteWarnings(existing.source, source) : [];
      return { content: await diagramReport(existing ? `Replaced "${name}"` : `Created "${name}"`, name, source, res.version, extra) };
    }),
  );

  // --- import_diagram --------------------------------------------------------
  server.registerTool(
    'import_diagram',
    {
      title: 'Import a diagram from another format',
      description: `Turn existing infrastructure or diagrams into a Diagrammar diagram: Terraform (.tf), Kubernetes manifests, Helm charts (rendered with helm template), Docker Compose, SQL DDL (CREATE TABLE) or a folder of migrations → an ER diagram, AWS Step Functions (an Amazon States Language definition, .asl.json, or a SAM / CloudFormation template defining AWS::StepFunctions::StateMachine or AWS::Serverless::StateMachine) → a state machine, Mermaid flowcharts, erDiagrams, sequence diagrams (as kind sequence), classDiagrams (as kind class), stateDiagrams (as kind state), C4 diagrams (kind c4) and mindmaps (kind mindmap), Graphviz DOT or draw.io files. Saves it (like create_diagram) and returns the importer's notes on what it approximated or skipped, diagnostics, a structure summary, the editor URL and a PNG. Then look at the image and tidy it with edit_diagram.
Pass source (the text) or path (a file or folder, relative to ${cwd} or absolute). path must be inside ${readRoots.join(' or ')} (hidden files and folders are never read); for files elsewhere, read them yourself and pass source. Folders: kubernetes reads every .yaml/.yml/.json below it, terraform every .tf (modules included), sql every .sql (migrations, applied in file-name order; *.down.sql skipped); compose finds compose.yaml / docker-compose.yml. helm needs path: a chart folder (with Chart.yaml) or .tgz on disk.
Examples: {"from": "terraform", "path": "./infra"} · {"from": "kubernetes", "path": "deploy/k8s", "name": "shop/k8s"} · {"from": "sql", "path": "db/migrations", "name": "db/schema"} · {"from": "stepfunctions", "path": "statemachine/order.asl.json"} · {"from": "helm", "path": "charts/web", "values": ["charts/web/values-prod.yaml"]} · {"from": "mermaid", "source": "flowchart LR\\n  a --> b"} · {"from": "mermaid", "path": "refund.mmd", "kind": "activity"} (subgraphs as swimlanes)`,
      inputSchema: {
        from: z.enum(IMPORT_FORMATS as [ImportFormat, ...ImportFormat[]]).describe('Input format'),
        name: z.string().optional().describe('Diagram name to save as, e.g. "infra/aws". Default: from the file, folder or chart name'),
        source: z.string().optional().describe('The input text (a manifest, HCL, compose YAML, SQL DDL, Step Functions ASL JSON or SAM/CloudFormation template, Mermaid, DOT or draw.io XML). Or pass path'),
        path: z.string().optional().describe(`File or folder to read, relative to ${cwd} or absolute, inside ${readRoots.join(' or ')}`),
        values: z.array(z.string()).optional().describe('helm: values files (--values), in order'),
        valuesYaml: z.string().optional().describe('helm: inline values YAML applied after the files, e.g. "replicaCount: 3\\ningress:\\n  enabled: true"'),
        releaseName: z.string().optional().describe('helm: release name (default: the chart\'s name, so objects are named like the chart)'),
        namespace: z.string().optional().describe('helm: namespace to template into'),
        rbac: z.boolean().optional().describe('kubernetes/helm: also draw RBAC objects (Roles, RoleBindings…); left out by default'),
        foldServices: z.boolean().optional().describe('kubernetes/helm: draw each ClusterIP Service that fronts one workload as part of it (ports on its label, calls go workload → workload). Good for an overview of a microservices app'),
        keepGlue: z.boolean().optional().describe('terraform: keep glue resources (associations, attachments, policies, subnet groups…) as nodes; left out by default'),
        title: z.string().optional().describe('Diagram title (default: the importer\'s)'),
        direction: z.enum(['right', 'down', 'left', 'up']).optional().describe('Flow direction (default: the importer\'s)'),
        kind: z.enum(['graph', 'activity']).optional().describe('mermaid/dot/drawio: "activity" imports a flowchart whose subgraphs are roles, teams or systems as an activity diagram, each top-level subgraph a swimlane. Default: a graph'),
        overwrite: z.boolean().optional().describe('Replace an existing diagram with this name'),
      },
      annotations: { destructiveHint: false, openWorldHint: false },
    },
    safe(async (args) => {
      const { from, source, path, overwrite } = args;
      if ((source === undefined) === (path === undefined)) {
        return fail(`Pass exactly one of source (the ${FORMAT_LABEL[from]} text) or path (a file or folder).${from === 'helm' ? ' For helm, pass path: the chart folder or .tgz.' : ''}`);
      }
      if (from !== 'helm' && (args.values || args.valuesYaml || args.releaseName || args.namespace)) {
        return fail(`values, valuesYaml, releaseName and namespace are for from: "helm" only; from is "${from}".`);
      }
      if (args.rbac && from !== 'kubernetes' && from !== 'helm') return fail(`rbac is for from: "kubernetes" or "helm"; from is "${from}".`);
      if (args.foldServices && from !== 'kubernetes' && from !== 'helm') return fail(`foldServices is for from: "kubernetes" or "helm"; from is "${from}".`);
      if (args.keepGlue && from !== 'terraform') return fail(`keepGlue is for from: "terraform"; from is "${from}".`);
      const kindCheck = checkImportKind(args.kind, from);
      if (kindCheck.error) return fail(`${kindCheck.error}\nHint: pass kind: "activity" only with from: "mermaid", "dot" or "drawio" (a flowchart whose subgraphs are roles or teams), or leave it out.`);
      const ctx = { cwd, workspace: store.dir, roots: readRoots };
      let input: { text: string } | { files: { path: string; content: string }[] };
      let what: string;
      let notes: string[] = [];
      let chart: string | undefined;
      try {
        if (source !== undefined) {
          if (from === 'helm') return fail('Helm charts are imported from disk: pass path (a chart folder with Chart.yaml, or a .tgz). To import manifests you already rendered, use from: "kubernetes" with source.');
          if (!source.trim()) return fail(`source is empty. Pass the ${FORMAT_LABEL[from]} text, or path.`);
          if (Buffer.byteLength(source) > IMPORT_LIMITS.maxFileBytes) return fail(`source is over ${IMPORT_LIMITS.maxFileBytes >> 20} MB. Import a smaller part, or pass path to a folder (read in files of up to ${IMPORT_LIMITS.maxFileBytes >> 20} MB each).`);
          input = { text: source };
          what = `${FORMAT_LABEL[from]} source`;
        } else if (from === 'helm') {
          const res = await helmTemplate(path!, ctx, { values: args.values, valuesYaml: args.valuesYaml, releaseName: args.releaseName, namespace: args.namespace });
          input = { files: res.files };
          notes = res.notes;
          chart = res.chart;
          what = `Helm chart ${res.display} (helm template, release "${res.release}": ${plural(res.files.length, 'template')} rendered)`;
        } else {
          const res = await readImportPath(from, path!, ctx);
          input = { files: res.files };
          notes = res.notes;
          what = `${FORMAT_LABEL[from]} ${res.isDir ? `folder ${res.display}/ (${plural(res.files.length, 'file')})` : res.display}`;
        }
      } catch (e) {
        if (e instanceof ImportError) return fail(`Nothing was imported: ${e.message}.\nHint: ${e.hint}`);
        throw e;
      }
      const title = args.title ?? (chart ? `${chart} (Helm chart)` : undefined);
      const result = await convertImport(from, input, { title, direction: args.direction, kind: kindCheck.kind, rbac: args.rbac, foldServices: args.foldServices, keepGlue: args.keepGlue });
      const warnings = [...notes, ...result.warnings].map((w) => phraseWarning(w, 'mcp'));
      const shown = warnings.slice(0, 25).map((w) => `- ${w}`);
      if (warnings.length > shown.length) shown.push(`- … ${warnings.length - shown.length} more`);
      if (isEmptyImport(result)) {
        return fail(`Nothing was imported from the ${what}: it has nothing to draw.${shown.length ? `\n\nImporter notes:\n${shown.join('\n')}` : ''}\nHint: check that from: "${from}" is the right format and the path points at the right files.`);
      }

      const name = normalizeName(args.name ?? suggestName(from, path, chart));
      const parsed = parse(result.source).diagram;
      // An example id from the input; never a state machine's `[*]` node (`_start`, `fulfil._end`), which no edit takes.
      const sampleId = parsed.nodes.find((n) => /[._-]/.test(n.id) && !/(^|\.)_(start|end)$/.test(n.id))?.id;
      const big = parsed.nodes.length > 40;
      const existing = (await store.exists(name)) ? await store.read(name) : undefined;
      if (existing && !overwrite) {
        return fail(
          `A diagram named "${name}" already exists (version ${existing.version}, updated ${relativeTime(existing.updatedAt)}). Nothing was saved.\nHint: pass another name, or overwrite: true to replace it with the import.`,
        );
      }
      let res;
      try {
        res = existing
          ? await store.write(name, result.source, { author: 'agent', baseVersion: existing.version })
          : await store.create(name, result.source, { author: 'agent' });
      } catch (e) {
        if (e instanceof ExistsError) return fail(`A diagram named "${name}" was just created by someone else. Nothing was saved.\nHint: pass another name.`);
        if (e instanceof ConflictError) return conflictResult(e);
        throw e;
      }
      const extra = [
        shown.length ? `\nImporter notes (what was approximated or left out):\n${shown.join('\n')}` : '\nImporter notes: none.',
        ...(existing ? rewriteWarnings(existing.source, result.source) : []),
        parsed.kind === 'mindmap'
          ? `\nNext: look at the image, then tidy it with edit_diagram — shorter topics (update_node), drop what doesn't matter (remove_node), move topics under better parents (update_node with parent); the structure below lists every id.`
          : parsed.kind === 'sequence'
          ? `\nNext: look at the image, then tidy it with edit_diagram — shorter labels (update_node, update_edge), drop noise (remove_edge), and use the sequence ops (move_edge, add_frame, add_note) for the flow; the structure below lists every id.`
          : `\nNext: look at the image, then tidy it for the reader with edit_diagram — shorter labels (update_node), drop what doesn't matter (remove_node), ${parsed.kind === 'activity' ? 'move steps between lanes (update_node {id, lane}) or add lanes (add_lane with members), put a guard on every decision branch' : 'regroup (add_group with members)'}, label the important edges. Ids come from the input${sampleId ? ` (e.g. "${sampleId}")` : ''}; the structure below lists them all.${big ? ` With ${parsed.nodes.length} nodes this is a big picture: consider removing detail (volumes, config objects) or importing a smaller part (a sub-folder or one file) for each diagram.` : ''}`,
      ];
      return { content: await diagramReport(`${existing ? 'Replaced' : 'Imported'} "${name}" from the ${what}`, name, result.source, res.version, extra) };
    }),
  );

  // --- read_diagram ----------------------------------------------------------
  server.registerTool(
    'read_diagram',
    {
      title: 'Read a diagram',
      description:
        'Read a diagram\'s current source (with line numbers for reference), its version (pass it as baseVersion when editing), who changed it last, a structure summary (node ids, groups, edge ids) and diagnostics. Call this before editing a diagram a person may have changed in the editor.',
      inputSchema: { name: z.string().describe('Diagram name, e.g. "aws/serverless-api"') },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    safe(async ({ name }) => {
      const file = await store.read(name);
      const result = await renderDiagram(file.source, { icons, iconWait: false });
      const link = editorLink(file.name);
      const text = [
        `Diagram "${file.name}" — version ${file.version}, updated ${relativeTime(file.updatedAt)}${file.lastAuthor ? ` by ${AUTHOR_LABEL[file.lastAuthor]}` : ''}. ${stats(result.diagram)}.`,
        link ? `Editor: ${link}` : '',
        `\nSource (line numbers are for reference, not part of the file):\n${numbered(file.source)}`,
        `\nStructure:\n${summary(result.diagram)}`,
        `\nDiagnostics: ${formatDiagnosticsWithSource(result.diagnostics, file.source)}`,
        `\nTo change it, use edit_diagram with baseVersion "${file.version}".`,
      ]
        .filter(Boolean)
        .join('\n');
      return { content: [{ type: 'text', text }] };
    }),
  );

  // --- update_diagram --------------------------------------------------------
  server.registerTool(
    'update_diagram',
    {
      title: 'Replace a diagram\'s source',
      description:
        'Replace a diagram\'s whole source. Use only for rewrites; for changes prefer edit_diagram, which keeps the person\'s layout, comments and formatting. baseVersion is required: the version your new source is based on (from read_diagram, create_diagram or edit_diagram). If someone changed the diagram since, nothing is saved and you get the current source to re-apply your change on. Refuses source with errors unless force is true.',
      inputSchema: {
        name: diagramName,
        source: z.string().describe('The complete new Diagrammar source'),
        baseVersion: z
          .string()
          .describe('Version your new source is based on, e.g. "3e9bbbbd490a" (read_diagram shows the current one). Protects edits a person made since you read it.'),
        force: z.boolean().optional().describe('Save even when there are errors'),
      },
      annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
    safe(async ({ name, source, baseVersion, force }) => {
      name = normalizeName(name);
      if (!(await store.exists(name))) {
        throw new NotFoundError(`Diagram "${name}"`, 'Use create_diagram to make a new diagram, or list_diagrams to see existing names.');
      }
      const before = await store.read(name);
      const { diagram } = parse(source);
      if (errorsOf(diagram.diagnostics).length && !force) {
        return notSaved(`The update to "${name}"`, diagram.diagnostics, source, 'Fix the errors and call update_diagram again (or pass force: true).');
      }
      try {
        const res = await store.write(name, source, { baseVersion, author: 'agent' });
        if (!res.changed) return { content: [{ type: 'text', text: `No change: the source is identical to version ${res.version} of "${name}".` }] };
        const extra = [`Changes: ${summarizeChange(before.source, source)}.`, ...rewriteWarnings(before.source, source)];
        return { content: await diagramReport(`Updated "${name}"`, name, source, res.version, extra) };
      } catch (e) {
        if (e instanceof ConflictError) return conflictResult(e);
        throw e;
      }
    }),
  );

  async function conflictResult(e: ConflictError): Promise<CallToolResult> {
    const file = await store.read(e.name).catch(() => undefined);
    const who = file?.lastAuthor ? AUTHOR_LABEL[file.lastAuthor] : 'someone';
    return fail(
      `Conflict: "${e.name}" was changed by ${who}${who.startsWith('a person') ? ' (probably the human in the editor)' : ''} since version ${e.baseVersion}; it is now version ${e.current.version}. Your change was NOT saved.\n\nCurrent source:\n${numbered(e.current.source)}\n\nHint: re-apply your change on top of this source — preferably with edit_diagram, which only touches what you change — and pass baseVersion "${e.current.version}" (or omit baseVersion in edit_diagram to apply to whatever is current). Don't undo the other person's changes.`,
    );
  }

  // --- edit_diagram ----------------------------------------------------------
  server.registerTool(
    'edit_diagram',
    {
      title: 'Edit a diagram',
      description: `Change a diagram with structured operations — the preferred way to modify an existing diagram. Only the touched lines change: the person's layout block, comments and formatting are preserved. Operations apply in order; if one fails nothing is saved and the error says which and why.
Returns what changed (a line diff), diagnostics, the structure summary and the rendered PNG.
Omit baseVersion to apply to the current version (safe: operations refer to ids); pass it to fail if anything changed since you read it.
Sequence diagrams: message ids are positions ("a->b#2" is the second a->b message in line order), and each operation sees the ids as the operations before it left them; take ids from the latest structure summary, and prefer anchors (after/before) that aren't repeated pairs.
Example: {"name": "shop/checkout", "operations": [{"op": "add_node", "id": "cache", "label": "Redis", "attrs": {"shape": "cylinder", "color": "red"}}, {"op": "add_edge", "from": "api", "to": "cache", "label": "reads"}, {"op": "update_node", "id": "api", "label": "Checkout API"}, {"op": "remove_edge", "id": "api->legacy"}]}
ER diagrams (tables) have row operations: {"op": "add_row", "table": "orders", "name": "coupon_id", "type": "uuid", "fk": true, "nullable": true}, then {"op": "add_edge", "from": "orders.coupon_id", "to": "coupons.id"}; update_row, remove_row.
Class diagrams use the same row operations for members: {"op": "add_row", "table": "Circle", "name": "+area(): number"}, and add_edge with attrs.rel (extends, implements, composes, aggregates, depends) for relationships. State machines: add_edge from or to "[*]" (pass group to put it inside a composite state); add_row on a state adds an activity line ("entry / start timer").`,
      inputSchema: {
        name: diagramName,
        operations: z.array(editOpSchema).min(1).describe('Edit operations, applied in order'),
        baseVersion: z.string().optional().describe('Only apply if the diagram is still at this version'),
        force: z.boolean().optional().describe('Save even if the edits introduce errors'),
      },
      annotations: { destructiveHint: false, openWorldHint: false },
    },
    safe(async ({ name, operations, baseVersion, force }) => {
      name = normalizeName(name);
      const ops = operations.map(toEditOp);
      for (let attempt = 0; ; attempt++) {
        const file = await store.read(name);
        if (baseVersion && baseVersion !== file.version) {
          return conflictResult(new ConflictError(name, baseVersion, { source: file.source, version: file.version }));
        }
        let edited;
        try {
          edited = applyEdits(file.source, ops);
        } catch (e) {
          if (e instanceof EditError) {
            const { diagram } = parse(file.source);
            // Core's hints already list known node ids for most mistakes; add what they don't cover.
            const context = e.hint?.includes('Known')
              ? `Edge ids: ${diagram.edges.map((x) => x.id).join(', ') || 'none'}`
              : `The diagram currently has:\n${summary(diagram)}`;
            return fail(`Edit failed, nothing was saved: ${e.message}${e.hint ? `\nHint: ${e.hint}` : ''}\n\n${context}`);
          }
          throw e;
        }
        const before = errorsOf(parse(file.source).diagram.diagnostics).length;
        const after = errorsOf(edited.diagnostics);
        if (after.length > before && !force) {
          return notSaved(`The edit of "${name}"`, edited.diagnostics, edited.source, 'Change the operations and call edit_diagram again (or pass force: true).');
        }
        try {
          const res = await store.write(name, edited.source, { baseVersion: file.version, author: 'agent' });
          if (!res.changed) return { content: [{ type: 'text', text: `No change: the operations left "${name}" as it was (version ${res.version}).` }] };
          const extra = [`Changes: ${summarizeChange(file.source, edited.source)}.`, `\nChanged lines:\n${lineDiff(file.source, edited.source)}`];
          return { content: await diagramReport(`Applied ${plural(ops.length, 'operation')} to "${name}" (was version ${file.version})`, name, edited.source, res.version, extra) };
        } catch (e) {
          // Someone saved between our read and write: retry once on the new version unless the caller pinned one.
          if (e instanceof ConflictError && !baseVersion && attempt === 0) continue;
          if (e instanceof ConflictError) return conflictResult(e);
          throw e;
        }
      }
    }),
  );

  // --- render_diagram --------------------------------------------------------
  server.registerTool(
    'render_diagram',
    {
      title: 'Render a diagram',
      description:
        'Render a saved diagram (name) or unsaved Diagrammar source (source) and return it as a PNG image (default) or SVG text, without saving anything. Use it to look at a diagram, or to preview source before create_diagram.',
      inputSchema: {
        name: z.string().optional().describe('A saved diagram'),
        source: z.string().optional().describe('Or Diagrammar source to preview'),
        format: z.enum(['png', 'svg']).optional().describe('png (default) or svg'),
        theme: z.enum(THEMES as [string, ...string[]]).optional().describe('Override the diagram\'s theme'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    safe(async ({ name, source, format, theme }) => {
      if (!name && source === undefined) return fail('Pass either name (a saved diagram) or source (Diagrammar text).');
      let label = 'source';
      if (source === undefined) {
        const file = await store.read(name!);
        source = file.source;
        label = `"${file.name}" (version ${file.version})`;
      }
      const result = await renderDiagram(source, { icons, theme, iconWait });
      const { width, height } = svgSize(result.svg);
      const text = `Rendered ${label}: ${stats(result.diagram)}, ${Math.round(width)}×${Math.round(height)} px.\nDiagnostics: ${formatDiagnosticsWithSource(result.diagnostics, source)}${noticeLines(result.notices)}${overlapNote(result.diagram, result.layout)}`;
      if (format === 'svg') return { content: [{ type: 'text', text }, { type: 'text', text: result.svg }] };
      const png = svgToPng(result.svg, { scale: 2, maxSize: IMAGE_MAX });
      return { content: [{ type: 'text', text }, { type: 'image', data: png.toString('base64'), mimeType: 'image/png' }] };
    }),
  );

  // --- export_diagram --------------------------------------------------------
  server.registerTool(
    'export_diagram',
    {
      title: 'Export a diagram to a file',
      description: `Write a diagram to a file on disk as SVG, PNG, draw.io, Mermaid or Excalidraw, e.g. for docs or a README, or to open it in draw.io / excalidraw.com. path is relative to the working directory (${cwd}) or absolute; the format is taken from its extension (.svg .png .drawio .mmd .excalidraw) unless given; a folder path (ending in "/") gets "<name>.<ext>" (SVG unless format is given). Folders are created; an existing file of the same type is replaced. Only .svg, .png, .drawio, .mmd and .excalidraw files can be written, inside ${writeRoots.join(', ') || 'the workspace'} (not in hidden folders). Example: {"name": "aws/serverless-api", "path": "docs/diagrams/serverless-api.svg"}`,
      inputSchema: {
        name: diagramName,
        path: z.string().describe('Output file, e.g. "docs/architecture.png"'),
        format: z.enum(EXPORT_FORMATS as [ExportFormat, ...ExportFormat[]]).optional(),
        theme: z.enum(THEMES as [string, ...string[]]).optional(),
        scale: z.number().min(0.5).max(8).optional().describe('PNG pixel ratio (default 2)'),
      },
      annotations: { destructiveHint: true, openWorldHint: false },
    },
    safe(async ({ name, path, format, theme, scale }) => {
      const file = await store.read(name);
      const resolved = await resolveExportTarget(path, format, file.name, { cwd, workspace: store.dir, roots: writeRoots });
      if ('error' in resolved) return fail(resolved.error);
      const { target, replaced } = resolved;
      format = resolved.format;
      // A file is kept: wait for first-use icon downloads rather than writing placeholders into it.
      const out = await exportSource(file.source, format, { icons, theme, scale, iconWait: Math.max(iconWait, 120_000) });
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, out.data);
      const size = typeof out.data === 'string' ? Buffer.byteLength(out.data) : out.data.length;
      const rel = relative(cwd, target);
      const warn = errorsOf(out.result.diagnostics).length ? `\nWarning: the diagram has errors:\n${formatDiagnosticsWithSource(out.result.diagnostics, file.source)}` : '';
      return {
        content: [
          {
            type: 'text',
            text: `Wrote ${format.toUpperCase()} of "${file.name}" to ${rel && !rel.startsWith('..') ? rel : target} (${(size / 1024).toFixed(1)} KB${replaced ? ', replacing the file that was there' : ''}).\nAbsolute path: ${target}${warn}${out.result.notices.length ? `${noticeLines(out.result.notices)}\nExport again once they're here for the real icons.` : ''}`,
          },
        ],
      };
    }),
  );

  // --- list_diagrams ---------------------------------------------------------
  server.registerTool(
    'list_diagrams',
    {
      title: 'List diagrams',
      description: 'List the diagrams in the workspace with their titles, node counts and when they last changed.',
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    safe(async () => {
      const list = await store.list();
      const base = editorBase();
      if (!list.length) return { content: [{ type: 'text', text: `No diagrams yet in ${store.dir}. Create one with create_diagram.` }] };
      const lines = list.map((d) => `- ${d.name}${d.title ? ` — "${d.title}"` : ''} (${plural(d.nodeCount, 'node')}, updated ${relativeTime(d.updatedAt)})`);
      return {
        content: [{ type: 'text', text: `${plural(list.length, 'diagram')} in ${store.dir}${base ? ` (open one at ${base}/d/<name>)` : ''}:\n${lines.join('\n')}` }],
      };
    }),
  );

  // --- delete_diagram --------------------------------------------------------
  server.registerTool(
    'delete_diagram',
    {
      title: 'Delete a diagram',
      description: 'Delete a diagram from the workspace. Only when the user asks. Its history is kept, so restore_version can bring it back.',
      inputSchema: { name: diagramName },
      annotations: { destructiveHint: true, openWorldHint: false },
    },
    safe(async ({ name }) => {
      name = normalizeName(name);
      const latest = (await store.history(name).catch(() => []))[0];
      await store.delete(name);
      return {
        content: [
          {
            type: 'text',
            text: `Deleted "${name}".${latest ? ` Its history is kept: restore_version {"name": "${name}", "id": "${latest.id}"} brings back the last version.` : ''}`,
          },
        ],
      };
    }),
  );

  // --- search_icons ----------------------------------------------------------
  server.registerTool(
    'search_icons',
    {
      title: 'Search icons',
      description:
        'Find icon names for [icon: ...] by product or concept, e.g. "lambda", "cosmos db", "bigquery", "k8s deployment", "postgres", "user". Cloud services come from the official AWS, Azure, Google Cloud and Kubernetes architecture icon sets (aws:lambda, azure:functions, gcp:cloud-run, k8s:pod); put a vendor first to pick its set ("azure sql", "gcp storage"). Search several at once with commas: "lambda, dynamodb, s3, api gateway". Prefix a query with a set to search only it: "lucide:server". Never guess icon names: unknown ones render as a "?" box.',
      inputSchema: {
        query: z.string().describe('One or more searches, comma-separated'),
        limit: z.number().int().min(1).max(50).optional().describe('Results per search (default 6)'),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    safe(async ({ query, limit }) => {
      const queries = query
        .split(',')
        .map((q) => q.trim())
        .filter(Boolean)
        .slice(0, 20);
      if (!queries.length) return fail('Pass a query, e.g. "lambda" or "postgres, redis, kafka".');
      const lines = queries.map((q) => {
        const found = icons.searchScored(q, Math.max(limit ?? 6, 10));
        const strong = found.filter((r) => r.match >= 60).slice(0, limit ?? 6);
        // "aws:lambda (AWS Lambda · AWS)", "logos:redis (Logos)": what the icon is and which set it's from.
        const label = (r: { name: string; set: string; title?: string }) => `${r.name} (${r.title ? `${r.title} · ` : ''}${icons.setLabel(r.set)})`;
        if (strong.length) return `"${q}": ${strong.map(label).join(', ')}`;
        if (found.length) return `"${q}": no close match; loosely related: ${found.slice(0, 3).map(label).join(', ')}`;
        return `"${q}": no matches (try another word, or use a shape like [shape: cylinder])`;
      });
      const best = icons.search(queries[0], 1)[0]?.name ?? 'aws:lambda';
      return {
        content: [
          {
            type: 'text',
            text: `${lines.join('\n')}\n\nBest matches come first. Use one as [icon: ${best}]. aws, azure, gcp and k8s are the vendors' official architecture icons (aws service icons are already colored tiles: use them on icon nodes, [shape: icon]; aws:group-* icons go on groups, group vpc "VPC" [icon: aws:group-vpc]); logos are full-color product logos, devicon developer-tool logos, lucide and mdi generic icons, simple-icons monochrome brand logos. A Google Cloud product without an icon of its own (gcp:pub-sub) draws its category's icon, as Google's own diagrams do. For datastores, queues and people, shapes ([shape: cylinder], [shape: queue], [shape: person]) often read better than icons.`,
          },
        ],
      };
    }),
  );

  // --- diagram_history / restore_version ------------------------------------
  server.registerTool(
    'diagram_history',
    {
      title: 'Diagram history',
      description: 'List saved versions of a diagram, newest first, with who made each (user, agent, external) and what changed. Pass an id to restore_version to go back.',
      inputSchema: { name: diagramName, limit: z.number().int().min(1).max(200).optional().describe('Entries to show (default 20)') },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    safe(async ({ name, limit }) => {
      const entries = await store.history(name);
      if (!entries.length) return { content: [{ type: 'text', text: `"${normalizeName(name)}" has no history yet.` }] };
      const shown = entries.slice(0, limit ?? 20);
      const lines = shown.map((e) => `- ${e.id}  ${relativeTime(e.at)}  ${e.author}: ${e.summary}`);
      const more = entries.length > shown.length ? `\n… ${entries.length - shown.length} older entries (raise limit to see them)` : '';
      return { content: [{ type: 'text', text: `History of "${normalizeName(name)}" (newest first):\n${lines.join('\n')}${more}\n\nrestore_version with an id brings that version back (as a new version; nothing is lost).` }] };
    }),
  );

  server.registerTool(
    'restore_version',
    {
      title: 'Restore a version',
      description: 'Bring back an earlier version of a diagram (an id from diagram_history). Saved as a new version, so the current one stays in history. Also recreates a deleted diagram.',
      inputSchema: { name: diagramName, id: z.string().describe('History entry id, e.g. "20261201T185502123Z-user"') },
      annotations: { destructiveHint: false, openWorldHint: false },
    },
    safe(async ({ name, id }) => {
      name = normalizeName(name);
      const before = (await store.exists(name)) ? (await store.read(name)).source : undefined;
      const res = await store.restore(name, id, { author: 'agent' });
      const source = (await store.read(name)).source;
      if (!res.changed) return { content: [{ type: 'text', text: `"${name}" already matches ${id}; nothing changed.` }] };
      const extra = before !== undefined ? [`Changes: ${summarizeChange(before, source)}.`] : [];
      return { content: await diagramReport(`Restored "${name}" to ${id}`, name, source, res.version, extra) };
    }),
  );

  // --- resources ------------------------------------------------------------
  server.registerResource(
    'syntax',
    'diagrammar://syntax',
    { title: 'Diagrammar syntax guide', description: 'The Diagrammar diagram language reference', mimeType: 'text/markdown' },
    async (uri) => ({ contents: [{ uri: uri.href, mimeType: 'text/markdown', text: SYNTAX_GUIDE }] }),
  );

  server.registerResource(
    'diagram',
    new ResourceTemplate('diagrammar://diagrams/{+name}', {
      list: async () => ({
        resources: (await store.list()).map((d) => ({
          uri: `diagrammar://diagrams/${d.name}`,
          name: d.name,
          title: d.title ?? d.name,
          description: `${plural(d.nodeCount, 'node')}, updated ${d.updatedAt}`,
          mimeType: 'text/plain',
        })),
      }),
      complete: {
        name: async (value) => (await store.list()).map((d) => d.name).filter((n) => n.startsWith(value)),
      },
    }),
    { title: 'Diagram source', description: 'The Diagrammar source of a diagram in the workspace', mimeType: 'text/plain' },
    async (uri, vars) => {
      const name = Array.isArray(vars.name) ? vars.name.join('/') : vars.name;
      const file = await store.read(decodeURIComponent(name));
      return { contents: [{ uri: uri.href, mimeType: 'text/plain', text: file.source }] };
    },
  );

  // --- prompt ---------------------------------------------------------------
  server.registerPrompt(
    'draw_diagram',
    {
      title: 'Draw a diagram',
      description: 'Make a Diagrammar diagram from a description, the Diagrammar way',
      argsSchema: { description: z.string().describe('What the diagram should show') },
    },
    ({ description }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `Draw this as a Diagrammar diagram: ${description}

Work like this:
1. Call diagram_syntax (once) to learn the language and pick the kind (graph unless another kind fits better); look at a matching example if one fits.
2. Plan before writing: who it's for, the 5–25 things that matter, the boundaries (groups: cloud account, VPC, cluster, team), and the main direction (right for request flows and pipelines, down for hierarchies and step-by-step flows).
3. search_icons for every product logo you want, in one call ("lambda, dynamodb, s3"). Use shapes for generic things: cylinder for datastores, queue for queues, person for actors, diamond for decisions.
4. create_diagram with a descriptive name. Declare nodes inside their groups first, then edges. Short ids (order_db), 1–4 word labels; protocols and verbs go on edge labels. Use few colors, each with a meaning; ..> for async, => for the main path.
5. Fix every error it reports (each has a line number and a hint), then look at the returned image: unreadable or long labels, tangled edges, missing edges, wrong direction. Improve it with edit_diagram.
6. Reply with the editor link so the user can refine it by hand, and a one-paragraph explanation of the diagram.`,
          },
        },
      ],
    }),
  );

  return server;
}
