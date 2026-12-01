/**
 * Hostile and absurd inputs: importers must neither throw, hang, nor print prototype members into the output.
 */
import { describe, expect, it } from 'vitest';
import { importDockerCompose, importDot, importDrawio, importKubernetes, importMermaid, importTerraform, parseXml } from '../../src/index.js';
import { parseClean } from './helpers.js';

const model = (cells: string) => `<mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>${cells}</root></mxGraphModel>`;
const vertex = (id: string, parent: string, style = '', value = id) =>
  `<mxCell id="${id}" value="${value}" style="${style}" vertex="1" parent="${parent}"><mxGeometry x="10" y="10" width="80" height="40" as="geometry"/></mxCell>`;

/** "billion laughs": each level aliases the previous one ten times. */
const yamlBomb = ['a: &a ["lol","lol","lol","lol","lol","lol","lol","lol","lol","lol"]', ...'bcdefghi'.split('').map((c, i) => `${c}: &${c} [${Array(10).fill('*' + 'abcdefghi'[i]).join(',')}]`)].join('\n') + '\n';

describe('importers on hostile input', () => {
  it('draw.io: parent cycles neither hang nor throw', async () => {
    const r = await importDrawio(model(vertex('g1', 'g2', 'group', '') + vertex('g2', 'g1', 'group', '') + vertex('n', 'g1')));
    expect(r.warnings.join(' ')).toMatch(/cycle/);
    parseClean(r.source);
    const r2 = await importDrawio(model(vertex('a', 'b', 'rounded=1') + vertex('b', 'a', 'rounded=1')));
    parseClean(r2.source);
  });

  it('draw.io: deep nesting does not overflow the stack', async () => {
    let cells = '';
    for (let i = 0; i < 3000; i++) cells += vertex(`c${i}`, i ? `c${i - 1}` : '1');
    const r = await importDrawio(model(cells));
    expect(r.source).toContain('c2999');
    parseClean(r.source);
    // deeply nested XML elements
    expect((await importDrawio('<a>'.repeat(100_000))).warnings[0]).toMatch(/mxGraphModel/);
  });

  it('draw.io: invalid numeric entities and NaN geometry are tolerated', async () => {
    const r = await importDrawio(
      model(`<mxCell id="a" value="x &#x110000; &#0; y" vertex="1" parent="1"><mxGeometry x="abc" y="1e999" width="80" height="40" as="geometry"/></mxCell>`),
    );
    expect(r.warnings).toEqual([]);
    expect(r.source).not.toMatch(/NaN|Infinity/);
    parseClean(r.source);
  });

  it('never prints Object.prototype members for names from the file', async () => {
    const outputs = [
      (await importDrawio(model(vertex('a', '1', 'shape=constructor;fillColor=constructor;strokeColor=__proto__', '&constructor; &toString;')))).source,
      importMermaid('flowchart LR\n  A@{ shape: constructor } --> B@{ shape: __proto__ }\n  C@{ shape: toString }\n  style A fill:constructor,stroke:valueOf').source,
      importDot('digraph { a [shape=constructor, color=constructor]; a -> b [arrowhead=toString, arrowtail=__proto__, dir=both] }').source,
      importKubernetes('apiVersion: v1\nkind: constructor\nmetadata: {name: s}\n').source,
      importTerraform('resource "constructor" "x" {}\nresource "toString_x" "y" {}\n').source,
    ];
    for (const s of outputs) {
      expect(s).not.toMatch(/native code|\[object Object\]|function /);
      parseClean(s);
    }
    expect(parseXml('<a constructor="1" __proto__="x"/>').children[0].attrs.constructor).toBe('1');
  });

  it('YAML: refuses alias bombs with a warning instead of throwing, and does not pollute prototypes', () => {
    const k = importKubernetes(yamlBomb + 'kind: Pod\napiVersion: v1\nmetadata: {name: x}\n');
    expect(k.warnings.join(' ')).toMatch(/alias/i);
    const c = importDockerCompose(yamlBomb + 'services: {a: {image: x}}\n');
    expect(c.warnings.join(' ')).toMatch(/alias/i);
    const p = importDockerCompose('services:\n  __proto__: {image: nginx, polluted: 1}\n  web: {image: redis, depends_on: [__proto__]}\n');
    parseClean(p.source);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    importKubernetes('apiVersion: v1\nkind: Service\nmetadata: {name: s}\nspec: {selector: {__proto__: {polluted: 1}}}\n');
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('YAML: accepts anchor-heavy real-world files (one anchor merged into many services)', () => {
    const services = Array.from({ length: 150 }, (_, i) => `  s${i}:\n    <<: *defaults\n    image: app:${i}`).join('\n');
    const r = importDockerCompose(`x-defaults: &defaults\n  restart: always\n  depends_on: [db]\nservices:\n  db: {image: postgres}\n${services}\n`);
    expect(r.warnings).toEqual([]);
    const d = parseClean(r.source);
    expect(d.nodes).toHaveLength(151);
    expect(d.edges).toHaveLength(150);
  });

  it('Mermaid: invalid #NNN; entities in labels and subgraph titles', () => {
    const r = importMermaid('flowchart LR\n  subgraph S["t #99999999;"]\n    A["x #99999999; y"] --> B\n  end');
    expect(r.warnings).toEqual([]);
    expect(parseClean(r.source).nodes.map((n) => n.label)).toEqual(['x #99999999; y', 'B']);
  });

  it('draw.io: refuses a compressed page that inflates past the limit', async () => {
    // 40 MB of zeros deflates to ~40 KB
    const zeros = new Uint8Array(40 * 1024 * 1024);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const cs = new (globalThis as any).CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    writer.write(zeros);
    writer.close();
    const bytes = new Uint8Array(await new Response(cs.readable).arrayBuffer());
    let bin = '';
    for (const b of bytes) bin += String.fromCharCode(b);
    const r = await importDrawio(`<mxfile><diagram name="p">${btoa(bin)}</diagram></mxfile>`);
    expect(r.source).toBe('');
    expect(r.warnings[0]).toMatch(/more than 32 MB/);
  });
});
