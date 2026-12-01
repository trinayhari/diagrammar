import { describe, expect, it } from 'vitest';
import { applyEdit, applyEdits, importDot, importDrawio, importMermaid, parse, printAttrs, printLabel, setNodePositions, stripTrailingComment } from '../src/index.js';

const clean = (src: string) => {
  const { diagram } = parse(src);
  expect(diagram.diagnostics, src).toEqual([]);
  return diagram;
};

/** Labels and values that sit next to the trailing-comment rule: each must print so it parses back unchanged. */
const TRICKY = [
  '# of users',
  '// TODO',
  '#',
  '//',
  '# ',
  'x #',
  'x //',
  'a # b',
  'a // b',
  'a\t# b',
  'C#',
  'C# service',
  'Issue #42',
  '#2563eb',
  '#fff',
  'https://x.dev/a#b',
  '//cdn.example.com/x.js',
  'say "hi" # there',
  '12" ruler',
  'back\\slash # x',
  'F#',
];

describe('stripTrailingComment', () => {
  it('cuts at " # " or " // " outside strings', () => {
    expect(stripTrailingComment('a: A [shape: person]  # the user')).toBe('a: A [shape: person]  ');
    expect(stripTrailingComment('a -> b // calls')).toBe('a -> b ');
    expect(stripTrailingComment('a: A #')).toBe('a: A ');
    expect(stripTrailingComment('a: A\t//')).toBe('a: A\t');
    expect(stripTrailingComment('# whole line')).toBe('# whole line');
    expect(stripTrailingComment('// whole line')).toBe('// whole line');
  });

  it('leaves #, // and quotes that are part of the code alone', () => {
    for (const line of [
      'a: Issue #42',
      'a: C# service',
      'a [color: #2563eb]',
      'a [color: #fff, fill: #eff6ff]',
      'a [link: https://x.dev/a#b]',
      'a: "x # y"',
      'a: "x // y"',
      'a: "say \\"hi\\" # there"',
      'a: "a\\\\" [note: "# b"]',
      'a: A [note: "x # y"]',
      'a: A [note = "x // y"]',
      'group g "G # x" {',
    ])
      expect(stripTrailingComment(line), line).toBe(line);
  });

  it("doesn't take an inch mark in an unquoted label for a string", () => {
    expect(stripTrailingComment('a: 12" ruler  # note')).toBe('a: 12" ruler  ');
    expect(stripTrailingComment('a: 12" ruler [note: "x # y"]')).toBe('a: 12" ruler [note: "x # y"]');
    expect(stripTrailingComment('a: 5" and 6" # sizes')).toBe('a: 5" and 6" ');
  });
});

describe('trailing comments in every kind of line', () => {
  it('nodes, colors and links', () => {
    const d = clean(
      [
        'a: A [color: #2563eb]  # brand blue',
        'b: B [color: #2563eb, fill: #eff6ff] // tinted',
        'c: C [link: https://x.dev/docs#intro]  # docs',
        'd: 12" ruler [note: "x # y"]',
        'e: "say \\"hi\\" # still label" # comment',
        'f # bare id',
        'g: Issue #42 #',
      ].join('\n'),
    );
    expect(d.nodes.map((n) => n.label)).toEqual(['A', 'B', 'C', '12" ruler', 'say "hi" # still label', 'f', 'Issue #42']);
    expect(d.nodes[0].color).toBe('#2563eb');
    expect(d.nodes[1]).toMatchObject({ color: '#2563eb', fill: '#eff6ff' });
    expect(d.nodes[2].link).toBe('https://x.dev/docs#intro');
    expect(d.nodes[3].note).toBe('x # y');
  });

  it('edges and edge labels', () => {
    const d = clean('a -> b: C# // over gRPC\nb -> c: "x // y" # quoted\nc -> d [style: dashed]  # async\nd -> e: v2 #3 #');
    expect(d.edges.map((e) => e.label)).toEqual(['C#', 'x // y', undefined, 'v2 #3']);
    expect(d.edges[2].style).toBe('dashed');
  });

  it('groups, directives and the layout block', () => {
    const d = clean(
      [
        'title "Shop #1"  # the title',
        'direction down // top to bottom',
        'group be "Back # end" [color: blue] {  # services',
        '  api: API  # public',
        '}  # be',
        'group empty "E" {}  # nothing yet',
        'layout {  # pins',
        '  api: 10, 20  # pinned',
        '  # a whole-line comment',
        '}  // end',
      ].join('\n'),
    );
    expect(d.title).toBe('Shop #1');
    expect(d.direction).toBe('down');
    expect(d.groups.map((g) => [g.id, g.label])).toEqual([
      ['be', 'Back # end'],
      ['empty', 'E'],
    ]);
    expect(d.nodes.find((n) => n.id === 'api')).toMatchObject({ parent: 'be', label: 'API' });
    expect(d.positions).toEqual({ api: { x: 10, y: 20 } });
  });
});

describe('printing labels and values that look like comments', () => {
  it('quotes them only when they would otherwise read as a comment', () => {
    expect(printLabel('# of users')).toBe('"# of users"');
    expect(printLabel('// TODO')).toBe('"// TODO"');
    expect(printLabel('#')).toBe('"#"');
    expect(printLabel('x #')).toBe('"x #"');
    expect(printLabel('C# service')).toBe('C# service');
    expect(printLabel('Issue #42')).toBe('Issue #42');
    expect(printAttrs({ color: '#2563eb', link: 'https://x.dev/a#b' })).toBe('[color: #2563eb, link: https://x.dev/a#b]');
    expect(printAttrs({ note: '# x' })).toBe('[note: "# x"]');
  });

  it('round-trips node labels and attribute values through add_node', () => {
    for (const s of TRICKY) {
      const src = applyEdit('', { op: 'add_node', id: 'a', label: s, attrs: { note: s } });
      const n = clean(src).nodes[0];
      expect(n.label, src).toBe(s);
      expect(n.note, src).toBe(s);
    }
  });

  it('round-trips edge labels through add_edge and update_edge', () => {
    for (const s of TRICKY) {
      const added = applyEdit('a\nb\n', { op: 'add_edge', from: 'a', to: 'b', label: s, attrs: { color: '#2563eb' } });
      expect(clean(added).edges[0].label, added).toBe(s);
      const updated = applyEdit('a -> b: x\n', { op: 'update_edge', id: 'a->b', label: s });
      expect(clean(updated).edges[0].label, updated).toBe(s);
    }
  });

  it('round-trips group labels and titles', () => {
    for (const s of TRICKY) {
      const src = applyEdits('a\n', [
        { op: 'add_group', id: 'g', label: s, members: ['a'] },
        { op: 'set', key: 'title', value: s },
      ]).source;
      const d = clean(src);
      expect(d.groups[0].label, src).toBe(s);
      expect(d.title, src).toBe(s.trim()); // titles are trimmed
    }
  });
});

describe('edits keep trailing comments', () => {
  const src = [
    'title "Shop"  # working title',
    'a: A [shape: person]  # the user',
    'b: B // backend',
    'group g "G" {  # grouped',
    '  c: C',
    '}',
    'a -> b: calls  # sync',
    'a -> c & b  # fan out',
    '',
    'layout {',
    '  a: 10, 20  # pinned by hand',
    '}',
  ].join('\n');

  it('update_node', () => {
    const out = applyEdit(src, { op: 'update_node', id: 'a', label: '# of users', attrs: { color: '#2563eb' } });
    expect(out).toContain('a: "# of users" [shape: person, color: #2563eb]  # the user');
    expect(clean(out).nodes[0]).toMatchObject({ label: '# of users', color: '#2563eb' });
  });

  it('rename_node', () => {
    const out = applyEdit(src, { op: 'rename_node', id: 'a', newId: 'user' });
    expect(out).toContain('user: A [shape: person]  # the user');
    expect(out).toContain('user -> b: calls  # sync');
    expect(out).toContain('user -> c & b  # fan out');
    expect(out).toContain('  user: 10, 20  # pinned by hand');
    clean(out);
  });

  it('update_edge and remove_edge on a fan-out line', () => {
    const upd = applyEdit(src, { op: 'update_edge', id: 'a->b', label: 'C# // x' });
    expect(upd).toContain('a -> b: "C# // x"  # sync');
    expect(clean(upd).edges.find((e) => e.from === 'a' && e.to === 'b')!.label).toBe('C# // x');
    const rem = applyEdit(src, { op: 'remove_edge', id: 'a->c' });
    expect(rem).toContain('a -> b  # fan out');
    clean(rem);
  });

  it('update_group, set and move', () => {
    expect(applyEdit(src, { op: 'update_group', id: 'g', label: 'H' })).toContain('group g "H" {  # grouped');
    expect(applyEdit(src, { op: 'set', key: 'title', value: 'Store' })).toContain('title "Store"  # working title');
    const moved = applyEdit(src, { op: 'move', id: 'a', x: 50, y: 60 });
    expect(moved).toContain('  a: 50, 60  # pinned by hand');
    expect(setNodePositions(src, { a: { x: 1, y: 2 } })).toContain('  a: 1, 2  # pinned by hand');
    expect(clean(moved).positions.a).toEqual({ x: 50, y: 60 });
  });
});

describe('importers print labels that look like comments so they parse back', () => {
  it('Mermaid', () => {
    const { source } = importMermaid('flowchart LR\n  A["# of users"] -->|"// sync"| B["Issue #42"]\n  C[C# svc] --> D["x # y"]\n  D --> E["#"]');
    const d = clean(source);
    expect(d.nodes.map((n) => n.label)).toEqual(expect.arrayContaining(['# of users', 'Issue #42', 'C# svc', 'x # y', '#']));
    expect(d.edges.map((e) => e.label)).toContain('// sync');
  });

  it('DOT', () => {
    const { source } = importDot('digraph { a [label="# of users", color="#2563eb"]; b [label="x // y"]; a -> b [label="// todo"]; }');
    const d = clean(source);
    expect(d.nodes.map((n) => n.label)).toEqual(expect.arrayContaining(['# of users', 'x // y']));
    expect(d.edges[0].label).toBe('// todo');
  });

  it('draw.io', async () => {
    const xml = `<mxfile><diagram><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>
<mxCell id="n1" value="# of users" style="rounded=1;fillColor=#2563eb;" vertex="1" parent="1"><mxGeometry x="0" y="0" width="80" height="40" as="geometry"/></mxCell>
<mxCell id="n2" value="// todo" vertex="1" parent="1"><mxGeometry x="200" y="0" width="80" height="40" as="geometry"/></mxCell>
<mxCell id="e1" value="a # b" edge="1" source="n1" target="n2" parent="1"><mxGeometry relative="1" as="geometry"/></mxCell>
</root></mxGraphModel></diagram></mxfile>`;
    const { source } = await importDrawio(xml);
    const d = clean(source);
    expect(d.nodes.map((n) => n.label)).toEqual(expect.arrayContaining(['# of users', '// todo']));
    expect(d.edges[0].label).toBe('a # b');
  });
});

describe('diagnostics when a comment cuts a line short', () => {
  it('warns about a label that is all comment, with the quoted fix', () => {
    const d = parse('a: # of users').diagram;
    expect(d.diagnostics).toEqual([
      expect.objectContaining({ severity: 'warning', line: 1, col: 4, message: expect.stringContaining('Empty label'), hint: expect.stringContaining('a: "# of users"') }),
    ]);
    expect(parse('a -> b: // later').diagram.diagnostics[0]).toMatchObject({ severity: 'warning', hint: expect.stringContaining('a -> b: "// later"') });
    expect(parse('a  # no label').diagram.diagnostics).toEqual([]);
  });

  it('explains errors on a line a comment cut short', () => {
    const [d] = parse('a: A [note: # x]').diagram.diagnostics;
    expect(d.severity).toBe('error');
    expect(d.hint).toContain('starts a comment');
    expect(parse('a: A [note: x').diagram.diagnostics[0].hint ?? '').not.toContain('comment');
  });
});
