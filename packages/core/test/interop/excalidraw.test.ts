import { describe, expect, it } from 'vitest';
import { exportExcalidraw, layoutDiagram, parse } from '../../src/index.js';
import { icons } from './helpers.js';

const SAMPLE = `title "Checkout"
user: Customer [shape: person]
group aws "AWS" [color: orange] {
  group vpc "VPC" {
    fn: Lambda [icon: logos:aws-lambda]
    svc: Order service [color: blue]
    check: Valid? [shape: diamond]
  }
  db: Orders DB [shape: cylinder]
}
c: Start [shape: circle]
t: plain words [shape: text]
r: Box [shape: rect]
user -> fn: HTTPS
fn -> svc -> check
check ..> db: yes [color: red]
db <-> c
c -- t
t -> r [style: dotted, arrow: diamond]
user -> aws
`;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type El = Record<string, any>;

async function scene(opts: Parameters<typeof exportExcalidraw>[2] = { icons }) {
  const d = parse(SAMPLE).diagram;
  const layout = await layoutDiagram(d);
  const json = JSON.parse(exportExcalidraw(d, layout, opts));
  const els: El[] = json.elements;
  const byId = new Map(els.map((e) => [e.id, e]));
  const nodeEl = (id: string) => els.find((e) => e.id.startsWith(`node-${id}-`))!;
  return { d, layout, json, els, byId, nodeEl };
}

describe('exportExcalidraw', () => {
  it('is a valid scene with unique ids and ordered fractional indices', async () => {
    const { json, els } = await scene();
    expect(json).toMatchObject({ type: 'excalidraw', version: 2 });
    expect(json.appState.viewBackgroundColor).toBe('#fafafa');
    expect(new Set(els.map((e) => e.id)).size).toBe(els.length);
    const idx = els.map((e) => e.index);
    expect([...idx].sort()).toEqual(idx);
    for (const e of els) {
      expect(e).toMatchObject({ angle: 0, isDeleted: false, opacity: 100 });
      expect(typeof e.seed).toBe('number');
      expect(Array.isArray(e.boundElements)).toBe(true);
    }
  });

  it('uses rectangles, ellipses and diamonds, with text bound to its container', async () => {
    const { nodeEl, byId, els } = await scene();
    expect(nodeEl('svc').type).toBe('rectangle');
    expect(nodeEl('svc').roundness).toEqual({ type: 3 });
    expect(nodeEl('r').roundness).toBe(null);
    expect(nodeEl('c').type).toBe('ellipse');
    expect(nodeEl('check').type).toBe('diamond');
    expect(nodeEl('t').type).toBe('text');
    expect(nodeEl('svc').strokeColor).toBe('#6d93e8');
    for (const shape of [nodeEl('svc'), nodeEl('c'), nodeEl('check'), nodeEl('db')]) {
      const bound = shape.boundElements.filter((b: El) => b.type === 'text');
      expect(bound.length).toBe(1);
      const text = byId.get(bound[0].id)!;
      expect(text.containerId).toBe(shape.id);
      expect(text.verticalAlign).toBe('middle');
    }
    expect(els.find((e) => e.type === 'text' && e.text === 'Order service')).toBeDefined();
  });

  it('binds arrows to the elements they connect, both ways', async () => {
    const { els, byId, nodeEl } = await scene();
    const arrows = els.filter((e) => e.type === 'arrow');
    expect(arrows.length).toBe(parse(SAMPLE).diagram.edges.length);
    for (const a of arrows) {
      expect(a.points[0]).toEqual([0, 0]);
      expect(a.points.length).toBeGreaterThanOrEqual(2);
      for (const key of ['startBinding', 'endBinding']) {
        const target = byId.get(a[key].elementId)!;
        expect(target.boundElements).toContainEqual({ type: 'arrow', id: a.id });
      }
    }
    const dashed = arrows.find((a) => a.startBinding.elementId === nodeEl('check').id)!;
    expect(dashed).toMatchObject({ strokeStyle: 'dashed', strokeColor: '#e0737a', endArrowhead: 'triangle', startArrowhead: null });
    const both = arrows.find((a) => a.startBinding.elementId === nodeEl('db').id)!;
    expect([both.startArrowhead, both.endArrowhead]).toEqual(['triangle', 'triangle']);
    const dotted = arrows.find((a) => a.startBinding.elementId === nodeEl('t').id)!;
    expect([dotted.strokeStyle, dotted.endArrowhead]).toEqual(['dotted', 'diamond']);
    // edge to a group binds to the group's rectangle
    const toGroup = arrows.find((a) => byId.get(a.endBinding.elementId)!.id.startsWith('group-aws-'))!;
    expect(toGroup).toBeDefined();
    // edge labels are text bound to the arrow
    const labelled = arrows.find((a) => a.boundElements.some((b: El) => b.type === 'text'))!;
    expect(byId.get(labelled.boundElements.find((b: El) => b.type === 'text').id)!.containerId).toBe(labelled.id);
  });

  it('draws groups as rectangles behind their members, with a label', async () => {
    const { els, layout } = await scene();
    const aws = els.find((e) => e.id.startsWith('group-aws-'))!;
    expect(aws.type).toBe('rectangle');
    expect([aws.width, aws.height]).toEqual([layout.groups.aws.w, layout.groups.aws.h]);
    expect(aws.strokeColor).toBe('#ee9761');
    expect(els.find((e) => e.id.startsWith('grouplabel-aws-'))!.text).toBe('AWS');
    const vpc = els.find((e) => e.id.startsWith('group-vpc-'))!;
    expect(vpc.strokeStyle).toBe('solid'); // plain groups are soft panels with a solid hairline
    expect(els.indexOf(aws)).toBeLessThan(els.findIndex((e) => e.type === 'arrow'));
    expect(els.indexOf(vpc)).toBeLessThan(els.findIndex((e) => e.id.startsWith('node-')));
  });

  it('embeds icons as image files when given a resolver', async () => {
    const { json, nodeEl } = await scene();
    const img = nodeEl('fn');
    expect(img.type).toBe('image');
    const file = json.files[img.fileId];
    expect(file.mimeType).toBe('image/svg+xml');
    expect(file.dataURL).toMatch(/^data:image\/svg\+xml;base64,/);
    const noIcons = await scene({});
    expect(noIcons.nodeEl('fn').type).toBe('rectangle');
  });

  it('embeds inline icons for shaped nodes too, grouped with the shape and a label beside the icon', async () => {
    const d = parse('api: Payments API [shape: rounded, icon: logos:aws-lambda]\ndb: Orders [shape: cylinder, icon: logos:aws-lambda, color: green]\nnote: Docs [shape: text, icon: logos:aws-lambda]\napi -> db\nnote -> api').diagram;
    const layout = await layoutDiagram(d);
    const json = JSON.parse(exportExcalidraw(d, layout, { icons }));
    const els: El[] = json.elements;
    const find = (prefix: string) => els.find((e) => e.id.startsWith(prefix))!;
    for (const id of ['api', 'db']) {
      const shape = find(`node-${id}-`);
      const img = find(`icon-${id}-`);
      const label = find(`label-${id}-`);
      expect(shape.type).toBe('rectangle');
      expect(img).toMatchObject({ type: 'image', width: 20, height: 20, status: 'saved' });
      expect(json.files[img.fileId].dataURL).toMatch(/^data:image\/svg\+xml;base64,/);
      // grouped, so they move together; the label is free text to the right of the icon, inside the box
      expect(img.groupIds).toEqual(shape.groupIds);
      expect(label.groupIds).toEqual(shape.groupIds);
      expect(label.containerId).toBe(null);
      expect(label.x).toBeGreaterThanOrEqual(img.x + img.width);
      expect(img.x).toBeGreaterThan(shape.x);
      expect(label.x + label.width).toBeLessThanOrEqual(shape.x + shape.width + 1);
      expect(img.y + img.height / 2).toBeCloseTo(shape.y + shape.height / 2, 0);
      expect(els.indexOf(img)).toBeGreaterThan(els.indexOf(shape));
    }
    // differently colored icons are separate files (the SVG is tinted with the node's color)
    expect(find('icon-api-').fileId).not.toBe(find('icon-db-').fileId);
    // a text node with an icon: the icon beside its text, which arrows still bind to
    const note = find('node-note-');
    expect(note.type).toBe('text');
    expect(find('icon-note-').groupIds).toEqual(note.groupIds);
    const arrow = els.find((e) => e.type === 'arrow' && e.startBinding?.elementId === note.id);
    expect(arrow).toBeTruthy();
    // without a resolver, shaped nodes keep their bound label and no image
    const plain: El[] = JSON.parse(exportExcalidraw(d, layout, {})).elements;
    expect(plain.some((e) => e.type === 'image')).toBe(false);
    expect(plain.find((e) => e.id.startsWith('label-api-'))!.containerId).toMatch(/^node-api-/);
  });

  it('can use frames for top-level groups', async () => {
    const { els } = await scene({ frames: true });
    const frame = els.find((e) => e.type === 'frame')!;
    expect(frame.name).toBe('AWS');
    const db = els.find((e) => e.id.startsWith('node-db-'))!;
    expect(db.frameId).toBe(frame.id);
    expect(els.find((e) => e.id.startsWith('group-vpc-'))!.frameId).toBe(frame.id);
    expect(els.indexOf(frame)).toBe(els.length - 1);
  });
});
