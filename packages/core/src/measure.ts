// Text metrics for Geist (the font diagrams are drawn in: bundled for PNG export, loaded by the editor),
// so that layout works identically in Node and the browser without a DOM. Read from Geist's own advance
// widths (packages/cli/fonts, with fontTools); fallback fonts get about as much room.

// Advance widths in 1/1000 em for ASCII 32..126 (Geist Medium, the weight used for node labels).
const WIDTHS = [
  243, 228, 361, 515, 643, 810, 649, 186, 290, 290, 427, 562, 213, 418, 213, 494, 673, 406, 630, 625, 629, 641, 604, 531,
  624, 606, 302, 302, 546, 544, 546, 570, 925, 689, 688, 713, 701, 609, 595, 713, 716, 280, 607, 656, 583, 890, 745, 751,
  657, 745, 680, 654, 568, 694, 688, 968, 633, 594, 561, 361, 470, 361, 438, 558, 258, 565, 608, 563, 608, 576, 412, 607,
  591, 256, 284, 609, 282, 885, 591, 588, 608, 608, 394, 537, 410, 586, 560, 829, 607, 553, 552, 395, 274, 395, 523,
];

// Geist Medium widths of non-ASCII characters common in labels (punctuation, arrows, symbols); ⇔ ✓ ✗, which
// Geist lacks, as the fallback font draws them.
const EXTRA: Record<string, number> = {
  '\u00a0': 243, '–': 592, '—': 908, '…': 612, '‘': 218, '’': 218, '“': 399, '”': 399, '•': 329, '·': 213, '«': 570, '»': 576,
  '↑': 710, '↓': 710, '↔': 1051, '⇔': 1341, '×': 515, '÷': 548, '±': 542, '≤': 548, '≥': 548, '≠': 544, '≈': 523,
  '€': 740, '£': 623, '°': 412, '©': 826, '®': 640, '™': 899, '✓': 884, '✗': 885, 'ß': 610, 'æ': 932, 'Æ': 995,
  'œ': 971, 'Œ': 1099, 'ø': 588, 'Ø': 751, 'ł': 282, 'Ł': 583, 'ı': 256,
};

/** Geist SemiBold (titles, group titles) runs this much wider than Medium. */
const SEMIBOLD = 1.025;

function charWidth(ch: string): number {
  const c = ch.codePointAt(0)!;
  if (c >= 32 && c <= 126) return WIDTHS[c - 32];
  const extra = EXTRA[ch];
  if (extra) return extra;
  if (c >= 0x2190 && c <= 0x21ff) return 798; // arrows (→ ← ⇒)
  if (c >= 0x0300 && c <= 0x036f) return 0; // combining marks
  if (c > 0x2e80 || (c >= 0x2600 && c <= 0x27bf)) return 1000; // CJK, emoji and dingbats are roughly square
  // Accented Latin letters are as wide as their base letter (é as e).
  const base = ch.normalize('NFD').codePointAt(0)!;
  if (base !== c && base >= 32 && base <= 126) return WIDTHS[base - 32];
  return 600;
}

export function textWidth(text: string, fontSize: number, bold = false): number {
  let w = 0;
  for (const ch of text) w += charWidth(ch);
  return (w / 1000) * fontSize * (bold ? SEMIBOLD : 1);
}

/** Wrap text to lines no wider than maxWidth, honoring explicit newlines. */
export function wrapText(text: string, fontSize: number, maxWidth: number, bold = false): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    // A no-break space (U+00A0) keeps the words on each side together.
    const words = para.split(/[ \t\r\f\v]+/).filter(Boolean);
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
