// The diagram look: theme tokens, palette, node geometry, group kinds, edge pills and heads.
import { describe, expect, it } from 'vitest';
import {
  EXAMPLES,
  GROUP_KINDS,
  PALETTE,
  THEME_DEFS,
  applyEdit,
  edgeLabelSize,
  groupHeader,
  groupStyle,
  nodeColors,
  nodeGeometry,
  paletteColor,
  parse,
  render,
  textWidth,
} from '../src/index.js';
import { nodeOutline, distanceToOutline } from '../src/outline.js';

const icons = (name: string) =>
  name.includes('nope') ? undefined : { body: `<rect data-icon="${name}" width="24" height="24"/>`, width: 24, height: 24 };
const node = (src: string) => parse(src).diagram.nodes[0];
const group = (src: string) => parse(src).diagram.groups[0];

describe('theme tokens', () => {
  it('match the design (default and dark)', () => {
    expect(THEME_DEFS.default).toMatchObject({
      background: '#fafafa',
      text: '#1a1718',
      mutedText: '#6b6768',
      nodeFill: '#ffffff',
      nodeStroke: '#dad6d7',
      nodeStrokeWidth: 1.25,
      groupFill: '#f5f4f4',
      groupFillNested: '#ffffff',
      groupStroke: '#e3e0e1',
      groupText: '#373737',
      edge: '#8e898a',
      edgeLabelBg: '#ffffff',
      edgeLabelBorder: '#e8e6e7',
      edgeLabelText: '#5e5a5b',
      tileFill: '#f0efef',
      tileGlyph: '#373737',
      person: '#4a4647',
      noteFill: '#ffffe0',
      font: 'Geist, Inter, system-ui, sans-serif',
    });
    expect(THEME_DEFS.dark).toMatchObject({
      background: '#151314',
      text: '#edebec',
      mutedText: '#a19c9d',
      nodeFill: '#1e1c1d',
      nodeStroke: '#3a3637',
      groupFill: '#191718',
      groupStroke: '#2e2a2b',
      edge: '#7e797a',
      edgeLabelBg: '#1c1a1b',
      edgeLabelBorder: '#332f30',
      edgeLabelText: '#b5b0b1',
      brandTileFill: '#ffffff',
      dark: true,
    });
  });

  it('draws the title 20/400 and nodes at 1.25 with radius 12', async () => {
    const { svg } = await render('title "Shop"\na: API', { icons });
    expect(svg).toMatch(/font-size="20" font-weight="400" letter-spacing="-0.4"[^>]*data-fd-kind="title"/);
    expect(svg).toContain('rx="12" fill="#ffffff" stroke="#dad6d7" stroke-width="1.25"');
    expect(svg).toMatch(/font-size="13" font-weight="500" fill="#1a1718"[^>]*>API</);
  });

  it('keeps mono and sketch working', async () => {
    for (const theme of ['mono', 'sketch']) {
      const { svg } = await render(`theme ${theme}\ngroup g "G" [kind: vpc] {\n  a: A [icon: aws:lambda]\n}\na -> b: x`, { icons });
      expect(svg).toContain(`data-fd-theme="${theme}"`);
      expect(svg).toContain(THEME_DEFS[theme].background);
    }
  });
});

describe('palette', () => {
  it('has stroke, fill and label for light and dark', () => {
    expect(Object.keys(PALETTE)).toHaveLength(17);
    expect(PALETTE.blue).toEqual({
      accent: '#6d93e8',
      light: { stroke: '#6d93e8', fill: '#eef3fe', label: '#2f55b8' },
      dark: { stroke: '#8dabed', fill: '#232736', label: '#b6c9f3' },
    });
    for (const p of Object.values(PALETTE)) for (const v of [p.light, p.dark]) for (const c of Object.values(v)) expect(c).toMatch(/^#[0-9a-f]{6}$/);
    expect(paletteColor('Red', true)).toEqual(PALETTE.red.dark);
    expect(paletteColor('#ff0000', false)).toBeUndefined();
    expect(paletteColor('constructor', false)).toBeUndefined();
  });

  it('colours a node with stroke and fill, leaving its label neutral', () => {
    const n = node('a: A [color: green]');
    expect(nodeColors(n, THEME_DEFS.default)).toMatchObject({ stroke: '#5db07f', fill: '#eaf6ee', text: '#1a1718' });
    expect(nodeColors(n, THEME_DEFS.dark)).toMatchObject({ stroke: '#81c19b', fill: '#212c25', text: '#edebec' });
    expect(nodeColors(node('a: A [text: red]'), THEME_DEFS.default).text).toBe('#ae3640');
  });

  it('colours a group with the fill, the stroke at 55% and the label color for its title', () => {
    const st = groupStyle(group('group g "G" [color: blue] {\n  a\n}'), 0, THEME_DEFS.default);
    expect(st).toMatchObject({ fill: '#eef3fe', stroke: '#6d93e88c', title: '#2f55b8', radius: 12, strokeWidth: 1 });
  });

  it('tints only the line and the head of a coloured edge', async () => {
    const { svg } = await render('a -> b: hi [color: red]', { icons });
    const edge = svg.slice(svg.indexOf('data-fd-kind="edge"'));
    expect(edge).toContain('stroke="#e0737a" stroke-width="1.5"');
    expect(edge).toContain('fill="#e0737a"/>'); // the arrow head
    expect(edge).toContain('fill="#5e5a5b"'); // the pill's text stays neutral
  });
});

describe('node geometry', () => {
  it('pads boxes 10 × 14 with a 96 × 40 minimum and 13 px labels on 18 px lines', () => {
    expect(nodeGeometry(node('a: A'))).toMatchObject({ w: 96, h: 40, fontSize: 13, lineHeight: 18 });
    const long = nodeGeometry(node('a: Order service with a name'));
    expect(long.w).toBe(Math.ceil(textWidth('Order service with a name', 13) + 28));
    expect(long.h).toBe(40);
  });

  it('wraps labels at 180 px to at most two lines, widening rather than taking a third', () => {
    const g = nodeGeometry(node('a: Receives order events and fans them out to billing, shipping and email'));
    expect(g.lines).toHaveLength(2);
    expect(g.h).toBe(2 * 18 + 20);
    // Explicit line breaks are kept.
    expect(nodeGeometry(node('a: "one\\ntwo\\nthree"')).lines).toEqual(['one', 'two', 'three']);
  });

  it('draws icon nodes as a 48 px tile with a 12.5/500 label 8 px below and a sublabel under it', () => {
    const g = nodeGeometry(node('a: Route 53 [icon: aws:route-53, sublabel: DNS]'));
    expect(g).toMatchObject({ fontSize: 12.5, lineHeight: 16, sub: ['DNS'] });
    expect(g.h).toBe(48 + 8 + 16 + 1 + 14);
    expect(nodeGeometry(node('a: S3 [icon: aws:s3]')).h).toBe(48 + 8 + 16);
  });

  it('leaves room for a 20 px inline icon and its 8 px gap', () => {
    const plain = nodeGeometry(node('a: A pretty long service name [shape: rounded]'));
    const withIcon = nodeGeometry(node('a: A pretty long service name [shape: rounded, icon: aws:lambda]'));
    expect(withIcon.w - plain.w).toBe(28);
  });

  it('sizes edge label pills 20 tall with 7 px padding', () => {
    const s = edgeLabelSize('POST /checkout');
    expect(s.h).toBe(20);
    expect(s.w).toBe(Math.ceil(textWidth('POST /checkout', 11) + 16));
  });
});

describe('icon nodes', () => {
  it('draws official icons as shipped, logos on a white tile, glyphs on a soft tile', async () => {
    const { svg } = await render('a: Lambda [icon: aws:lambda]\nb: Stripe [icon: logos:stripe]\nc: Users [icon: lucide:users]\nd: Fn [icon: azure:functions]', { icons });
    const of = (id: string) => svg.slice(svg.indexOf(`data-fd-id="${id}"`), svg.indexOf('</g>', svg.indexOf(`data-fd-id="${id}"`)));
    expect(of('a')).not.toContain('rx="10" fill='); // AWS's square is the tile
    expect(of('a')).toMatch(/<svg x="[\d.]+" y="0" width="48" height="48"/);
    expect(of('b')).toContain('rx="10" fill="#ffffff" stroke="#e8e6e7" stroke-width="1"');
    expect(of('b')).toMatch(/width="28" height="28"/);
    expect(of('c')).toContain('rx="10" fill="#f0efef"');
    expect(of('c')).toContain('color="#373737"');
    expect(of('d')).toMatch(/width="40" height="40"/); // Azure at 40, as Microsoft's guide shows it
  });

  it('draws one-color logos in a dark ink on their white tile, in the dark theme too', async () => {
    const { svg } = await render('theme dark\np: PagerDuty [icon: simple-icons:pagerduty]', { icons });
    const of = svg.slice(svg.indexOf('data-fd-id="p"'));
    expect(of).toContain('rx="10" fill="#ffffff"');
    expect(of).toMatch(/width="28" height="28" viewBox="0 0 24 24" color="#1a1718"/);
  });

  it('draws inline AWS icons clipped to a radius of 4 and glyphs on a 20 px tile', async () => {
    const { svg } = await render('a: orders-api [shape: rounded, icon: aws:fargate]\nb: Cache [shape: rounded, icon: lucide:database]', { icons });
    expect(svg).toMatch(/<clipPath id="fdc\d+"><rect [^>]*width="20" height="20" rx="4"\/>/);
    expect(svg).toContain('width="20" height="20" rx="5" fill="#f0efef"');
  });

  it('marks an unknown icon with a dashed "?" box and reports it', async () => {
    const r = await render('a: Bad [icon: aws:nope]', { icons });
    expect(r.svg).toContain('stroke-dasharray="4 3"');
    expect(r.missingIcons).toEqual(['aws:nope']);
  });
});

describe('group kinds', () => {
  it('parses kind, with "did you mean" for a typo', () => {
    expect(group('group v "VPC" [kind: vpc] {\n  a\n}').kind).toBe('vpc');
    const d = parse('group v "VPC" [kind: vcp] {\n  a\n}').diagram;
    expect(d.groups[0].kind).toBeUndefined();
    expect(d.diagnostics[0]).toMatchObject({ severity: 'warning', line: 1, message: 'Unknown group kind "vcp"', hint: 'Did you mean "vpc"?' });
    expect(parse('group v "V" [kind: banana] {\n  a\n}').diagram.diagnostics[0].hint).toContain('aws-cloud');
  });

  it('gives each kind its line, fill, corner and title color, light and dark', () => {
    const st = (kind: string, dark = false) => groupStyle(group(`group g "G" [kind: ${kind}] {\n  a\n}`), 0, dark ? THEME_DEFS.dark : THEME_DEFS.default);
    expect(st('aws-cloud')).toMatchObject({ stroke: '#232f3e', fill: 'none', radius: 0, title: '#232f3e', icon: 'aws:group-cloud-logo' });
    expect(st('aws-cloud', true)).toMatchObject({ stroke: '#8f96a3', title: '#c9ced6' });
    expect(st('region')).toMatchObject({ stroke: '#00a4a6', dash: '4 3', icon: 'aws:group-region', title: '#00797b' });
    expect(st('az')).toMatchObject({ dash: '4 3', icon: undefined });
    expect(st('vpc')).toMatchObject({ stroke: '#8c4fff', icon: 'aws:group-vpc', title: '#6b33e0' });
    expect(st('vpc', true)).toMatchObject({ stroke: '#9a6bff', title: '#b596ff' });
    expect(st('public-subnet')).toMatchObject({ stroke: '#7aa116', fill: '#f2f6e8', icon: 'aws:group-public-subnet', title: '#4f6b0c' });
    expect(st('private-subnet')).toMatchObject({ stroke: '#00a4a6', fill: '#e6f6f7', icon: 'aws:group-private-subnet' });
    expect(st('security-group')).toMatchObject({ stroke: '#dd344c', fill: 'none', title: '#c32b3f', icon: undefined });
    expect(st('k8s-cluster')).toMatchObject({ stroke: '#326ce5', strokeWidth: 1.25, radius: 12, fill: '#f5f8fe', title: '#1e4fb8', titleWeight: 600 });
    expect(st('namespace')).toMatchObject({ stroke: '#7ea2ee', dash: '4 3', radius: 10, fill: '#ffffff' });
    expect(st('azure-rg')).toMatchObject({ stroke: '#8a8886', dash: '4 3', radius: 4, title: '#005ba1' });
    for (const k of GROUP_KINDS) expect(st(k).kind).toBe(k);
  });

  it('draws the official icon flush in the corner, the title at x 32, and a CIDR in mono', async () => {
    const { svg } = await render('group v "VPC 10.0.0.0/16" [kind: vpc] {\n  a\n}', { icons });
    const g = svg.slice(svg.indexOf('data-fd-kind="group"'));
    const box = /<rect x="([\d.-]+)" y="([\d.-]+)"/.exec(g)!;
    const [x, y] = [Number(box[1]), Number(box[2])];
    expect(g).toContain(`<svg x="${x}" y="${y}" width="24" height="24"`);
    expect(g).toContain('data-icon="aws:group-vpc"');
    expect(g).toMatch(new RegExp(`<text x="${x + 32}" y="${y + 12}" font-size="12" font-weight="500" fill="#6b33e0"`));
    expect(g).toMatch(/>VPC <tspan font-family="'Geist Mono'[^"]*" font-size="11" font-weight="400">10\.0\.0\.0\/16<\/tspan>/);
    expect(groupHeader(group('group v "VPC 10.0.0.0/16" [kind: vpc] {\n  a\n}'))).toMatchObject({ title: 'VPC', cidr: '10.0.0.0/16', titleX: 32 });
  });

  it('uses the dark variant of the AWS Cloud logo in dark themes', async () => {
    const { svg } = await render('theme dark\ngroup c "AWS Cloud" [kind: aws-cloud] {\n  a\n}', { icons });
    expect(svg).toContain('data-icon="aws:group-cloud-logo-dark"');
  });

  it('draws the Kubernetes logo inset, a namespace chip and an Azure cube', async () => {
    const { svg } = await render('group k "prod" [kind: k8s-cluster] {\n  group n "shop" [kind: namespace] {\n    a\n  }\n}\ngroup r "rg" [kind: azure-rg] {\n  b\n}', { icons });
    expect(svg).toContain('data-icon="logos:kubernetes"');
    expect(svg).toMatch(/<svg x="[\d.-]+" y="[\d.-]+" width="22" height="22"/);
    expect(svg).toMatch(/font-size="10.5" font-weight="500" fill="#1e4fb8"[^>]*>ns</);
    expect(svg).toMatch(/width="20" height="20" rx="4" fill="#0078d4"/);
  });

  it('lets icon replace the kind\'s icon, and never reports a kind\'s own icon as unknown', async () => {
    const r = await render('group v "VPC" [kind: vpc, icon: aws:group-account] {\n  a\n}\ngroup k "K" [kind: k8s-cluster] {\n  b\n}', {
      icons: (n) => (n === 'logos:kubernetes' ? undefined : icons(n)),
    });
    expect(r.svg).toContain('data-icon="aws:group-account"');
    expect(r.svg).not.toContain('data-icon="aws:group-vpc"');
    expect(r.missingIcons).toEqual([]);
  });

  it('draws a group with an AWS group icon as that kind (diagrams from before kind)', () => {
    expect(groupStyle(group('group v "VPC" [icon: aws:group-vpc] {\n  a\n}'), 0, THEME_DEFS.default).kind).toBe('vpc');
  });

  it('draws plain groups as soft panels with a 32 px header and 12/600 title', async () => {
    const { svg, layout } = await render('group b "Backend" {\n  a\n}', { icons });
    const box = layout.groups.b;
    expect(svg).toContain(`rx="12" fill="#f5f4f4" stroke="#e3e0e1" stroke-width="1"/>`);
    expect(svg).toMatch(new RegExp(`<text x="${box.x + 12}" y="${box.y + 16}" font-size="12" font-weight="600" fill="#373737"`));
    // GROUP_PAD: 44 on top, 20 at the sides and the bottom.
    const a = layout.nodes.a;
    expect(a.y - box.y).toBe(44);
    expect(box.x + box.w - (a.x + a.w)).toBeGreaterThanOrEqual(20);
    expect(box.y + box.h - (a.y + a.h)).toBe(20);
  });

  it('round-trips kind through edits', () => {
    const src = 'group v "VPC" {\n  a\n}\n';
    expect(applyEdit(src, { op: 'update_group', id: 'v', attrs: { kind: 'vpc' } })).toContain('group v "VPC" [kind: vpc] {');
  });
});

describe('edges', () => {
  it('draws 1.5 px lines, dashed 6 4, dotted round dots, thick 2.5, with 8 px corners', async () => {
    const { svg } = await render('a -> b\nb ..> c\nc -> d [style: dotted]\nd => e', { icons });
    expect(svg).toContain('stroke="#8e898a" stroke-width="1.5" stroke-linejoin="round"');
    expect(svg).toContain('stroke-dasharray="6 4"');
    expect(svg).toContain('stroke-width="2" stroke-dasharray="0 4.5" stroke-linecap="round"');
    expect(svg).toContain('stroke-width="2.5"');
  });

  it('puts arrow tips on the node border with an 8 × 8 head, the line ending 1 px inside its base', async () => {
    const r = await render('a -> b', { icons });
    const pts = r.layout.edges['a->b'].points;
    const tip = pts.at(-1)!;
    expect(tip.x).toBeCloseTo(r.layout.nodes.b.x, 5);
    const edge = r.svg.slice(r.svg.indexOf('data-fd-kind="edge"'));
    const head = /<path d="M([\d.]+),([\d.]+)L([\d.]+),([\d.]+)L([\d.]+),([\d.]+)Z" fill="#8e898a"\/>/.exec(edge)!.slice(1).map(Number);
    expect(head[0]).toBeCloseTo(tip.x, 0);
    expect(head[0] - head[2]).toBeCloseTo(8, 0);
    expect(Math.abs(head[3] - head[5])).toBeCloseTo(8, 0);
    const line = /<path d="M[\d.]+,[\d.]+L([\d.]+),[\d.]+" fill="none" stroke="#8e898a"/.exec(edge)!;
    expect(tip.x - Number(line[1])).toBeCloseTo(7, 0);
  });

  it('draws labels as pills centered on the longest straight segment, clear of corners', async () => {
    const r = await render('direction down\na -> b: POST /checkout', { icons });
    const route = r.layout.edges['a->b'];
    const lab = route.label!;
    const [p, q] = [route.points[0], route.points.at(-1)!];
    expect(lab.x + lab.w / 2).toBeCloseTo(p.x, 1);
    expect(lab.y + lab.h / 2).toBeCloseTo((p.y + q.y) / 2, 1);
    expect(lab.y - p.y).toBeGreaterThanOrEqual(12);
    expect(r.svg).toMatch(/rx="9.5" fill="#ffffff" stroke="#e8e6e7" stroke-width="1" data-fd-kind="edge-label"/);
    expect(r.svg).toMatch(/font-size="11" font-weight="500" fill="#5e5a5b"[^>]*>POST \/checkout</);
  });

  it('keeps pills off nodes and each other', async () => {
    const r = await render(EXAMPLES['aws-web-app'].source, { icons });
    const pills = Object.values(r.layout.edges).flatMap((e) => (e.label ? [e.label] : []));
    const boxes = Object.values(r.layout.nodes);
    const hit = (a: { x: number; y: number; w: number; h: number }, b: typeof a) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
    for (const p of pills) {
      for (const b of boxes) expect(hit(p, b)).toBe(false);
      for (const o of pills) if (o !== p) expect(hit(p, o)).toBe(false);
    }
  });
});

describe('outline snapping', () => {
  it('ends lines on an icon tile and a person figure, centered on the figure where the route allows', async () => {
    const r = await render('a: A [height: 120]\nb: Lambda with a long label [icon: aws:lambda]\nc: User [shape: person]\na -> b\na -> c', { icons });
    const b = r.layout.nodes.b;
    const end = r.layout.edges['a->b'].points.at(-1)!;
    expect(end.y - b.y).toBeCloseTo(24, 0); // the tile's middle
    expect(end.x).toBeCloseTo(b.x + b.w / 2 - 24, 0); // its left edge
    const c = r.layout.nodes.c;
    const pe = r.layout.edges['a->c'].points.at(-1)!;
    expect(pe.y - c.y).toBeCloseTo(32, 0); // across the shoulders
  });

  it('outlines what is drawn for every shape', () => {
    const n = node('a: Lambda [icon: aws:lambda]');
    const poly = nodeOutline(n, 80, 72, 50, false);
    // the 48 px tile, rounded by 10
    expect(distanceToOutline(poly, { x: 16, y: 24 })).toBeLessThan(0.01);
    expect(distanceToOutline(poly, { x: 16, y: 0 })).toBeGreaterThan(2);
  });
});
