# Bundled fonts

Inter 4 (Regular, Medium, SemiBold, Bold) by Rasmus Andersson, under the SIL Open Font License 1.1
(`OFL.txt`). Subset to Latin, Latin-1, Latin Extended-A, general punctuation, arrows, math operators
and geometric shapes so PNG export draws text identically on every machine, including servers and
containers with no fonts installed. Text outside these ranges (CJK, emoji...) falls back to system fonts.

Regenerate from the full TTFs (e.g. `@expo-google-fonts/inter`) with:

```
pyftsubset Inter_400Regular.ttf --output-file=Inter-Regular.ttf --layout-features='kern,liga,calt,tnum' \
  --unicodes="U+0020-007E,U+00A0-017F,U+0192,U+02C6-02DC,U+0300-0308,U+2000-206F,U+20AC,U+2100-2199,U+2200-22FF,U+2190-21FF,U+25A0-25FF,U+2713,U+2717"
```
