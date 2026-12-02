import { EventEmitter } from 'node:events';
import { stripSourceExt } from './names.js';

/** One MCP client (an agent) as the editor shows it: who, since when, how busy, and what it did last. */
export interface AgentPresence {
  /** The client's own name from MCP `initialize` (`claude-code`, `codex-mcp-client`, `cursor-vscode`, …), or "agent". */
  client: string;
  transport: 'stdio' | 'http';
  connectedAt: string;
  lastSeenAt: string;
  toolCalls: number;
  lastTool?: { name: string; diagram?: string; at: string };
}

/** How long an agent that stopped calling tools is still listed. */
const FORGET_MS = 30 * 60_000;
/** At most this many agents are kept (the least recently seen go first): the list is fed by local requests. */
const MAX_AGENTS = 16;

/**
 * Which agents use this Diagrammar's MCP server, for the editor's "Claude Code is editing" presence. Fed by
 * the stdio server's `initialize` and tool calls, by `/mcp` requests, and by `diagrammar mcp` processes that
 * reuse this editor (`POST /api/agent-activity`). In memory only; emits `update` with the current list.
 */
export class AgentActivity extends EventEmitter {
  private agents = new Map<string, AgentPresence>();
  /** HTTP MCP is stateless: tool calls carry no client name, so they go to the client that initialized last. */
  private lastHttpClient = 'agent';

  constructor(private now: () => number = Date.now) {
    super();
    // Every open editor's SSE stream listens for updates: more than 10 tabs is normal, not a leak.
    this.setMaxListeners(0);
  }

  /** A client said hello (MCP initialize). */
  hello(client: string | undefined, transport: AgentPresence['transport']) {
    const name = clean(client);
    if (transport === 'http') this.lastHttpClient = name;
    const at = new Date(this.now()).toISOString();
    const cur = this.agents.get(name);
    this.agents.set(name, cur ? { ...cur, transport, lastSeenAt: at } : { client: name, transport, connectedAt: at, lastSeenAt: at, toolCalls: 0 });
    this.changed();
  }

  /** A tool call; `client` defaults to the last HTTP client (stateless HTTP requests don't name theirs). */
  toolCall(tool: string, args: unknown, opts: { client?: string; transport: AgentPresence['transport'] }) {
    const name = clean(opts.client ?? (opts.transport === 'http' ? this.lastHttpClient : undefined));
    const at = new Date(this.now()).toISOString();
    const diagram = diagramName(args);
    const cur = this.agents.get(name) ?? { client: name, transport: opts.transport, connectedAt: at, lastSeenAt: at, toolCalls: 0 };
    this.agents.set(name, { ...cur, lastSeenAt: at, toolCalls: cur.toolCalls + 1, lastTool: { name: tool, ...(diagram ? { diagram } : {}), at } });
    this.changed();
  }

  /** Agents seen in the last 30 minutes, most recent first. */
  list(): AgentPresence[] {
    const cutoff = this.now() - FORGET_MS;
    for (const [k, a] of this.agents) if (Date.parse(a.lastSeenAt) < cutoff) this.agents.delete(k);
    return [...this.agents.values()].sort((a, b) => Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt));
  }

  private changed() {
    // Keep the MAX_AGENTS most recently seen.
    if (this.agents.size > MAX_AGENTS) {
      const keep = new Set(this.list().slice(0, MAX_AGENTS).map((a) => a.client));
      for (const k of this.agents.keys()) if (!keep.has(k)) this.agents.delete(k);
    }
    this.emit('update', this.list());
  }
}

/** The diagram a tool call names, as the editor names diagrams (no `.dg`, no leading slash), or undefined. */
function diagramName(args: unknown): string | undefined {
  const n = args && typeof args === 'object' ? (args as { name?: unknown }).name : undefined;
  if (typeof n !== 'string') return undefined;
  const name = stripSourceExt(n.trim().replace(/\\/g, '/').replace(/^\/+/, ''));
  return name ? name.slice(0, 256) : undefined;
}

const clean = (s: string | undefined) => (typeof s === 'string' && s.trim() ? s.trim().slice(0, 80) : 'agent');
