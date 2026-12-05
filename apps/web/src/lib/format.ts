/** "Format" in the code pane: re-indent by group and layout braces, trim trailing space, collapse blank runs. */
import { parse, stripTrailingComment } from '@diagrammar/core';

/** A mind map's indentation is its structure: re-indent each topic two spaces a level, as parsed. */
function formatOutline(src: string): string {
  const { diagram } = parse(src);
  const depthAt = new Map<number, number>();
  for (const n of diagram.nodes) if (n.topic) depthAt.set(n.line, n.topic.depth);
  const out: string[] = [];
  let depth = 0;
  src.split('\n').forEach((raw, i) => {
    const t = raw.trim();
    if (!t) {
      if (out.length && out[out.length - 1] !== '') out.push('');
      return;
    }
    const d = depthAt.get(i + 1);
    if (d !== undefined) depth = d;
    // A comment line sits at the indent of the topic above it.
    out.push(d !== undefined || t.startsWith('#') || t.startsWith('//') ? '  '.repeat(d ?? depth) + t : raw.replace(/\s+$/, ''));
  });
  while (out.length && out[out.length - 1] === '') out.pop();
  return out.length ? out.join('\n') + '\n' : '';
}

export function formatSource(src: string): string {
  if (/^\s*kind\s+mindmap\s*$/im.test(src) && parse(src).diagram.kind === 'mindmap') return formatOutline(src);
  const out: string[] = [];
  let depth = 0;
  for (const raw of src.split('\n')) {
    const t = raw.trim();
    if (!t) {
      // One blank line at most, and none at the start or right after an opening brace.
      if (out.length && out[out.length - 1] !== '' && !out[out.length - 1].trimEnd().endsWith('{')) out.push('');
      continue;
    }
    const code = t.startsWith('#') || t.startsWith('//') ? '' : stripTrailingComment(t).trim();
    if (code.startsWith('}')) {
      depth = Math.max(0, depth - 1);
      if (out[out.length - 1] === '') out.pop();
    }
    out.push('  '.repeat(depth) + t);
    if (code.endsWith('{')) depth++;
  }
  while (out.length && out[out.length - 1] === '') out.pop();
  return out.length ? out.join('\n') + '\n' : '';
}
