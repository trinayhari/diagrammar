# Diagrammar diagram syntax

Diagrammar is diagrams as code: a short text file (`.dg`) that renders to a laid-out diagram.
One statement per line. Lines starting with `#` or `//` are comments; a comment can also end a line after a space (`db: Orders [shape: cylinder]  # primary`). Quote a label or value that would read as one (`a: "# of users"`); `Issue #42`, `C#` and URLs need no quotes.

## Directives (top of file)
```
title "Checkout service"
direction right        # right (default) | down | left | up
theme default          # default | dark | mono | sketch (leave it out: the editor follows light/dark mode, exports are light)
spacing 1.2            # 1 = default; larger spreads nodes out
```

## Nodes
```
id                                   # label defaults to the id
id: Label text                       # label after a colon
api: API Gateway [icon: logos:aws-api-gateway]
db: "Orders DB [primary]" [shape: cylinder, color: green]
```
- Ids: letters, digits, `_`, `-`, `.`; start with a letter or `_` (e.g. `order_db`, `api-gw`).
- Quote labels that contain `[`, `]`, `{`, `}` or `"`. Use `\n` for a line break.
- Nodes used in an edge but never declared are created automatically (label = id).

### Node attributes `[key: value, ...]`
| key | values |
|---|---|
| shape | rounded (default), rect, circle, ellipse, diamond, cylinder (database), person, cloud, hexagon, document, queue, note, parallelogram, stadium, text, icon |
| icon | an Iconify name such as `logos:aws-lambda`, `logos:postgresql`, `lucide:user` (find names with search_icons). With no shape, the node is drawn as a large icon with the label below. With a shape, the icon sits beside the label. |
| color | blue, sky, cyan, teal, green, lime, yellow, amber, orange, red, pink, purple, indigo, gray, slate, black, white, or #hex |
| fill, stroke, text | colors for the fill, border and label |
| width, height | size in pixels |
| note | tooltip text; link: a URL |

## Edges
```
a -> b                     # arrow
a -> b: label              # labelled
a -> b -> c                # chain
a -> b & c                 # fan out (a->b, a->c)
a <- b    a <-> b    a -- b    # reverse, both ways, no arrow
a ..> b   a .. b             # dashed arrow / dashed line
a => b    a == b             # thick arrow / thick line
a -> b: async [style: dotted, color: red, arrow: open]
```
Edge attributes: style (solid | dashed | dotted), color, thickness (px), arrow (end head) and start (start head): arrow | open | diamond | circle | none.
Edge ids are `from->to` (`from->to#2` for a second edge between the same pair).
Edges may point at groups too: `users -> backend`.

## Groups (clusters, boundaries, regions)
```
group vpc "AWS VPC" [color: orange] {
  group private "Private subnet" {
    app: App server
    db: Postgres [shape: cylinder]
  }
  lb: Load balancer
}
```
Groups nest. `}` closes a group on its own line.

## Layout
Layout is automatic. When someone drags a node in the editor, its position is pinned in a
`layout` block at the end of the file (x, y of the top-left corner). Leave this block alone unless
asked; remove an entry (or the block) to return a node to automatic layout.
```
layout {
  api: 240, 80
}
```

## Tips for clean diagrams
- 5–25 nodes per diagram reads best; split bigger systems into several diagrams.
- Declare nodes first (grouped by tier), then edges; keep labels short (2–4 words).
- Use groups for boundaries (VPC, cluster, team, region) and colors for meaning, not decoration.
- direction right for pipelines/request flows, down for hierarchies and org charts.
- Use [shape: cylinder] for datastores, [shape: queue] for queues/streams, [shape: person] for actors, [shape: diamond] for decisions.
