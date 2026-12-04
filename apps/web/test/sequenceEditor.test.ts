// The code pane on sequence diagrams: highlighting of frames, notes and activations, and completion contexts.
import { StringStream } from '@codemirror/language';
import { describe, expect, it } from 'vitest';
import { completionContext as ctx } from '../src/lib/cm/context';
import { diagrammarStreamParser as parser } from '../src/lib/cm/language';
import { summarizeChange } from '../src/lib/model';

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

describe('sequence highlighting', () => {
  it('marks frame operators as keywords and their guards as labels or strings', () => {
    expect(tokens('alt "card ok" {')).toEqual([
      ['alt', 'keyword'],
      ['"card ok"', 'string'],
      ['{', 'brace'],
    ]);
    expect(tokens('loop every 5s {')).toEqual([
      ['loop', 'keyword'],
      ['every 5s ', 'labelName'],
      ['{', 'brace'],
    ]);
    expect(tokens('  } else "declined" {')).toEqual([
      ['}', 'brace'],
      ['else', 'keyword'],
      ['"declined"', 'string'],
      ['{', 'brace'],
    ]);
    expect(tokens('} and "bill" {')[1]).toEqual(['and', 'keyword']);
  });

  it('marks notes, activations and numbering', () => {
    expect(tokens('note over api, db: one transaction')).toEqual([
      ['note', 'keyword'],
      ['over', 'keyword'],
      ['api', 'variableName.definition'],
      [',', 'punctuation'],
      ['db', 'variableName.definition'],
      [':', 'punctuation'],
      ['one transaction', 'labelName'],
    ]);
    expect(tokens('note right of user: waits').slice(0, 2)).toEqual([
      ['note', 'keyword'],
      ['right of', 'keyword'],
    ]);
    expect(tokens('activate api')).toEqual([
      ['activate', 'keyword'],
      ['api', 'variableName.definition'],
    ]);
    expect(tokens('autonumber')).toEqual([['autonumber', 'keyword']]);
    expect(tokens('mirror on')).toEqual([
      ['mirror', 'keyword'],
      ['on', 'atom'],
    ]);
  });

  it('reads message flags as attribute names', () => {
    expect(tokens('api -> db: insert [activate, color: red]')).toContainEqual(['activate', 'propertyName']);
  });

  it('keeps nodes and edges named like keywords', () => {
    expect(tokens('alt: Alternative')[0]).toEqual(['alt', 'variableName.definition']);
    expect(tokens('loop -> note: x')[0]).toEqual(['loop', 'variableName']);
    expect(tokens('note: Notes')[0]).toEqual(['note', 'variableName.definition']);
  });
});

describe('sequence completion contexts', () => {
  it('completes note positions and the participants after them', () => {
    expect(ctx('note ')).toMatchObject({ kind: 'notePosition', prefix: '' });
    expect(ctx('note ri')).toMatchObject({ kind: 'notePosition', prefix: 'ri' });
    expect(ctx('note over a')).toMatchObject({ kind: 'ref', prefix: 'a' });
    expect(ctx('note over api, d')).toMatchObject({ kind: 'ref', prefix: 'd' });
    expect(ctx('note left of ')).toMatchObject({ kind: 'ref', prefix: '' });
    expect(ctx('note over api: some te')).toBeNull();
  });
  it('completes activation targets and mirror values', () => {
    expect(ctx('activate ap')).toMatchObject({ kind: 'ref', prefix: 'ap' });
    expect(ctx('  deactivate ')).toMatchObject({ kind: 'ref', prefix: '' });
    expect(ctx('mirror o')).toMatchObject({ kind: 'directiveValue', directive: 'mirror', prefix: 'o' });
  });
  it('completes message attribute keys (flags come from the completion source)', () => {
    expect(ctx('api -> db: insert [act')).toMatchObject({ kind: 'attrKey', target: 'edge', prefix: 'act' });
  });
});

describe('sequence history summaries', () => {
  it('says participants, messages and reordering', () => {
    const a = 'kind sequence\na\nb\na -> b: x\nb -> a: y\n';
    expect(summarizeChange(a, a + 'a -> b: z\n')).toBe('Added 1 message');
    expect(summarizeChange(a, 'kind sequence\nb\na\na -> b: x\nb -> a: y\n')).toBe('Reordered participants');
    expect(summarizeChange(a, 'kind sequence\na\nb\nb -> a: y\na -> b: x\n')).toBe('Reordered messages');
    expect(summarizeChange('a -> b', 'a -> b\nc')).toBe('Added 1 node');
  });
});

describe('sequence hit-testing', () => {
  /** A fake element chain, innermost first, supporting `[data-fd-kind]` and `[data-fd-kind="x"]` lookups. */
  const el = (chain: Array<Record<string, string>>) => ({
    closest: (sel: string) => {
      const m = /^\[data-fd-kind(?:="([^"]+)")?\]$/.exec(sel);
      if (!m) return null;
      const hit = chain.find((a) => 'data-fd-kind' in a && (!m[1] || a['data-fd-kind'] === m[1]));
      return hit ? { getAttribute: (n: string) => hit[n] ?? null } : null;
    },
  });
  it("a message's label or number selects the message", async () => {
    const { hitKey } = await import('../src/lib/model');
    const edge = { 'data-fd-kind': 'edge', 'data-fd-id': 'api->db#2' };
    expect(hitKey(el([{ 'data-fd-kind': 'edge-label' }, edge]))).toBe('edge:api->db#2');
    expect(hitKey(el([{ 'data-fd-kind': 'badge' }, edge]))).toBe('edge:api->db#2');
    expect(hitKey(el([{ 'data-fd-kind': 'lifeline' }]))).toBeNull();
  });
});
