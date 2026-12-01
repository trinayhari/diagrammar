import { StringStream } from '@codemirror/language';
import { parse } from '@diagrammar/core';
import { describe, expect, it } from 'vitest';
import { completionContext as ctx } from '../src/lib/cm/context';
import { diagrammarStreamParser as parser } from '../src/lib/cm/language';
import { elementsAtPos } from '../src/lib/model';

/** Tokenize one line with the editor's highlighter: [text, style] pairs, whitespace dropped. */
function tokens(line: string): Array<[string, string | null]> {
  const state = parser.startState!(2);
  const stream = new StringStream(line, 4, 2);
  const out: Array<[string, string | null]> = [];
  while (!stream.eol()) {
    const style = parser.token(stream, state);
    const text = stream.current();
    if (text.trim()) out.push([text, style]);
    stream.start = stream.pos;
  }
  return out;
}

const comment = (line: string) => tokens(line).filter(([, s]) => s === 'comment');

describe('highlighting trailing comments', () => {
  it('marks a trailing comment as a comment, not as label text or invalid', () => {
    expect(comment('a: A [shape: person]  # the user')).toEqual([['# the user', 'comment']]);
    expect(comment('a: Orders  // primary')).toEqual([['// primary', 'comment']]);
    expect(tokens('a: Orders  // primary')).toContainEqual(['Orders  ', 'labelName']);
    expect(comment('title Shop # draft')).toEqual([['# draft', 'comment']]);
    expect(comment('  api: 10, 20  # pinned')).toEqual([['# pinned', 'comment']]);
    expect(comment('}  # end of group')).toEqual([['# end of group', 'comment']]);
  });

  it("doesn't take #, // or quoted text in the code for a comment", () => {
    for (const line of ['a: Issue #42', 'a: C# service', 'a [color: #2563eb]', 'a [link: https://x.dev/a#b]', 'a: "x # y"', 'a: 12" ruler [note: "x # y"]'])
      expect(comment(line), line).toEqual([]);
    expect(tokens('a [color: #2563eb]  # brand')).toContainEqual(['#2563eb', 'color']);
  });

  it("doesn't read an arrow in a comment as an edge", () => {
    expect(tokens('a: A  # a -> b')[0]).toEqual(['a', 'variableName.definition']);
  });
});

describe('completion in a trailing comment', () => {
  it('offers nothing', () => {
    expect(ctx('a -> b  # see -> ')).toBeNull();
    expect(ctx('a: A  # todo [sh')).toBeNull();
    expect(ctx('a  // x')).toBeNull();
  });
  it('still completes code with # in it', () => {
    expect(ctx('a: C# [sh')).toMatchObject({ kind: 'attrKey', prefix: 'sh' });
    expect(ctx('a [color: #25')).toMatchObject({ kind: 'attrValue', key: 'color', prefix: '#25' });
  });
});

describe('selecting from an edge line with a trailing comment', () => {
  it('ignores ids named in the comment', () => {
    const res = parse('a -> b  # see c\nc');
    // "c" in the comment (col 15) is not the node c: the cursor is on the edge line
    expect(elementsAtPos(res, 1, 15)).toEqual([{ kind: 'edge', id: 'a->b' }]);
    expect(elementsAtPos(res, 1, 1)).toEqual([{ kind: 'node', id: 'a' }]);
  });
});
