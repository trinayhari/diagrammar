/**
 * Activity diagrams over MCP (in-memory client): bad kind values for import_diagram, importing other formats as
 * activity diagrams, and edit_diagram's lane ops refusing bad input with hints and saving nothing.
 */
import { summarizeChange } from '../src/store.js';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EXAMPLES, exportDrawio, layoutDiagram, parse } from '@diagrammar/core';
import { createMcpServer } from '../src/mcp.js';
import { DiagramStore } from '../src/store.js';
import { tempDir } from './helpers.js';

let dir: string;
let cleanup: () => Promise<void>;
let store: DiagramStore;
let client: Client;

beforeAll(async () => {
  ({ dir, cleanup } = await tempDir());
  store = new DiagramStore(join(dir, 'diagrams'));
  const server = createMcpServer(store, { editorUrl: 'http://127.0.0.1:5178', cwd: dir });
  const [a, b] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test', version: '1.0.0' });
  await Promise.all([server.connect(a), client.connect(b)]);
});
afterAll(async () => {
  await client.close();
  await cleanup();
});

async function call(name: string, args: Record<string, unknown> = {}) {
  const res = (await client.callTool({ name, arguments: args })) as CallToolResult;
  const text = res.content.filter((c) => c.type === 'text').map((c) => (c as { text: string }).text).join('\n');
  return { res, text, isError: !!res.isError };
}

const REFUND = EXAMPLES['activity-refund'].source;
const MMD = 'flowchart LR\n  subgraph a [Alice]\n    s((Start)) --> x[Ask]\n  end\n  subgraph b [Bob]\n    y[Answer]\n  end\n  x --> y';
const source = async (name: string) => (await store.read(name)).source;
const exists = (name: string) => store.exists(name);

describe('import_diagram: the kind option', () => {
  it('refuses kinds that are not graph or activity, and saves nothing', async () => {
    for (const kind of ['bpmn', 'Activity', 'activity ', 'swimlane', 'er', '', 1, true, ['activity']]) {
      const r = await call('import_diagram', { from: 'mermaid', source: MMD, name: `bad/kind-${String(kind).replace(/\W/g, '_') || 'empty'}`, kind });
      expect(r.isError, `kind ${JSON.stringify(kind)}: ${r.text}`).toBe(true);
      expect(r.text.length).toBeGreaterThan(10);
    }
    expect((await store.list()).filter((x) => x.name.startsWith('bad/'))).toEqual([]);
  });

  it('accepts kind "graph" for any format, as the default', async () => {
    const r = await call('import_diagram', { from: 'compose', source: 'services:\n  web:\n    image: nginx\n', name: 'kinds/compose-graph', kind: 'graph' });
    expect(r.isError, r.text).toBe(false);
    const m = await call('import_diagram', { from: 'mermaid', source: MMD, name: 'kinds/mmd-graph', kind: 'graph' });
    expect(m.isError, m.text).toBe(false);
    expect(parse(await source('kinds/mmd-graph')).diagram.kind).toBe('graph');
  });

  it('refuses kind "activity" for formats that are not flowcharts, naming the ones that take it', async () => {
    for (const from of ['terraform', 'kubernetes', 'compose']) {
      const src = from === 'terraform' ? 'resource "aws_s3_bucket" "b" {}' : from === 'kubernetes' ? 'apiVersion: v1\nkind: Service\nmetadata:\n  name: s\n' : 'services:\n  a:\n    image: x\n';
      const r = await call('import_diagram', { from, source: src, kind: 'activity', name: `kinds/no-${from}` });
      expect(r.isError).toBe(true);
      expect(r.text).toContain(`from is "${from}"`);
      expect(r.text).toMatch(/"mermaid", "dot", "drawio"/);
      expect(await exists(`kinds/no-${from}`)).toBe(false);
    }
  });

  it('imports DOT clusters as lanes, unwrapping nested clusters', async () => {
    const dot = `digraph G {
  rankdir=LR;
  subgraph cluster_cust { label="Customer"; start [shape=circle, label="start"]; ask [label="Ask"]; }
  subgraph cluster_ops { label="Ops"; check [label="Check?", shape=diamond]; subgraph cluster_inner { label="Inner"; deep; } }
  start -> ask -> check;
  check -> deep [label="yes"];
  check -> ask [label="no"];
}`;
    const r = await call('import_diagram', { from: 'dot', source: dot, kind: 'activity', name: 'kinds/dot' });
    expect(r.isError, r.text).toBe(false);
    expect(r.text).toMatch(/unwrapped/);
    const d = parse(await source('kinds/dot')).diagram;
    expect(d.kind).toBe('activity');
    expect(d.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
    expect(d.groups.map((g) => [g.id, g.lane])).toEqual([
      ['cust', true],
      ['ops', true],
    ]);
    expect(d.nodes.find((n) => n.id === 'deep')!.parent).toBe('ops');
    expect(d.nodes.find((n) => n.id === 'start')!.shape).toBe('start');
  });

  it('imports an exported draw.io activity diagram back with its lanes and markers when asked', async () => {
    const { diagram } = parse(REFUND);
    const xml = exportDrawio(diagram, await layoutDiagram(diagram));
    const r = await call('import_diagram', { from: 'drawio', source: xml, kind: 'activity', name: 'kinds/drawio' });
    expect(r.isError, r.text).toBe(false);
    const d = parse(await source('kinds/drawio')).diagram;
    expect(d.kind).toBe('activity');
    expect(d.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
    expect(d.positions).toEqual({});
    expect(d.groups.map((g) => g.id)).toEqual(['customer', 'support', 'finance']);
    for (const n of diagram.nodes) {
      const m = d.nodes.find((x) => x.id === n.id)!;
      expect([m.shape, m.parent], n.id).toEqual([n.shape, n.parent]);
    }
  });

  it('imports a styled Mermaid start step as a clean activity diagram', async () => {
    const mmd = 'flowchart LR\n  subgraph a [Alice]\n    s[Start] --> x[Ask]\n  end\n  style s fill:#f9f';
    const r = await call('import_diagram', { from: 'mermaid', source: mmd, kind: 'activity', name: 'kinds/styled' });
    expect(r.isError, r.text).toBe(false);
    const d = parse(await source('kinds/styled')).diagram;
    expect(d.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
    expect(d.nodes.find((n) => n.id === 's')).toMatchObject({ shape: 'start', parent: 'a' });
  });
});

describe('edit_diagram: lane ops refuse bad input with hints, saving nothing', () => {
  const name = 'edits/refund';
  beforeAll(async () => {
    await call('create_diagram', { name, source: REFUND });
    await call('create_diagram', { name: 'edits/graph', source: 'group g "G" {\n  a\n}\na -> b' });
    await call('create_diagram', { name: 'edits/nested', source: 'kind activity\nlane a "A" {\n  x\n  group inner "Inner" {\n    y\n  }\n}\nx -> y', force: true });
  });

  const refused: [string, string, Record<string, unknown>[], RegExp, RegExp][] = [
    ['add_lane on a graph', 'edits/graph', [{ op: 'add_lane', id: 'l' }], /add_lane is for activity diagrams/, /"set", key: "kind", value: "activity"/],
    ['update_lane on a graph', 'edits/graph', [{ op: 'update_lane', id: 'g', label: 'x' }], /update_lane is for activity diagrams/, /group ops/],
    ['remove_lane on a graph', 'edits/graph', [{ op: 'remove_lane', id: 'g' }], /remove_lane is for activity diagrams/, /kind/],
    ['update_lane of a missing lane', name, [{ op: 'update_lane', id: 'legal', label: 'L' }], /No (group|lane) "legal"/, /customer, support, finance/],
    ['remove_lane of a missing lane', name, [{ op: 'remove_lane', id: 'legal' }], /No (group|lane) "legal"/, /customer, support, finance/],
    ['add_lane with a taken id (a step)', name, [{ op: 'add_lane', id: 'review' }], /already used/, /Pick another id/],
    ['add_lane with a taken id (a lane)', name, [{ op: 'add_lane', id: 'support' }], /already used/, /Pick another id/],
    ['add_lane with a missing member', name, [{ op: 'add_lane', id: 'legal', members: ['nope'] }], /No node "nope"/, /Known nodes/],
    ['add_lane with a bad id', name, [{ op: 'add_lane', id: 'bad id' }], /not a valid id/, /Ids start with/],
    ['add_node into a missing lane', name, [{ op: 'add_node', id: 'q', lane: 'legal' }], /No (group|lane) "legal"/, /customer, support, finance/],
    ['update_node into a missing lane', name, [{ op: 'update_node', id: 'review', lane: 'legal' }], /No (group|lane) "legal"/, /customer, support, finance/],
    ['lane and group that disagree', name, [{ op: 'add_node', id: 'q', lane: 'support', group: 'finance' }], /lane or group, not both/, /pass lane/],
    ['add_group nested in a lane', name, [{ op: 'add_group', id: 'sub', parent: 'support' }], /can't be nested/, /leave parent out/],
    ['update_lane of a group inside a lane', 'edits/nested', [{ op: 'update_lane', id: 'inner', label: 'I' }], /not a lane/, /update_group/],
    ['move in an activity diagram', name, [{ op: 'move', id: 'review', x: 1, y: 1 }], /laid out automatically/, /update_node/],
    ['the second of two ops', name, [{ op: 'add_lane', id: 'legal' }, { op: 'update_lane', id: 'nope' }], /Operation 2 \(update_lane\)/, /customer, support, finance/],
  ];
  for (const [what, target, operations, msg, hint] of refused) {
    it(what, async () => {
      const before = await store.read(target);
      const r = await call('edit_diagram', { name: target, operations });
      expect(r.isError, r.text).toBe(true);
      expect(r.text).toMatch(msg);
      const h = /\nHint: (.*)/.exec(r.text);
      expect(h, r.text).toBeTruthy();
      expect(h![1]).toMatch(hint);
      expect((await store.read(target)).version).toBe(before.version);
    });
  }

  it('rejects ops with the wrong shape before running them (zod)', async () => {
    const r = await call('edit_diagram', { name, operations: [{ op: 'add_lane' }] });
    expect(r.isError).toBe(true);
    const r2 = await call('edit_diagram', { name, operations: [{ op: 'remove_lane', id: 'support', keepMembers: 'no' }] });
    expect(r2.isError).toBe(true);
    expect(parse(await source(name)).diagram.groups).toHaveLength(3);
  });

  it('removes a lane with its steps (keepMembers false), the edges touching them too', async () => {
    await call('create_diagram', { name: 'edits/drop', source: REFUND });
    const r = await call('edit_diagram', { name: 'edits/drop', operations: [{ op: 'remove_lane', id: 'finance', keepMembers: false }] });
    expect(r.isError, r.text).toBe(false);
    const d = parse(await source('edits/drop')).diagram;
    expect(d.groups.map((g) => g.id)).toEqual(['customer', 'support']);
    expect(d.nodes.map((n) => n.id)).not.toContain('refund');
    expect(d.edges.some((e) => e.from === 'refund' || e.to === 'refund' || e.to === 'done')).toBe(false);
    expect(d.diagnostics).toEqual([]);
  });

  it('reports the structure as steps by lane after a lane edit', async () => {
    await call('create_diagram', { name: 'edits/summary', source: REFUND });
    const r = await call('edit_diagram', { name: 'edits/summary', operations: [{ op: 'add_lane', id: 'legal', label: 'Legal', members: ['reject'] }] });
    expect(r.isError, r.text).toBe(false);
    expect(r.text).toMatch(/lane legal "Legal"/);
    expect(r.text).toContain('Steps (9) by lane (4)');
  });

  it('turns a graph into an activity diagram with set kind; its groups then draw as lanes', async () => {
    await call('create_diagram', { name: 'edits/to-activity', source: 'group a "A" {\n  x\n}\ngroup b "B" {\n  y\n}\nx -> y' });
    const r = await call('edit_diagram', { name: 'edits/to-activity', operations: [{ op: 'set', key: 'kind', value: 'activity' }, { op: 'add_lane', id: 'c', label: 'C' }] });
    expect(r.isError, r.text).toBe(false);
    const d = parse(await source('edits/to-activity')).diagram;
    expect(d.kind).toBe('activity');
    expect(d.groups.every((g) => g.lane)).toBe(true);
  });

  // Regression: set kind graph left the `lane` lines, errors in a graph, so edit_diagram refused to save.
  it('turns an activity diagram back into a graph with set kind', async () => {
    await call('create_diagram', { name: 'edits/to-graph', source: REFUND });
    const r = await call('edit_diagram', { name: 'edits/to-graph', operations: [{ op: 'set', key: 'kind', value: 'graph' }] });
    expect(r.isError, r.text).toBe(false);
    expect(parse(await source('edits/to-graph')).diagram.diagnostics.filter((x) => x.severity === 'error')).toEqual([]);
  });
});

describe('activity change summaries', () => {
  it('speak of lanes and of a kind change', () => {
    const a = 'kind activity\nlane a "A" {\n  x\n}';
    expect(summarizeChange(a, a + '\nlane b "B" {\n  y\n}')).toContain('added lane b');
    expect(summarizeChange('group a "A" {\n  x\n}', a)).toContain('kind graph → activity');
  });
});
