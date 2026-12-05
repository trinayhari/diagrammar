// Mind map outlines (`kind mindmap`): the ids topics get when they don't name one, and indentation widths.

const RESERVED = new Set(['group', 'layout', 'kind', 'title', 'direction', 'theme', 'spacing']);

/**
 * The id a topic gets from its label when it doesn't name one (`Blog post` → `blog_post`): lowercase words joined
 * with "_", at most 32 characters, "topic" for a label with no letters or digits. Not yet unique.
 */
export function topicSlug(label: string): string {
  let s = label
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (s.length > 32) {
    const cut = s.slice(0, 33);
    const at = cut.lastIndexOf('_');
    s = at >= 12 ? cut.slice(0, at) : s.slice(0, 32).replace(/_+$/, '');
  }
  if (!s) s = 'topic';
  if (/^[0-9]/.test(s)) s = `t_${s}`;
  if (RESERVED.has(s)) s = `${s}_topic`;
  return s;
}

/** A unique id for a topic: its slug, or the slug with _2, _3… when that's taken. Reserves it. */
export function uniqueTopicId(label: string, taken: Set<string>): string {
  const base = topicSlug(label);
  let id = base;
  for (let i = 2; taken.has(id); i++) id = `${base}_${i}`;
  taken.add(id);
  return id;
}

/** Width of an indent: a tab counts as 4 spaces. */
export function indentWidth(indent: string): number {
  let w = 0;
  for (const ch of indent) w += ch === '\t' ? 4 : 1;
  return w;
}
