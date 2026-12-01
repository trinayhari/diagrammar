// Text metrics for Inter (the font diagrams are drawn in: bundled for PNG export, loaded by the editor),
// so that layout works identically in Node and the browser without a DOM. Fallback fonts such as
// Helvetica are narrower, so labels only get a little more room, never less.

// Advance widths in 1/1000 em for ASCII 32..126 (Inter Medium, the weight used for node labels).
const WIDTHS = [
  267, 304, 494, 639, 646, 993, 653, 313, 369, 369, 521, 667, 303, 462, 303, 370, 646, 415, 616, 627, 656, 603, 630, 571,
  629, 630, 303, 315, 667, 667, 667, 527, 982, 709, 657, 733, 722, 603, 589, 748, 745, 272, 575, 688, 565, 913, 756, 767,
  642, 769, 648, 646, 653, 740, 709, 1003, 701, 696, 641, 369, 370, 369, 477, 463, 337, 568, 618, 577, 618, 587, 379, 620,
  602, 252, 252, 559, 252, 888, 602, 604, 618, 618, 387, 539, 340, 602, 575, 829, 557, 575, 559, 440, 346, 440, 667,
];

export function textWidth(text: string, fontSize: number, bold = false): number {
  let w = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    if (c >= 32 && c <= 126) w += WIDTHS[c - 32];
    else if (c > 0x2e80) w += 1000; // CJK and emoji are roughly square
    else w += 600;
  }
  return (w / 1000) * fontSize * (bold ? 1.02 : 1);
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
