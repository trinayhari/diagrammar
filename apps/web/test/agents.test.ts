import { parse } from '@diagrammar/core';
import { describe, expect, it } from 'vitest';
import { agentLabel, agentStatus, describeChange, initialsOf, presenceTickMs, summarize } from '../src/lib/agents';

const text = (parts: Array<{ text: string; strong?: boolean }>) => parts.map((p) => (p.strong ? `**${p.text}**` : p.text)).join('');

describe('agents', () => {
  it('names MCP clients the way people know them', () => {
    expect(agentLabel('claude-code')).toBe('Claude Code');
    expect(agentLabel('claude-ai')).toBe('Claude Desktop');
    expect(agentLabel('codex-mcp-client')).toBe('Codex');
    expect(agentLabel('cursor-vscode')).toBe('Cursor');
    expect(agentLabel('Visual Studio Code')).toBe('VS Code');
    expect(agentLabel('e2e-agent')).toBe('e2e-agent');
    expect(agentLabel('agent')).toBe('Agent');
  });

  it('says whether the latest agent is connected and editing', () => {
    const now = Date.parse('2026-01-01T12:00:00Z');
    const ago = (s: number) => new Date(now - s * 1000).toISOString();
    expect(agentStatus([], now)).toBeNull();
    const editing = agentStatus([{ client: 'claude-code', transport: 'stdio', connectedAt: ago(120), lastSeenAt: ago(5), toolCalls: 14, lastTool: { name: 'edit_diagram', diagram: 'infra/x', at: ago(5) } }], now)!;
    expect(editing).toMatchObject({ label: 'Claude Code', connected: true, editing: true, diagram: 'infra/x' });
    const reading = agentStatus([{ client: 'claude-code', transport: 'stdio', connectedAt: ago(120), lastSeenAt: ago(5), toolCalls: 2, lastTool: { name: 'read_diagram', diagram: 'x', at: ago(5) } }], now)!;
    expect(reading).toMatchObject({ connected: true, editing: false });
    const idle = agentStatus([{ client: 'codex', transport: 'stdio', connectedAt: ago(3600), lastSeenAt: ago(1200), toolCalls: 2 }], now)!;
    expect(idle).toMatchObject({ connected: false, editing: false });
  });

  it('makes initials', () => {
    expect(initialsOf('trinay.hari')).toBe('TH');
    expect(initialsOf('trinayhari')).toBe('TR');
    expect(initialsOf('')).toBe('Y');
  });

  it('describes an agent change for the toast', () => {
    const before = parse('a: A\nb: B\na -> b\n').diagram;
    expect(text(describeChange(summarize(before, parse('a: A\nb: B\nr: Receipts\na -> b\nb -> r\n').diagram)))).toBe('added **Receipts** and 1 edge');
    expect(text(describeChange(summarize(before, parse('a: A\nb: Bee\na -> b\n').diagram)))).toBe('changed 1 element');
    expect(text(describeChange(summarize(before, parse('a: A\nb: B\n').diagram)))).toBe('removed 1 element');
    expect(text(describeChange(summarize(before, parse('a: A\nb: B\na -> b\nb -> a\n').diagram)))).toBe('added 1 edge');
    expect(text(describeChange(summarize(before, parse('a: A\nb: B\na -> b\n# note\n').diagram)))).toBe('edited the source');
  });
});

describe('presenceTickMs', () => {
  it('ticks each second only while a change is shown, slowly while agents are around, never otherwise', () => {
    expect(presenceTickMs(true, 1)).toBe(1000);
    expect(presenceTickMs(false, 2)).toBe(15_000);
    expect(presenceTickMs(false, 0)).toBe(0);
  });
});
