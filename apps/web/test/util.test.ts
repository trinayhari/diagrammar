import { describe, expect, it } from 'vitest';
import { isValidName } from '../../../packages/cli/src/store';
import { normalizeDiagramName, summaryLines } from '../src/lib/util';
import { changedBy } from '../src/components/Banners';

describe('normalizeDiagramName', () => {
  it('produces names the server accepts', () => {
    const cases = ['My Diagram', 'payments/Checkout Flow.dg', 'v1.2 notes', '_draft/-x', 'a//b', ' spaced / out '];
    expect(cases.map(normalizeDiagramName)).toEqual(['my-diagram', 'payments/checkout-flow', 'v1-2-notes', 'draft/x', 'a/b', 'spaced/out']);
    for (const c of cases) expect(isValidName(normalizeDiagramName(c))).toBe(true);
  });
});

describe('summaryLines', () => {
  it('splits a history summary into short capitalized lines', () => {
    expect(summaryLines('moved client to top level; moved api, worker; unpinned client')).toEqual({ lines: ['Moved client to top level', 'Moved api, worker', 'Unpinned client'], more: 0 });
    expect(summaryLines('a; b; c; d; e')).toEqual({ lines: ['A', 'B'], more: 3 });
    expect(summaryLines(undefined)).toEqual({ lines: ['Saved'], more: 0 });
  });
});

describe('changedBy', () => {
  it('says who changed the diagram in the conflict banner', () => {
    expect(changedBy('agent')).toEqual(['An agent', 'changed this diagram']);
    expect(changedBy('agent', 'Claude Code')).toEqual(['Claude Code', 'changed this diagram']);
    expect(changedBy('external')).toEqual(['The file', 'changed on disk']);
    expect(changedBy('user')).toEqual(['You', 'changed this diagram in another tab']);
    expect(changedBy('someone')).toEqual(['Someone else', 'changed this diagram']);
  });
});
