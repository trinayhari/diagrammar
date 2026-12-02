import { EventEmitter } from 'node:events';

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
    const diagram = args && typeof args === 'object' && typeof (args as { name?: unknown }).name === 'string' ? (args as { name: string }).name : undefined;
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
    this.emit('update', this.list());
  }
}

const clean = (s: string | undefined) => (typeof s === 'string' && s.trim() ? s.trim().slice(0, 80) : 'agent');
