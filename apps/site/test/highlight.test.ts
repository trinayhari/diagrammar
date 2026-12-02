import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { highlightBlock, highlightLine, tokenizeLine } from '../src/highlight';

const kinds = (line: string) => tokenizeLine(line).filter((t) => t.kind !== 'text').map((t) => `${t.kind}:${t.text}`);

describe('highlight', () => {
  it('colours a node declaration', () => {
    expect(kinds('  api: api [icon: aws:fargate, sublabel: "ECS Fargate ×4"]')).toEqual([
      'id:api',
      'key:icon',
      'val:aws:fargate',
      'key:sublabel',
      'val:"ECS Fargate ×4"',
    ]);
  });

  it('colours groups, directives and strings', () => {
    expect(kinds('group vpc "VPC 10.0.0.0/16" [kind: vpc] {')).toEqual(['kw:group', 'id:vpc', 'str:"VPC 10.0.0.0/16"', 'key:kind', 'val:vpc']);
    expect(kinds('title "Checkout"')).toEqual(['kw:title', 'str:"Checkout"']);
    expect(kinds('direction right')).toEqual(['kw:direction', 'val:right']);
  });

  it('colours edges and keeps label text plain', () => {
    expect(kinds('writer ..> reader: replication')).toEqual(['id:writer', 'op:..>', 'id:reader']);
    expect(kinds('waf -> cdn: filters [style: dotted]')).toEqual(['id:waf', 'op:->', 'id:cdn', 'key:style', 'val:dotted']);
    expect(kinds('api -> cache: GET / SET')).toEqual(['id:api', 'op:->', 'id:cache']);
  });

  it('colours comments, trailing ones too, but not a # inside a string or a colour', () => {
    expect(kinds('# groups nest')).toEqual(['com:# groups nest']);
    expect(kinds('a -> b # why')).toEqual(['id:a', 'op:->', 'id:b', 'com:# why']);
    expect(kinds('n: "Tag #1" [color: #ff0000]')).toEqual(['id:n', 'str:"Tag #1"', 'key:color', 'val:#ff0000']);
  });

  it('keeps every character of the source', () => {
    const source = readFileSync(new URL('../../../docs/images/aws-web-app.dg', import.meta.url), 'utf8');
    for (const line of source.split('\n')) expect(tokenizeLine(line).map((t) => t.text).join('')).toBe(line);
  });

  it('escapes HTML', () => {
    expect(highlightLine('a -> b: <x>')).toBe('<span class="t-id">a</span> <span class="t-op">-&gt;</span> <span class="t-id">b</span>: &lt;x&gt;');
  });

  it('numbers lines and marks agent lines', () => {
    const html = highlightBlock('a\nb\n', { start: 20, agentLines: [21] });
    expect(html.match(/class="line"/g)).toHaveLength(1);
    expect(html).toContain('<span class="line line-agent"><span class="ln" aria-hidden="true">21</span>');
  });
});
