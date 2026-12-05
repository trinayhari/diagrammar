<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="brand/lockup-horizontal-dark.svg">
    <img src="brand/lockup-horizontal.svg" alt="Diagrammar" height="56">
  </picture>
</h1>

<p>
  <a href="https://www.npmjs.com/package/diagrammar"><img alt="npm" src="https://img.shields.io/npm/v/diagrammar?color=1a84ae&label=npm"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-1a1718"></a>
  <img alt="Node 20+" src="https://img.shields.io/badge/node-%E2%89%A520-1a1718">
  <a href="https://modelcontextprotocol.io"><img alt="MCP server" src="https://img.shields.io/badge/MCP-server-c4519a"></a>
</p>

**One open standard for how AI agents draw diagrams.** An MCP server your agent draws with, and a live editor
where you fix the result by hand. Same file, both of you.

Ask three agents for an architecture diagram today and you get three different things: a Mermaid block, ASCII
art, a PNG nobody can edit. Diagrammar gives every agent one small diagram language (`.dg`), clean automatic
layout with the official AWS, Azure, Google Cloud and Kubernetes icons, and an editor that shows the agent's
changes live, marked and undoable.

![An agent draws a diagram over MCP, then a person drags a node and the code updates](docs/images/demo.gif)

## Get started

**1. Add it to your agent** (Node.js 20+, nothing else to install):

```bash
claude mcp add diagrammar -- npx -y diagrammar mcp --dir ./diagrams
```

<details>
<summary>Claude Desktop, Cursor, Codex, VS Code, any HTTP client</summary>

Claude Desktop (Settings › Developer › Edit Config), Cursor (`.cursor/mcp.json`) and VS Code (`.vscode/mcp.json`, key `servers`):

```json
{
  "mcpServers": {
    "diagrammar": {
      "command": "npx",
      "args": ["-y", "diagrammar", "mcp", "--dir", "/absolute/path/to/diagrams"]
    }
  }
}
```

Codex (`~/.codex/config.toml`):

```toml
[mcp_servers.diagrammar]
command = "npx"
args = ["-y", "diagrammar", "mcp", "--dir", "/absolute/path/to/diagrams"]
```

Any client over HTTP, while `npx diagrammar serve` runs: `http://127.0.0.1:5178/mcp` (Streamable HTTP).

</details>

**2. Ask for a diagram:** *"Draw our checkout flow"*, *"Diagram the Terraform in ./infra"*, *"Add a Redis cache
between the API and the database"*.

**3. Watch and edit it:** tool results link to the editor at `http://127.0.0.1:5178`, which the MCP server
starts for you. Or open it on its own:

```bash
npx diagrammar serve --open
```

## What you get

- **One format agents write well.** A short, declarative `.dg` file instead of Python, Mermaid or ASCII. Every
  error comes back with a line number and a hint, so agents fix their own mistakes in one step.
- **Diagrams that look designed.** Automatic layout, the vendors' current architecture icons, real AWS Cloud /
  Region / VPC / subnet and Kubernetes boundaries, light, dark and sketch themes.
- **Edit from either side.** Type in the code or drag, rename and connect on the canvas; each change is written
  back into the source, keeping your comments. The agent keeps your layout on its next edit.
- **People and agents at once.** Live updates, conflict handling, and a history of who changed what, with undo.
- **Start from what you have.** Import Terraform, Kubernetes, Helm, Docker Compose, Mermaid, Graphviz and draw.io.
  Export SVG, PNG, draw.io, Mermaid and Excalidraw.
- **Lives in your repo.** A diagram is a text file you commit and review in diffs. `diagrammar check` runs in CI.

## Gallery

Rendered with `diagrammar render` from the sources in [docs/images](docs/images).

| | |
|---|---|
| ![A three-tier web app on AWS](docs/images/aws-web-app.png) | ![A shop on Kubernetes](docs/images/k8s-shop.png) |
| **AWS, three tiers.** AWS Cloud › Region › VPC › subnets, official icons, labelled edges. | **Kubernetes.** A cluster, its namespaces and the Kubernetes icons. |
| ![Refund decision flowchart](docs/images/refund-decision.png) | ![Terraform import, dark theme](docs/images/terraform-import.png) |
| **Flowchart**: decisions, a note, coloured outcomes. | **Imported from Terraform** (`diagrammar import terraform`), dark theme. |

<details>
<summary>More: serverless on AWS, sketch theme, the editor in dark mode, connecting an agent</summary>

![Serverless photo sharing on AWS](docs/images/aws-photo-sharing.png)
![Flowchart, sketch theme](docs/images/flowchart-sketch.png)
![C4 system context](docs/images/c4-context.png)
![C4 containers, dark theme](docs/images/c4-containers-dark.png)
![Mind map: study notes](docs/images/mindmap-study.png)
![Deployment view: a shop on EKS](docs/images/deployment-shop.png)
![The editor](docs/images/editor.png)
![The editor in dark mode](docs/images/editor-dark.png)
![The Connect an agent dialog](docs/images/connect-agent.png)

</details>

## Diagram kinds

A diagram is a graph (architecture, flows: the default) unless its first line says otherwise. Agents pick the kind
from the table in [docs/SYNTAX.md](docs/SYNTAX.md#choosing-a-kind).

**ER diagrams (`kind er`)** draw database schemas: tables with their columns, keys and types, and crow's-foot
relationships that attach to the rows they connect. Write them, or import existing DDL and migrations
(`diagrammar import sql db/migrations`). Reference: [docs/kinds/er.md](docs/kinds/er.md).

```
kind er
users: Users {
  id: uuid [pk]
  org_id: uuid [fk]
  email: citext [unique]
}
users.org_id -> organizations.id
```

| | |
|---|---|
| ![A SaaS billing schema](docs/images/er-saas-billing.png) | ![A blog schema imported from SQL migrations](docs/images/er-blog.png) |
| **A SaaS billing schema**: keys, a nullable FK (zero or one), a one-to-one subscription. | **Imported from SQL migrations** (`diagrammar import sql`): a self reference and a join table. |

<details>
<summary>The billing schema in the dark theme</summary>

![A SaaS billing schema, dark theme](docs/images/er-saas-billing-dark.png)

</details>

**Sequence diagrams (`kind sequence`)** show who calls whom, in what order: participants side by side, messages
top to bottom in line order, with `alt`/`loop`/`par` frames, notes, activation bars, boxes and numbering. Imports
and exports Mermaid `sequenceDiagram`; in the editor, dragging a participant or a message reorders its line.
Reference: [docs/kinds/sequence.md](docs/kinds/sequence.md).

```
kind sequence
user: User [shape: person]
api: API
user -> api: POST /login [activate]
alt "password ok" {
  api ..> user: 200 + cookie [deactivate]
} else "wrong password" {
  api ..> user: 401 [deactivate]
}
```

| | |
|---|---|
| ![Sign in with OAuth 2.0, a sequence diagram](docs/images/sequence-oauth.png) | ![Checkout with card payment, a sequence diagram](docs/images/sequence-checkout.png) |
| **OAuth login** ([source](docs/images/sequence-oauth.dg)): a box, activations, a note, alt/else, numbering. | **Checkout** ([source](docs/images/sequence-checkout.dg)): a retry loop, alt/else, an async event. |

**Class diagrams (`kind class`)** draw object-oriented and domain models in UML: classes, interfaces and enums with
their fields and methods (visibility, static, abstract, generics), and inheritance, implementation, composition,
aggregation, dependency and association with multiplicities. Superclasses sit above what extends them. Imports and
exports Mermaid `classDiagram`. Reference: [docs/kinds/class.md](docs/kinds/class.md).

```
kind class
Shape [abstract] { +area(): number }
Circle {
  -radius: number
  +area(): number
}
Canvas
Circle -> Shape [rel: extends]
Canvas -> Shape: draws [rel: aggregates, from: "1", to: "0..*"]
```

| | |
|---|---|
| ![A payments domain model, a class diagram](docs/images/class-payments.png) | ![The Observer pattern, a class diagram](docs/images/class-observer.png) |
| **A payments domain model** ([source](docs/images/class-payments.dg)): an interface and its implementations, composition, aggregation, an enum, multiplicities. | **The Observer pattern** ([source](docs/images/class-observer.dg)): interfaces, realizations, an aggregation. |

<details>
<summary>The payments model in the dark theme</summary>

![A payments domain model, dark theme](docs/images/class-payments-dark.png)

</details>

**State machines (`kind state`)** draw lifecycles: states, transitions labelled `event [guard] / action`, `[*]` for
start and final, choice, fork/join and history pseudo-states, composite states (groups, with concurrent regions) and
entry/exit activities. Import AWS Step Functions (`diagrammar import stepfunctions order.asl.json`: ASL JSON or a
SAM/CloudFormation template; Choice rules become guards, Parallel branches regions, Map a composite, Catch dashed
error paths) or a Mermaid `stateDiagram`. Reference: [docs/kinds/state.md](docs/kinds/state.md).

```
kind state
[*] -> pending
pending -> paid: pay [amount > 0]
paid -> shipped: ship / notify customer
pending -> cancelled: cancel
shipped -> [*]
cancelled -> [*]
```

| | |
|---|---|
| ![An order lifecycle, a state machine](docs/images/state-order.png) | ![An order workflow imported from AWS Step Functions](docs/images/state-stepfunctions.png) |
| **An order lifecycle** ([source](docs/images/state-order.dg)): a choice with guards, an entry action, a composite state. | **Imported from Step Functions** ([source](docs/images/state-stepfunctions.dg)): Lambda/SQS/SNS tasks, a Choice, a Parallel, a Map, Retry and Catch paths. |

**C4 (`kind c4`)** and **mind maps (`kind mindmap`)**:

| | |
|---|---|
| ![C4 container diagram of an internet banking system](docs/images/c4-containers.png) | ![A mind map of a product launch](docs/images/mindmap-launch.png) |
| **`kind c4`**: software architecture at one zoom level, the C4 way: people, systems, containers and components with their technology and responsibility, boundaries, and relationships with protocols. Imports and exports Mermaid C4. [Reference](docs/kinds/c4.md) | **`kind mindmap`**: an indented outline drawn as a two-sided mind map, one color per branch. Imports and exports Mermaid mindmaps. [Reference](docs/kinds/mindmap.md) |

Deployment views ("where does each piece run") are graphs of nested groups: see
[docs/images/deployment-shop.dg](docs/images/deployment-shop.dg).

**Activity diagrams** (`kind activity`, [reference](docs/kinds/activity.md)): processes where roles, teams or systems
take turns. One swimlane per role, start and end markers, decisions with guards, and fork/join bars for parallel work.
Lanes run along the flow (left to right, or as columns with `direction down`); export to draw.io gives draw.io
swimlanes, and `import_diagram … kind: "activity"` turns a Mermaid flowchart's subgraphs into lanes.

```
kind activity
lane customer "Customer" {
  start [shape: start]
  request: Request refund
}
lane support "Support" {
  review: Review request
  ok: Within policy? [shape: diamond]
}
lane finance "Finance" {
  refund: Issue refund
  done [shape: final]
}
start -> request -> review -> ok
ok -> refund: yes
ok -> request: no, ask for details
refund -> done
```

![Refund request: an activity diagram with Customer, Support and Finance swimlanes](docs/images/activity-refund.png)

<details>
<summary>More: parallel onboarding work with fork/join, a release flow with lanes as columns (dark)</summary>

![Employee onboarding with a fork and a join](docs/images/activity-onboarding.png)
![Release approval, direction down, dark theme](docs/images/activity-release-dark.png)

</details>

## Command line

```bash
npx diagrammar serve --open                          # the editor on http://127.0.0.1:5178, diagrams in ./diagrams
npx diagrammar init                                  # an example diagram, plus MCP configs for your agents
npx diagrammar render diagrams/example.dg -o example.svg    # .png .svg .drawio .mmd .excalidraw; --theme dark
npx diagrammar check diagrams                        # file:line:col diagnostics, exit 1 on errors (handy in CI)
npx diagrammar import terraform ./infra -o diagrams/infra.dg
npx diagrammar --help
```

**AWS and Google Cloud icons download on first use.** Their terms allow using the icons in diagrams but not
redistributing them, so they aren't in the repo or the npm package. The first diagram that uses an `aws:` or
`gcp:` icon downloads the vendor's own release (checked against a pinned SHA-256) into `~/.cache/diagrammar/icons`;
until then, and offline, they draw as placeholder tiles. `npx diagrammar icons install` fetches them ahead of time.
Azure and Kubernetes icons ship with the package.

## How agents use it

`diagrammar mcp` is an MCP server over stdio. It also starts the editor in the same process, so every tool result
includes a link (`http://127.0.0.1:5178/d/<name>`) where you watch the agent's changes arrive and make your own.
Run it in your project, or pass `--dir`.

Configs for each client are in [Get started](#get-started); `npx diagrammar init` prints them with the command
that starts the copy you ran (from a clone: `node /absolute/path/to/diagrammar/packages/cli/dist/cli.js mcp`).

The [diagramming skill](skills/diagramming/SKILL.md) teaches an agent the workflow (plan, create, look at the
picture, refine with structured edits) and what makes a diagram read well.

`import_diagram` and `export_diagram` only touch files inside the folder the server runs in, the workspace and
folders you add with `--allow-read` / `--allow-write`, and never hidden folders such as `~/.ssh`, so a
prompt-injected model can't pull secrets into a diagram or overwrite your code.

### MCP tools

| Tool | What it does |
|---|---|
| `diagram_syntax` | The language reference and the examples (`example: "aws-serverless"` returns one's source) |
| `search_icons` | Icon names by product or concept, several at once (`"lambda, dynamodb, s3"`) |
| `create_diagram` | Validate, save and render a new diagram; returns diagnostics with line numbers and hints, a summary, the editor link and a PNG |
| `edit_diagram` | Structured edits (`add_node`, `update_node`, `add_edge`, `add_group`, `move`, …) that keep a person's layout, comments and formatting |
| `read_diagram` | Source with line numbers, its version, the last author and a summary |
| `update_diagram` | Replace the whole source; needs `baseVersion`, so a person's concurrent edits are never overwritten |
| `import_diagram` | Terraform, Kubernetes, Helm, Compose, Mermaid, DOT or draw.io (text, a file or a folder) into a saved, rendered diagram, with notes on what was approximated |
| `render_diagram` | PNG or SVG of a saved diagram, or of unsaved source |
| `export_diagram` | Write SVG, PNG, draw.io, Mermaid or Excalidraw to a file |
| `list_diagrams`, `delete_diagram` | The workspace (deleting keeps history) |
| `diagram_history`, `restore_version` | Every change with its author (`user`, `agent`, `external`), and restoring any of them |

Resources: `diagrammar://syntax`, `diagrammar://diagrams/{name}`. Prompt: `draw_diagram`.

## The language in 20 lines

```
title "Checkout"
direction right

user: Shopper [shape: person]
# groups are boundaries: accounts, VPCs, clusters, teams; they nest
group aws "AWS Cloud" [icon: aws:group-cloud-logo] {
  api: API Gateway [icon: aws:api-gateway]
  fn: Checkout [icon: aws:lambda]
  db: Orders [shape: cylinder, color: green]
}
stripe: Stripe [icon: logos:stripe]

# -> arrow, => thick, ..> dashed, <-> both ways, -- plain line
user => api: HTTPS
api -> fn
fn -> db: write
fn ..> stripe: charge
# fan out; nodes used but not declared are created
fn -> audit & metrics
# dragging in the editor adds a layout { } block with positions
```

![The diagram above, rendered](docs/images/checkout.png)

Shapes: `rounded`, `rect`, `circle`, `diamond`, `cylinder`, `person`, `cloud`, `hexagon`, `document`, `queue`,
`note`, `stadium`, … Colors: a palette name or `#hex`. Themes: `theme dark`, `mono`, `sketch` (with none, the
editor follows light/dark mode and exports are light). The full reference, the same one agents read, is
[docs/SYNTAX.md](docs/SYNTAX.md).

Icons: the vendors' own, current architecture icons —
[AWS Architecture Icons](https://aws.amazon.com/architecture/icons/) (July 2026 package: `aws:lambda`,
`aws:s3`, resources such as `aws:s3-bucket`, and group icons such as `aws:group-vpc` for boundaries),
[Azure architecture icons](https://learn.microsoft.com/azure/architecture/icons/) (V25: `azure:functions`,
`azure:cosmos-db`), [Google Cloud icons](https://cloud.google.com/icons) (2025 system: `gcp:cloud-run`,
`gcp:bigquery`) and the [Kubernetes icons](https://github.com/kubernetes/community/tree/master/icons)
(`k8s:pod`, `k8s:deploy`) — plus Iconify's `logos`, `devicon`, `simple-icons`, `lucide` and `mdi` for everything
else. `logos:aws-*` names from older diagrams draw the current AWS icons. Azure and Kubernetes icons ship with the
package; AWS and Google Cloud icons are downloaded from the vendors on first use (see [Quick start](#quick-start)).
Versions and terms: [packages/icons](packages/icons/README.md).

## Import and export

| Format | Import | Export | Notes |
|---|:-:|:-:|---|
| Terraform (`.tf`, `.tf.json`) | ✓ | | Folders and local modules; VPC/subnet nesting; ids are Terraform addresses |
| Kubernetes manifests (YAML/JSON) | ✓ | | Files, folders or `kubectl get -o yaml`; namespaces as groups; Services fold into workloads with `foldServices` |
| Helm charts | ✓ | | Runs `helm template` on a local chart folder or `.tgz` (needs `helm` installed), then imports as Kubernetes |
| Docker Compose | ✓ | | `compose.yaml` / `docker-compose.yml`: services with image logos, networks as groups, `depends_on`, volumes |
| SQL DDL (`.sql`, migrations) | ✓ | | `CREATE TABLE` / `ALTER TABLE` (Postgres, MySQL, SQLite), a file or a folder of migrations in order: an ER diagram |
| Mermaid erDiagram | ✓ | ✓ | Entities, attributes with PK/FK/UK and comments, cardinalities, identifying or not |
| Mermaid flowchart (`.mmd`) | ✓ | ✓ | `flowchart` / `graph`: shapes, subgraphs, edge types. Import with `kind: "activity"` (`--kind activity`) for subgraphs as swimlanes; activity diagrams export as a flowchart with a subgraph per lane |
| Mermaid sequence diagram (`.mmd`) | ✓ | ✓ | `sequenceDiagram`: participants and actors, boxes, every arrow, activations, alt/opt/loop/par/critical/break, notes, autonumber |
| Graphviz DOT (`.dot`, `.gv`) | ✓ | | Clusters, shapes, edge styles |
| draw.io (`.drawio`) | ✓ | ✓ | Import keeps positions (also compressed files); export keeps groups as containers, embeds icons, and draws tables as draw.io ER tables; activity lanes export as draw.io swimlanes |
| Excalidraw (`.excalidraw`) | | ✓ | Icons as images, groups as rectangles (or frames), tables as grouped rows |
| SVG / PNG | | ✓ | PNGs use bundled Geist fonts, so they look the same on any machine |

Imports and exports work from the CLI (`diagrammar import`, `diagrammar render`), MCP (`import_diagram`,
`export_diagram`), the HTTP API (`POST /api/import`, `GET /api/diagrams/:name/export.svg`, …) and the editor
(Import dialog with a live preview, Export menu). Helm imports need the CLI or MCP, which can run `helm`.

## How it compares

[andrewmoshu/diagram-mcp-server](https://github.com/andrewmoshu/diagram-mcp-server) (Infrastructure Diagram MCP
Server) is a good MCP server for one-shot cloud diagrams, built on the Python
[diagrams](https://diagrams.mingrammer.com/) package. The two make different trade-offs:

| | Diagrammar | diagram-mcp-server |
|---|---|---|
| What the agent writes | A small declarative text language (`.dg`) | Python code using the `diagrams` DSL |
| How it's rendered | Parsed and laid out in-process (ELK); no code runs | The server `exec()`s the generated Python (after a bandit scan) |
| Install | `npx diagrammar` (Node 20+) | `uvx` plus Graphviz with development headers (Docker image available) |
| Live editor | ✓ Code + canvas side by side; edits from either side sync live | – (PNG inline in the chat, `.drawio` to edit in draw.io) |
| Source of truth | The `.dg` file you commit and review in diffs | The generated PNG and `.drawio` (the Python isn't saved by the server) |
| Changing a diagram | Structured edits (`edit_diagram`) that keep a person's layout and comments | Regenerate from new code |
| Person + agent at once | Version checks, conflict handling, history with authors and restore | – |
| IaC input | Terraform, Kubernetes, Helm, Compose straight to a diagram | Terraform, Kubernetes and Helm parsed to structured data the model turns into code; Helm has a fallback without the `helm` binary |
| Other inputs | Mermaid, Graphviz DOT, draw.io | – |
| Outputs | SVG, PNG, draw.io, Mermaid, Excalidraw | PNG, draw.io |
| Icons | The current official AWS (850+ incl. resources and group icons), Azure (600+), Google Cloud and Kubernetes icon sets, plus thousands of product/brand logos and generic icons | The `diagrams` package's 2000+ AWS, GCP, Azure, Kubernetes and on-prem icons |
| Diagram kinds | Architecture, infrastructure, flowcharts, data flows, database schemas (ER), sequence diagrams, UML class diagrams, state machines, C4 models, mind maps, activity diagrams with swimlanes | Infrastructure, plus what the `diagrams` package can draw |
| License | MIT | Apache-2.0 |

Pick diagram-mcp-server when you need on-prem and SaaS icon sets Diagrammar doesn't have, in a picture you won't
edit again. Pick Diagrammar when the diagram should live in the repo, keep being edited by people and agents,
or start from your existing Terraform, Kubernetes or other diagrams.

## Architecture

```
packages/core   @diagrammar/core   the language: parser, diagnostics, structured edits, ELK layout, SVG renderer, import/export
packages/cli    diagrammar         workspace store + history, HTTP API + SSE, MCP server (stdio and HTTP), icons, PNG, CLI (the npm package)
packages/icons  @diagrammar/icons  the official AWS, Azure, Google Cloud and Kubernetes icon sets, and the converter that builds them
apps/web        @diagrammar/web    the editor: Vite + React + CodeMirror 6, served by `diagrammar serve`
apps/site       @diagrammar/site   a landing page (static, Vite; not published)
brand/                             the logo, app icons, imagery and the brand spec
skills/         diagramming        an agent skill for drawing good diagrams with the MCP server
```

Core is isomorphic (it runs in the browser and in Node), so the editor parses, lays out and renders locally on
every keystroke, and every canvas gesture is a core edit applied to the source. A workspace is a folder of `.dg`
files; every write records a snapshot in `.diagrammar/history/`, and a file watcher pushes changes from any process
(an agent, your text editor, `git pull`) to open editors. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) is the
contract between the packages: the HTTP API, events, MCP behaviour and core exports.

## Development

Building from source needs [pnpm](https://pnpm.io) (`corepack enable`):

```bash
git clone https://github.com/trinayhari/diagrammar && cd diagrammar
pnpm install
pnpm icons:fetch                       # once: the AWS and Google Cloud icons (not committed), into ~/.cache/diagrammar/icons
pnpm -r build                          # core, editor, then the CLI (which bundles the editor)
pnpm dev                               # editor dev server on :5173 (proxies /api and /mcp to :5178)
pnpm --filter @diagrammar/site dev     # the landing page on :5173 (apps/site)
node packages/cli/dist/cli.js serve    # the real server, for the dev editor or on its own
pnpm -r typecheck && pnpm test        # vitest across packages (fetches the icons first if needed)
pnpm --filter @diagrammar/web e2e      # Playwright: real server + Chrome + an MCP agent (after a build)
pnpm --filter @diagrammar/core gen-docs  # regenerate docs/SYNTAX.md after changing the guide
```

Only `diagrammar` (packages/cli) is published to npm: it bundles core and the icon converter, so nothing under
`@diagrammar/` is published. Releases go out from the Release workflow (a `v*` tag or a manual run); see
[packages/cli/README.md](packages/cli/README.md#publishing).

See [AGENTS.md](AGENTS.md) for conventions (isomorphic core, errors with hints, focused commits).

Coming from the project's working name, FlowDraft? `.fd` files, `.flowdraft/` history and `FLOWDRAFT_*`
variables still work; see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#names-from-before-the-rename-flowdraft).

## Brand

The logo, app icons and favicons (SVG, plus PNGs at 512 and 1024 px) are in [brand/](brand), with how to use
them; [brand/BRAND-SPEC.md](brand/BRAND-SPEC.md) specifies the look of the site, the editor and the diagram
theme. The landing page is [apps/site](apps/site).

## License

[MIT](LICENSE) © Trinayaan Hariharan. The bundled Geist fonts are under the SIL Open Font License 1.1
([packages/cli/fonts/OFL.txt](packages/cli/fonts/OFL.txt)). The npm package ships Azure's icons (Microsoft allows
copying and distributing them for architecture diagrams) and the Kubernetes icons (Apache-2.0); AWS and Google Cloud
icons aren't redistributed, here or on npm: the CLI downloads them from the vendors, under the vendors' terms, on
first use (see [packages/cli/NOTICE](packages/cli/NOTICE) and [packages/icons/NOTICE](packages/icons/NOTICE)). The
other icons and the logos in `brand/logos` come from their Iconify sets under their own licenses ([NOTICE](NOTICE)).
