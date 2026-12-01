import { describe, expect, it } from 'vitest';
import { completionContext as ctx } from '../src/lib/cm/context';

describe('completionContext', () => {
  it('completes attribute keys for nodes, edges and groups', () => {
    expect(ctx('db: DB [')).toMatchObject({ kind: 'attrKey', target: 'node', prefix: '' });
    expect(ctx('db: DB [shape: cylinder, co')).toMatchObject({ kind: 'attrKey', prefix: 'co', used: ['shape'] });
    expect(ctx('a -> b [st')).toMatchObject({ kind: 'attrKey', target: 'edge', prefix: 'st' });
    expect(ctx('group g "G" [')).toMatchObject({ kind: 'attrKey', target: 'group' });
  });
  it('completes attribute values with their key', () => {
    expect(ctx('db: DB [shape: cy')).toMatchObject({ kind: 'attrValue', key: 'shape', prefix: 'cy', from: 15 });
    expect(ctx('x [icon: logos:aw')).toMatchObject({ kind: 'attrValue', key: 'icon', prefix: 'logos:aw' });
  });
  it('completes ids after arrows and &', () => {
    expect(ctx('web -> ap')).toMatchObject({ kind: 'ref', prefix: 'ap', from: 7 });
    expect(ctx('a -> b & ')).toMatchObject({ kind: 'ref', prefix: '' });
    expect(ctx('a ..> ')).toMatchObject({ kind: 'ref' });
  });
  it('completes directive values', () => {
    expect(ctx('direction d')).toMatchObject({ kind: 'directiveValue', directive: 'direction', prefix: 'd' });
    expect(ctx('theme ')).toMatchObject({ kind: 'directiveValue', directive: 'theme' });
  });
  it('stays quiet in labels, strings and comments', () => {
    expect(ctx('web: Web fron')).toBeNull();
    expect(ctx('a -> b: lab')).toBeNull();
    expect(ctx('# a -> ')).toBeNull();
    expect(ctx('x: "a [')).toBeNull();
    expect(ctx('title "My ')).toBeNull();
  });
  it('offers ids and keywords at line start, and node ids in the layout block', () => {
    expect(ctx('  we')).toMatchObject({ kind: 'lineStart', prefix: 'we', indented: true });
    expect(ctx('  we', true)).toMatchObject({ kind: 'layoutEntry', prefix: 'we' });
  });
});
