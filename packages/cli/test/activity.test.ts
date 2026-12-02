import { describe, expect, it } from 'vitest';
import { AgentActivity } from '../src/activity.js';

describe('AgentActivity', () => {
  it('tracks clients, their tool calls and the last one, and forgets idle ones after 30 min', () => {
    let now = Date.parse('2026-01-01T00:00:00Z');
    const a = new AgentActivity(() => now);
    const updates: number[] = [];
    a.on('update', (list) => updates.push(list.length));
    a.hello('claude-code', 'stdio');
    now += 1000;
    a.toolCall('edit_diagram', { name: 'infra/checkout' }, { client: 'claude-code', transport: 'stdio' });
    // Stateless HTTP calls go to the client that initialized last over HTTP.
    a.hello('cursor-vscode', 'http');
    now += 1000;
    a.toolCall('list_diagrams', {}, { transport: 'http' });
    expect(a.list().map((x) => [x.client, x.toolCalls, x.lastTool?.name, x.lastTool?.diagram])).toEqual([
      ['cursor-vscode', 1, 'list_diagrams', undefined],
      ['claude-code', 1, 'edit_diagram', 'infra/checkout'],
    ]);
    expect(updates).toEqual([1, 1, 2, 2]);
    now += 31 * 60_000;
    expect(a.list()).toEqual([]);
  });

  it('names diagrams as the editor does, keeps at most 16 agents, and lets many editors listen', () => {
    let now = 0;
    const a = new AgentActivity(() => now);
    a.toolCall('edit_diagram', { name: '/infra/checkout.dg' }, { client: 'claude-code', transport: 'stdio' });
    expect(a.list()[0].lastTool?.diagram).toBe('infra/checkout');
    a.toolCall('read_diagram', { name: 'x'.repeat(5000) }, { client: 'claude-code', transport: 'stdio' });
    expect(a.list()[0].lastTool?.diagram).toHaveLength(256);
    for (let i = 0; i < 40; i++) {
      now += 1000;
      a.hello(`client-${i}`, 'stdio');
    }
    expect(a.list()).toHaveLength(16);
    expect(a.list()[0].client).toBe('client-39');
    expect(a.getMaxListeners()).toBe(0);
  });

  it('names a client that gave no name "agent"', () => {
    const a = new AgentActivity();
    a.toolCall('read_diagram', { name: 'x' }, { transport: 'stdio' });
    expect(a.list()[0].client).toBe('agent');
  });
});

describe('MCP server presence (stdio)', () => {
  it('records the client named at initialize and its tool calls', async () => {
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
    const { InMemoryTransport } = await import('@modelcontextprotocol/sdk/inMemory.js');
    const { createMcpServer } = await import('../src/mcp.js');
    const { DiagramStore } = await import('../src/store.js');
    const { tempDir } = await import('./helpers.js');
    const { dir, cleanup } = await tempDir();
    const store = new DiagramStore(dir);
    const activity = new AgentActivity();
    const server = createMcpServer(store, { activity });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: 'claude-code', version: '2.0.0' });
    await Promise.all([server.connect(a), client.connect(b)]);
    await client.callTool({ name: 'create_diagram', arguments: { name: 'p', source: 'a -> b\n' } });
    expect(activity.list()).toMatchObject([{ client: 'claude-code', transport: 'stdio', toolCalls: 1, lastTool: { name: 'create_diagram', diagram: 'p' } }]);
    await client.close();
    await store.close();
    await cleanup();
  });
});
