/** Where the cursor is in a Diagrammar line, for autocomplete. Pure, so it's unit-tested. */
import { stripTrailingComment } from '@diagrammar/core';

export type Target = 'node' | 'edge' | 'group';

export type CompletionContext =
  | { kind: 'attrKey'; from: number; prefix: string; target: Target; used: string[] }
  | { kind: 'attrValue'; key: string; from: number; prefix: string; target: Target }
  | { kind: 'ref'; from: number; prefix: string }
  | { kind: 'directiveValue'; directive: 'kind' | 'direction' | 'theme'; from: number; prefix: string }
  | { kind: 'lineStart'; from: number; prefix: string; indented: boolean }
  | { kind: 'layoutEntry'; from: number; prefix: string };

const ARROW_RE = /(<\.\.>|<->|<=>|\.\.>|<\.\.|->|<-|--|\.\.|=>|==)/;

/** Index of the first unquoted `[` in `text`, or -1. */
function attrOpen(text: string): number {
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\' && q) {
      i++;
      continue;
    }
    if (c === '"') q = !q;
    else if (!q && c === '[') return i;
  }
  return -1;
}

function inQuotes(text: string): boolean {
  let q = false;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\' && q) i++;
    else if (text[i] === '"') q = !q;
  }
  return q;
}

/**
 * @param before the line's text before the cursor
 * @param inLayout whether the line is inside a `layout { }` block
 */
export function completionContext(before: string, inLayout = false): CompletionContext | null {
  const trimmed = before.replace(/^\s+/, '');
  const indentLen = before.length - trimmed.length;
  if (/^(#|\/\/)/.test(trimmed)) return null;
  // In a trailing comment ("a: A  # no completions here").
  if (stripTrailingComment(trimmed) !== trimmed) return null;
  if (inLayout) {
    const m = /^([\w.-]*)$/.exec(trimmed);
    return m ? { kind: 'layoutEntry', from: indentLen, prefix: m[1] } : null;
  }
  if (inQuotes(before)) return null;
  const open = attrOpen(before);
  const head = open >= 0 ? before.slice(0, open) : before;
  const target: Target = /^\s*group\s/.test(head) ? 'group' : ARROW_RE.test(head.split(':')[0]) ? 'edge' : 'node';
  if (open >= 0 && !before.slice(open).includes(']')) {
    const inside = before.slice(open + 1);
    // split on unquoted commas
    const segs: string[] = [];
    let cur = '';
    let q = false;
    for (const c of inside) {
      if (c === '"') q = !q;
      if (c === ',' && !q) {
        segs.push(cur);
        cur = '';
      } else cur += c;
    }
    const used = segs.map((s) => s.split(/[:=]/)[0].trim().toLowerCase()).filter(Boolean);
    const segStart = before.length - cur.length;
    const kv = /^(\s*)([A-Za-z][\w-]*)\s*[:=]\s*(.*)$/.exec(cur);
    if (kv) {
      const value = kv[3];
      return { kind: 'attrValue', key: kv[2].toLowerCase(), from: before.length - value.length, prefix: value, target };
    }
    const k = /^(\s*)([A-Za-z][\w-]*)?$/.exec(cur);
    if (!k) return null;
    return { kind: 'attrKey', from: segStart + k[1].length, prefix: k[2] ?? '', target, used };
  }
  if (open >= 0) return null; // after the attribute list
  const dir = /^(kind|direction|theme)\s+(\w*)$/.exec(trimmed);
  if (dir) return { kind: 'directiveValue', directive: dir[1] as 'kind' | 'direction' | 'theme', from: before.length - dir[2].length, prefix: dir[2] };
  if (/^(title|spacing)\s/.test(trimmed)) return null;
  // Ids and arrows never contain ":", so a colon (outside quotes) means we're typing a label.
  if (/:/.test(head.replace(/"(?:[^"\\]|\\.)*"/g, ''))) return null;
  const ref = /(?:<\.\.>|<->|<=>|\.\.>|<\.\.|->|<-|--|\.\.|=>|==|&)\s*([\w.-]*)$/.exec(before);
  if (ref) return { kind: 'ref', from: before.length - ref[1].length, prefix: ref[1] };
  const start = /^([\w.-]*)$/.exec(trimmed);
  if (start) return { kind: 'lineStart', from: indentLen, prefix: start[1], indented: indentLen > 0 };
  return null;
}
