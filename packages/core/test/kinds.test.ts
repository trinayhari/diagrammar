import { describe, expect, it } from 'vitest';
import { DIAGRAM_KINDS, DIAGRAM_KIND_INFO, KIND_GUIDES, SYNTAX_GUIDE, applyEdit, describe as describeDiagram, exportMermaid, importMermaid, kindGuide, parse } from '../src/index.js';

describe('diagram kinds', () => {
  it('defaults to graph without a kind line', () => {
    const { diagram } = parse('a -> b');
    expect(diagram.kind).toBe('graph');
    expect(diagram.kindSet).toBeFalsy();
    expect(diagram.diagnostics).toEqual([]);
  });

  it('reads a kind line', () => {
    const { diagram } = parse('kind graph\na -> b');
    expect(diagram.kind).toBe('graph');
    expect(diagram.kindSet).toBe(true);
    expect(diagram.diagnostics).toEqual([]);
    expect(diagram.nodes.map((n) => n.id)).toEqual(['a', 'b']);
  });

  it('reports an unknown kind with the kinds to use', () => {
    const { diagram } = parse('kind grph\na -> b');
    expect(diagram.kind).toBe('graph');
    const [e] = diagram.diagnostics;
    expect(e).toMatchObject({ severity: 'error', line: 1, message: 'Unknown diagram kind "grph"' });
    expect(e.hint).toContain('graph');
  });

  it('reports a second kind line', () => {
    const { diagram } = parse('kind graph\nkind graph\na');
    expect(diagram.diagnostics).toHaveLength(1);
    expect(diagram.diagnostics[0]).toMatchObject({ line: 2, message: 'The diagram already has a kind' });
  });

  it('keeps kind a usable word in labels, edges and node declarations', () => {
    const { diagram } = parse('kind: Kind of thing\nkind -> b\nx: kind');
    expect(diagram.diagnostics).toEqual([]);
    expect(diagram.kind).toBe('graph');
    expect(diagram.nodes.find((n) => n.id === 'kind')?.label).toBe('Kind of thing');
  });

  it('refuses kind inside a group', () => {
    const { diagram } = parse('group g {\n  kind graph\n}');
    expect(diagram.diagnostics[0].message).toMatch(/top level/);
  });

  it('sets the kind line first with the set op, and validates it', () => {
    const src = '# a comment\ntitle "T"\na -> b\n';
    const out = applyEdit(src, { op: 'set', key: 'kind', value: 'graph' });
    expect(out).toBe('# a comment\nkind graph\ntitle "T"\na -> b\n');
    expect(applyEdit(out, { op: 'set', key: 'kind', value: null })).toBe(src);
    expect(() => applyEdit(src, { op: 'set', key: 'kind', value: 'grpah' })).toThrow(/Unknown diagram kind "grpah".*graph/);
  });

  it('lists every kind in the guide, each non-graph kind with a reference', () => {
    expect(DIAGRAM_KINDS[0]).toBe('graph');
    for (const k of DIAGRAM_KIND_INFO) {
      expect(SYNTAX_GUIDE).toContain(`| ${k.name} | ${k.when} |`);
      if (k.name !== 'graph') {
        expect(KIND_GUIDES[k.name]?.guide, k.name).toBeTruthy();
        expect(kindGuide(k.name)).toBe(KIND_GUIDES[k.name].guide);
      }
    }
    expect(kindGuide('graph')).toBe(SYNTAX_GUIDE);
    expect(kindGuide('nope')).toBeUndefined();
  });

  it('describes a graph as before', () => {
    expect(describeDiagram(parse('a -> b').diagram)).toMatch(/^Direction: right, theme: default/);
  });

  it('exports a graph to a Mermaid flowchart and turns away unsupported Mermaid types by name', () => {
    expect(exportMermaid(parse('kind graph\na -> b').diagram)).toMatch(/^flowchart LR/);
    const r = importMermaid('gantt\n  title X');
    expect(r.source).toBe('');
    expect(r.warnings[0]).toMatch(/"gantt" diagrams aren't supported yet; Diagrammar imports: flowchart/);
  });
});
