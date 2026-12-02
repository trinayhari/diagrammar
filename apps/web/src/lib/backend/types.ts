import type { IconData } from '@diagrammar/core';

/** Who made a change: the person in this editor, an AI agent over MCP, or a change seen on disk. */
export type Author = 'user' | 'agent' | 'external';

export interface DiagramMeta {
  name: string;
  title?: string;
  updatedAt: string | number;
  nodeCount?: number;
}

export interface DiagramDoc {
  name: string;
  source: string;
  version: string;
  updatedAt: string | number;
  /** Who wrote this version, when the backend knows (`diagrammar serve` reads it from the history). */
  lastAuthor?: Author | string;
}

export interface SaveResult {
  name: string;
  version: string;
  updatedAt: string | number;
}

export interface HistoryEntry {
  id: string;
  at: string | number;
  author: Author | string;
  summary?: string;
}

export type BackendEvent =
  | { type: 'change'; name: string; version: string; author: Author | string }
  | { type: 'delete'; name: string }
  | { type: 'rename'; from: string; to: string }
  | { type: 'agent'; agents: AgentPresence[] }
  | { type: 'status'; connected: boolean };

/** An MCP client using `diagrammar serve`, as `GET /api/info` lists it (docs/ARCHITECTURE.md). */
export interface AgentPresence {
  /** The name the client gave at MCP initialize: `claude-code`, `codex-mcp-client`, `cursor-vscode`… or "agent". */
  client: string;
  transport: 'stdio' | 'http';
  connectedAt: string;
  lastSeenAt: string;
  toolCalls: number;
  lastTool?: { name: string; diagram?: string; at: string };
}

export interface BackendInfo {
  kind: 'api' | 'local';
  version?: string;
  dir?: string;
  mcpUrl?: string;
  /** The command line that starts this server's Diagrammar (`npx -y diagrammar`, or `node …/cli.js` from a source checkout). */
  launch?: { command: string; args: string[] };
  /** The OS account running the server, for the person's avatar initials. */
  user?: string;
  /** Agents seen recently (servers before agent presence don't send it). */
  agents?: AgentPresence[];
}

export interface IconSource {
  /** Fetch icons by full name ("prefix:name"). Unknown icons map to null. */
  load(names: string[]): Promise<Record<string, IconData | null>>;
  /** Search icon names; returns full names ("logos:aws-lambda"). */
  search(query: string, limit?: number): Promise<string[]>;
}

/** Storage for a workspace of diagrams. `ApiBackend` talks to `diagrammar serve`; `LocalBackend` keeps everything in the browser. */
export interface Backend {
  readonly info: BackendInfo;
  readonly icons: IconSource;
  list(): Promise<DiagramMeta[]>;
  get(name: string): Promise<DiagramDoc>;
  /**
   * Save; throws ConflictError when baseVersion is stale. `keepalive` lets a save started as the tab closes
   * finish; `author` is for tests and tools that simulate another writer (the editor always saves as "user").
   */
  save(name: string, source: string, baseVersion?: string, opts?: { keepalive?: boolean; author?: string }): Promise<SaveResult>;
  /** Create a diagram; throws ExistsError if the name is taken. Returns the created document. */
  create(opts: { name?: string; source?: string; template?: string }): Promise<DiagramDoc>;
  remove(name: string): Promise<void>;
  rename(name: string, newName: string): Promise<string>;
  history(name: string): Promise<HistoryEntry[]>;
  historySource(name: string, id: string): Promise<string>;
  /** Live updates (from other tabs, agents, or files changed on disk). Returns an unsubscribe function. */
  subscribe(listener: (ev: BackendEvent) => void): () => void;
  /** Export URL served by the backend, when it has one (API mode). */
  exportUrl?(name: string, format: 'svg' | 'png' | 'drawio' | 'mermaid', theme?: string): string;
}

export class BackendError extends Error {
  constructor(
    message: string,
    public status = 0,
    public hint?: string,
  ) {
    super(message);
  }
}

export class ConflictError extends BackendError {
  constructor(public current: { source: string; version: string }) {
    super('The diagram was changed elsewhere', 409, 'Choose whether to keep your version or take theirs.');
  }
}

export class NotFoundError extends BackendError {
  constructor(name: string) {
    super(`No diagram "${name}"`, 404);
  }
}

export class ExistsError extends BackendError {
  constructor(name: string) {
    super(`A diagram named "${name}" already exists`, 409, 'Pick another name.');
  }
}
