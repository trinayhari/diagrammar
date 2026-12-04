/**
 * Mermaid `sequenceDiagram` interop: import Mermaid sequence diagrams as `kind sequence` source, and export
 * sequence diagrams as Mermaid. Registered in mermaid.ts, so importMermaid / exportMermaid dispatch here.
 */
import { printAttrs, printLabel, printNode } from '../edits.js';
import { BRANCH_WORD, type ArrowOp } from '../parser.js';
import { PALETTE } from '../colors.js';
import { flag } from '../sequence/model.js';
import type { Attrs, Diagram, DiagramEdge, DiagramGroup, FrameOp, SequenceModel, Shape } from '../types.js';
import { codePoint, decodeEntities, groupColors, hasOwn, own, quoteAlways, safely, slugId, type ImportResult } from './common.js';
import type { MermaidExportOptions } from './mermaid.js';

// ---------------------------------------------------------------------------
// Colors (box backgrounds)
// ---------------------------------------------------------------------------

/** The CSS named colors: Mermaid reads `box Aqua Label` as a color only when the first word is one. */
const CSS_NAMED = Object.fromEntries(
  (
    'aliceblue:f0f8ff antiquewhite:faebd7 aqua:00ffff aquamarine:7fffd4 azure:f0ffff beige:f5f5dc bisque:ffe4c4 black:000000 ' +
    'blanchedalmond:ffebcd blue:0000ff blueviolet:8a2be2 brown:a52a2a burlywood:deb887 cadetblue:5f9ea0 chartreuse:7fff00 ' +
    'chocolate:d2691e coral:ff7f50 cornflowerblue:6495ed cornsilk:fff8dc crimson:dc143c cyan:00ffff darkblue:00008b ' +
    'darkcyan:008b8b darkgoldenrod:b8860b darkgray:a9a9a9 darkgreen:006400 darkgrey:a9a9a9 darkkhaki:bdb76b darkmagenta:8b008b ' +
    'darkolivegreen:556b2f darkorange:ff8c00 darkorchid:9932cc darkred:8b0000 darksalmon:e9967a darkseagreen:8fbc8f ' +
    'darkslateblue:483d8b darkslategray:2f4f4f darkslategrey:2f4f4f darkturquoise:00ced1 darkviolet:9400d3 deeppink:ff1493 ' +
    'deepskyblue:00bfff dimgray:696969 dimgrey:696969 dodgerblue:1e90ff firebrick:b22222 floralwhite:fffaf0 forestgreen:228b22 ' +
    'fuchsia:ff00ff gainsboro:dcdcdc ghostwhite:f8f8ff gold:ffd700 goldenrod:daa520 gray:808080 green:008000 greenyellow:adff2f ' +
    'grey:808080 honeydew:f0fff0 hotpink:ff69b4 indianred:cd5c5c indigo:4b0082 ivory:fffff0 khaki:f0e68c lavender:e6e6fa ' +
    'lavenderblush:fff0f5 lawngreen:7cfc00 lemonchiffon:fffacd lightblue:add8e6 lightcoral:f08080 lightcyan:e0ffff ' +
    'lightgoldenrodyellow:fafad2 lightgray:d3d3d3 lightgreen:90ee90 lightgrey:d3d3d3 lightpink:ffb6c1 lightsalmon:ffa07a ' +
    'lightseagreen:20b2aa lightskyblue:87cefa lightslategray:778899 lightslategrey:778899 lightsteelblue:b0c4de lightyellow:ffffe0 ' +
    'lime:00ff00 limegreen:32cd32 linen:faf0e6 magenta:ff00ff maroon:800000 mediumaquamarine:66cdaa mediumblue:0000cd ' +
    'mediumorchid:ba55d3 mediumpurple:9370db mediumseagreen:3cb371 mediumslateblue:7b68ee mediumspringgreen:00fa9a ' +
    'mediumturquoise:48d1cc mediumvioletred:c71585 midnightblue:191970 mintcream:f5fffa mistyrose:ffe4e1 moccasin:ffe4b5 ' +
    'navajowhite:ffdead navy:000080 oldlace:fdf5e6 olive:808000 olivedrab:6b8e23 orange:ffa500 orangered:ff4500 orchid:da70d6 ' +
    'palegoldenrod:eee8aa palegreen:98fb98 paleturquoise:afeeee palevioletred:db7093 papayawhip:ffefd5 peachpuff:ffdab9 ' +
    'peru:cd853f pink:ffc0cb plum:dda0dd powderblue:b0e0e6 purple:800080 rebeccapurple:663399 red:ff0000 rosybrown:bc8f8f ' +
    'royalblue:4169e1 saddlebrown:8b4513 salmon:fa8072 sandybrown:f4a460 seagreen:2e8b57 seashell:fff5ee sienna:a0522d ' +
    'silver:c0c0c0 skyblue:87ceeb slateblue:6a5acd slategray:708090 slategrey:708090 snow:fffafa springgreen:00ff7f ' +
    'steelblue:4682b4 tan:d2b48c teal:008080 thistle:d8bfd8 tomato:ff6347 turquoise:40e0d0 violet:ee82ee wheat:f5deb3 ' +
    'white:ffffff whitesmoke:f5f5f5 yellow:ffff00 yellowgreen:9acd32'
  )
    .split(' ')
    .map((p) => p.split(':') as [string, string]),
);

const isCssColorWord = (w: string) => /^(?:rgba?|hsla?)\s*\(/i.test(w) || w.toLowerCase() === 'transparent' || hasOwn(CSS_NAMED, w.toLowerCase());

/** r, g, b (0-255) and alpha of a CSS color (named, #hex, rgb(), hsl()), or undefined. */
function cssRgb(c: string): { r: number; g: number; b: number; a: number } | undefined {
  const s = c.trim().toLowerCase();
  const hex = hasOwn(CSS_NAMED, s) ? CSS_NAMED[s] : /^#([0-9a-f]{3}|[0-9a-f]{6})$/.test(s) ? s.slice(1) : undefined;
  if (hex) {
    const h = hex.length === 3 ? [...hex].map((x) => x + x).join('') : hex;
    return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: 1 };
  }
  const m = /^(rgba?|hsla?)\s*\(([^)]*)\)$/.exec(s);
  if (!m) return undefined;
  const parts = m[2].split(/[\s,/]+/).filter(Boolean);
  const num = (p: string | undefined, scale: number) => (p === undefined ? NaN : p.endsWith('%') ? (parseFloat(p) / 100) * scale : parseFloat(p));
  const a = parts[3] === undefined ? 1 : num(parts[3], 1);
  if (m[1].startsWith('rgb')) {
    const [r, g, b] = parts.slice(0, 3).map((p) => num(p, 255));
    return [r, g, b, a].every(Number.isFinite) ? { r, g, b, a } : undefined;
  }
  const hh = parseFloat(parts[0] ?? '');
  const ss = num(parts[1], 1);
  const ll = num(parts[2], 1);
  if (![hh, ss, ll, a].every(Number.isFinite)) return undefined;
  const k = (n: number) => (n + hh / 30) % 12;
  const q = ss * Math.min(ll, 1 - ll);
  const f = (n: number) => 255 * (ll - q * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)));
  return { r: f(0), g: f(8), b: f(4), a };
}

function hsl({ r, g, b }: { r: number; g: number; b: number }) {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  const d = max - min;
  if (!d) return { h: 0, s: 0, l };
  const s = d / (1 - Math.abs(2 * l - 1));
  let h = max === R ? ((G - B) / d) % 6 : max === G ? (B - R) / d + 2 : (R - G) / d + 4;
  h *= 60;
  if (h < 0) h += 360;
  return { h, s, l };
}

const CHROMATIC = Object.entries(PALETTE)
  .filter(([name]) => !['gray', 'slate', 'black', 'white'].includes(name))
  .map(([name, p]) => ({ name, h: hsl(cssRgb(p.accent)!).h }));

/** The Diagrammar palette name closest to a Mermaid box color, or undefined for none / transparent / white. */
export function nearestPaletteName(color: string): string | undefined {
  const low = color.trim().toLowerCase();
  if (low === 'transparent') return undefined;
  if (hasOwn(PALETTE, low)) return low === 'white' ? undefined : low;
  if (low === 'aqua') return 'cyan';
  const rgb = cssRgb(low);
  // Exactly a palette fill or stroke (what exportMermaidSequence writes): that name.
  const hex = rgb && '#' + [rgb.r, rgb.g, rgb.b].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  for (const [name, p] of Object.entries(PALETTE)) if (hex === p.light.fill || hex === p.accent) return name === 'white' ? undefined : name;
  if (!rgb || rgb.a === 0) return undefined;
  const { h, s, l } = hsl(rgb);
  if (l > 0.97) return undefined;
  if (l < 0.12) return 'black';
  if (s < 0.15) return 'gray';
  let best = CHROMATIC[0];
  const dist = (a: number) => Math.min(Math.abs(a - h), 360 - Math.abs(a - h));
  for (const c of CHROMATIC) if (dist(c.h) < dist(best.h)) best = c;
  return best.name;
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

/** Words a participant id can't be in Diagrammar's sequence syntax (bare, they'd read as a directive or frame). */
const DG_RESERVED = new Set(['kind', 'title', 'direction', 'theme', 'spacing', 'autonumber', 'mirror', 'group', 'layout', 'alt', 'opt', 'loop', 'par', 'break', 'critical', 'note', 'activate', 'deactivate']);

const ARROW_RE = /^([^<>+:,;]+?)\s*(<<-->>|<<->>|-->>|->>|-->|->|--x|-x|--\)|-\))\s*([+-]?)\s*([^<>+:,;]+?)\s*(?::(.*))?$/;

/** Mermaid arrow → Diagrammar operator and flags. */
const ARROWS: Record<string, { op: ArrowOp; flags?: string[]; cross?: boolean }> = {
  '->>': { op: '->' },
  '-->>': { op: '..>' },
  '->': { op: '--' },
  '-->': { op: '..' },
  '-x': { op: '->', cross: true },
  '--x': { op: '..>', cross: true },
  '-)': { op: '->', flags: ['async'] },
  '--)': { op: '..>', flags: ['async'] },
  '<<->>': { op: '<->' },
  '<<-->>': { op: '<..>' },
};

const PARTICIPANT_TYPES: Record<string, Shape | null> = { participant: null, actor: 'person', database: 'cylinder', queue: 'queue' };

interface Participant {
  mid: string;
  id: string;
  label: string;
  shape?: Shape;
  box?: number;
}
interface MBox {
  label: string;
  color?: string;
  members: string[];
}
type Open = { type: 'frame'; op: FrameOp } | { type: 'rect' } | { type: 'box'; index: number } | { type: 'skip' };

/** Entities (`#59;`, `#quot;`) are hidden before splitting at ";" and "#" comments, and decoded in labels. */
const ENT_OPEN = '\u0002';
const ENT_CLOSE = '\u0003';

/** Named entities Mermaid docs use that common.ts's decodeEntities doesn't know. */
const MORE_ENTITIES: Record<string, string> = { infin: '∞', hearts: '♥', deg: '°', plusmn: '±', ne: '≠', le: '≤', ge: '≥', check: '✓', euro: '€', pound: '£', yen: '¥', sect: '§', para: '¶', lambda: 'λ', mu: 'μ', pi: 'π', sum: '∑' };

/** Clean Mermaid text: `wrap:` prefixes, `<br>` → newline, entity codes → characters, formatting tags dropped. */
function cleanText(raw: string): string {
  let s = raw.trim().replace(/^(?:no)?wrap:/i, '');
  s = s.replace(/<br\s*\/?>/gi, '\n').replace(/<\/?(?:b|i|u|s|em|strong|span|sub|sup|small|code|a|font|p|div)\b[^>]*>/gi, '');
  s = s.replace(new RegExp(`${ENT_OPEN}(\\w+)${ENT_CLOSE}`, 'g'), (_, e: string) => {
    if (/^\d+$/.test(e)) return codePoint(Number(e)) ?? `#${e};`;
    const d = decodeEntities(`&${e};`);
    return d !== `&${e};` ? d : (own(MORE_ENTITIES, e.toLowerCase()) ?? `#${e};`);
  });
  return s
    .split('\n')
    .map((l) => l.trim())
    .join('\n')
    .trim();
}

/** Import a Mermaid `sequenceDiagram` as Diagrammar `kind sequence` source. */
export function importMermaidSequence(text: string, ctx: { title?: string } = {}): ImportResult {
  return safely('Mermaid', () => importUnsafe(text, ctx));
}

function importUnsafe(text: string, ctx: { title?: string }): ImportResult {
  const warnings: string[] = [];
  const warned = new Set<string>();
  const warn = (w: string, key = w) => {
    if (warned.has(key)) return;
    warned.add(key);
    warnings.push(w);
  };

  // Statements: lines, split again at ";" (Mermaid's other separator); "#" starts a comment.
  const hidden = text.replace(/\r\n?/g, '\n').replace(/#(\w+);/g, (_, e: string) => `${ENT_OPEN}${e}${ENT_CLOSE}`);
  const stmts: { text: string; line: number }[] = [];
  hidden.split('\n').forEach((raw, i) => {
    // "%%" starts a comment too, except inside message or note text (after the ":").
    const pct = raw.indexOf('%%');
    const l = pct >= 0 && !raw.slice(0, pct).includes(':') ? raw.slice(0, pct) : raw;
    const hash = l.indexOf('#');
    for (const part of (hash >= 0 ? l.slice(0, hash) : l).split(';')) if (part.trim()) stmts.push({ text: part.trim(), line: i + 1 });
  });

  const participants = new Map<string, Participant>();
  const order: string[] = [];
  const taken = new Set<string>();
  const boxes: MBox[] = [];
  const body: string[] = [];
  const stack: Open[] = [];
  let title = ctx.title;
  let autonumber: number | undefined;
  const pendingCreate = new Set<string>();
  const pendingDestroy = new Set<string>();
  let inAccDescr = false;

  const depth = () => stack.filter((o) => o.type === 'frame').length;
  const emit = (s: string, d = depth()) => body.push('  '.repeat(d) + s);
  const currentBox = () => {
    for (let k = stack.length - 1; k >= 0; k--) {
      const o = stack[k];
      if (o.type === 'box') return o.index;
    }
    return undefined;
  };

  /** The participant for a Mermaid name, created (in first-mention order) when new. */
  const mention = (name: string): Participant => {
    const mid = name.trim();
    let p = participants.get(mid);
    if (p) return p;
    let base = slugId(mid, 'p');
    if (DG_RESERVED.has(base.toLowerCase())) base += '_';
    let id = base;
    for (let i = 2; taken.has(id.toLowerCase()); i++) id = `${base}_${i}`;
    taken.add(id.toLowerCase());
    p = { mid, id, label: cleanText(mid) };
    participants.set(mid, p);
    order.push(mid);
    return p;
  };

  const declare = (keyword: string, rest: string, line: number): Participant | undefined => {
    let name = rest.trim();
    let alias: string | undefined;
    let shape: Shape | undefined = keyword.toLowerCase() === 'actor' ? 'person' : undefined;
    const props = /^(.+?)@\{(.*)\}\s*(?:\s[Aa][Ss]\s+(.*))?$/.exec(name);
    if (props) {
      name = props[1];
      alias = props[3];
      let conf: Record<string, unknown> = {};
      try {
        conf = JSON.parse(`{${props[2]}}`) as Record<string, unknown>;
      } catch {
        for (const m of props[2].matchAll(/["']?(\w+)["']?\s*:\s*["']([^"']*)["']/g)) conf[m[1]] = m[2];
      }
      const type = typeof conf.type === 'string' ? conf.type.toLowerCase() : undefined;
      if (type !== undefined) {
        if (hasOwn(PARTICIPANT_TYPES, type)) shape = PARTICIPANT_TYPES[type] ?? shape;
        else
          warn(
            `Participant type "${type}" (line ${line}) has no Diagrammar shape; drew it as a plain participant. Database, queue and actor types are kept (as [shape: cylinder], [shape: queue], [shape: person]).`,
            `type:${type}`,
          );
      }
      if (typeof conf.alias === 'string' && alias === undefined) alias = conf.alias;
    } else {
      const am = /^(.+?)\s+as\s+(.+)$/i.exec(name);
      if (am) [name, alias] = [am[1], am[2]];
    }
    name = name.trim();
    if (!name) {
      warn(`Skipped line ${line}: "${keyword}" without a name. Write "${keyword} Alice" or "${keyword} A as Alice".`);
      return undefined;
    }
    const p = mention(name);
    if (alias !== undefined) {
      const a = cleanText(alias.replace(/^\s*"(.*)"\s*$/, '$1'));
      if (a) p.label = a;
    }
    if (shape) p.shape = shape;
    const box = currentBox();
    if (box !== undefined && p.box === undefined) {
      p.box = box;
      boxes[box].members.push(p.mid);
    }
    return p;
  };

  const frameLabel = (raw: string) => {
    const l = cleanText(raw);
    return l ? quoteAlways(l) + ' ' : '';
  };

  /**
   * Activations: Mermaid counts them straight down the file, while each section of a Diagrammar frame starts from
   * the activations its frame started with. At `else`/`and`/`option`, the difference is settled: bars Mermaid still
   * has are activated again, and bars it ended are ended in Diagrammar too, unless `activate`/`deactivate` lines
   * right there do the same (which Diagrammar's own export writes), in which case those lines are dropped.
   * `owe` is how many bars Diagrammar has more than Mermaid (negative: fewer), per participant.
   */
  const act = new Map<string, number>();
  const snaps: Map<string, number>[] = [];
  let owe = new Map<string, number>();
  const count = (id: string) => act.get(id) ?? 0;
  const flush = () => {
    for (const [id, n] of owe) for (let k = 0; k < Math.abs(n); k++) emit(`${n > 0 ? 'deactivate' : 'activate'} ${id}`);
    owe = new Map();
  };

  for (const { text: s, line } of stmts) {
    let m: RegExpExecArray | null;
    if (!/^(activate|deactivate)\s/i.test(s)) flush();
    if (inAccDescr) {
      if (s.includes('}')) inAccDescr = false;
      continue;
    }
    if (/^sequenceDiagram\b/i.test(s)) continue;
    if (/^accDescr\s*\{/i.test(s)) {
      inAccDescr = !s.includes('}');
      continue;
    }
    if (/^acc(Title|Descr)\s*:/i.test(s)) continue;
    if ((m = /^title(?:\s*:\s*|\s+)(.*)$/i.exec(s))) {
      title ??= cleanText(m[1]) || undefined;
      continue;
    }
    if ((m = /^autonumber\b\s*(.*)$/i.exec(s))) {
      const args = m[1].trim().toLowerCase();
      if (args === 'off') {
        if (autonumber !== undefined) warn('"autonumber off" was ignored: Diagrammar numbers every message of a diagram or none; remove the autonumber line to drop the numbers.');
        continue;
      }
      const nums = args.split(/\s+/).filter(Boolean).map(Number);
      const start = nums[0] !== undefined && Number.isInteger(nums[0]) && nums[0] >= 0 ? nums[0] : 1;
      if (autonumber !== undefined && start !== autonumber)
        warn(`A second autonumber (line ${line}) was ignored: Diagrammar numbers all messages from one start ("autonumber ${autonumber}").`);
      autonumber ??= start;
      if (nums[1] !== undefined && nums[1] !== 1) warn(`Autonumber step ${nums[1]} (line ${line}) was dropped: Diagrammar numbers messages one by one.`);
      continue;
    }
    if ((m = /^(create\s+)?(participant|actor)\s+(.+)$/i.exec(s))) {
      const p = declare(m[2], m[3], line);
      if (p && m[1]) pendingCreate.add(p.id);
      continue;
    }
    if ((m = /^destroy\s+(.+)$/i.exec(s))) {
      pendingDestroy.add(mention(m[1]).id);
      continue;
    }
    if ((m = /^box(?:\s+(.*))?$/i.exec(s))) {
      const rest = (m[1] ?? '').trim();
      const cm = /^((?:rgba?|hsla?)\s*\([^)]*\)|\w*)(.*)$/.exec(rest)!;
      let color: string | undefined;
      let label = rest;
      if (cm[1] && isCssColorWord(cm[1])) {
        color = nearestPaletteName(cm[1]);
        label = cm[2].trim();
      }
      if (currentBox() !== undefined) {
        warn(`Box on line ${line} is inside another box; Diagrammar's participant boxes don't nest, so its participants joined the outer box.`);
        stack.push({ type: 'skip' });
        continue;
      }
      if (stack.length) warn(`Box on line ${line} is inside a block; its participants were still boxed.`, 'box-in-block');
      boxes.push({ label: cleanText(label), color, members: [] });
      stack.push({ type: 'box', index: boxes.length - 1 });
      continue;
    }
    if (/^end$/i.test(s)) {
      const o = stack.pop();
      if (!o) warn(`Line ${line}: "end" without an open block (alt, loop, box…); ignored it.`);
      else if (o.type === 'frame') {
        emit('}');
        snaps.pop();
      }
      continue;
    }
    if ((m = /^(alt|opt|loop|par|par_over|critical|break)(?:\s+(.*))?$/i.exec(s))) {
      const op = (m[1].toLowerCase() === 'par_over' ? 'par' : m[1].toLowerCase()) as FrameOp;
      emit(`${op} ${frameLabel(m[2] ?? '')}{`);
      stack.push({ type: 'frame', op });
      snaps.push(new Map(act));
      continue;
    }
    if ((m = /^(else|and|option)(?:\s+(.*))?$/i.exec(s))) {
      const top = stack[stack.length - 1];
      const word = top && top.type === 'frame' ? BRANCH_WORD[top.op] : undefined;
      if (!top || top.type !== 'frame' || !word) {
        warn(`Line ${line}: "${m[1]}" outside an alt, par or critical block; ignored it.`);
        continue;
      }
      emit(`} ${word} ${frameLabel(m[2] ?? '')}{`, depth() - 1);
      const snap = snaps[snaps.length - 1] ?? new Map<string, number>();
      for (const id of new Set([...snap.keys(), ...act.keys()])) {
        const ours = snap.get(id) ?? 0;
        const theirs = count(id);
        if (theirs !== ours) owe.set(id, ours - theirs);
      }
      continue;
    }
    if (/^rect(\s|$)/i.test(s)) {
      warn("Mermaid's rect (a background highlight) has no Diagrammar equivalent; its messages were kept without the highlight.");
      stack.push({ type: 'rect' });
      continue;
    }
    if ((m = /^note\s+(left\s+of|right\s+of|over)\s+([^:]+?)\s*:(.*)$/i.exec(s))) {
      const position = m[1].toLowerCase().replace(/\s+/, ' ');
      const targets = m[2].split(',').map((t) => t.trim()).filter(Boolean);
      const noteText = cleanText(m[3]);
      if (!targets.length) {
        warn(`Skipped the note on line ${line}: it names no participant. Write "Note over A: text".`);
        continue;
      }
      if (!noteText) {
        warn(`Skipped the note on line ${line}: it has no text.`);
        continue;
      }
      const ids = targets.map((t) => mention(t).id);
      const pos = position !== 'over' && ids.length > 1 ? 'over' : position;
      emit(`note ${pos} ${ids.join(', ')}: ${printLabel(noteText)}`);
      continue;
    }
    if ((m = /^(activate|deactivate)\s+(.+)$/i.exec(s))) {
      const id = mention(m[2]).id;
      const on = m[1].toLowerCase() === 'activate';
      const o = owe.get(id) ?? 0;
      if ((on && o > 0) || (!on && o < 0)) {
        // settles the section start the way Diagrammar's sections start anyway
        owe.set(id, o + (on ? -1 : 1));
        act.set(id, count(id) + (on ? 1 : -1));
        continue;
      }
      act.set(id, Math.max(0, count(id) + (on ? 1 : -1)));
      emit(`${on ? 'activate' : 'deactivate'} ${id}`);
      continue;
    }
    if (/^(links?|properties|details)\s+[^:]*:/i.test(s) && !ARROW_RE.test(s.slice(0, s.indexOf(':')))) {
      warn('Participant menus (link, links, properties, details) were dropped; Diagrammar has no per-participant menus. Put a URL in a note if it matters.');
      continue;
    }
    if ((m = ARROW_RE.exec(s))) {
      const [, fromName, arrow, mark, toName, rawText] = m;
      const from = mention(fromName);
      const to = mention(toName);
      const a = ARROWS[arrow];
      const flags = [...(a.flags ?? [])];
      if (a.cross) warn('Cross arrowheads (-x, --x: a lost or failed message) have no Diagrammar equivalent; drew them as normal sync (->) or reply (..>) messages.');
      if (pendingCreate.has(to.id)) {
        flags.push('create');
        pendingCreate.delete(to.id);
      } else if (pendingCreate.has(from.id)) {
        warn(`"create ${from.mid}" (before line ${line}) was dropped: ${from.mid} sends the message right after it, and Diagrammar creates a participant where a message reaches it. ${from.mid} is drawn from the top.`);
        pendingCreate.delete(from.id);
      }
      if (pendingDestroy.has(to.id)) {
        flags.push('destroy');
        pendingDestroy.delete(to.id);
      } else if (pendingDestroy.has(from.id)) {
        warn(`"destroy ${from.mid}" (before line ${line}) was dropped: ${from.mid} sends the message right after it, and Diagrammar destroys a participant where a message reaches it ([destroy] on a message to ${from.id}).`);
        pendingDestroy.delete(from.id);
      }
      if (mark === '+') {
        flags.push('activate');
        act.set(to.id, count(to.id) + 1);
      }
      if (mark === '-') {
        flags.push('deactivate');
        act.set(from.id, Math.max(0, count(from.id) - 1));
      }
      const label = rawText === undefined ? '' : cleanText(rawText);
      let line2 = `${from.id} ${a.op} ${to.id}`;
      if (label) line2 += ': ' + printLabel(label);
      if (flags.length) line2 += ` [${flags.join(', ')}]`;
      emit(line2);
      continue;
    }
    warn(`Skipped line ${line} ("${cleanText(s).slice(0, 60)}"): it isn't a sequenceDiagram statement Diagrammar can read.`, `line:${line}`);
  }

  const unclosed = stack.filter((o) => o.type === 'frame' || o.type === 'box').length;
  if (unclosed) warn(`${unclosed} block${unclosed > 1 ? 's are' : ' is'} missing its "end"; closed at the end of the file.`);
  while (stack.length) if (stack.pop()!.type === 'frame') emit('}');
  for (const id of pendingCreate) warn(`"create" of ${id} was dropped: no message reaches ${id} after it.`);
  for (const id of pendingDestroy) warn(`"destroy" of ${id} was dropped: no message reaches ${id} after it.`);

  // -- Print
  const out: string[] = ['kind sequence'];
  if (title) out.push(`title ${quoteAlways(title)}`);
  if (autonumber !== undefined) out.push(autonumber === 1 ? 'autonumber' : `autonumber ${autonumber}`);
  const decls: string[] = [];
  const line = (p: Participant) => printNode(p.id, p.label, p.shape ? { shape: p.shape } : {});
  const boxIds = new Map<number, string>();
  const boxPrinted = new Set<number>();
  boxes.forEach((_, i) => {
    let id = `box${i + 1}`;
    while (taken.has(id.toLowerCase())) id += '_';
    taken.add(id.toLowerCase());
    boxIds.set(i, id);
  });
  for (const mid of order) {
    const p = participants.get(mid)!;
    if (p.box === undefined) {
      decls.push(line(p));
      continue;
    }
    if (boxPrinted.has(p.box)) continue;
    boxPrinted.add(p.box);
    const b = boxes[p.box];
    const attrs: Attrs = b.color ? { color: b.color } : {};
    const a = printAttrs(attrs);
    decls.push(`group ${boxIds.get(p.box)} ${quoteAlways(b.label)}${a ? ' ' + a : ''} {`);
    for (const m of b.members) decls.push('  ' + line(participants.get(m)!));
    decls.push('}');
  }
  const empty = boxes.filter((b) => !b.members.length).length;
  if (empty) warn(`${empty} empty box${empty > 1 ? 'es were' : ' was'} dropped: a box only draws around the participants declared inside it.`);
  const blocks = [out.join('\n')];
  if (decls.length) blocks.push(decls.join('\n'));
  if (body.length) blocks.push(body.join('\n'));
  return { source: blocks.join('\n\n') + '\n', warnings };
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

/** Words Mermaid's sequence lexer reads as keywords: a participant can't be called that. */
const MERMAID_SEQ_RESERVED = new Set(
  'participant actor box end loop alt else opt par par_over and rect critical option break note activate deactivate title autonumber create destroy link links properties details left right over of as acctitle accdescr sequencediagram off'.split(' '),
);

/** Text for Mermaid: ";" and "#" as entity codes (they end a statement / start a comment), newlines as <br/>. */
function mermaidSeqText(s: string): string {
  return s.replace(/[#;<>]/g, (c) => (c === '<' ? '#lt;' : c === '>' ? '#gt;' : `#${c.charCodeAt(0)};`)).replace(/\n/g, '<br/>');
}

function toRgb(c: string): string | undefined {
  if (/^(rgb|hsl)a?\(/i.test(c)) return c.replace(/\s+/g, '');
  const rgb = cssRgb(c.length === 9 ? c.slice(0, 7) : c);
  return rgb ? `rgb(${Math.round(rgb.r)},${Math.round(rgb.g)},${Math.round(rgb.b)})` : undefined;
}

/** Export a `kind sequence` diagram as a Mermaid sequenceDiagram. */
export function exportMermaidSequence(diagram: Diagram, opts: MermaidExportOptions = {}): string {
  const theme = opts.theme ?? diagram.theme;
  const seq: SequenceModel = diagram.sequence ?? { participants: diagram.nodes.map((n) => n.id), steps: diagram.edges.map((e) => ({ type: 'message' as const, edge: e.id, line: e.line })), frames: [], notes: [] };
  const edges = new Map(diagram.edges.map((e) => [e.id, e]));
  const frames = new Map(seq.frames.map((f) => [f.id, f]));
  const notes = new Map(seq.notes.map((n) => [n.id, n]));
  const nodes = new Map(diagram.nodes.map((n) => [n.id, n]));
  // Left to right: the sequence model's order (each group's members together), else the nodes' order.
  const columns = (seq.participants?.length ? seq.participants : diagram.nodes.map((n) => n.id)).filter((id) => nodes.has(id));
  const index = new Map(columns.map((id, i) => [id, i]));

  const ids = new Map<string, string>();
  const used = new Set<string>();
  const mid = (id: string) => {
    let m = ids.get(id);
    if (m) return m;
    let base = id.replace(/[-.]/g, '_');
    if (MERMAID_SEQ_RESERVED.has(base.toLowerCase())) base += '_';
    m = base;
    for (let i = 2; used.has(m.toLowerCase()); i++) m = `${base}_${i}`;
    used.add(m.toLowerCase());
    ids.set(id, m);
    return m;
  };
  for (const id of columns) mid(id);

  const decl = (id: string) => {
    const n = nodes.get(id);
    const m = mid(id);
    const label = n?.label ?? id;
    const as = label !== m ? ` as ${mermaidSeqText(label)}` : '';
    if (n?.shape === 'person') return `actor ${m}${as}`;
    const type = n?.shape === 'cylinder' ? 'database' : n?.shape === 'queue' ? 'queue' : undefined;
    if (type && !opts.legacyShapes) return `participant ${m}@{ "type": "${type}" }${as}`;
    return `participant ${m}${as}`;
  };

  // Participants created by a message are declared there (`create participant X`), not at the top.
  const created = new Map<string, string>(); // participant → edge that creates it
  for (const st of seq.steps) {
    if (st.type !== 'message') continue;
    const e = edges.get(st.edge);
    if (e && flag(e.attrs, 'create') && !created.has(e.to)) created.set(e.to, e.id);
  }

  const out: string[] = ['sequenceDiagram'];
  if (diagram.title) out.push(`  title ${mermaidSeqText(diagram.title)}`);
  if (seq.autonumber !== undefined) out.push(seq.autonumber === 1 ? '  autonumber' : `  autonumber ${seq.autonumber}`);

  const boxLine = (g: DiagramGroup | undefined) => {
    if (!g) return 'box';
    let color: string | undefined;
    if (g.color || g.fill) {
      const c = groupColors(g, 0, theme);
      color = c.fill ? toRgb(c.fill) : undefined;
    }
    const label = g.label ? mermaidSeqText(g.label) : '';
    const first = /^\S+/.exec(label)?.[0];
    if (!color && first && isCssColorWord(first)) color = 'transparent';
    return ['box', color, label].filter(Boolean).join(' ');
  };
  let openBox: string | null = null;
  for (const n of columns.map((id) => nodes.get(id)!)) {
    if (created.has(n.id)) continue;
    const parent = n.parent;
    if (parent !== openBox) {
      if (openBox !== null) out.push('  end');
      if (parent !== null) out.push('  ' + boxLine(diagram.groups.find((g) => g.id === parent)));
      openBox = parent;
    }
    out.push((openBox !== null ? '    ' : '  ') + decl(n.id));
  }
  if (openBox !== null) out.push('  end');

  let depth = 1;
  const emit = (s: string) => out.push('  '.repeat(depth) + s);
  const text = (s: string | undefined) => (s ? ' ' + mermaidSeqText(s) : '');
  const arrowOf = (e: DiagramEdge): { arrow: string; from: string; to: string } => {
    const dashed = e.style !== 'solid';
    let [from, to, start, end] = [e.from, e.to, e.arrowStart, e.arrowEnd];
    if (start !== 'none' && end === 'none') [from, to, start, end] = [to, from, end, start];
    if (start !== 'none') return { arrow: dashed ? '<<-->>' : '<<->>', from, to };
    if (end === 'none') return { arrow: dashed ? '-->' : '->', from, to };
    const async = flag(e.attrs, 'async');
    if (dashed) return { arrow: async ? '--)' : '-->>', from, to };
    return { arrow: async || end === 'open' ? '-)' : '->>', from, to };
  };

  /**
   * Mermaid counts activations straight down the file and refuses to deactivate an inactive participant, while
   * each section of a Diagrammar frame starts from the activations the frame started with (as each alternative
   * does). So track them: a section start re-activates what the last section ended (and ends what it started), and
   * a deactivation of nobody is left out.
   */
  const active = new Map<string, number>();
  const snapshots: Map<string, number>[] = [];
  const count = (id: string) => active.get(id) ?? 0;
  const restore = (to: Map<string, number>) => {
    for (const id of new Set([...active.keys(), ...to.keys()])) {
      for (let k = count(id); k > (to.get(id) ?? 0); k--) emit(`deactivate ${mid(id)}`);
      for (let k = count(id); k < (to.get(id) ?? 0); k++) emit(`activate ${mid(id)}`);
      active.set(id, to.get(id) ?? 0);
    }
  };

  for (const st of seq.steps) {
    if (st.type === 'message') {
      const e = edges.get(st.edge);
      if (!e) continue;
      if (created.get(e.to) === e.id) emit('create ' + decl(e.to));
      if (flag(e.attrs, 'destroy')) emit(`destroy ${mid(e.to)}`);
      const { arrow, from, to } = arrowOf(e);
      const on = flag(e.attrs, 'activate');
      const off = flag(e.attrs, 'deactivate') && count(e.from) > 0;
      if (off) active.set(e.from, count(e.from) - 1);
      if (on) active.set(e.to, count(e.to) + 1);
      const mark = on && off ? '' : on ? '+' : off ? '-' : '';
      emit(`${mid(from)}${arrow}${mark}${mid(to)}:${text(e.label) || ' '}`);
      if (on && off) {
        emit(`deactivate ${mid(e.from)}`);
        emit(`activate ${mid(e.to)}`);
      }
    } else if (st.type === 'activate') {
      active.set(st.participant, count(st.participant) + 1);
      emit(`activate ${mid(st.participant)}`);
    } else if (st.type === 'deactivate') {
      if (!count(st.participant)) continue;
      active.set(st.participant, count(st.participant) - 1);
      emit(`deactivate ${mid(st.participant)}`);
    } else if (st.type === 'note') {
      const n = notes.get(st.note);
      if (!n) continue;
      let who = n.participants.map(mid);
      if (n.position === 'over' && n.participants.length > 2) {
        const sorted = [...n.participants].sort((a, b) => (index.get(a) ?? 0) - (index.get(b) ?? 0));
        who = [mid(sorted[0]), mid(sorted[sorted.length - 1])];
      }
      const pos = n.position === 'over' ? 'over' : n.position;
      emit(`Note ${pos} ${who.join(',')}:${text(n.text) || ' '}`);
    } else if (st.type === 'frame') {
      const f = frames.get(st.frame);
      if (!f) continue;
      emit(f.op + text(f.label));
      depth++;
      snapshots.push(new Map(active));
    } else if (st.type === 'branch') {
      const f = frames.get(st.frame);
      if (!f) continue;
      const label = f.branches[st.index - 1]?.label;
      depth--;
      if (f.op === 'alt' || f.op === 'par' || f.op === 'critical') emit(BRANCH_WORD[f.op]! + text(label));
      else {
        // loop/opt/break have one section in Mermaid: each further section becomes a frame of its own.
        emit('end');
        emit(f.op + text(label));
      }
      depth++;
      const snap = snapshots[snapshots.length - 1];
      if (snap) restore(snap);
    } else if (st.type === 'end') {
      depth--;
      emit('end');
      snapshots.pop();
    }
  }
  return out.join('\n') + '\n';
}
