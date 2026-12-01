---
name: diagramming
description: Draw and edit diagrams (architecture, infrastructure, flowcharts, data flows, org charts) with the FlowDraft MCP server, so they render cleanly and stay editable by people in the FlowDraft editor. Use whenever a task asks for a diagram, a picture of a system, or a visual explanation of how parts connect.
---

# Diagramming with FlowDraft

FlowDraft diagrams are short text files (`.fd`) that render to clean, auto-laid-out diagrams. People
open the same files in the FlowDraft editor (code on the left, live diagram on the right) and can
drag, rename and restyle what you made. Write diagrams so a person can keep editing them.

## Tools (FlowDraft MCP server)
| Tool | Use it to |
|---|---|
| `diagram_syntax` | Read the language (do this once per session before your first diagram). `example: "aws-serverless"` returns a full example. |
| `search_icons` | Find icon names (`logos:aws-lambda`, `logos:postgresql`, `lucide:user`). Never guess icon names. |
| `create_diagram` | Make a new diagram. Returns diagnostics, a summary, the editor link and a PNG to check. |
| `edit_diagram` | Change an existing diagram with operations (`add_node`, `update_node`, `add_edge`, `remove_node`, `add_group`, …). **Prefer this for changes**: it keeps the human's layout, comments and formatting. |
| `read_diagram` | Read a diagram's current source before editing it — a person may have changed it. |
| `update_diagram` | Replace the whole source (only for rewrites; pass `baseVersion` from `read_diagram`). |
| `render_diagram`, `export_diagram` | Look at a diagram, or write SVG/PNG/draw.io/Mermaid files into the repo. |

## Workflow
1. Plan the diagram first: the audience, the 5–25 things that matter, the boundaries (groups), and the
   main flow direction. One idea per diagram; split big systems into an overview plus detail diagrams.
2. `diagram_syntax` (first time), `search_icons` for any product logos you want.
3. `create_diagram` with a descriptive name (`payments/checkout-flow`). Fix every error it reports —
   each has a line number and a hint — and call it again.
4. **Look at the returned image.** Check for: unreadable or overly long labels, crossing spaghetti,
   missing edges, wrong direction, too many colors. Iterate with `edit_diagram`.
5. Give the user the editor link so they can tweak it by hand, and export files they asked for
   (`export_diagram` to `docs/diagrams/x.svg`, etc.).

## Writing good FlowDraft
```
title "Checkout"
direction right

user: Shopper [shape: person]
group aws "AWS" [color: orange] {
  api: API Gateway [icon: logos:aws-api-gateway]
  fn: Checkout Lambda [icon: logos:aws-lambda]
  db: Orders [shape: cylinder]
}
stripe: Stripe [icon: logos:stripe]

user -> api: HTTPS
api -> fn
fn -> db: write order
fn ..> stripe: charge (async)
```
- Declare nodes first (inside their groups), edges after. Ids are short and stable (`order_db`); labels
  are 1–4 words. Put protocol/verbs on edge labels, not in node names.
- Groups for real boundaries (cloud account, VPC, cluster, team, trust zone). Nest at most 2–3 deep.
- Shapes carry meaning: `cylinder` datastores, `queue` queues/streams, `person` actors, `diamond`
  decisions, `document` files/reports, `cloud` external networks.
- Colors carry meaning too (e.g. green = data, purple = async/messaging, red = external/risky); use few.
- `direction right` for request flows and pipelines, `down` for hierarchies and step-by-step flowcharts.
- Dashed `..>` for async/optional flows, thick `=>` for the main path.
- Never edit or delete the `layout { }` block unless asked: it holds positions a person dragged into place.
- After a person has edited a diagram, always `read_diagram` first and use `edit_diagram`.
