/**
 * A tiny, forgiving XML parser: enough for draw.io / mxGraph files (elements, attributes,
 * text, CDATA, comments, processing instructions, doctype). Isomorphic, no DOM.
 */
import { decodeEntities } from './common.js';

export interface XmlElement {
  name: string;
  attrs: Record<string, string>;
  children: XmlElement[];
  /** Concatenated text content directly inside this element. */
  text: string;
}

export class XmlError extends Error {}

export function parseXml(src: string): XmlElement {
  const root: XmlElement = { name: '#document', attrs: Object.create(null), children: [], text: '' };
  const stack: XmlElement[] = [root];
  let i = 0;
  const n = src.length;
  const top = () => stack[stack.length - 1];
  while (i < n) {
    const lt = src.indexOf('<', i);
    if (lt < 0) {
      top().text += decodeEntities(src.slice(i));
      break;
    }
    if (lt > i) top().text += decodeEntities(src.slice(i, lt));
    if (src.startsWith('<!--', lt)) {
      const end = src.indexOf('-->', lt + 4);
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (src.startsWith('<![CDATA[', lt)) {
      const end = src.indexOf(']]>', lt + 9);
      top().text += src.slice(lt + 9, end < 0 ? n : end);
      i = end < 0 ? n : end + 3;
      continue;
    }
    if (src.startsWith('<?', lt)) {
      const end = src.indexOf('?>', lt + 2);
      i = end < 0 ? n : end + 2;
      continue;
    }
    if (src.startsWith('<!', lt)) {
      // DOCTYPE (may contain an internal subset in brackets)
      let depth = 0;
      let j = lt + 2;
      for (; j < n; j++) {
        if (src[j] === '[') depth++;
        else if (src[j] === ']') depth--;
        else if (src[j] === '>' && depth <= 0) break;
      }
      i = j + 1;
      continue;
    }
    if (src[lt + 1] === '/') {
      const end = src.indexOf('>', lt);
      if (end < 0) throw new XmlError('Unterminated closing tag');
      const name = src.slice(lt + 2, end).trim();
      // pop to the matching element (forgiving about unclosed tags)
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k].name === name) {
          stack.length = k;
          break;
        }
      }
      i = end + 1;
      continue;
    }
    // start tag
    let j = lt + 1;
    while (j < n && !/[\s/>]/.test(src[j])) j++;
    // attrs has no prototype: attribute names come from the file (`constructor`, `__proto__`, …)
    const el: XmlElement = { name: src.slice(lt + 1, j), attrs: Object.create(null), children: [], text: '' };
    if (!el.name) throw new XmlError(`Malformed tag at offset ${lt}`);
    for (;;) {
      while (j < n && /\s/.test(src[j])) j++;
      if (j >= n) throw new XmlError(`Unterminated tag <${el.name}>`);
      if (src[j] === '>' || (src[j] === '/' && src[j + 1] === '>')) break;
      let k = j;
      while (k < n && !/[\s=/>]/.test(src[k])) k++;
      const key = src.slice(j, k);
      j = k;
      while (j < n && /\s/.test(src[j])) j++;
      if (src[j] !== '=') {
        if (key) el.attrs[key] = '';
        if (!key) j++;
        continue;
      }
      j++;
      while (j < n && /\s/.test(src[j])) j++;
      const q = src[j];
      let value: string;
      if (q === '"' || q === "'") {
        const end = src.indexOf(q, j + 1);
        if (end < 0) throw new XmlError(`Unterminated attribute ${key}`);
        value = src.slice(j + 1, end);
        j = end + 1;
      } else {
        let e = j;
        while (e < n && !/[\s>]/.test(src[e])) e++;
        value = src.slice(j, e);
        j = e;
      }
      el.attrs[key] = decodeEntities(value);
    }
    top().children.push(el);
    if (src[j] === '/') i = j + 2;
    else {
      stack.push(el);
      i = j + 1;
    }
  }
  return root;
}

/** Depth-first search for elements with a name (iterative: deeply nested input must not overflow the stack). */
export function findAll(el: XmlElement, name: string, out: XmlElement[] = []): XmlElement[] {
  const stack: XmlElement[] = [...el.children].reverse();
  while (stack.length) {
    const c = stack.pop()!;
    if (c.name === name) out.push(c);
    for (let i = c.children.length - 1; i >= 0; i--) stack.push(c.children[i]);
  }
  return out;
}

export function findFirst(el: XmlElement, name: string): XmlElement | undefined {
  const stack: XmlElement[] = [...el.children].reverse();
  while (stack.length) {
    const c = stack.pop()!;
    if (c.name === name) return c;
    for (let i = c.children.length - 1; i >= 0; i--) stack.push(c.children[i]);
  }
  return undefined;
}
