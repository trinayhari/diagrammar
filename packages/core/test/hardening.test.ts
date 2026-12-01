import { describe, expect, it } from 'vitest';
import { parse } from '../src/index.js';

const diags = (src: string) => parse(src).diagram.diagnostics;

describe('attributes before an arrow', () => {
  it('says to declare the node on its own line', () => {
    const [d] = diags('user [shape: person] -> api');
    expect(d.severity).toBe('error');
    expect(d.message).toBe('Attributes before "->"');
    expect(d.col).toBe(22);
    expect(d.hint).toBe('Attributes go at the end of an edge line; declare the node on its own line: user [shape: person], then write the edge: user -> api');
  });

  it('keeps the label in the suggested declaration', () => {
    const [d] = diags('user: User [shape: person] -> api: calls');
    expect(d.hint).toContain('declare the node on its own line: user: User [shape: person], then write the edge: user -> api: calls');
    expect(d.hint).not.toMatch(/Quote labels/);
  });

  it('moves attributes to the end of a chain', () => {
    const [d] = diags('a -> b [color: red] -> c');
    expect(d.message).toBe('Attributes before "->"');
    expect(d.hint).toBe('Attributes go at the end of an edge line, e.g. a -> b -> c [color: red]');
  });

  it('still asks to quote labels for other stray text', () => {
    expect(diags('a: A [shape: rect] extra')[0].hint).toMatch(/Quote labels/);
  });
});
