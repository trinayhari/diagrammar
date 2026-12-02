/** "Format" in the code pane: re-indent by group and layout braces, trim trailing space, collapse blank runs. */
import { stripTrailingComment } from '@diagrammar/core';

export function formatSource(src: string): string {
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
