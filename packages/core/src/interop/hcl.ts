/**
 * A light HCL (Terraform) reader: blocks, attributes, nested blocks, strings with interpolation,
 * heredocs and comments. It doesn't evaluate expressions; it keeps each attribute's source text,
 * its literal value when it is one, and the references (`aws_vpc.main`, `module.x`, `data.t.n`) it uses.
 */

export interface HclAttr {
  kind: 'attr';
  name: string;
  /** Source text of the expression. */
  raw: string;
  /** The value when the expression is a plain string, number or bool literal. */
  literal?: string;
  /**
   * References to resources, data sources and modules: "aws_vpc.main", "data.aws_ami.x", "module.vpc" or
   * "module.vpc.vpc_id" (an output), and to locals and input variables: "local.vpc_id", "var.subnet_ids".
   */
  refs: string[];
  line: number;
}

export interface HclBlock {
  kind: 'block';
  type: string;
  labels: string[];
  body: HclItem[];
  line: number;
}

export type HclItem = HclAttr | HclBlock;

type Tok =
  | { t: 'ident' | 'number' | 'punct'; v: string; s: number; e: number; line: number }
  | { t: 'string'; v: string; s: number; e: number; line: number; inner: Tok[]; plain: boolean }
  | { t: 'nl'; v: '\n'; s: number; e: number; line: number };

export class HclError extends Error {
  constructor(
    message: string,
    public line: number,
  ) {
    super(message);
  }
}

const PUNCT3 = ['...'];
const PUNCT2 = ['==', '!=', '>=', '<=', '&&', '||', '=>', '::'];

function tokenize(src: string, base = 0, lineBase = 1): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  let line = lineBase;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    if (ch === '\n') {
      out.push({ t: 'nl', v: '\n', s: base + i, e: base + i + 1, line });
      line++;
      i++;
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i++;
      continue;
    }
    if (ch === '#' || (ch === '/' && src[i + 1] === '/')) {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const e = src.indexOf('*/', i + 2);
      const end = e < 0 ? n : e + 2;
      for (let k = i; k < end; k++) if (src[k] === '\n') line++;
      i = end;
      continue;
    }
    if (ch === '"') {
      const start = i;
      const startLine = line;
      i++;
      let text = '';
      const inner: Tok[] = [];
      let plain = true;
      while (i < n && src[i] !== '"') {
        if (src[i] === '\\') {
          text += src[i + 1] ?? '';
          i += 2;
          continue;
        }
        if ((src[i] === '$' || src[i] === '%') && src[i + 1] === '{' && src[i - 1] !== src[i]) {
          plain = false;
          const close = matchBrace(src, i + 1);
          inner.push(...tokenize(src.slice(i + 2, close), base + i + 2, line));
          text += src.slice(i, close + 1);
          i = close + 1;
          continue;
        }
        if (src[i] === '\n') line++;
        text += src[i++];
      }
      i++;
      out.push({ t: 'string', v: text, s: base + start, e: base + i, line: startLine, inner, plain });
      continue;
    }
    if (ch === '<' && src[i + 1] === '<' && /[-A-Za-z_]/.test(src[i + 2] ?? '')) {
      const m = /^<<-?([A-Za-z_][A-Za-z0-9_]*)[ \t]*\n/.exec(src.slice(i));
      if (m) {
        const start = i;
        const startLine = line;
        const bodyStart = i + m[0].length;
        const endRe = new RegExp(`^[ \\t]*${m[1]}[ \\t]*$`, 'm');
        const rest = src.slice(bodyStart);
        const em = endRe.exec(rest);
        const bodyEnd = em ? bodyStart + em.index : n;
        const end = em ? bodyEnd + em[0].length : n;
        const body = src.slice(bodyStart, bodyEnd);
        const inner: Tok[] = [];
        const interp = /[$%]\{/g;
        let mm: RegExpExecArray | null;
        while ((mm = interp.exec(body))) {
          const close = matchBrace(body, mm.index + 1);
          inner.push(...tokenize(body.slice(mm.index + 2, close), base + bodyStart + mm.index + 2, line));
          interp.lastIndex = close + 1;
        }
        for (let k = i; k < end; k++) if (src[k] === '\n') line++;
        out.push({ t: 'string', v: body, s: base + start, e: base + end, line: startLine, inner, plain: inner.length === 0 });
        i = end;
        continue;
      }
    }
    const num = /^\d+(\.\d+)?([eE][+-]?\d+)?/.exec(src.slice(i, i + 40));
    if (num) {
      out.push({ t: 'number', v: num[0], s: base + i, e: base + i + num[0].length, line });
      i += num[0].length;
      continue;
    }
    const id = /^[A-Za-z_][A-Za-z0-9_-]*/.exec(src.slice(i, i + 200));
    if (id) {
      out.push({ t: 'ident', v: id[0], s: base + i, e: base + i + id[0].length, line });
      i += id[0].length;
      continue;
    }
    const p3 = PUNCT3.find((p) => src.startsWith(p, i));
    const p2 = p3 ?? PUNCT2.find((p) => src.startsWith(p, i));
    const p = p2 ?? ch;
    out.push({ t: 'punct', v: p, s: base + i, e: base + i + p.length, line });
    i += p.length;
  }
  return out;
}

/** Index of the "}" matching the "{" at `open`, skipping strings. */
function matchBrace(src: string, open: number): number {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    if (ch === '"') {
      i++;
      while (i < src.length && src[i] !== '"') {
        if (src[i] === '\\') i++;
        else if ((src[i] === '$' || src[i] === '%') && src[i + 1] === '{') i = matchBrace(src, i + 1);
        i++;
      }
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return src.length - 1;
}

const NOT_RESOURCES = new Set(['var', 'local', 'each', 'count', 'path', 'self', 'terraform', 'module', 'data']);

/** Collect references from a token list (recursing into string interpolations). */
function collectRefs(toks: Tok[], out: Set<string>) {
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.t === 'string') {
      collectRefs(t.inner, out);
      continue;
    }
    if (t.t !== 'ident') continue;
    const prev = toks[i - 1];
    if (prev && prev.t === 'punct' && prev.v === '.') continue; // middle of a traversal
    const segs = [t.v];
    let j = i + 1;
    while (toks[j]?.t === 'punct' && toks[j].v === '.' && toks[j + 1]?.t === 'ident') {
      segs.push(toks[j + 1].v);
      j += 2;
    }
    if (segs[0] === 'module' && segs.length >= 2) out.add(segs.length >= 3 ? `module.${segs[1]}.${segs[2]}` : `module.${segs[1]}`);
    else if (segs[0] === 'data' && segs.length >= 3) out.add(`data.${segs[1]}.${segs[2]}`);
    else if ((segs[0] === 'local' || segs[0] === 'var') && segs.length >= 2) out.add(`${segs[0]}.${segs[1]}`);
    else if (segs.length >= 2 && segs[0].includes('_') && !NOT_RESOURCES.has(segs[0]) && !(toks[i + 1]?.t === 'punct' && toks[i + 1].v === '(')) out.add(`${segs[0]}.${segs[1]}`);
  }
}

/** Parse HCL source into blocks and attributes. Throws HclError with a line number on malformed input. */
export function parseHcl(src: string): HclItem[] {
  const toks = tokenize(src);
  let p = 0;
  const skipNl = () => {
    while (toks[p]?.t === 'nl') p++;
  };
  const body = (inBlock: boolean): HclItem[] => {
    const items: HclItem[] = [];
    for (;;) {
      skipNl();
      const t = toks[p];
      if (!t) {
        if (inBlock) throw new HclError('A block is missing its closing "}"', toks[toks.length - 1]?.line ?? 1);
        return items;
      }
      if (t.t === 'punct' && t.v === '}') {
        if (!inBlock) throw new HclError('Unexpected "}"', t.line);
        return items;
      }
      if (t.t !== 'ident' && t.t !== 'string') throw new HclError(`Unexpected "${t.v}"`, t.line);
      const name = t.v;
      p++;
      const nx = toks[p];
      if (nx?.t === 'punct' && (nx.v === '=' || nx.v === ':')) {
        p++;
        const start = p;
        let depth = 0;
        while (toks[p]) {
          const x = toks[p];
          if (x.t === 'punct' && (x.v === '{' || x.v === '[' || x.v === '(')) depth++;
          else if (x.t === 'punct' && (x.v === '}' || x.v === ']' || x.v === ')')) {
            if (depth === 0) break;
            depth--;
          } else if (x.t === 'nl' && depth === 0) {
            // an operator at the end of a line continues the expression
            const last = toks[p - 1];
            if (!(last && last.t === 'punct' && /^(\?|:|\+|-|\*|\/|&&|\|\||==|!=|,)$/.test(last.v))) break;
          } else if (x.t === 'punct' && x.v === ',' && depth === 0) break;
          p++;
        }
        const exprToks = toks.slice(start, p).filter((x) => x.t !== 'nl');
        if (toks[p]?.t === 'punct' && toks[p].v === ',') p++;
        const refs = new Set<string>();
        collectRefs(exprToks, refs);
        const raw = exprToks.length ? src.slice(exprToks[0].s, exprToks[exprToks.length - 1].e) : '';
        let literal: string | undefined;
        if (exprToks.length === 1) {
          const x = exprToks[0];
          if (x.t === 'string' && x.plain) literal = x.v;
          else if (x.t === 'number' || (x.t === 'ident' && (x.v === 'true' || x.v === 'false'))) literal = x.v;
        }
        items.push({ kind: 'attr', name, raw, literal, refs: [...refs], line: t.line });
        continue;
      }
      const labels: string[] = [];
      while (toks[p] && (toks[p].t === 'string' || toks[p].t === 'ident')) labels.push(toks[p++].v);
      if (!(toks[p]?.t === 'punct' && toks[p].v === '{')) throw new HclError(`Expected "{" or "=" after "${name}"`, toks[p]?.line ?? t.line);
      p++;
      const inner = body(true);
      p++; // "}"
      items.push({ kind: 'block', type: name, labels, body: inner, line: t.line });
    }
  };
  return body(false);
}

/** All references used anywhere in a body (attributes and nested blocks), with the attribute path that used them. */
export function bodyRefs(items: HclItem[], prefix = ''): { path: string; ref: string }[] {
  const out: { path: string; ref: string }[] = [];
  for (const it of items) {
    if (it.kind === 'attr') for (const ref of it.refs) out.push({ path: prefix + it.name, ref });
    else out.push(...bodyRefs(it.body, `${prefix}${it.type}.`));
  }
  return out;
}

export function attr(items: HclItem[], name: string): HclAttr | undefined {
  return items.find((i): i is HclAttr => i.kind === 'attr' && i.name === name);
}
