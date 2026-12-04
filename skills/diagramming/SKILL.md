---
name: diagramming
description: Draw and edit diagrams (architecture, infrastructure, flowcharts, data flows, org charts, database schemas / ER diagrams, sequence diagrams of who calls whom, UML class diagrams, state machines and lifecycles) with the Diagrammar MCP server, so they render cleanly and stay editable by people in the Diagrammar editor. Use whenever a task asks for a diagram, a picture of a system, or a visual explanation of how parts connect.
---

# Diagramming with Diagrammar

Diagrammar diagrams are short text files (`.dg`) that render to clean, auto-laid-out diagrams. People
open the same files in the Diagrammar editor (code on the left, live diagram on the right) and can
drag, rename and restyle what you made. Write diagrams so a person can keep editing them.

## Tools (Diagrammar MCP server)
| Tool | Use it to |
|---|---|
| `diagram_syntax` | Read the language (do this once per session before your first diagram). `example: "aws-serverless"` returns a full example. |
| `search_icons` | Find icon names: the official cloud icons (`aws:lambda`, `azure:functions`, `gcp:bigquery`, `k8s:pod`), product logos (`logos:postgresql`) and generic icons (`lucide:user`). Never guess icon names. |
| `create_diagram` | Make a new diagram. Returns diagnostics, a summary, the editor link and a PNG to check. |
| `import_diagram` | Start from what exists: Terraform, Kubernetes manifests, Helm charts, Docker Compose, SQL DDL or migrations (an ER diagram), AWS Step Functions (a state machine), Mermaid, DOT or draw.io (`source` text or a `path` to a file or folder). Saves and renders it like `create_diagram`, with notes on what was approximated. |
| `edit_diagram` | Change an existing diagram with operations (`add_node`, `update_node`, `add_edge`, `remove_node`, `add_group`, `add_row`/`update_row`/`remove_row` for tables, `add_lane` and `update_node {lane}` in activity diagrams, …). **Prefer this for changes**: it keeps the human's layout, comments and formatting. |
| `read_diagram` | Read a diagram's current source before editing it — a person may have changed it. |
| `update_diagram` | Replace the whole source (only for rewrites; pass `baseVersion` from `read_diagram`). |
| `render_diagram`, `export_diagram` | Look at a diagram, or write SVG/PNG/draw.io/Mermaid/Excalidraw files into the repo. |
| `list_diagrams`, `diagram_history`, `restore_version`, `delete_diagram` | Find diagrams; see who changed what (`user`, `agent`, `external`) and bring back an earlier version. Deleting keeps history. |

## Workflow
0. Pick the kind first: what question does the picture answer? `diagram_syntax` lists the kinds and when each fits
   ("Choosing a kind"). Things and how they connect is a graph (the default, no kind line); for any other kind,
   start the source with `kind <name>` and read `diagram_syntax` with `kind: "<name>"` once. A request's path through
   services, a login/OAuth/payment handshake, retries and timeouts, "who calls whom in what order" is
   `kind sequence`, not a graph with numbered edge labels. Classes, interfaces and how they inherit or compose is
   `kind class`; "what states can an order/job be in and what moves it" is `kind state`, not a flowchart.
   Architecture for stakeholders at one zoom level (context, containers, components) is `kind c4`; a brainstorm,
   topic breakdown or study outline around one central idea is `kind mindmap` (an indented outline, no arrows);
   "where does each piece run" is a graph of nested groups (environment › cluster › node pool), see example
   `deployment`.
1. Plan the diagram first: the audience, the 5–25 things that matter, the boundaries (groups), and the
   main flow direction. One idea per diagram; split big systems into an overview plus detail diagrams.
2. `diagram_syntax` (first time), `search_icons` for any product logos you want.
3. `create_diagram` with a descriptive name (`payments/checkout-flow`). Fix every error it reports —
   each has a line number and a hint — and call it again.
4. **Look at the returned image.** Check for: unreadable or overly long labels, crossing spaghetti,
   missing edges, wrong direction, too many colors. Iterate with `edit_diagram`.
5. Give the user the editor link so they can tweak it by hand, and export files they asked for
   (`export_diagram` to `docs/diagrams/x.svg`, etc.).

## Diagramming what already exists
When the system is already described in code — Terraform, Kubernetes YAML, a Helm chart, a compose file — or in
another diagram tool, import it instead of retyping it, then edit the result into a diagram for people:
1. `import_diagram` with `from` and `path`, e.g. `{"from": "terraform", "path": "./infra"}`,
   `{"from": "kubernetes", "path": "deploy/k8s"}`, `{"from": "helm", "path": "charts/web", "values": ["charts/web/values-prod.yaml"]}`
   (needs `helm` installed; otherwise run `helm template` yourself and import the YAML as `kubernetes`),
   `{"from": "compose", "path": "."}`, `{"from": "sql", "path": "db/migrations"}` (CREATE TABLE DDL, or a folder of
   migrations applied in file-name order → a `kind er` schema), `{"from": "stepfunctions", "path": "statemachine/order.asl.json"}`
   (Amazon States Language, or a SAM/CloudFormation template → a `kind state` machine), or
   `{"from": "mermaid", "source": "flowchart LR ..."}` (also classDiagram, stateDiagram, erDiagram, sequenceDiagram).
   For an overview of a microservices app, add `"foldServices": true` (each Service drawn as its workload).
   A Mermaid, draw.io or DOT flowchart whose subgraphs are roles or teams: add `"kind": "activity"` to get swimlanes.
   `path` must be inside the folder the server runs in or the workspace; for other files, pass their text as `source`.
2. Read the importer's notes (what it approximated or left out, objects defined twice) and look at the image.
3. Tidy with `edit_diagram`: shorter labels, remove noise (config maps, volumes, glue), regroup, label the
   main edges, set `direction`. A big import (40+ nodes) usually wants splitting: import a sub-folder or one
   file per diagram.
4. To hand the diagram to another tool, `export_diagram` to `.drawio`, `.mmd` or `.excalidraw`.

## Writing good Diagrammar
```
title "Checkout"
direction right

user: Shopper [shape: person]
group aws "AWS Cloud" [icon: aws:group-cloud-logo] {
  api: API Gateway [icon: aws:api-gateway]
  fn: Checkout Lambda [icon: aws:lambda]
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
- Groups for real boundaries (cloud account, VPC, cluster, team, trust zone). Nest at most 2–3 deep. Give cloud
  boundaries their vendor's group icon: `[icon: aws:group-cloud-logo]`, `aws:group-region`, `aws:group-vpc`,
  `aws:group-public-subnet`, `aws:group-private-subnet`, `k8s:ns`, `azure:resource-group`.
- For cloud services use the official icons on icon nodes (no shape): `aws:*`, `azure:*`, `gcp:*`, `k8s:*`. Prefer
  them over `logos:aws-*` or brand logos for AWS, Azure, Google Cloud and Kubernetes services.
- Shapes carry meaning: `cylinder` datastores, `queue` queues/streams, `person` actors, `diamond`
  decisions, `document` files/reports, `cloud` external networks.
- Colors carry meaning too (e.g. green = data, purple = async/messaging, red = external/risky); use few.
- `direction right` for request flows and pipelines, `down` for hierarchies and step-by-step flowcharts.
- A process where people, teams or systems take turns (approvals, hand-offs, "who does what") is an activity
  diagram: `kind activity`, one `lane id "Role" { … }` per role with its steps inside, a `[shape: start]` and an
  `[shape: final]`, `[shape: diamond]` decisions with a guard on every branch (`ok -> refund: yes`), and
  `[shape: fork]` bars for parallel work. Not groups in a graph: lanes line the steps up in bands.
- Dashed `..>` for async/optional flows, thick `=>` for the main path.
- Never edit or delete the `layout { }` block unless asked: it holds positions a person dragged into place.
- After a person has edited a diagram, always `read_diagram` first and use `edit_diagram`. If a write reports a
  conflict, read the current source and redo your change on top of it; never overwrite the person's version.
- Leave out `theme` unless the user wants one: the editor then follows their light/dark mode, and exports are light.
- Database schemas are `kind er`: tables with a `{ … }` body of rows (`id: uuid [pk]`, `team_id: uuid [fk, null]`)
  and one edge per foreign key from the FK row to the row it references (`users.team_id -> teams.id`); the
  crow's-foot cardinality follows from the rows (`card: "1:1"` to override). Show keys and the columns that explain
  the model, not every audit column. Read `diagram_syntax {kind: "er"}` once; add columns with `add_row`.
- Sequence diagrams (`kind sequence`): declare every participant at the top in the order the flow reaches them
  (the caller first), one message per line in time order, replies as `..>` where they carry something, `[activate]`
  on a call and `[deactivate]` on its reply, `alt`/`loop`/`par` frames for branches, retries and fan-out, and a
  `note` for an invariant. Keep 3–8 participants. To change one, use `edit_diagram` with a place:
  `{"op": "add_edge", "from": "api", "to": "db", "label": "SELECT", "after": "user->api"}`, `move_edge`,
  `reorder_node`, `add_frame` with `around`, `add_note` (ids come from the summary: messages `from->to`, frames
  `alt1`, notes `note1`).
- Class diagrams (`kind class`): one box per class with `{ … }` members (`+name: type`, `+area(): number`, `-x`,
  `#y`, `static`), `[interface]` / `[enum]` / `[abstract]`, and every relationship written from the child, the whole
  or the user: `Circle -> Shape [rel: extends]`, `Card -> PaymentMethod [rel: implements]`,
  `Order -> Line [rel: composes, from: "1", to: "1..*"]`, `A -> B [rel: depends]`. Show the API and the fields that
  carry the model, not getters/setters; 4–12 classes. Add members with `add_row` (`name: "+area(): number"`).
- State machines (`kind state`): `[*] -> first`, transitions `a -> b: event [guard] / action`, `last -> [*]`,
  `x [choice]` for a data-dependent branch, a `group` for a composite state (its own `[*]` inside). Name states as
  statuses and transitions as events; include the failure and cancel paths.
- Files are `.dg` (older workspaces may still have `.fd` files, which work the same); diagram names are paths
  without the extension (`payments/checkout`).

## Writing good C4 and mind maps
- C4 (`kind c4`): one zoom level per diagram. Every element gets `c4` (person, system, container, container-db,
  container-queue, component…) and a one-line `description`; containers and components a `tech`; things outside
  the system `external: true`. Put a system's containers in `group … [kind: system-boundary]`. Label every
  relationship with a verb phrase and its protocol: `api -> db: Reads from and writes to [tech: JDBC]`.
- Mind maps (`kind mindmap`): the central topic on the first line, then 3–7 branches indented under it, 1–4 words a
  topic. Edit with `add_node` + `parent`, move with `update_node` + `parent`; `remove_node` removes a whole branch.
