import { describe, expect, it } from 'vitest';
import { merge3 } from '../src/lib/diff';
import { UndoStack } from '../src/lib/undo';

const m3 = (b: string, m: string, t: string) => {
  const r = merge3(b, m, t);
  return r.ok ? r.source : null;
};

describe('UndoStack', () => {
  it('undoes and redoes whole sources', () => {
    const u = new UndoStack({ source: 'a' });
    u.push({ source: 'b' });
    u.push({ source: 'c' });
    expect(u.undo()!.source).toBe('b');
    expect(u.undo()!.source).toBe('a');
    expect(u.undo()).toBeNull();
    expect(u.redo()!.source).toBe('b');
    u.push({ source: 'x' });
    expect(u.canRedo).toBe(false);
  });
  it('coalesces a typing burst into one step', () => {
    const u = new UndoStack({ source: '' });
    u.push({ source: 'a' }, { coalesce: 'typing', now: 0 });
    u.push({ source: 'ab' }, { coalesce: 'typing', now: 200 });
    u.push({ source: 'abc' }, { coalesce: 'typing', now: 400 });
    u.push({ source: 'abcd' }, { coalesce: 'typing', now: 5000 }); // after a pause: new step
    expect(u.undo()!.source).toBe('abc');
    expect(u.undo()!.source).toBe('');
  });
  it('keeps canvas steps separate from typing', () => {
    const u = new UndoStack({ source: '' });
    u.push({ source: 'a' }, { coalesce: 'typing', now: 0 });
    u.push({ source: 'a\nb' }, { now: 100 }); // a canvas edit
    u.push({ source: 'a\nbc' }, { coalesce: 'typing', now: 200 });
    expect(u.undo()!.source).toBe('a\nb');
    expect(u.undo()!.source).toBe('a');
  });
  it('ignores no-op pushes and resets', () => {
    const u = new UndoStack({ source: 'a' });
    u.push({ source: 'a' });
    expect(u.canUndo).toBe(false);
    u.push({ source: 'b' });
    u.reset('z');
    expect(u.canUndo).toBe(false);
    expect(u.current.source).toBe('z');
  });
  it('rebases history onto a remote change, so undo keeps their work', () => {
    const u = new UndoStack({ source: 'a: A\nb: B\n\na -> b\n' });
    u.push({ source: 'a: A\nb: B\nc: C\n\na -> b\n' }); // ours
    // an agent relabels b
    u.rebase('a: A\nb: B\nc: C\n\na -> b\n', 'a: A\nb: Agent\nc: C\n\na -> b\n', m3);
    expect(u.current.source).toBe('a: A\nb: Agent\nc: C\n\na -> b\n');
    // undo removes our node, not their label
    expect(u.undo()!.source).toBe('a: A\nb: Agent\n\na -> b\n');
    expect(u.canUndo).toBe(false);
    expect(u.redo()!.source).toBe('a: A\nb: Agent\nc: C\n\na -> b\n');
  });
  it('drops history that overlaps a remote change instead of reverting it', () => {
    const u = new UndoStack({ source: 'x: 0\ny: 0\n' });
    u.push({ source: 'x: 1\ny: 0\n' });
    u.push({ source: 'x: 1\ny: 1\n' });
    // the agent rewrites x: undoing to "x: 0" would revert them, so that step goes; "y" can still be undone
    u.rebase('x: 1\ny: 1\n', 'x: agent\ny: 1\n', m3);
    expect(u.undo()!.source).toBe('x: agent\ny: 0\n');
    expect(u.canUndo).toBe(false);
  });
});
