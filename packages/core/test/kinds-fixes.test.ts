import { describe, expect, it } from 'vitest';
import { applyEdit, exportDrawio, importMermaid, layoutDiagram, parse, renderSvg } from '../src/index.js';

describe('C4 and mind map: review and dogfood fixes', () => {
  it('a misspelt c4 type is an error that says what was meant, and draws that', () => {
    const { diagram } = parse('kind c4\nu: User [c4: persn]\ns: S [c4: sytem]');
    const [a, b] = diagram.diagnostics;
    expect(a).toMatchObject({ severity: 'error', message: 'Unknown c4 type "persn"' });
    expect(a.hint).toMatch(/Did you mean "person"/);
    expect(b.hint).toMatch(/Did you mean "system"/);
    expect(diagram.nodes[0].c4?.type).toBe('person');
  });

  it('labels external containers and components as external', async () => {
    const src = 'kind c4\nm: Mainframe [c4: container, external: true, tech: COBOL]';
    const { diagram } = parse(src);
    const svg = renderSvg(diagram, await layoutDiagram(diagram));
    expect(svg).toContain('[External Container: COBOL]');
  });

  it('a C4 element with an icon, shape or sublabel warns that it is not drawn', () => {
    const { diagram } = parse('kind c4\na: A [c4: container, icon: aws:lambda]');
    expect(diagram.diagnostics[0]).toMatchObject({ severity: 'warning', message: `A C4 element doesn't draw "icon"` });
  });

  it('C4 attributes outside a c4 diagram point at the kind line', () => {
    const { diagram } = parse('a [tech: Go]');
    expect(diagram.diagnostics[0].hint).toMatch(/kind c4/);
  });

  it('an empty mind map warns where to start', () => {
    const { diagram } = parse('kind mindmap\n');
    expect(diagram.diagnostics[0]).toMatchObject({ severity: 'warning', message: 'The mind map has no topics yet' });
  });

  it('draw.io export leaves queue and person anchors to draw.io (its shapes rotate them)', async () => {
    const { diagram } = parse('kind c4\nu: U [c4: person]\nq: Q [c4: container-queue]\nu -> q');
    const xml = exportDrawio(diagram, await layoutDiagram(diagram));
    const edge = /<mxCell id="u-&gt;q"[^>]*style="([^"]*)"/.exec(xml)![1];
    expect(edge).not.toMatch(/exitX|entryX/);
  });

  it('keeps each branch on its side when subtopics are added (sides by count)', async () => {
    const base = 'kind mindmap\nR\n  A\n  B\n  C\n  D\n';
    const side = async (src: string) => {
      const { diagram } = parse(src);
      const l = await layoutDiagram(diagram);
      const r = l.nodes.r;
      return ['a', 'b', 'c', 'd'].map((id) => (l.nodes[id].x > r.x ? 'R' : 'L')).join('');
    };
    expect(await side(base)).toBe('RRLL');
    expect(await side(base.replace('  A\n', '  A\n    1\n    2\n    3\n    4\n    5\n    6\n'))).toBe('RRLL');
  });

  it('keepId: false lets a topic take the id of its new text (the editor rename)', () => {
    const out = applyEdit('kind mindmap\nRoot\n  Blog post\n', { op: 'update_node', id: 'blog_post', label: 'Blog article', keepId: false });
    expect(out).toBe('kind mindmap\nRoot\n  Blog article\n');
    const kept = applyEdit('kind mindmap\nRoot\n  Blog post\n', { op: 'update_node', id: 'blog_post', label: 'Blog article' });
    expect(kept).toBe('kind mindmap\nRoot\n  blog_post: Blog article\n');
  });

  it('Mermaid Font Awesome icons become Material Design icons, with a note', () => {
    const r = importMermaid('mindmap\n  Root\n    Books\n    ::icon(fa fa-book)\n');
    expect(r.source).toContain('Books [icon: mdi:book]');
    expect(r.warnings.join(' ')).toMatch(/Font Awesome/);
  });

  it('add_group nests the new group where its members are, unless parent says otherwise', () => {
    const src = 'group sys "System" {\n  api: API\n  db: DB\n}\n';
    const out = applyEdit(src, { op: 'add_group', id: 'inner', label: 'Inner', members: ['api'] });
    expect(parse(out).diagram.groups.find((g) => g.id === 'inner')?.parent).toBe('sys');
    const top = applyEdit(src, { op: 'add_group', id: 'inner', label: 'Inner', members: ['api'], parent: null });
    expect(parse(top).diagram.groups.find((g) => g.id === 'inner')?.parent).toBeNull();
  });
});
