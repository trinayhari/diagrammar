import { describe, expect, it } from 'vitest';
import { UndoStack } from '../src/lib/undo';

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
});
