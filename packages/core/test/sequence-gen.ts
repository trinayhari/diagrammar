/** Seeded random sequence diagrams for the edge-case, layout-invariant and Mermaid round-trip tests. */

/** mulberry32: small, seeded, good enough for test inputs. */
export function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)],
    chance: (p: number) => next() < p,
  };
}

export const WORDS = ['GET', '/orders', 'POST', 'token', 'ok', '200', 'validate', 'charge card', 'insert', 'retry', 'cache miss', 'ack', 'SELECT * FROM users', 'publish event', 'x'];

/** A random but valid sequence diagram: participants (some boxed), messages (self, replies, flags), frames, notes. */
export function generate(seed: number): string {
  const r = rng(seed);
  const n = r.int(2, 8);
  const ids = Array.from({ length: n }, (_, i) => `p${i}`);
  const lines: string[] = ['kind sequence'];
  if (r.chance(0.3)) lines.push(`title "Flow ${seed}"`);
  if (r.chance(0.4)) lines.push(r.chance(0.5) ? 'autonumber' : `autonumber ${r.int(0, 100)}`);
  if (r.chance(0.2)) lines.push(r.pick(['mirror on', 'mirror off']));
  // Participants: a box around a contiguous run of them, sometimes.
  const boxFrom = r.chance(0.4) ? r.int(0, n - 1) : -1;
  const boxTo = boxFrom >= 0 ? r.int(boxFrom, n - 1) : -1;
  // A participant created by a message, sometimes (the last one, never mentioned before its [create] message).
  const created = n > 2 && r.chance(0.3) ? ids[n - 1] : undefined;
  for (let i = 0; i < n; i++) {
    if (i === boxFrom) lines.push(`group box1 "Box ${seed}"${r.chance(0.5) ? ' [color: blue]' : ''} {`);
    const shape = r.pick(['', '', ' [shape: person]', ' [shape: cylinder]', ' [shape: queue]']);
    const label = r.chance(0.2) ? `"A rather long participant name ${i}"` : `P${i}`;
    lines.push(`${i >= boxFrom && i <= boxTo ? '  ' : ''}${ids[i]}: ${label}${shape}`);
    if (i === boxTo) lines.push('}');
  }
  const pool = created ? ids.slice(0, -1) : ids;
  let createdYet = false;
  let depth = 0;
  const open: number[] = []; // sections so far of each open frame
  const steps = r.int(0, 40);
  const pad = () => '  '.repeat(depth);
  const label = () => {
    if (r.chance(0.1)) return '';
    const k = r.int(1, r.chance(0.15) ? 14 : 4);
    const words = Array.from({ length: k }, () => r.pick(WORDS));
    if (r.chance(0.1)) words.splice(1, 0, '\\n');
    return ': ' + words.join(' ');
  };
  for (let s = 0; s < steps; s++) {
    const roll = r.next();
    if (roll < 0.12 && depth < 4) {
      const op = r.pick(['alt', 'opt', 'loop', 'par', 'break', 'critical']);
      const name = r.chance(0.2) ? ` f${seed}_${s}` : '';
      const guard = r.chance(0.8) ? ` "${r.pick(WORDS)}${r.chance(0.2) ? ' and a long guard condition here' : ''}"` : name ? ' ""' : '';
      lines.push(`${pad()}${op}${name}${guard}${r.chance(0.15) ? ' [color: red]' : ''} {`);
      depth++;
      open.push(1);
    } else if (roll < 0.2 && depth > 0) {
      depth--;
      open.pop();
      lines.push(`${pad()}}`);
    } else if (roll < 0.25 && depth > 0 && /^(alt|par|critical)\b/.test(innermost(lines))) {
      // a further section of the innermost frame: find its operator by scanning back
      let k = lines.length - 1;
      let level = 0;
      for (; k >= 0; k--) {
        const t = lines[k].trim();
        if (t === '}') level++;
        else if (/\{$/.test(t) && !t.startsWith('}')) {
          if (level === 0) break;
          level--;
        }
      }
      const op = lines[k].trim().split(/[\s{]/)[0];
      const word = op === 'par' ? 'and' : op === 'critical' ? 'option' : 'else';
      lines.push(`${'  '.repeat(depth - 1)}} ${word}${r.chance(0.6) ? ` "${r.pick(WORDS)}"` : ''} {`);
    } else if (roll < 0.33) {
      const pos = r.pick(['over', 'over', 'left of', 'right of']);
      const k = pos === 'over' ? r.int(1, Math.min(3, pool.length)) : 1;
      const who = new Set<string>();
      while (who.size < k) who.add(r.pick(pool));
      const text = Array.from({ length: r.int(1, r.chance(0.2) ? 20 : 4) }, () => r.pick(WORDS)).join(' ');
      lines.push(`${pad()}note ${pos} ${[...who].join(', ')}: ${text}${r.chance(0.2) ? ' [color: amber]' : ''}`);
    } else if (roll < 0.37) {
      lines.push(`${pad()}${r.pick(['activate', 'deactivate'])} ${r.pick(pool)}`);
    } else {
      const a = r.pick(pool);
      let b = r.chance(0.15) ? a : r.pick(pool);
      const flags: string[] = [];
      if (created && !createdYet && r.chance(0.2)) {
        b = created;
        flags.push('create');
        createdYet = true;
        if (r.chance(0.5)) pool.push(created);
      }
      // `<-` swaps the ends: not on a [create] message, whose receiver must be the created participant.
      const arrow = r.pick(flags.includes('create') ? ['->', '..>', '--', '..', '=>'] : ['->', '->', '..>', '--', '..', '<-', '=>']);
      if (r.chance(0.2)) flags.push('activate');
      if (r.chance(0.15)) flags.push('deactivate');
      if (r.chance(0.1)) flags.push('async');
      if (r.chance(0.05)) flags.push('color: green');
      lines.push(`${pad()}${a} ${arrow} ${b}${label()}${flags.length ? ` [${flags.join(', ')}]` : ''}`);
    }
  }
  while (depth > 0) {
    depth--;
    lines.push(`${pad()}}`);
  }
  return lines.join('\n') + '\n';
}

/** The opening line of the innermost open frame (scanning back over closed ones). */
function innermost(lines: string[]): string {
  let level = 0;
  for (let k = lines.length - 1; k >= 0; k--) {
    const t = lines[k].trim();
    if (t === '}') level++;
    else if (/\{$/.test(t) && !t.startsWith('}')) {
      if (level === 0) return t;
      level--;
    }
  }
  return '';
}
