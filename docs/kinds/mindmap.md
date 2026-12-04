# Mind maps (`kind mindmap`)

Ideas around one central topic, written as an indented outline: one topic per line, each indented under the topic
it belongs to. The first (least indented) line is the central topic. It's drawn as a classic two-sided mind map:
the central topic in the middle, its branches shared out to the right and the left, each branch in its own color.

```
kind mindmap
title "Product launch"
Launch plan
  Marketing [color: purple]
    Blog post
    Launch video
  Engineering
    Feature freeze
    Load test
  Sales
```

## Topics
- One topic per line after the kind line (and any title, theme or spacing lines above the central topic).
- Indent with spaces (or tabs); a line goes under the nearest line above it that is indented less. Siblings should
  be indented alike. There is exactly one central topic.
- Optional id, lowercase: `mkt: Marketing`. Without one, a topic's id comes from its text: `Blog post` → `blog_post`
  (`_2`, `_3` for repeats). Edits and the editor refer to topics by id. A capitalized word before a colon is
  text (`Cost: $5`, `Q1: plan`); quote lowercase text with a colon (`"todo: write tests"`) or it names an id.
- Quote text that contains `[` or `]`. `\n` breaks a line.

### Topic attributes `[key: value, ...]`
| key | values |
|---|---|
| color | a palette name or #hex: the topic's branch color, for it and everything under it |
| icon | an icon drawn before the text, e.g. `lucide:rocket`, `mdi:calendar` (find names with search_icons) |
| shape | draws the topic as a graph shape instead (rect, rounded, circle, hexagon, cloud, …), as Mermaid's [ ] ( ) (( )) {{ }} do |
| fill, stroke, text | colors for a boxed topic's fill and border, and its text |
| note, link | tooltip text, a URL |

## Layout
Automatic and two-sided; branches go clockwise from the top right. `spacing` spreads it out. There are no edges,
groups or layout block: a topic's place comes from the outline.

## Edits (edit_diagram)
- `{"op":"add_node","id":"press","label":"Press kit","parent":"marketing"}` adds a line under the parent topic (at the
  end of its subtopics); without parent it becomes a branch of the central topic.
- `{"op":"update_node","id":"press","parent":"sales"}` moves the topic and its subtopics under another topic; label
  and attrs change its text and look (its id is kept, written out when the new text would give another one).
- `{"op":"remove_node","id":"marketing"}` removes the topic and everything under it (the central topic can only be
  removed once it has no branches).
- rename_node changes an id (topic ids are lowercase). Edits never change other topics' ids: topics that share
  text get their ids written out when an edit would renumber them. Edges, groups and move don't apply to mind maps.

## Tips
- 3–7 branches, 2–5 subtopics each, 1–4 words per topic; go a level deeper rather than writing sentences.
- Mind maps are for ideas, not processes: for steps, flows or systems use a graph.
- Color a branch only to make it stand out; every branch gets its own color anyway.
- Mermaid `mindmap` diagrams import with import_diagram (from: mermaid) and export with export_diagram (format: mermaid).
