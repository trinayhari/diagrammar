import { describe, expect, it } from 'vitest';
import { isValidName } from '../../../packages/cli/src/store';
import { normalizeDiagramName } from '../src/lib/util';

describe('normalizeDiagramName', () => {
  it('produces names the server accepts', () => {
    const cases = ['My Diagram', 'payments/Checkout Flow.fd', 'v1.2 notes', '_draft/-x', 'a//b', ' spaced / out '];
    expect(cases.map(normalizeDiagramName)).toEqual(['my-diagram', 'payments/checkout-flow', 'v1-2-notes', 'draft/x', 'a/b', 'spaced/out']);
    for (const c of cases) expect(isValidName(normalizeDiagramName(c))).toBe(true);
  });
});
