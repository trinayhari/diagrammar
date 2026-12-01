// Approximate text metrics for a Helvetica/Arial-like sans-serif font, so that
// layout works identically in Node and the browser without a DOM.

// Advance widths in 1/1000 em for ASCII 32..126 (Helvetica).
const WIDTHS = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556,
  556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556,
  556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

export function textWidth(text: string, fontSize: number, bold = false): number {
  let w = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    if (c >= 32 && c <= 126) w += WIDTHS[c - 32];
    else if (c > 0x2e80) w += 1000; // CJK and emoji are roughly square
    else w += 600;
  }
  return (w / 1000) * fontSize * (bold ? 1.06 : 1);
}

/** Wrap text to lines no wider than maxWidth, honoring explicit newlines. */
export function wrapText(text: string, fontSize: number, maxWidth: number, bold = false): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) {
      out.push('');
      continue;
    }
    let line = '';
    for (const word of words) {
      const candidate = line ? line + ' ' + word : word;
      if (line && textWidth(candidate, fontSize, bold) > maxWidth) {
        out.push(line);
        line = word;
      } else line = candidate;
    }
    if (line) out.push(line);
  }
  return out;
}
