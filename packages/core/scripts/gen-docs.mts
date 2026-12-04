import { KIND_GUIDES, SYNTAX_GUIDE } from '../src/guide.ts';
import { mkdirSync, writeFileSync } from 'fs';
writeFileSync(new URL('../../../docs/SYNTAX.md', import.meta.url), SYNTAX_GUIDE);
// Each kind's own reference (what diagram_syntax {kind} serves) as docs/kinds/<kind>.md.
mkdirSync(new URL('../../../docs/kinds/', import.meta.url), { recursive: true });
for (const [kind, { guide }] of Object.entries(KIND_GUIDES)) writeFileSync(new URL(`../../../docs/kinds/${kind}.md`, import.meta.url), guide);
