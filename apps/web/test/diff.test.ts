import { describe, expect, it } from 'vitest';
import { diffLines, merge3, minimalChange } from '../src/lib/diff';

describe('diffLines', () => {
  it('marks added and removed lines with line numbers', () => {
    const ops = diffLines('a\nb\nc\n', 'a\nx\nc\nd\n');
    expect(ops.map((o) => `${o.type}:${o.text}`)).toEqual(['eq:a', 'del:b', 'add:x', 'eq:c', 'add:d']);
    expect(ops.find((o) => o.text === 'x')!.b).toBe(2);
  });
  it('handles identical and empty texts', () => {
    expect(diffLines('a\n', 'a\n').every((o) => o.type === 'eq')).toBe(true);
    expect(diffLines('', 'a').map((o) => o.type)).toEqual(['del', 'add']);
  });
});

describe('merge3', () => {
  const base = 'title "T"\n\na: A\nb: B\nc: C\n\na -> b\n';
  it('merges changes to different lines', () => {
    const mine = base.replace('a: A', 'a: Alpha');
    const theirs = base.replace('a -> b', 'a -> b\nb -> c');
    const r = merge3(base, mine, theirs);
    expect(r).toEqual({ ok: true, source: 'title "T"\n\na: Alpha\nb: B\nc: C\n\na -> b\nb -> c\n' });
  });
  it('reports overlapping changes as a conflict', () => {
    const r = merge3(base, base.replace('b: B', 'b: Mine'), base.replace('b: B', 'b: Theirs'));
    expect(r.ok).toBe(false);
  });
  it('applies an identical change once', () => {
    const both = base.replace('c: C', 'c: Same');
    expect(merge3(base, both, both)).toEqual({ ok: true, source: both });
  });
  it('treats two insertions at the same place as a conflict', () => {
    expect(merge3('a\nb\n', 'a\nx\nb\n', 'a\ny\nb\n').ok).toBe(false);
  });
  it('merges an insertion right where the other side starts a change (insertion first)', () => {
    const base = 'a: A\nz: Z\n\nlayout {\n  z: 1, 2\n}\n';
    const mine = 'a: A\nz: Z\n'; // undoing a drag drops the layout block
    const theirs = 'a: A\nz: Z\nn: New\n\nlayout {\n  z: 1, 2\n}\n'; // the agent adds a node above it
    expect(merge3(base, mine, theirs)).toEqual({ ok: true, source: 'a: A\nz: Z\nn: New\n' });
    expect(merge3(base, theirs, mine)).toEqual({ ok: true, source: 'a: A\nz: Z\nn: New\n' });
    // two different insertions at one spot still conflict
    expect(merge3('a\nb\n', 'a\nx\nb\n', 'a\ny\nb\n').ok).toBe(false);
  });
  it('short-circuits when one side is unchanged', () => {
    expect(merge3(base, base, 'theirs')).toEqual({ ok: true, source: 'theirs' });
    expect(merge3(base, 'mine', base)).toEqual({ ok: true, source: 'mine' });
  });
});

describe('minimalChange', () => {
  it('finds the single smallest replacement', () => {
    expect(minimalChange('hello world', 'hello brave world')).toEqual({ from: 6, to: 6, insert: 'brave ' });
    expect(minimalChange('abc', 'abc')).toBeNull();
    expect(minimalChange('a -> b', 'a -> c')).toEqual({ from: 5, to: 6, insert: 'c' });
  });
});
