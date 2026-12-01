import { SYNTAX_GUIDE } from '../src/guide.ts';
import { writeFileSync } from 'fs';
writeFileSync(new URL('../../../docs/SYNTAX.md', import.meta.url), SYNTAX_GUIDE);
