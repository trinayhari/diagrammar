# Diagrammar diagram syntax

Diagrammar is diagrams as code: a short text file (`.dg`) that renders to a laid-out diagram.
One statement per line. Lines starting with `#` or `//` are comments; a comment can also end a line after a space (`db: Orders [shape: cylinder]  # primary`). Quote a label or value that would read as one (`a: "# of users"`); `Issue #42`, `C#` and URLs need no quotes.

## Choosing a kind
Pick what the diagram is before writing it. A graph (no kind line) is the default; for any other kind, put
`kind <name>` on the first line and call diagram_syntax with `kind: "<name>"` for its statements.

| kind | pick it for |
|---|---|
| graph | Architecture, infrastructure and cloud diagrams, data flows, pipelines, flowcharts and decision trees, dependency maps, org charts: things and how they connect. |
| er | Database schemas and data models: tables, their columns, primary and foreign keys, and how tables reference each other (one-to-many, many-to-many). "Draw our schema", "how do orders relate to users". Import existing SQL DDL or a folder of migrations with import_diagram (from: "sql"), or a Mermaid erDiagram. |
| sequence | How parts interact over time: a request's path through services, API call chains, login/OAuth/payment handshakes, retries and timeouts, who calls whom in what order. Messages are drawn top to bottom in line order, with alt/loop/par frames, notes and activations; from code, logs or traces of one flow, or a Mermaid sequenceDiagram. |
| class | Object-oriented and domain models: classes, interfaces and enums with their fields and methods, and how they relate: inheritance (extends), implementation, composition and aggregation, dependencies and associations with multiplicities ("1", "0..*"). "Draw the domain model", "how do these classes fit together", design patterns. Import a Mermaid classDiagram with import_diagram. For database tables and foreign keys pick er instead. |
| state | Lifecycles and state machines: the statuses something moves through (an order, a job, a subscription, a ticket) and the events, guards and actions that move it, UI and protocol states, retries and failure paths. "What states can an order be in", "draw the job lifecycle". Import AWS Step Functions (Amazon States Language JSON, or a SAM/CloudFormation template) with import_diagram (from: "stepfunctions"), or a Mermaid stateDiagram. For a process of steps and decisions without states, a graph flowchart is simpler. |
| c4 | Software architecture for stakeholders at one zoom level, C4 model style: a system context (people and software systems), the containers inside one system (apps, databases, queues), or the components inside one container; each element with its technology and a one-line responsibility. Also from Mermaid C4Context/C4Container/C4Component. |
| mindmap | Brainstorms, topic breakdowns, outlines, study notes and hierarchies of ideas around one central topic, written as an indented outline (not systems, flows or anything with arrows). Also from Mermaid mindmap. |
| activity | Business processes and workflows where roles, teams or systems take turns: who does which step, hand-offs between teams, approvals and rejections, parallel work that splits and joins (fork/join). One swimlane per role, team or system. Answers "who does what, in what order?", "how does a refund / onboarding / release get approved?". From a written procedure, a runbook, a BPMN or UML activity sketch, or a flowchart whose groups are roles. |

A flowchart of who does what (groups named after roles, teams or systems, with steps and decisions inside) is an
activity diagram: `kind activity` draws each group as a swimlane across the whole drawing, which reads far better
than boxes placed wherever the layout puts them.

## Directives (top of file)
```
kind graph             # what the diagram draws (see Choosing a kind); leave it out for a graph
title "Checkout service"
direction right        # right (default) | down | left | up
theme default          # default | dark | mono | sketch (leave it out: the editor follows light/dark mode, exports are light)
spacing 1.2            # 1 = default; larger spreads nodes out
```

## Nodes
```
id                                   # label defaults to the id
id: Label text                       # label after a colon
api: API Gateway [icon: aws:api-gateway]
db: "Orders DB [primary]" [shape: cylinder, color: green]
```
- Ids: letters, digits, `_`, `-`, `.`; start with a letter or `_` (e.g. `order_db`, `api-gw`).
- Quote labels that contain `[`, `]`, `{`, `}` or `"`. Use `\n` for a line break.
- Nodes used in an edge but never declared are created automatically (label = id).

### Node attributes `[key: value, ...]`
| key | values |
|---|---|
| shape | rounded (default), rect, circle, ellipse, diamond, cylinder (database), person, cloud, hexagon, document, queue, note, parallelogram, stadium, text, icon, table (a node with a `{ … }` body of rows is one; see kind er) |
| icon | an icon name such as `aws:lambda`, `azure:functions`, `gcp:bigquery`, `k8s:pod`, `logos:postgresql`, `lucide:user` (find names with search_icons). With no shape, the node is drawn as a 48 px icon tile with the label below. With a shape, a small icon sits beside the label. |
| sublabel | a smaller second line under the label: a version, a count, a resource kind (`[sublabel: "ECS Fargate ×4"]`) |
| color | blue, sky, cyan, teal, green, lime, yellow, amber, orange, red, pink, purple, indigo, gray, slate, black, white, or #hex |
| fill, stroke, text | colors for the fill, border and label |
| width, height | size in pixels |
| note | tooltip text; link: a URL |

### Icons
- `aws:`, `azure:`, `gcp:`, `k8s:` are the vendors' official architecture icons: `aws:lambda`, `aws:api-gateway`, `aws:s3`,
  `aws:dynamodb`; `azure:functions`, `azure:app-service`, `azure:cosmos-db`; `gcp:cloud-run`, `gcp:bigquery`, `gcp:gke`;
  `k8s:pod`, `k8s:deploy`, `k8s:svc`, `k8s:ing`. Use them for cloud services; AWS's are colored tiles already, so leave
  the node's shape out (logos and `lucide:` glyphs are put on a tile of their own). AWS resources are `aws:<service>-<resource>` (`aws:s3-bucket`, `aws:vpc-nat-gateway`). A Google
  Cloud product without an icon of its own (`gcp:pub-sub`) draws its category's icon, as Google's own diagrams do.
- `logos:` (product logos: `logos:postgresql`, `logos:redis`, `logos:kafka-icon`), `devicon:` (languages and
  frameworks), `simple-icons:` (monochrome brands), `lucide:` and `mdi:` (generic: `lucide:user`, `lucide:database`)
  cover everything else. `logos:aws-*` names still work and draw the official AWS icons.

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
Edge attributes: style (solid | dashed | dotted), color, thickness (px), arrow (end head) and start (start head): arrow | open | diamond | circle | none, or the crow's-foot ends one | zero-or-one | many | one-or-many | zero-or-many (card sets both; see kind er).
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
Groups nest. `}` closes a group on its own line. Group attributes: kind, color, fill, stroke, and icon (drawn at
the left of the group's title, e.g. `aws:group-account`).

### Cloud boundaries: `kind`
`kind` draws a group as the vendor's own boundary (its line, fill, corner icon and title color), the way AWS and
Kubernetes diagrams are drawn. Nest them as the real thing nests:
```
group aws "AWS Cloud" [kind: aws-cloud] {
  group region "us-east-1" [kind: region] {
    group vpc "VPC 10.0.0.0/16" [kind: vpc] {
      group app "Private subnet" [kind: private-subnet] {
        fn: Checkout [icon: aws:lambda]
      }
    }
  }
}
```
| kind | draws |
|---|---|
| aws-cloud | AWS Cloud: solid dark line, AWS logo in the corner |
| region | AWS Region: dashed teal line, Region icon |
| az | Availability Zone: dashed teal line |
| vpc | VPC: purple line, VPC icon; a CIDR at the end of the title is drawn in mono |
| public-subnet, private-subnet | Subnets: green or teal line and fill, lock icon |
| security-group | Security group: red line |
| k8s-cluster | Kubernetes cluster: blue panel, Kubernetes logo |
| namespace | Kubernetes namespace: dashed blue box with an "ns" chip |
| azure-rg | Azure resource group: dashed grey box, blue cube |
| gcp-project | Google Cloud project: grey panel |

A kind brings its official icon; `icon` replaces it, and color, fill and stroke still override the kind's.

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
- Use groups for boundaries (VPC, cluster, team, region), with a `kind` for cloud ones, and colors for meaning, not decoration.
- direction right for pipelines/request flows, down for hierarchies and org charts.
- A process where roles or teams take turns (approvals, hand-offs) is clearer as `kind activity`, with a lane per role.
- Use [shape: cylinder] for datastores, [shape: queue] for queues/streams, [shape: person] for actors, [shape: diamond] for decisions.
- "Where does each piece run?" (a deployment view): nest groups as the environments nest (cloud › cluster › node
  pool), put each app or pod in the group it runs in, managed services in their own group, and say the instance
  type or replica count in a sublabel. See example: "deployment".
