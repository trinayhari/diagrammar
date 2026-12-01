import { afterEach, describe, expect, it } from 'vitest';
import { env, isSourceFile, stripSourceExt } from '../src/names.js';

describe('names from before the FlowDraft → Diagrammar rename', () => {
  afterEach(() => {
    delete process.env.DIAGRAMMAR_TEST_X;
    delete process.env.FLOWDRAFT_TEST_X;
  });

  it('reads DIAGRAMMAR_* and falls back to FLOWDRAFT_*', () => {
    expect(env('TEST_X')).toBeUndefined();
    process.env.FLOWDRAFT_TEST_X = 'old';
    expect(env('TEST_X')).toBe('old');
    process.env.DIAGRAMMAR_TEST_X = 'new';
    expect(env('TEST_X')).toBe('new');
  });

  it('treats .dg and .fd as source files', () => {
    expect(isSourceFile('a.dg')).toBe(true);
    expect(isSourceFile('a.fd')).toBe(true);
    expect(isSourceFile('a.svg')).toBe(false);
    expect(stripSourceExt('x/a.DG')).toBe('x/a');
    expect(stripSourceExt('a.fd')).toBe('a');
    expect(stripSourceExt('a.png')).toBe('a.png');
  });
});
