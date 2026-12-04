/** Where the cursor is in a Diagrammar line, for autocomplete. Pure, so it's unit-tested. */
import { stripTrailingComment } from '@diagrammar/core';

export type Target = 'node' | 'edge' | 'group';

export type CompletionContext =
  | { kind: 'attrKey'; from: number; prefix: string; target: Target; used: string[] }
  | { kind: 'attrValue'; key: string; from: number; prefix: string; target: Target }
  | { kind: 'ref'; from: number; prefix: string }
  | { kind: 'directiveValue'; directive: 'kind' | 'direction' | 'theme' | 'mirror'; from: number; prefix: string }
  /** Sequence diagrams: after `note `, where the note goes (over, left of, right of). */
  | { kind: 'notePosition'; from: number; prefix: string }
  | { kind: 'lineStart'; from: number; prefix: string; indented: boolean }
  | { kind: 'layoutEntry'; from: number; prefix: string }
  /** A row's type in a table body (`email: te`). */
  | { kind: 'rowType'; from: number; prefix: string }
  /** A row's flags in a table body (`id: uuid [p`): pk, fk, unique, null, note. */
  | { kind: 'rowFlag'; from: number; prefix: string; used: string[] };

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

/** Split `text` at unquoted `sep`s outside brackets; each piece with its offset. */
function splitOutside(text: string, sep: string): { text: string; at: number }[] {
  const out: { text: string; at: number }[] = [];
  let q = false;
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '\\') i++;
      else if (c === '"') q = false;
      continue;
    }
    if (c === '"') q = true;
    else if (c === '[') depth++;
    else if (c === ']') depth = Math.max(0, depth - 1);
    else if (c === sep && !depth) {
      out.push({ text: text.slice(start, i), at: start });
      start = i + 1;
    }
  }
  out.push({ text: text.slice(start), at: start });
  return out;
}

/**
 * The table whose multi-line `{ … }` body line `lineNo` is in (its id), or null. Reads back to the nearest line
 * that opens or closes a block, the way the parser does: a line ending in "{" that isn't a group or layout opens a
 * table, and a lone "}" closes it. `line(n)` gives the text of 1-based line n.
 */
export function tableAt(line: (n: number) => string, lineNo: number): string | null {
  for (let l = lineNo - 1; l >= 1 && l >= lineNo - 5000; l--) {
    const raw = line(l).trimStart();
    if (raw.startsWith('#') || raw.startsWith('//')) continue;
    const code = stripTrailingComment(raw).trim();
    if (!code) continue;
    if (code === '}') return null;
    if (!code.endsWith('{')) continue;
    if (/^layout\s*\{/.test(code) || /^group\s+\S/.test(code)) return null;
    return /^[A-Za-z_][A-Za-z0-9_]*(?:[-.][A-Za-z0-9_]+)*/.exec(code)?.[0] ?? null;
  }
  return null;
}

/** Index of the `{` that opens a one-line table body in `before` (outside quotes and brackets), or -1. */
function bodyOpen(before: string): number {
  let q = false;
  let depth = 0;
  for (let i = 0; i < before.length; i++) {
    const c = before[i];
    if (q) {
      if (c === '\\') i++;
      else if (c === '"') q = false;
      continue;
    }
    if (c === '"') q = true;
    else if (c === '[') depth++;
    else if (c === ']') depth = Math.max(0, depth - 1);
    else if (c === '{' && !depth) return i;
  }
  return -1;
}

/**
 * Completion inside one table row (`name: type [flags]`). `text` is the row's text before the cursor, starting
 * at the row's first character; `at` is where that is in the line.
 */
function rowContext(text: string, at: number): CompletionContext | null {
  // The flags: the first "[" outside quotes that doesn't start "[]" (so `text[]` stays part of the type).
  let q = false;
  let open = -1;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\\' && q) i++;
    else if (text[i] === '"') q = !q;
    else if (!q && text[i] === '[' && text[i + 1] !== ']') {
      open = i;
      break;
    } else if (!q && text[i] === '[') i++;
  }
  if (open >= 0) {
    const inside = text.slice(open + 1);
    if (inside.includes(']') || inQuotes(inside)) return null;
    const segs = splitOutside(inside, ',');
    const cur = segs[segs.length - 1];
    const used = segs.slice(0, -1).map((s) => s.text.split(/[:=]/)[0].trim().toLowerCase()).filter(Boolean);
    const k = /^(\s*)([A-Za-z][\w-]*)?$/.exec(cur.text);
    if (!k) return null; // a note's value
    return { kind: 'rowFlag', from: at + open + 1 + cur.at + k[1].length, prefix: k[2] ?? '', used };
  }
  if (inQuotes(text)) return null;
  const m = /^("(?:[^"\\]|\\.)*"|[A-Za-z_][A-Za-z0-9_$-]*)(\s*:\s*|\s+)(.*)$/.exec(text);
  if (!m || m[3].includes('"')) return null;
  // After "name:" offer types at once; after "name " only once a type is being typed.
  if (!m[2].includes(':') && !m[3]) return null;
  return { kind: 'rowType', from: at + text.length - m[3].length, prefix: m[3] };
}

/**
 * @param before the line's text before the cursor
 * @param inLayout whether the line is inside a `layout { }` block
 * @param inTable whether the line is a row of a multi-line table body (see tableAt)
 */
export function completionContext(before: string, inLayout = false, inTable = false): CompletionContext | null {
  const trimmed = before.replace(/^\s+/, '');
  const indentLen = before.length - trimmed.length;
  if (/^(#|\/\/)/.test(trimmed)) return null;
  // In a trailing comment ("a: A  # no completions here").
  if (stripTrailingComment(trimmed) !== trimmed) return null;
  if (inLayout) {
    const m = /^([\w.-]*)$/.exec(trimmed);
    return m ? { kind: 'layoutEntry', from: indentLen, prefix: m[1] } : null;
  }
  if (inTable) {
    if (trimmed.startsWith('}')) return null;
    return rowContext(trimmed, indentLen);
  }
  // A one-line table body: `teams { id: uuid [pk]; na…`.
  const brace = bodyOpen(before);
  if (brace >= 0) {
    const head = before.slice(0, brace);
    if (/^\s*(group\s|layout\b)/.test(head) || ARROW_RE.test(head.replace(/"(?:[^"\\]|\\.)*"/g, '""').split(/[:[]/)[0])) return null;
    const body = before.slice(brace + 1);
    if (splitOutside(body, '}').length > 1) return null; // after the closing brace
    const rows = splitOutside(body, ';');
    const last = rows[rows.length - 1];
    const lead = last.text.length - last.text.trimStart().length;
    return rowContext(last.text.slice(lead), brace + 1 + last.at + lead);
  }
  const open = attrOpen(before);
  // `[card: "0..` : a quoted attribute value being typed.
  if (open >= 0 && inQuotes(before)) {
    const tail = splitOutside(before.slice(open + 1), ',');
    const kv = /^\s*([A-Za-z][\w-]*)\s*[:=]\s*("[^"]*)$/.exec(tail[tail.length - 1].text);
    if (!kv || inQuotes(before.slice(0, open))) return null;
    const head = before.slice(0, open);
    const target: Target = /^\s*group\s/.test(head) ? 'group' : ARROW_RE.test(head.split(':')[0]) ? 'edge' : 'node';
    return { kind: 'attrValue', key: kv[1].toLowerCase(), from: before.length - kv[2].length, prefix: kv[2], target };
  }
  if (inQuotes(before)) return null;
  const head = open >= 0 ? before.slice(0, open) : before;
  const target: Target = /^\s*(group|lane)\s/.test(head) ? 'group' : ARROW_RE.test(head.split(':')[0]) ? 'edge' : 'node';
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
  const dir = /^(kind|direction|theme|mirror)\s+(\w*)$/.exec(trimmed);
  if (dir) return { kind: 'directiveValue', directive: dir[1] as 'kind' | 'direction' | 'theme' | 'mirror', from: before.length - dir[2].length, prefix: dir[2] };
  // Sequence diagrams: `note over a, b: …`, `activate a`.
  const notePos = /^note\s+((?:left|right)?\w*)$/i.exec(trimmed);
  if (notePos) return { kind: 'notePosition', from: before.length - notePos[1].length, prefix: notePos[1] };
  const noteRef = /^note\s+(?:over|left\s+of|right\s+of)\s+(?:[\w.-]+\s*,\s*)*([\w.-]*)$/i.exec(trimmed);
  if (noteRef) return { kind: 'ref', from: before.length - noteRef[1].length, prefix: noteRef[1] };
  const act = /^(?:activate|deactivate)\s+([\w.-]*)$/.exec(trimmed);
  if (act) return { kind: 'ref', from: before.length - act[1].length, prefix: act[1] };
  if (/^(title|spacing)\s/.test(trimmed)) return null;
  // Ids and arrows never contain ":", so a colon (outside quotes) means we're typing a label.
  if (/:/.test(head.replace(/"(?:[^"\\]|\\.)*"/g, ''))) return null;
  const ref = /(?:<\.\.>|<->|<=>|\.\.>|<\.\.|->|<-|--|\.\.|=>|==|&)\s*([\w.-]*)$/.exec(before);
  if (ref) return { kind: 'ref', from: before.length - ref[1].length, prefix: ref[1] };
  const start = /^([\w.-]*)$/.exec(trimmed);
  if (start) return { kind: 'lineStart', from: indentLen, prefix: start[1], indented: indentLen > 0 };
  return null;
}
