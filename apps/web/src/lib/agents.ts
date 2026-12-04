/** Agent presence and agent changes, as the editor shows them (top bar, sidebar card, Connect dialog, toast). */
import type { Diagram } from '@diagrammar/core';
import type { AgentPresence } from './backend/types';

/** What people call the MCP clients that name themselves at initialize. */
const CLIENT_NAMES: Array<[RegExp, string]> = [
  [/^claude[-_ ]?code/i, 'Claude Code'],
  [/^claude[-_ ]?(ai|desktop)/i, 'Claude Desktop'],
  [/codex/i, 'Codex'],
  [/cursor/i, 'Cursor'],
  [/visual studio code|vscode|^vs ?code/i, 'VS Code'],
  [/windsurf/i, 'Windsurf'],
  [/zed/i, 'Zed'],
  [/gemini/i, 'Gemini CLI'],
];

export function agentLabel(client: string | undefined): string {
  if (!client || client === 'agent') return 'Agent';
  for (const [re, name] of CLIENT_NAMES) if (re.test(client)) return name;
  return client;
}

const WRITE_TOOLS = new Set(['edit_diagram', 'write_diagram', 'create_diagram', 'import_diagram', 'restore_version', 'rename_diagram', 'delete_diagram']);

export interface AgentStatus {
  agent: AgentPresence;
  label: string;
  /** Called a tool in the last 10 minutes. */
  connected: boolean;
  /** Changed a diagram in the last 45 seconds. */
  editing: boolean;
  /** The diagram it's editing, when it is. */
  diagram?: string;
}

/** The most recently active agent, or null when none was seen. */
export function agentStatus(agents: AgentPresence[] | undefined, now = Date.now()): AgentStatus | null {
  const a = agents?.[0];
  if (!a) return null;
  const seen = now - Date.parse(a.lastSeenAt);
  const last = a.lastTool;
  const editing = !!last && WRITE_TOOLS.has(last.name) && now - Date.parse(last.at) < 45_000;
  return { agent: a, label: agentLabel(a.client), connected: seen < 10 * 60_000, editing, diagram: editing ? last?.diagram : undefined };
}

/**
 * How often the editor re-checks time-based presence: each second while an agent's change is on screen (its
 * toast counts seconds; its ring lasts 8 s), every 15 s while agents are listed ("is editing" ends after 45 s),
 * otherwise never (0).
 */
export function presenceTickMs(changeShown: boolean, agents: number): number {
  return changeShown ? 1000 : agents ? 15_000 : 0;
}

/** Two initials for a person's avatar, from a user or display name ("trinay.hari" → "TH"). */
export function initialsOf(name: string | undefined): string {
  const parts = (name ?? '').split(/[\s._@-]+/).filter(Boolean);
  if (!parts.length) return 'Y';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

export interface ChangeSummary {
  /** Labels of added nodes (in source order). */
  addedNodes: string[];
  addedEdges: number;
  addedGroups: string[];
  removed: number;
  changed: number;
}

/** What an agent's change did, for the toast: added nodes, edges and groups, removed and changed elements. */
export function summarize(before: Diagram, after: Diagram): ChangeSummary {
  const bn = new Set(before.nodes.map((n) => n.id));
  const be = new Set(before.edges.map((e) => e.id));
  const bg = new Set(before.groups.map((g) => g.id));
  const an = new Set(after.nodes.map((n) => n.id));
  const ae = new Set(after.edges.map((e) => e.id));
  const ag = new Set(after.groups.map((g) => g.id));
  const sig = (o: object) => JSON.stringify(o, (k, v) => (k === 'line' || k === 'explicit' ? undefined : v));
  const prev = new Map<string, string>([...before.nodes.map((n) => [`n:${n.id}`, sig(n)] as const), ...before.edges.map((e) => [`e:${e.id}`, sig(e)] as const), ...before.groups.map((g) => [`g:${g.id}`, sig(g)] as const)]);
  let changed = 0;
  for (const n of after.nodes) if (bn.has(n.id) && prev.get(`n:${n.id}`) !== sig(n)) changed++;
  for (const e of after.edges) if (be.has(e.id) && prev.get(`e:${e.id}`) !== sig(e)) changed++;
  for (const g of after.groups) if (bg.has(g.id) && prev.get(`g:${g.id}`) !== sig(g)) changed++;
  return {
    addedNodes: after.nodes.filter((n) => !bn.has(n.id)).map((n) => n.label || n.id),
    addedEdges: after.edges.filter((e) => !be.has(e.id)).length,
    addedGroups: after.groups.filter((g) => !bg.has(g.id)).map((g) => g.label || g.id),
    removed: [...bn].filter((id) => !an.has(id)).length + [...be].filter((id) => !ae.has(id)).length + [...bg].filter((id) => !ag.has(id)).length,
    changed,
  };
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/**
 * The toast's sentence after the agent's name, as parts: plain text and names to set in bold.
 * "added **Receipts** + 1 edge", "changed 2 elements", "removed 1 element".
 */
export function describeChange(s: ChangeSummary): Array<{ text: string; strong?: boolean }> {
  const out: Array<{ text: string; strong?: boolean }> = [];
  const clauses: Array<Array<{ text: string; strong?: boolean }>> = [];
  const names = [...s.addedNodes, ...s.addedGroups];
  if (names.length === 1) clauses.push([{ text: 'added ' }, { text: names[0], strong: true }]);
  else if (names.length === 2) clauses.push([{ text: 'added ' }, { text: names[0], strong: true }, { text: ', ' }, { text: names[1], strong: true }]);
  else if (names.length > 2) clauses.push([{ text: 'added ' }, { text: names[0], strong: true }, { text: ` and ${names.length - 1} more` }]);
  if (s.addedEdges) clauses.push([{ text: names.length ? plural(s.addedEdges, 'edge') : `added ${plural(s.addedEdges, 'edge')}` }]);
  if (s.changed) clauses.push([{ text: `changed ${plural(s.changed, 'element')}` }]);
  if (s.removed) clauses.push([{ text: `removed ${plural(s.removed, 'element')}` }]);
  if (!clauses.length) return [{ text: 'edited the source' }];
  // Edges added with the nodes they connect read as one change: "added Receipts + 1 edge".
  const withNodes = names.length > 0 && s.addedEdges > 0;
  clauses.slice(0, 3).forEach((c, i, all) => {
    if (i) out.push({ text: i === 1 && withNodes ? ' + ' : i === all.length - 1 ? ' and ' : ', ' });
    out.push(...c);
  });
  return out;
}
