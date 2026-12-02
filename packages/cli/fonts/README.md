# Bundled fonts

Geist (Regular, Medium, SemiBold) and Geist Mono (Regular) by Vercel, in collaboration with basement.studio,
under the SIL Open Font License 1.1 (`OFL.txt`). Diagrams are drawn in Geist (CIDRs in a VPC's title and a
namespace's chip in Geist Mono); bundling them makes PNG export draw text identically on every machine, including
servers and containers with no fonts installed, and match the editor's canvas. Subset to Latin, Latin-1, Latin
Extended-A, general punctuation, arrows, math operators and geometric shapes (as far as Geist covers them). Text
outside these ranges (CJK, emoji...) falls back to system fonts.

Regenerate from the static TTFs of the `geist` npm package (`dist/fonts/geist-sans/Geist-*.ttf`,
`dist/fonts/geist-mono/GeistMono-Regular.ttf`, version 1.9.2) with fontTools:

```
pyftsubset Geist-Medium.ttf --output-file=Geist-Medium.ttf --layout-features='kern,liga,calt,tnum' \
  --unicodes="U+0020-007E,U+00A0-017F,U+0192,U+02C6-02DC,U+0300-0308,U+2000-206F,U+20AC,U+2100-2199,U+2200-22FF,U+2190-21FF,U+25A0-25FF,U+2713,U+2717"
pyftsubset GeistMono-Regular.ttf --output-file=GeistMono-Regular.ttf --layout-features='kern' \
  --unicodes="U+0020-007E,U+00A0-00FF,U+2013-2014,U+2026,U+00B7"
```

The text-width table in `packages/core/src/measure.ts` is Geist Medium's advance widths, read from the TTF with
fontTools (`TTFont(path)['hmtx']`); regenerate it with the fonts.
