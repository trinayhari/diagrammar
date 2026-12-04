// State machines (`kind state`): the `[*]` start and final pseudo-states, the flags that make a node a choice,
// fork, join or history pseudo-state, and a state's activity lines (`entry / start timer`).
import type { TableRow } from './types.js';

/** `[*]`: the start state as an edge's source, a final state as its target, of the scope the edge is written in. */
export const START = '[*]';

/** Bare flags of a state node (`check [choice]`) and the shape each gives. */
export const STATE_FLAGS = ['choice', 'fork', 'join', 'history', 'deep-history'] as const;
export const STATE_FLAG_SHAPES: Record<string, 'choice' | 'bar' | 'history' | 'deep-history'> = {
  choice: 'choice',
  fork: 'bar',
  join: 'bar',
  history: 'history',
  'deep-history': 'deep-history',
};

/**
 * The node a `[*]` end is: `_start` / `_end` at the top level, `<group>._start` / `<group>._end` inside a group.
 */
export function pseudoId(scope: string | null, end: 'start' | 'final'): string {
  const own = end === 'start' ? '_start' : '_end';
  return scope ? `${scope}.${own}` : own;
}

/** Whether a node id is one `[*]` made. */
export const isPseudoId = (id: string) => /(^|\.)_(start|end)$/.test(id);

/** A state's activity line (`entry / start timer`): its text as written, a quoted line unquoted. */
export function parseActivity(text: string, col0: number): { row?: Omit<TableRow, 'line'>; error?: { message: string; col: number; hint: string }; warnings: { message: string; col: number; hint: string }[] } {
  let t = text.trim();
  if (/^[A-Za-z_][\w.-]*\s*(->|<-|--|\.\.>|\.\.|=>)/.test(t) || t.startsWith(START))
    return {
      warnings: [],
      error: {
        message: 'Transitions can\'t go inside a state\'s { … }',
        col: col0,
        hint: 'A state\'s body lists its activities (entry / …, do / …, exit / …). For a composite state with states inside, use a group: group name "Label" { … }.',
      },
    };
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) t = t.slice(1, -1).replace(/\\(.)/g, '$1');
  return { row: { name: t }, warnings: [] };
}

/** An activity line as the edit operations write it. */
export function printActivity(row: Omit<TableRow, 'line'>): string {
  const t = row.name.replace(/\s*[\r\n]+\s*/g, ' ');
  // Quoted when it would read as something else: a comment, a transition, the next line of a one-line body.
  const special = /^\s|\s$|^"|^#|^\/\/|[;{}]|(^|\s)(#|\/\/)(\s|$)/.test(t) || /^[A-Za-z_][\w.-]*\s*(->|<-|--|\.\.>|\.\.|=>)/.test(t) || t.startsWith(START);
  return special ? `"${t.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"` : t;
}
