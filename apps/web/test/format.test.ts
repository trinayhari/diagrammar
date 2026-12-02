import { EXAMPLES, parse } from '@diagrammar/core';
import { describe, expect, it } from 'vitest';
import { formatSource } from '../src/lib/format';

const shape = (src: string) => JSON.stringify(parse(src).diagram, (k, v) => (k === 'line' || k === 'endLine' || k === 'col' ? undefined : v));

describe('formatSource', () => {
  it('re-indents groups and layout blocks, trims, and collapses blank lines', () => {
    const src = 'title "X"\n\n\n\ngroup aws "AWS" {\n api: API   \n      group vpc "VPC" {\n db: DB # the store {\n}\n }\nweb -> api\nlayout {\n api: 10, 20\n}\n\n';
    expect(formatSource(src)).toBe('title "X"\n\ngroup aws "AWS" {\n  api: API\n  group vpc "VPC" {\n    db: DB # the store {\n  }\n}\nweb -> api\nlayout {\n  api: 10, 20\n}\n');
  });

  it('keeps every example the same diagram, and is idempotent', () => {
    for (const ex of Object.values(EXAMPLES)) {
      const f = formatSource(ex.source);
      expect(shape(f)).toBe(shape(ex.source));
      expect(formatSource(f)).toBe(f);
    }
  });

  it('leaves one-line groups and comments alone', () => {
    expect(formatSource('group g "G" {}\n# } not a brace\na -> b\n')).toBe('group g "G" {}\n# } not a brace\na -> b\n');
  });
});
